import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { REGIONS, REGION_NAMES, decodeMacros, encodeMacros, sameRegion } from './protocol.ts'
import { fromJson, listAutoBackups, readAll, readProfile, restore, saveAutoBackup, setProfile, setSettleMs, toJson, writeVerified } from './backup.ts'
import { FakeX65 } from './fake.ts'

setSettleMs(0)
const root = new URL('../../test/', import.meta.url) // test fixture: a real read of the X65HE
const fixture = readFileSync(new URL(readdirSync(root).find(f => /^x65-backup-.*\.json$/.test(f))!, root), 'utf8')

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
}

test('the fixture loads, every region has its size, and our format round-trips', () => {
  const b = fromJson(fixture)
  assert.deepEqual(Object.keys(b.regions).sort(), [...REGION_NAMES].sort())
  for (const n of REGION_NAMES) assert.equal(b.regions[n]!.length, REGIONS[n].size, n)
  assert.equal(b.profile, 0)
  const again = fromJson(toJson(b))
  assert.deepEqual(again, b)
  assert.equal(JSON.parse(toJson(b)).firmware, '3.09')
  assert.equal(JSON.parse(toJson({ ...b, profile: 2 })).profile, 3) // 1-based in the file
})

test('invalid files are refused with a readable reason', () => {
  assert.throws(() => fromJson('nope'), /not a JSON file/)
  assert.throws(() => fromJson('{}'), /no "regions"/)
  assert.throws(() => fromJson('{"regions":{"mode":"00 01"}}'), /"mode" must be 128 hex bytes/)
  assert.throws(() => fromJson('{"regions":{"lighting":"00"}}'), /no known regions/)
  assert.throws(() => fromJson(JSON.stringify({ regions: { mode: JSON.parse(fixture).regions.mode } })), /no device info/)
  const bad = JSON.parse(fixture); bad.regions.mode = bad.regions.mode.replace(/^00/, '06')
  assert.throws(() => fromJson(JSON.stringify(bad)), /unknown advanced key function/)
  const j = JSON.parse(fixture)
  j.regions.info = j.regions.info.replace(/^8f dc 08/, '8f 00 00') // device id 0
  assert.throws(() => fromJson(JSON.stringify(j)), /different keyboard/)
})

test('readAll reads every region of the active profile, as the fake keyboard holds it', async () => {
  const b = fromJson(fixture)
  const kb = new FakeX65(b.regions, 1)
  assert.equal(await readProfile(kb), 1)
  const r = await readAll(kb, await readProfile(kb))
  for (const n of REGION_NAMES) assert.deepEqual(r[n], b.regions[n], n)
})

test('writeVerified: writes and verifies; refuses if the keyboard changed; reports a write that did not stick', async () => {
  const b = fromJson(fixture)
  const kb = new FakeX65(b.regions)
  const before = b.regions.actuation!
  const after = before.slice()
  after[2 * 9] = 150 // A: 1.50 mm
  assert.deepEqual(await writeVerified(kb, 'actuation', 0, before, after), after)
  assert.deepEqual(kb.profiles[0].actuation, after)
  assert.deepEqual(kb.profiles[1].actuation, before) // other profiles untouched

  await assert.rejects(writeVerified(kb, 'actuation', 0, before, after), /changed since they were read/) // board now holds `after`
  kb.deaf = true
  const now = kb.profiles[0].actuation!.slice()
  await assert.rejects(writeVerified(kb, 'actuation', 0, now, before), /didn’t keep the new values/)
  await assert.rejects(writeVerified(kb, 'actuation', 0, now, after.subarray(0, 8)), /must be 256 bytes/)
})

test('profiles: switching changes which profile profile-regions read and write', async () => {
  const b = fromJson(fixture)
  const kb = new FakeX65(b.regions)
  await setProfile(kb, 2)
  assert.equal(await readProfile(kb), 2)
  const km = b.regions.km0!.slice()
  km[4 * 9 + 1] = 5 // A → B in profile 3
  await writeVerified(kb, 'km0', 2, b.regions.km0!, km)
  assert.deepEqual(kb.profiles[2].km0, km)
  assert.deepEqual(kb.profiles[0].km0, b.regions.km0)
  await assert.rejects(setProfile(kb, 3), /no profile 4/)
})

test('macros: only the changed slot is written, and it verifies even with leftovers after its end', async () => {
  const b = fromJson(fixture)
  const kb = new FakeX65(b.regions)
  const want = encodeMacros(b.regions.macros!, [null, { repeat: 1, steps: [{ code: 4, press: true, delay: 20 }, { code: 4, press: false, delay: 0 }] }, ...decodeMacros(b.regions.macros!).slice(2)])
  const now = await writeVerified(kb, 'macros', 0, b.regions.macros!, want)
  assert.ok(sameRegion('macros', now, want))
  assert.deepEqual(kb.sent.map(p => [p[0], p[1], p[2]]), [[0x0b, 0, 0], [0x0b, 1, 0]]) // slot 1 cleared, slot 2 written
  assert.equal(decodeMacros(kb.global.macros!)[0], null)
})

test('restore writes only changed regions into the active profile, advanced functions last', async () => {
  const b = fromJson(fixture)
  const want = { ...b, regions: { ...b.regions } }
  const mode = b.regions.mode!.slice(); mode[9] = 0x83 // A becomes Tap/Hold (with RT)
  const mt = b.regions.mtTime!.slice(); mt[9] = 20
  const km1 = b.regions.km1!.slice(); km1.set([0, 4, 0, 0], 4 * 9)
  Object.assign(want.regions, { mode, mtTime: mt, km1 })
  const kb = new FakeX65(b.regions, 1)
  const now = await readAll(kb, 1)
  const r = await restore(kb, want, 1, now)
  assert.deepEqual(r.written, ['km1', 'mtTime', 'mode'])
  assert.deepEqual(kb.profiles[1].mode, mode)
  assert.deepEqual(kb.profiles[0].mode, b.regions.mode)
  const order = kb.sent.map(p => (p[0] === 0x65 ? `mag${p[1]}` : `0x${p[0].toString(16)}`))
  assert.ok(order.indexOf('mag7') > order.lastIndexOf('0xa') && order.indexOf('mag7') > order.indexOf('mag5'), order.join())

  // Back to the fixture: A stops being Tap/Hold before its bindings are cleared.
  kb.sent = []
  const r2 = await restore(kb, b, 1, await readAll(kb, 1))
  assert.deepEqual(r2.written, ['km1', 'mtTime', 'mode'])
  const order2 = kb.sent.map(p => (p[0] === 0x65 ? `mag${p[1]}` : `0x${p[0].toString(16)}`))
  assert.equal(order2[0], 'mag7')
  assert.deepEqual(kb.profiles[1].mode, b.regions.mode)
})

test('auto backups keep the newest 5, skip repeats of the newest, and survive broken storage', () => {
  const s = new MemStorage() as unknown as Storage
  const regions = fromJson(fixture).regions
  const variant = (i: number) => ({ ...regions, actuation: regions.actuation!.map((b, j) => (j === 2 ? i : b)) })
  for (let i = 0; i < 7; i++) assert.ok(saveAutoBackup(variant(i), 0, s, `2026-11-1${i}`))
  assert.deepEqual(listAutoBackups(s).map(b => b.date), ['2026-11-16', '2026-11-15', '2026-11-14', '2026-11-13', '2026-11-12'])
  assert.ok(saveAutoBackup(variant(6), 0, s, '2026-11-20')) // same as newest: not added again
  assert.equal(listAutoBackups(s)[0].date, '2026-11-16')
  assert.ok(saveAutoBackup(variant(6), 2, s, '2026-11-21')) // same data, other profile: added
  assert.equal(listAutoBackups(s)[0].profile, 2)
  const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } } as unknown as Storage
  assert.equal(saveAutoBackup(regions, 0, broken), false)
  assert.deepEqual(listAutoBackups(broken), [])
})
