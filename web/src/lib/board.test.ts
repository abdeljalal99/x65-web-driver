import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fromJson, readRegion, setSettleMs, writeVerified, writeVerifiedBatch, type Regions } from './backup.ts'
import { FakeX65 } from './fake.ts'
import { clearAdvanced, entry, saveBoard, setKind, setMagnet, snapPartner, tidy, type Board } from './board.ts'
import { ADV, MAGNET_REGIONS, advKind, decodeMagnet, dksCells, rtOn, withAdv, withRt, type MagnetRegions, type ProfileRegion, type WritableRegion } from './protocol.ts'

setSettleMs(0)
const root = new URL('../../test/', import.meta.url)
const fixture = fromJson(readFileSync(new URL(readdirSync(root).find(f => /^x65-backup-.*\.json$/.test(f))!, root), 'utf8'))
const boardOf = (r: Regions): Board => ({ layers: [r.km0!, r.km1!, r.km2!, r.km3!], magnet: decodeMagnet(r as MagnetRegions) })
const A = 9, D = 21, ESC = 1

test('DKS: bound key 1 = the key itself, held from press to release; back to normal empties everything', () => {
  const b = setKind(boardOf(fixture.regions), A, 'dks')
  assert.equal(advKind(b.magnet[A]), 'dks')
  assert.ok(rtOn(b.magnet[A])) // the RT bit is kept
  assert.deepEqual(entry(b, 0, A), [0, 4, 0, 0])
  assert.deepEqual([1, 2, 3].map(l => entry(b, l, A)), [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]])
  assert.deepEqual(dksCells(b.magnet[A].dks[0]), [3, 3, 2, 0])
  assert.equal(b.magnet[A].dksTravel, 70)

  const n = clearAdvanced(b, A)
  assert.equal(advKind(n.magnet[A]), 'normal')
  assert.deepEqual(entry(n, 0, A), [0, 0, 4, 0]) // the factory entry again
  assert.deepEqual(n.magnet[A].dks, [0, 0, 0, 0])
})

test('Tap / Hold: hold Ctrl in layer 0, tap the key in layer 1, 200 ms', () => {
  const b = setKind(boardOf(fixture.regions), ESC, 'mt')
  assert.deepEqual(entry(b, 0, ESC), [0, 224, 0, 0])
  assert.deepEqual(entry(b, 1, ESC), [0, 41, 0, 0])
  assert.equal(b.magnet[ESC].mtTime, 20)
})

test('Snap Key: both keys point at each other; breaking one half clears the other', () => {
  const b = setKind(boardOf(fixture.regions), A, 'snap', D)
  assert.equal(snapPartner(b, A), D)
  assert.equal(snapPartner(b, D), A)
  const n = clearAdvanced(b, D)
  assert.equal(advKind(n.magnet[A]), 'normal')
  assert.equal(advKind(n.magnet[D]), 'normal')
  // A half pair left behind by another edit is tidied away.
  const half = setMagnet(b, D, m => withAdv(m, 'mt'))
  assert.equal(advKind(tidy(half).magnet[A]), 'normal')
  // Pairing a key that already was in a pair releases its old partner.
  const re = setKind(b, A, 'snap', ESC)
  assert.equal(snapPartner(re, A), ESC)
  assert.equal(advKind(re.magnet[D]), 'normal')
})

test('saveBoard: keys leave their old function first and get the new one last; untouched tables are not written', async () => {
  const kb = new FakeX65(fixture.regions)
  const live: Regions = { ...fixture.regions }
  const write = async (name: ProfileRegion, makeAfter: (b: Uint8Array) => Uint8Array) => {
    const before = live[name]!
    live[name] = await writeVerified(kb, name, 0, before, makeAfter(before))
  }
  const batch = async (names: WritableRegion[], makeAfter: (n: WritableRegion, b: Uint8Array) => Uint8Array) => {
    for (const [n, v] of await writeVerifiedBatch(kb, 0, names.map(name => ({ name, before: live[name]!, after: makeAfter(name, live[name]!) })))) live[n] = v
  }
  // Step 1: A becomes DKS.
  await saveBoard(write, batch, setKind(boardOf(live), A, 'dks'))
  const cmds = kb.sent.map(p => (p[0] === 0x65 ? `mag${p[1]}` : 'km'))
  assert.deepEqual([...new Set(cmds)], ['km', 'mag4', 'mag8', 'mag7']) // layers, DKS point, DKS actions, then the mode
  assert.equal(advKind(decodeMagnet(Object.fromEntries(MAGNET_REGIONS.map(n => [n, kb.profiles[0][n]])) as MagnetRegions)[A]), 'dks')

  // Step 2: A becomes Tap/Hold: first a normal key (mode), then the data, then the new mode.
  kb.sent = []
  await saveBoard(write, batch, setKind(boardOf(live), A, 'mt'))
  const seq = kb.sent.map(p => (p[0] === 0x65 ? `mag${p[1]}` : 'km'))
  assert.equal(seq[0], 'mag7')
  assert.equal(seq[seq.length - 1], 'mag7')
  const modes = kb.sent.filter(p => p[0] === 0x65 && p[1] === 7).map(p => p.slice(8))
  assert.equal(modes[0][A] & 0x7f, ADV.normal) // in between: a normal key
  assert.equal((await readRegion(kb, 'mode', 0))[A] & 0x7f, ADV.mt)
})

test('saveBoard pauses advanced keys whose data changes, not only those whose function changes', async () => {
  const kb = new FakeX65(fixture.regions)
  const live: Regions = { ...fixture.regions }
  const write = async (name: ProfileRegion, makeAfter: (b: Uint8Array) => Uint8Array) => {
    const before = live[name]!
    live[name] = await writeVerified(kb, name, 0, before, makeAfter(before))
  }
  const batch = async (names: WritableRegion[], makeAfter: (n: WritableRegion, b: Uint8Array) => Uint8Array) => {
    for (const [n, v] of await writeVerifiedBatch(kb, 0, names.map(name => ({ name, before: live[name]!, after: makeAfter(name, live[name]!) })))) live[n] = v
  }
  await saveBoard(write, batch, setKind(boardOf(live), A, 'snap', D), boardOf(live))
  kb.sent = []
  const prev = boardOf(live)
  await saveBoard(write, batch, setKind(prev, A, 'snap', ESC), prev) // A stays Snap Key, partner changes
  const first = kb.sent.find(p => p[0] === 0x65 && p[1] === 7)!.slice(8)
  assert.equal(first[A] & 0x7f, ADV.normal) // paused first
  assert.equal(first[D] & 0x7f, ADV.normal)
  assert.equal(snapPartner(boardOf(live), A), ESC)
})

test('magnetic tables go out as one batch: the "last" flag only on its final packet (hardware: else the 2nd table was lost)', async () => {
  const kb = new FakeX65(fixture.regions)
  const live: Regions = { ...fixture.regions }
  const write = async (name: ProfileRegion, makeAfter: (b: Uint8Array) => Uint8Array) => {
    const before = live[name]!
    live[name] = await writeVerified(kb, name, 0, before, makeAfter(before))
  }
  const batch = async (names: WritableRegion[], makeAfter: (n: WritableRegion, b: Uint8Array) => Uint8Array) => {
    for (const [n, v] of await writeVerifiedBatch(kb, 0, names.map(name => ({ name, before: live[name]!, after: makeAfter(name, live[name]!) })))) live[n] = v
  }
  const b = boardOf(live)
  await saveBoard(write, batch, { ...b, magnet: b.magnet.map(m => ({ ...m, actuation: 51, release: 51 })) }, b)
  const mag = kb.sent.filter(p => p[0] === 0x65)
  assert.deepEqual([...new Set(mag.map(p => p[1]))], [0, 1])
  assert.deepEqual(mag.map(p => p[4]), [...Array(mag.length - 1).fill(0), 1])
  assert.ok(decodeMagnet(Object.fromEntries(MAGNET_REGIONS.map(n => [n, kb.profiles[0][n]])) as MagnetRegions).every((m, k) => k > 89 || m.release === 51 || m.release === 0))
})

test('turning rapid trigger off happens before the release point is written (firmware ignores it with RT on)', async () => {
  const kb = new FakeX65(fixture.regions)
  const live: Regions = { ...fixture.regions }
  const write = async (name: ProfileRegion, makeAfter: (b: Uint8Array) => Uint8Array) => {
    const before = live[name]!
    live[name] = await writeVerified(kb, name, 0, before, makeAfter(before))
  }
  const batch = async (names: WritableRegion[], makeAfter: (n: WritableRegion, b: Uint8Array) => Uint8Array) => {
    for (const [n, v] of await writeVerifiedBatch(kb, 0, names.map(name => ({ name, before: live[name]!, after: makeAfter(name, live[name]!) })))) live[n] = v
  }
  const b = boardOf(live)
  await saveBoard(write, batch, setMagnet(b, A, m => ({ ...withRt(m, false), release: 150 })), b)
  const seq = kb.sent.map(p => (p[0] === 0x65 ? `mag${p[1]}` : 'km'))
  assert.deepEqual([...new Set(seq)], ['mag7', 'mag1'])
  const first = kb.sent.find(p => p[0] === 0x65 && p[1] === 7)!.slice(8)
  assert.equal(first[A], 0) // RT already off when the release table goes out
})
