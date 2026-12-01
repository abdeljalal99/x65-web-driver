import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import * as p from './protocol.ts'
import { DEFAULT_FN_MAC, DEFAULT_FN_WIN, DEFAULT_KEYMAP, KEYS, ROWS } from './keys.ts'

// A real read of the test keyboard (profile 1, firmware 3.09) is the reference data.
const root = new URL('../../test/', import.meta.url)
const file = readdirSync(root).find(f => /^x65-backup-.*\.json$/.test(f))!
const backup = JSON.parse(readFileSync(new URL(file, root), 'utf8'))
const raw = (name: string) => Uint8Array.from(backup.regions[name].split(' '), (x: string) => parseInt(x, 16))
const magnet = () => Object.fromEntries(p.MAGNET_REGIONS.map(n => [n, raw(n)])) as p.MagnetRegions

test('every region re-encodes byte-identical from the backup', () => {
  for (const [name, layer] of [['km0', 'base'], ['fnWin', 'fnWin'], ['fnMac', 'fnMac']] as const)
    assert.deepEqual(p.encodeLayer(raw(name), p.decodeLayer(raw(name), layer), layer), raw(name), name)
  const m = magnet()
  const again = p.encodeMagnet(m, p.decodeMagnet(m))
  for (const n of p.MAGNET_REGIONS) assert.deepEqual(again[n], m[n], n)
  assert.deepEqual(p.encodeOptions(raw('options'), p.decodeOptions(raw('options'))), raw('options'))
  assert.deepEqual(p.encodeReportRate(raw('reportRate'), p.decodeReportRate(raw('reportRate'))), raw('reportRate'))
  assert.deepEqual(p.encodeMacros(raw('macros'), p.decodeMacros(raw('macros'))), raw('macros'))
})

test('decoded values match the real keyboard', () => {
  assert.deepEqual(p.decodeInfo(raw('info')), { id: 2268, version: 0x0309, firmware: '3.09', known: true, stepsPerMm: 100 })
  assert.equal(p.decodeReportRate(raw('reportRate')), 4000)
  assert.deepEqual(p.decodeOptions(raw('options')), { os: 0, fnLayer: 0, antiMistouch: false, rtStab: 0, wasdSwap: false })

  const km = p.decodeLayer(raw('km0'), 'base')
  assert.deepEqual(km[85], { type: 'keys', codes: [76, 0, 0] }) // Home → Del (official driver's remap form)
  assert.deepEqual(km[86], { type: 'keys', codes: [74, 0, 0] }) // Del → Home
  assert.deepEqual(km[3], { type: 'function', bytes: [10, 1, 0, 0] }) // Caps → Fn
  assert.equal(KEYS.filter(k => km[k.index].type !== 'default').length, 3)
  // The Fn layers are the factory ones: our copies of the official defaults are exact.
  assert.deepEqual(raw('fnWin'), DEFAULT_FN_WIN)
  assert.deepEqual(raw('fnMac'), DEFAULT_FN_MAC)

  const mg = p.decodeMagnet(magnet())
  for (const k of KEYS.filter(k => k.index !== 85)) {
    const m = mg[k.index]
    assert.equal(p.advKind(m), 'normal', k.label)
    assert.ok(p.rtOn(m), k.label)
    assert.deepEqual([m.actuation, m.release, m.rtPress, m.rtRelease, m.deadZone], [10, 10, 1, 1, 0], k.label)
  }
  const home = mg[85] // untouched key: the factory travel
  assert.deepEqual([p.rtOn(home), home.actuation, home.release, home.rtPress, home.rtRelease, home.deadZone], [false, 200, 280, 20, 20, 30])
  assert.deepEqual(p.resetTravel(mg[1]), { ...mg[1], mode: 0, actuation: 200, release: 280, rtPress: 20, rtRelease: 20, deadZone: 30 })

  const macros = p.decodeMacros(raw('macros'))
  assert.deepEqual(macros[0], { repeat: 5, steps: [4, 5, 6, 44].flatMap(code => [{ code, press: true, delay: 30 }, { code, press: false, delay: 30 }]) })
  assert.ok(macros.slice(1).every(m => m === null)) // erased (FF) and empty slots, and slot 33's leftovers
})

test('the key map layout matches the official matrix', () => {
  assert.equal(KEYS.length, 67)
  assert.equal(new Set(KEYS.map(k => k.index)).size, 67)
  for (const row of ROWS) assert.equal(row.reduce((w, k) => w + k.w + k.gap, 0), 16, row[0].label) // 16u wide
  assert.deepEqual(raw('km1'), new Uint8Array(512))
  // The board's own key map differs from the factory one only where it was remapped.
  const km = raw('km0')
  const differing = Array.from({ length: 128 }, (_, k) => k).filter(k => km.subarray(4 * k, 4 * k + 4).join() !== DEFAULT_KEYMAP.subarray(4 * k, 4 * k + 4).join())
  assert.deepEqual(differing, [3, 85, 86])
})

test('key entries: every type round-trips; factory entries are "default"; unknown ones stay raw', () => {
  const cases: p.KeyAction[] = [
    { type: 'disabled' }, p.plainKey(4), p.shortcut([224], 6), p.shortcut([224, 225], 4), { type: 'mouse', code: 240, value: 0 },
    { type: 'mouse', code: 245, value: 255 }, { type: 'system', code: 130 }, { type: 'consumer', usage: 0x223 },
    { type: 'macro', index: 3, mode: 1 }, { type: 'function', bytes: [8, 0, 1, 0] }, { type: 'raw', bytes: [24, 4, 5, 20] },
  ]
  for (const a of cases) assert.deepEqual(p.decodeAction(p.encodeAction(a, 'base', 9), 'base', 9), a, JSON.stringify(a))
  assert.deepEqual(p.encodeAction(p.shortcut([224], 6), 'base', 9), [0, 224, 6, 0]) // Ctrl+C as the official driver writes it
  assert.deepEqual(p.encodeAction({ type: 'default' }, 'base', 9), [0, 0, 4, 0]) // A
  assert.deepEqual(p.decodeAction([0, 0, 4, 0], 'base', 9), { type: 'default' })
  assert.deepEqual(p.decodeAction([0, 0, 4, 0], 'base', 15), { type: 'keys', codes: [0, 4, 0] }) // A on the S key
  assert.deepEqual(p.decodeAction([0, 0, 0, 0], 'fnWin', 2), { type: 'default' }) // Fn+Tab: nothing by default
  assert.deepEqual(p.decodeAction([0, 0, 1, 0], 'base', 9), { type: 'raw', bytes: [0, 0, 1, 0] })
})

test('write packets: what the official driver sends', () => {
  const km = raw('km0'), next = km.slice()
  next[4 * 3 + 1] = 57; next[4 * 3] = 0 // Caps: Fn → [0, 57, 0, 0]
  const pk = p.writePackets('km1', 2, km, next)
  assert.equal(pk.length, 10) // whole layer: 9 × 56 + 8 bytes
  assert.deepEqual(pk[0].slice(0, 8), [0x0a, 2, 255, 0, 56, 0, 1, 0])
  assert.deepEqual(pk[9].slice(0, 8), [0x0a, 2, 255, 9, 8, 1, 1, 0])
  assert.deepEqual(pk.flatMap(x => x.slice(8)), [...next])

  const fn = raw('fnWin'), fn2 = fn.slice()
  fn2.set([3, 0, 0xcd, 0], 4 * 21) // Fn+D → Play
  assert.deepEqual(p.writePackets('fnWin', 0, fn, fn2), [[0x10, 0, 0, 21, 0, 0, 0, 0, 3, 0, 0xcd, 0]]) // per key
  assert.deepEqual(p.writePackets('fnMac', 0, fn, fn2)[0].slice(0, 4), [0x10, 1, 0, 21])

  const act = raw('actuation'), act2 = act.slice()
  act2[2 * 9] = 150
  const ap = p.writePackets('actuation', 0, act, act2)
  assert.equal(ap.length, 5) // 256 bytes: 4 × 56 + 32
  assert.deepEqual(ap.map(x => x.slice(0, 5)), [[0x65, 0, 1, 0, 0], [0x65, 0, 1, 1, 0], [0x65, 0, 1, 2, 0], [0x65, 0, 1, 3, 0], [0x65, 0, 1, 4, 1]])
  assert.deepEqual(ap.flatMap(x => x.slice(8)), [...act2])
  assert.deepEqual(p.writePackets('switchType', 0, raw('switchType'), raw('switchType').map((v, i) => (i === 9 ? 3 : v))).map(x => x.slice(0, 2)), [[0x65, 252], [0x65, 252], [0x65, 252]])

  const dks = raw('dksActions'), dks2 = dks.slice()
  dks2[9] = 0x2f; dks2[128 * 3 + 9] = 1
  assert.deepEqual(p.writePackets('dksActions', 0, dks, dks2), [[0x65, 8, 0, 9, 1, 0, 0, 0, 0x2f, 0, 0, 1]])

  assert.deepEqual(p.writePackets('reportRate', 0, raw('reportRate'), p.encodeReportRate(raw('reportRate'), 8000)), [[0x03, 0, 0]])
  assert.deepEqual(p.writePackets('options', 0, raw('options'), p.encodeOptions(raw('options'), { os: 1, fnLayer: 0, antiMistouch: true, rtStab: 50, wasdSwap: false })), [[0x09, 1, 0, 1, 2, 0]])
  assert.deepEqual(p.writePackets('mode', 0, raw('mode'), raw('mode')), [])
})

test('macro packets: only the pages a macro needs, never past its slot', () => {
  const mac = raw('macros')
  const steps = Array.from({ length: 60 }, (_, i) => ({ code: 4 + (i % 20), press: i % 2 === 0, delay: 200 })) // 4 bytes each
  assert.throws(() => p.encodeMacro({ repeat: 1, steps }), /too long/) // 2 + 240 + 4 > 224
  const fits = { repeat: 2, steps: steps.slice(0, 54) } // 2 + 216 + 4 = 222
  assert.equal(p.macroBytes(fits), 222)
  const next = p.encodeMacros(mac, mac.length ? [...p.decodeMacros(mac).slice(0, 7), fits, ...p.decodeMacros(mac).slice(8)] : [])
  const pk = p.writePackets('macros', 0, mac, next)
  assert.equal(pk.length, 4)
  assert.deepEqual(pk.map(x => x.slice(0, 5)), [[0x0b, 7, 0, 56, 0], [0x0b, 7, 1, 56, 0], [0x0b, 7, 2, 56, 0], [0x0b, 7, 3, 56, 1]])
  assert.deepEqual(p.decodeMacro(Uint8Array.from(pk.flatMap(x => x.slice(8)))), fits)

  // Deleting a macro clears its first page; the rest of the slot is ignored after the end mark.
  const del = p.encodeMacros(mac, [null, ...p.decodeMacros(mac).slice(1)])
  const dp = p.writePackets('macros', 0, mac, del)
  assert.deepEqual(dp.map(x => x.slice(0, 5)), [[0x0b, 0, 0, 56, 1]])
  assert.ok(dp[0].slice(8).every(b => b === 0))
  const kept = mac.slice()
  kept.set(dp[0].slice(8), 0)
  assert.ok(p.sameRegion('macros', kept, del))
})

test('macro steps: 2-byte form for waits of 1–127 ms, 4-byte form otherwise (0 too)', () => {
  const m: p.Macro = { repeat: 1, steps: [{ code: 4, press: true, delay: 127 }, { code: 240, press: true, delay: 128 }, { code: 240, press: false, delay: 0 }] }
  const d = p.encodeMacro(m)
  assert.deepEqual([...d.subarray(0, 16)], [1, 0, 4, 0xff, 240, 0x80, 128, 0, 240, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(p.decodeMacro(d), m)
  assert.equal(p.macroBytes(m), 2 + 2 + 4 + 4 + 4)
  assert.equal(p.decodeMacro(new Uint8Array(256).fill(255)), null) // erased flash
  assert.equal(p.decodeMacro(Uint8Array.from([1, 0, 249, 2, 5, 5, 0, 0, 0, 0])), 'raw') // mouse move: kept, not edited
})

test('DKS cells: 2 bits per stage, holds as the official editor draws them', () => {
  assert.deepEqual(p.dksCells(p.dksByte(p.DKS_NEW)), p.DKS_NEW)
  assert.equal(p.dksByte([1, 0, 0, 2]), 0b10_00_00_01)
  assert.deepEqual(p.dksHold([0, 0, 0, 0], 0, 3), [3, 3, 2, 0]) // press → held until release
  assert.deepEqual(p.dksHold([1, 0, 0, 1], 1, 2), [1, 2, 0, 1])
  assert.deepEqual(p.dksHoldAt([3, 3, 2, 1], 1), [0, 2])
  assert.deepEqual(p.dksToggle([3, 3, 2, 1], 1), [0, 0, 0, 1]) // a click removes the whole hold
  assert.deepEqual(p.dksToggle([0, 0, 0, 1], 3), [0, 0, 0, 0])
  assert.deepEqual(p.dksToggle([0, 0, 0, 0], 2), [0, 0, 1, 0])
})

test('info: other precisions and other keyboards are recognised', () => {
  const info = raw('info')
  const other = info.slice(); other[1] = 0x99
  assert.equal(p.decodeInfo(other).known, false)
  const newer = info.slice(); newer[8] = 0x05; newer[7] = 0x10 // 5.10: legacy rule → 0.005 mm
  assert.equal(p.decodeInfo(newer).stepsPerMm, 200)
  const listed = info.slice(); listed[65] = 0xaa; listed[66] = 2 // feature list: 0.001 mm
  assert.equal(p.decodeInfo(listed).stepsPerMm, 1000)
})

test('macro end mark is always written, even when the last step ends in zeros (58-byte macro)', () => {
  const mac = new Uint8Array(256).fill(0x77) // leftovers of an older, longer macro
  // 2 + 22 × 2 + 4 (a 300 ms wait) + 4 (last step, wait 0) + 4 end mark = 58 bytes: crosses into page 1
  const steps = [...Array.from({ length: 22 }, (_, i) => ({ code: 4, press: i % 2 === 0, delay: 20 })), { code: 5, press: true, delay: 300 }, { code: 5, press: false, delay: 0 }]
  const m = { repeat: 1, steps }
  assert.equal(p.macroBytes(m), 58)
  const all = new Uint8Array(p.MACRO_SLOTS * p.MACRO_SIZE)
  all.set(mac, 0)
  const next = p.encodeMacros(all, [m, ...p.decodeMacros(all).slice(1)])
  const pk = p.writePackets('macros', 0, all, next)
  assert.equal(pk.length, 2)
  const kept = all.slice()
  pk.forEach(x => kept.set(x.slice(8), x[2] * 56))
  assert.deepEqual(p.decodeMacro(kept.subarray(0, 256)), m)
})

test('options: values this driver doesn’t know are kept unless that field is edited', () => {
  const raw = Uint8Array.from([0x89, 0, 0, 7, 9, 2])
  const o = p.decodeOptions(raw)
  assert.deepEqual([...p.encodeOptions(raw, o).subarray(0, 6)], [...raw])
  assert.deepEqual([...p.encodeOptions(raw, { ...o, os: 1 }).subarray(0, 6)], [0x89, 1, 0, 7, 9, 2])
})
