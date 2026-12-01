import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from './macros.ts'
import { decodeMacro, encodeMacro, MACRO_BYTES } from './protocol.ts'

test('macro steps: last wait 0, waits clamped, empty = unused slot, repeat at least 1', () => {
  const steps = [m.keyStep(4, true, 0), m.keyStep(4, false, 999999)]
  const n = m.normalize({ repeat: 0, steps })!
  assert.deepEqual(n.steps.map(e => e.delay), [20, 0]) // a 0 wait (moved-up end step) gets the default, last forced to 0
  assert.equal(n.repeat, 1)
  assert.deepEqual(m.normalize({ repeat: 3, steps: [m.keyStep(4, true, 70000), m.keyStep(4, false, 5)] })!.steps.map(e => e.delay), [65535, 0])
  assert.equal(m.normalize({ repeat: 1, steps: [] }), null)
})

test('macro storage: 224 bytes per slot, 2 or 4 bytes per step', () => {
  const short = Array.from({ length: 109 }, (_, i) => m.keyStep(4, i % 2 === 0, 20)) // 2 + 109 × 2 + 4 = 224
  assert.deepEqual(m.usage({ repeat: 1, steps: short }), { used: 224, total: MACRO_BYTES })
  assert.ok(m.fits({ repeat: 1, steps: short }))
  assert.ok(!m.fits({ repeat: 1, steps: [...short, m.keyStep(4, false, 20)] }))
  const big = { repeat: 1, steps: short.map((s, i) => (i === short.length - 1 ? { ...s, delay: 0 } : s)) }
  assert.ok(!m.fits(big)) // a 0 wait takes the 4-byte form
  const ok = { repeat: 1, steps: short.slice(0, 107).concat(m.keyStep(4, false, 0)) } // 2 + 107 × 2 + 4 + 4 = 224
  assert.ok(m.fits(ok))
  assert.deepEqual(decodeMacro(encodeMacro(ok)), ok) // the largest macro that fits really encodes
})

test('keys left pressed', () => {
  assert.deepEqual(m.leftPressed([m.keyStep(225, true, 5), m.keyStep(4, true, 5), m.keyStep(4, false, 0)]), [225])
  assert.equal(m.stepName(m.keyStep(240, true, 0)), 'Left click')
  assert.ok(m.isMouse(m.keyStep(244, true, 0)))
})

test('recording: browser key codes → HID usages', () => {
  assert.deepEqual(['KeyA', 'KeyZ', 'Digit1', 'Digit0', 'F1', 'F12', 'F13', 'Numpad1', 'Numpad0', 'ControlLeft', 'MetaRight', 'Space'].map(m.usageOf),
    [4, 29, 30, 39, 58, 69, 104, 89, 98, 224, 231, 44])
  assert.equal(m.usageOf('MediaPlayPause'), undefined)
})

test('recording: real or fixed waits, held keys released at the end', () => {
  const rec = [{ usage: 224, press: true, time: 0 }, { usage: 6, press: true, time: 80 }, { usage: 6, press: false, time: 80.2 }]
  const steps = m.fromRecording(rec)
  assert.deepEqual(steps.map(e => [e.code, e.press, e.delay]), [[224, true, 80], [6, true, 1], [6, false, 1], [224, false, 0]])
  assert.deepEqual(m.fromRecording(rec, 20).map(e => e.delay), [20, 20, 20, 0])
  assert.deepEqual(m.fromRecording([]), [])
})
