// In-memory X65HE for tests: answers reads and applies writes the way the real keyboard does (docs/TECHNICAL.md),
// with the same command allowlist as the real transport. Not used by the app.

import { check } from './hid.ts'
import type { Io, Regions } from './backup.ts'
import { MACRO_SIZE, MACRO_SLOTS, type RegionName } from './protocol.ts'

const OPS: Record<number, RegionName> = { 0: 'actuation', 1: 'release', 2: 'rtPress', 3: 'rtRelease', 4: 'dksTravel', 5: 'mtTime', 6: 'deadZone', 7: 'mode', 9: 'snap', 10: 'dksActions', 252: 'switchType' }
const MAG = Object.values(OPS)

export class FakeX65 implements Io {
  profile = 0
  sent: number[][] = []
  global: Regions
  profiles: Regions[] // per profile: km0–km3 and the magnetic tables
  deaf = false // accepts writes but keeps the old data

  constructor(regions: Regions, profile = 0) {
    this.global = Object.fromEntries((['info', 'reportRate', 'options', 'fnWin', 'fnMac', 'macros'] as const).map(n => [n, regions[n]!.slice()]))
    const own = Object.fromEntries((['km0', 'km1', 'km2', 'km3', ...MAG] as RegionName[]).map(n => [n, regions[n]!.slice()]))
    this.profiles = [0, 1, 2].map(() => Object.fromEntries(Object.entries(own).map(([k, v]) => [k, v!.slice()])))
    this.profile = profile
  }

  private table(op: number) { return this.profiles[this.profile][OPS[op]]! }

  async read(packets: ArrayLike<number>[]) {
    const out = new Uint8Array(packets.length * 64)
    Array.from(packets).forEach((p, i) => {
      check(p, false)
      const page = (d: Uint8Array, n: number) => d.subarray(n * 64, n * 64 + 64)
      let r: Uint8Array
      switch (p[0]) {
        case 0x8f: r = this.global.info!.subarray(0, 64); break
        case 0xe6: r = this.global.info!.subarray(64); break
        case 0x83: r = this.global.reportRate!; break
        case 0x89: r = this.global.options!; break
        case 0x84: r = Uint8Array.of(0x84, this.profile); break
        case 0x8a: r = page(this.profiles[p[1]][`km${p[4]}` as RegionName]!, p[3]); break
        case 0x90: r = page(p[1] ? this.global.fnMac! : this.global.fnWin!, p[4]); break
        case 0x8b: r = page(this.global.macros!.subarray(p[1] * MACRO_SIZE, (p[1] + 1) * MACRO_SIZE), p[2]); break
        case 0xe5: r = page(this.table(p[1]), p[3]); break
        default: throw new Error(`fake: no read 0x${p[0].toString(16)}`)
      }
      out.set(r, i * 64)
    })
    return out
  }

  async send(packets: ArrayLike<number>[]) {
    for (const pa of packets) {
      const p = Array.from(pa)
      check(p, true)
      this.sent.push(p)
      if (this.deaf) continue
      const data = p.slice(8)
      switch (p[0]) {
        case 0x03: this.global.reportRate![2] = p[2]; break
        case 0x04: this.profile = p[1]; break
        case 0x09: this.global.options!.set(p.slice(1, 6), 1); break
        case 0x0a: this.profiles[p[1]][`km${p[6]}` as RegionName]!.set(data.slice(0, p[4]), p[3] * 56); break
        case 0x10: (p[1] ? this.global.fnMac! : this.global.fnWin!).set(data.slice(0, 4), 4 * p[3]); break
        case 0x0b: {
          if (p[1] >= MACRO_SLOTS || p[2] > 3) throw new Error('fake: macro write out of range')
          this.global.macros!.set(data.slice(0, 56), p[1] * MACRO_SIZE + p[2] * 56)
          break
        }
        case 0x65: {
          if (p[1] === 8) { [0, 1, 2, 3].forEach(r => { this.table(10)[128 * r + p[3]] = data[r] }); break }
          const t = this.table(p[1])
          if (p[1] === 9) {
            // Hardware (firmware 3.09): whole-table Snap Key writes are ignored; per-key ones are kept. Assumed (not
            // verified) that a partner is only kept for a key in Snap Key mode, so the driver's order must allow for it.
            if (p[2] === 0 && (this.table(7)[p[3]] & 0x7f) === 7) t[p[3]] = data[0]
          } else if (p[2] === 1) t.set(data.slice(0, Math.min(56, t.length - p[3] * 56)), p[3] * 56) // whole table, page by page
          else t.set(data.slice(0, t.length === 128 ? 1 : 2), (t.length === 128 ? 1 : 2) * p[3]) // one key
          break
        }
        default: throw new Error(`fake: no write 0x${p[0].toString(16)}`)
      }
    }
  }
}
