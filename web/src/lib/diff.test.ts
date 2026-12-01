import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fromJson } from './backup.ts'
import { diffRegions } from './diff.ts'

const root = new URL('../../test/', import.meta.url) // test fixture: a real read of the X65HE
const backup = fromJson(readFileSync(new URL(readdirSync(root).find(f => /^x65-backup-.*\.json$/.test(f))!, root), 'utf8'))
const copy = () => Object.fromEntries(Object.entries(backup.regions).map(([k, v]) => [k, v!.slice()]))
const W = 14, A = 9, S = 15, D = 21, CAPS = 3

test('identical regions: nothing to restore', () => {
  assert.deepEqual(diffRegions(backup.regions, copy()), [])
})

test('describes each change in plain words', () => {
  const now = copy()
  now.actuation![2 * W] = 120 // W: actuation 0.10 → 1.20 on the keyboard now
  now.release![2 * W] = 120
  now.mode![W] = 0 // W: rapid trigger off
  now.km0!.set([0, 0, 57, 0], 4 * CAPS) // Caps sends Caps now (backup: Fn)
  now.reportRate![2] = 2 // 2000 Hz now (backup: 4000)

  const d = diffRegions(now, backup.regions)
  assert.deepEqual(d.map(g => g.title), ['Actuation & rapid trigger', 'Key map', 'Settings'])
  assert.deepEqual(d[0].lines, ['W: actuation 1.20 → 0.10 mm, rapid trigger off → 0.01'])
  assert.deepEqual(d[1].lines, ['Caps: original key → Fn'])
  assert.deepEqual(d[2].lines, ['Polling rate 2000 → 4000 Hz'])
})

test('keys with the same change share one line; advanced keys and macros are named', () => {
  const want = copy()
  for (const k of [W, A, S, D]) { want.actuation![2 * k] = 200; want.release![2 * k] = 200 }
  assert.deepEqual(diffRegions(backup.regions, want)[0].lines, ['W, A, S, D: actuation 0.10 → 2.00 mm'])

  const adv = copy()
  adv.mode![A] = 0x83
  adv.macros!.fill(0, 0, 256)
  const d = diffRegions(backup.regions, adv)
  assert.deepEqual(d.map(g => [g.title, g.lines]), [['Advanced keys', ['A: normal key → Tap / Hold']], ['Macros', ['Macro 1: 8 steps → empty']]])
})
