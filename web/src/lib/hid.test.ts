import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Transport, check, frame } from './hid.ts'

// Fake X65HE: remembers the last feature report and answers the next receive with `answer(request)`.
class FakeKeyboard {
  sent: Uint8Array[] = []
  failNext = 0 // throw on this many receives
  last: Uint8Array | null = null
  answer = (req: Uint8Array) => Uint8Array.from({ length: 64 }, (_, i) => (i === 0 ? req[0] : req[1] + i))

  async sendFeatureReport(id: number, data: Uint8Array) {
    assert.equal(id, 0)
    this.sent.push(Uint8Array.from(data))
    this.last = Uint8Array.from(data)
  }
  async receiveFeatureReport(id: number) {
    assert.equal(id, 0)
    if (this.failNext > 0) { this.failNext--; throw new Error('device busy') }
    const d = this.answer(this.last!)
    return new DataView(d.buffer)
  }
}

const setup = () => {
  const kb = new FakeKeyboard()
  const t = new Transport(kb as unknown as HIDDevice, null, 0, 0, 3)
  return { kb, t }
}

test('frame: 64 bytes, checksum in byte 7 = 255 − sum of bytes 0–6 (as captured from the official driver)', () => {
  assert.deepEqual([...frame([0x83]).subarray(0, 8)], [0x83, 0, 0, 0, 0, 0, 0, 124]) // reply to 0x83 echoed 124
  assert.deepEqual([...frame([0x8a, 0, 255, 3, 0]).subarray(0, 8)], [0x8a, 0, 255, 3, 0, 0, 0, (255 - ((0x8a + 255 + 3) & 255))])
  assert.equal(frame([1, 2, 3]).length, 64)
  assert.throws(() => frame(new Array(65).fill(0)), /too long/)
})

test('query sends one framed report and returns the 64-byte answer', async () => {
  const { kb, t } = setup()
  const r = await t.query([0x8a, 1, 255, 2, 0])
  assert.equal(kb.sent.length, 1)
  assert.equal(kb.sent[0][7], frame([0x8a, 1, 255, 2, 0])[7])
  assert.equal(r.length, 64)
  assert.equal(r[0], 0x8a)
})

test('read joins the answers of several packets in order', async () => {
  const { t } = setup()
  const r = await t.read([[0xe5, 7, 1, 0], [0xe5, 7, 1, 1]])
  assert.equal(r.length, 128)
  assert.equal(r[1], 8) // req[1] + 1
  assert.equal(r[64], 0xe5)
})

test('retries a failed answer, gives up after 3 retries', async () => {
  const { kb, t } = setup()
  kb.failNext = 3
  assert.equal((await t.query([0x8f])).length, 64)
  assert.equal(kb.sent.length, 4)
  kb.failNext = 4
  await assert.rejects(t.query([0x8f]), /no answer to 0x8f/)
})

test('allowlist refuses anything not explicitly enabled', async () => {
  const { kb, t } = setup()
  // factory reset, calibration, bootloader / upgrade, flash erase, lighting
  for (const cmd of [0x01, 0x1c, 0x1e, 0x7f, 0xf8, 0xba, 0xac, 0x07, 0x08]) await assert.rejects(t.send([[cmd, 0]]), /refusing write/)
  await assert.rejects(t.query([0x0a]), /refusing read/)
  await assert.rejects(t.query([0xe5, 254, 1, 0]), /refusing magnetic table 254/) // calibration stream
  await assert.rejects(t.send([[0x65, 251, 1, 0]]), /refusing magnetic table 251/)
  await assert.rejects(t.send([[0x0a, 0, 255, 0], [0x01]]), /refusing write 0x1/) // one bad packet stops the batch
  assert.equal(kb.sent.length, 0)
  assert.doesNotThrow(() => check([0x65, 252, 0, 5], true))
})

test('concurrent calls are queued, never interleaved', async () => {
  const { kb, t } = setup()
  await Promise.all([t.read([[0x8a, 0, 255, 0, 0], [0x8a, 0, 255, 1, 0]]), t.send([[0x03, 0, 1]]), t.query([0x83])])
  assert.deepEqual(kb.sent.map(p => p[0]), [0x8a, 0x8a, 0x03, 0x83])
})
