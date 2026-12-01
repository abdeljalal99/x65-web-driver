// WebHID transport for the Attack Shark X65HE. Protocol: docs/TECHNICAL.md §4.
// Framework-free: no React imports here.

export const VID = 0x3151
export const PID = 0x502d
export const USAGE_PAGE = 0xffff
export const USAGE = 0x02 // vendor collection with the 64-byte feature report (commands)
export const EVENT_USAGE = 0x01 // vendor collection with input report 5 (live key travel)

// The only commands that can ever leave the app. Never add 0x01 (factory reset), 0x1C / 0x1E (calibration),
// 0x7F / 0xF8 / 0xBA (bootloader, firmware upgrade), 0xAC (flash erase), 0x30–0x32 (screen bootloader).
export const READS = new Set([0x80, 0x83, 0x84, 0x89, 0x8a, 0x8b, 0x8f, 0x90, 0xe5, 0xe6])
export const WRITES = new Set([0x03, 0x04, 0x09, 0x0a, 0x0b, 0x10, 0x1b, 0x65])
// Magnetic switch tables (0x65 / 0xE5 byte 1). 254 = calibration stream and 251 = top dead zone are never used.
export const MAG_OPS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 252])

export const REPORT_SIZE = 64

/** A 64-byte feature report: the bytes, zero padding, and the checksum in byte 7 (255 − sum of bytes 0–6). */
export function frame(bytes: ArrayLike<number>): Uint8Array {
  if (bytes.length > REPORT_SIZE) throw new Error('packet too long')
  const p = new Uint8Array(REPORT_SIZE)
  p.set(Array.from(bytes))
  let sum = 0
  for (let i = 0; i < 7; i++) sum += p[i]
  p[7] = 255 - (sum & 0xff)
  return p
}

/** Throws unless the packet is on the allowlist. */
export function check(p: ArrayLike<number>, write: boolean) {
  const cmd = p[0]
  if (!(write ? WRITES : READS).has(cmd)) throw new Error(`refusing ${write ? 'write' : 'read'} 0x${cmd.toString(16)}`)
  if ((cmd === 0x65 || cmd === 0xe5) && !MAG_OPS.has(p[1])) throw new Error(`refusing magnetic table ${p[1]}`)
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type FeatureDevice = Pick<HIDDevice, 'sendFeatureReport' | 'receiveFeatureReport'>

export class Transport {
  readonly device: HIDDevice
  readonly events: HIDDevice | null // the interface that sends live key travel, if it was granted
  private readonly io: FeatureDevice
  private queue: Promise<unknown> = Promise.resolve()
  private readonly readGapMs: number
  private readonly writeGapMs: number
  private readonly retries: number

  // Read gap: 2 ms between sending a read and fetching its answer (3.5 ms per read on the test keyboard; answers stay
  // consistent even with no gap). Write gap: 10 ms after each write packet, as the official driver.
  constructor(device: HIDDevice, events: HIDDevice | null = null, readGapMs = 2, writeGapMs = 10, retries = 3) {
    this.device = device
    this.events = events
    this.io = device
    this.readGapMs = readGapMs
    this.writeGapMs = writeGapMs
    this.retries = retries
  }

  /** Sends a read command and returns the keyboard's 64-byte answer. */
  query(bytes: ArrayLike<number>): Promise<Uint8Array> {
    return this.read([bytes])
  }

  /** Reads several packets in a row, as one job (nothing else is sent in between), and joins the answers. */
  read(packets: ArrayLike<number>[]): Promise<Uint8Array> {
    try { packets.forEach(p => check(p, false)) } catch (e) { return Promise.reject(e) }
    return this.run(async () => {
      const out = new Uint8Array(packets.length * REPORT_SIZE)
      for (let i = 0; i < packets.length; i++) out.set(await this.ask(packets[i]), i * REPORT_SIZE)
      return out
    })
  }

  private async ask(bytes: ArrayLike<number>) {
    const p = frame(bytes)
    let last: unknown
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        await this.io.sendFeatureReport(0, p as Uint8Array<ArrayBuffer>)
        await sleep(this.readGapMs)
        const r = await this.io.receiveFeatureReport(0)
        const d = new Uint8Array(r.buffer, r.byteOffset, r.byteLength)
        if (d.length < REPORT_SIZE) throw new Error(`short answer (${d.length} bytes)`) // never pad: zeros would be written back
        return d.length > REPORT_SIZE ? d.slice(d.length - REPORT_SIZE) : d.slice() // some stacks prepend the report id
      } catch (e) {
        last = e
        await sleep(50)
      }
    }
    throw new Error(`no answer to 0x${bytes[0].toString(16)}: ${last instanceof Error ? last.message : last}`)
  }

  /** Sends write packets in order (the keyboard doesn't acknowledge them; callers verify by reading back). */
  send(packets: ArrayLike<number>[]): Promise<void> {
    try { packets.forEach(p => check(p, true)) } catch (e) { return Promise.reject(e) }
    return this.run(async () => {
      for (const p of packets) {
        await this.io.sendFeatureReport(0, frame(p) as Uint8Array<ArrayBuffer>)
        await sleep(this.writeGapMs)
      }
    })
  }

  // One command at a time: the answer to a read is fetched with a separate request, so two transfers must never mix.
  private run<T>(job: () => Promise<T>): Promise<T> {
    const p = this.queue.then(job)
    this.queue = p.catch(() => {})
    return p
  }
}

const hasUsage = (d: HIDDevice, usage: number) => d.collections.some(c => c.usagePage === USAGE_PAGE && c.usage === usage)
const isX65 = (d: HIDDevice) => d.vendorId === VID && d.productId === PID

async function open(devices: HIDDevice[]) {
  const cmd = devices.find(d => isX65(d) && hasUsage(d, USAGE))
  if (!cmd) return null
  const ev = devices.find(d => isX65(d) && hasUsage(d, EVENT_USAGE)) ?? null
  if (!cmd.opened) await cmd.open()
  if (ev && !ev.opened) await ev.open().catch(() => {}) // live travel is optional
  return new Transport(cmd, ev)
}

/** Shows the browser's device picker. Returns null if the user cancels. */
export async function requestKeyboard() {
  const devices = await navigator.hid.requestDevice({
    filters: [{ vendorId: VID, productId: PID, usagePage: USAGE_PAGE, usage: USAGE }, { vendorId: VID, productId: PID, usagePage: USAGE_PAGE, usage: EVENT_USAGE }],
  })
  if (!devices.length) return null
  return open([...devices, ...(await navigator.hid.getDevices())])
}

/** Reopens a keyboard the user already granted, without a picker (e.g. after a page reload). */
export async function grantedKeyboard() {
  return open(await navigator.hid.getDevices())
}

/** Calls `cb` when this keyboard is unplugged. Returns an unsubscribe function. */
export function onDisconnect(t: Transport, cb: () => void) {
  const h = (e: HIDConnectionEvent) => { if (e.device === t.device) cb() }
  navigator.hid.addEventListener('disconnect', h)
  return () => navigator.hid.removeEventListener('disconnect', h)
}

/** Live key travel (official "simulation test"): while on, the keyboard sends input report 5 starting `1B lo hi` with the
 *  travel of the key being pressed, in 0.01 mm. Returns a function that stops listening and turns it off. */
export async function watchTravel(t: Transport, cb: (travel: number) => void) {
  if (!t.events) throw new Error('The keyboard’s event interface wasn’t granted. Disconnect and connect again.')
  const ev = t.events
  const h = (e: HIDInputReportEvent) => {
    const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength)
    if (e.reportId === 5 && d[0] === 0x1b) cb(d[1] | (d[2] << 8))
  }
  ev.addEventListener('inputreport', h)
  await t.send([[0x1b, 1]])
  return async () => {
    ev.removeEventListener('inputreport', h)
    await t.send([[0x1b, 0]])
  }
}
