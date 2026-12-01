// Typed decode/encode for the X65HE's data. Protocol: docs/TECHNICAL.md.
// The keyboard has no single memory map: each table ("region" here) is read with its own paged command and written
// with another. This file is pure (no IO): it says which packets read a region, which packets write a change, and how
// to turn the bytes into values and back. Encoders are read-modify-write: they patch known fields into a copy of the
// bytes that were read, so bytes we don't understand go back unchanged.

import { DEFAULT_FN_MAC, DEFAULT_FN_WIN, DEFAULT_KEYMAP } from './keys.ts'

// ---- Commands -------------------------------------------------------------------------------------------------

export const CMD = {
  setReportRate: 0x03, setProfile: 0x04, setOptions: 0x09, setKeymap: 0x0a, setMacro: 0x0b, setFn: 0x10,
  setTravelReport: 0x1b, setMagnet: 0x65,
  getRfVersion: 0x80, getReportRate: 0x83, getProfile: 0x84, getOptions: 0x89, getKeymap: 0x8a, getMacro: 0x8b,
  getInfo: 0x8f, getFn: 0x90, getMagnet: 0xe5, getFeatures: 0xe6,
} as const

/** Magnetic switch tables (sub-command of 0x65 / 0xE5). 254 is the calibration data stream and 251 the top dead zone,
 *  which this firmware doesn't have: never sent. */
export const MAG_OP = {
  actuation: 0, release: 1, rtPress: 2, rtRelease: 3, dksTravel: 4, mtTime: 5, deadZone: 6, mode: 7,
  dksActionsWrite: 8, snap: 9, dksActions: 10, switchType: 252,
} as const

export type Packet = number[] // up to 64 bytes; the transport pads it and puts the checksum in byte 7

// ---- Regions --------------------------------------------------------------------------------------------------

export type MagRegion = 'mode' | 'actuation' | 'release' | 'rtPress' | 'rtRelease' | 'dksTravel' | 'mtTime' | 'deadZone' | 'snap' | 'dksActions' | 'switchType'
export type ProfileRegion = 'km0' | 'km1' | 'km2' | 'km3' | MagRegion
export type GlobalRegion = 'info' | 'reportRate' | 'options' | 'fnWin' | 'fnMac' | 'macros'
export type RegionName = GlobalRegion | ProfileRegion

interface Spec {
  size: number
  profile?: true // belongs to the active profile (read and written there)
  chunk?: number // writes/verifies in units of this many bytes (macros: one 256-byte slot)
  reads: (profile: number) => Packet[] // each reply is 64 bytes; the region is the replies concatenated
}

const pages = (n: number, make: (p: number) => Packet) => Array.from({ length: n }, (_, p) => make(p))
const mag = (op: number, n: number): Spec => ({ size: 64 * n, profile: true, reads: () => pages(n, p => [CMD.getMagnet, op, 1, p]) })
const layer = (son: number): Spec => ({ size: 512, profile: true, reads: prof => pages(8, p => [CMD.getKeymap, prof, 255, p, son]) })

export const MACRO_SLOTS = 50 // the official driver's maxMacro
export const MACRO_SIZE = 256

export const REGIONS: Record<RegionName, Spec> = {
  info: { size: 128, reads: () => [[CMD.getInfo], [CMD.getFeatures]] },
  reportRate: { size: 64, reads: () => [[CMD.getReportRate]] },
  options: { size: 64, reads: () => [[CMD.getOptions]] },
  fnWin: { size: 512, reads: () => pages(8, p => [CMD.getFn, 0, 0, 255, p]) },
  fnMac: { size: 512, reads: () => pages(8, p => [CMD.getFn, 1, 0, 255, p]) },
  macros: { size: MACRO_SLOTS * MACRO_SIZE, chunk: MACRO_SIZE, reads: () => Array.from({ length: MACRO_SLOTS }, (_, m) => pages(4, p => [CMD.getMacro, m, p])).flat() },
  km0: layer(0), km1: layer(1), km2: layer(2), km3: layer(3),
  mode: mag(MAG_OP.mode, 2),
  actuation: mag(MAG_OP.actuation, 4),
  release: mag(MAG_OP.release, 4),
  rtPress: mag(MAG_OP.rtPress, 4),
  rtRelease: mag(MAG_OP.rtRelease, 4),
  dksTravel: mag(MAG_OP.dksTravel, 4),
  mtTime: mag(MAG_OP.mtTime, 2),
  deadZone: mag(MAG_OP.deadZone, 4),
  snap: mag(MAG_OP.snap, 2),
  dksActions: mag(MAG_OP.dksActions, 8),
  switchType: mag(MAG_OP.switchType, 2),
}
export const REGION_NAMES = Object.keys(REGIONS) as RegionName[]
export type WritableRegion = Exclude<RegionName, 'info'>
export const isProfileRegion = (n: RegionName): n is ProfileRegion => !!REGIONS[n].profile

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i])
const chunks = (d: number[] | Uint8Array, size: number) => Array.from({ length: Math.ceil(d.length / size) }, (_, i) => Array.from(d.slice(i * size, i * size + size)))

/**
 * Packets that turn `before` into `after` on the keyboard. Unchanged data isn't sent where the protocol allows it:
 * Fn layers and DKS actions are written per key, macros per slot; the other tables are written whole.
 */
export function writePackets(name: WritableRegion, profile: number, before: Uint8Array, after: Uint8Array): Packet[] {
  if (same(before, after)) return []
  const changedEntries = (width: number, count: number) =>
    Array.from({ length: count }, (_, k) => k).filter(k => !same(before.subarray(width * k, width * k + width), after.subarray(width * k, width * k + width)))
  switch (name) {
    case 'reportRate': return [[CMD.setReportRate, 0, after[2]]]
    case 'options': return [[CMD.setOptions, ...after.subarray(1, 6)]]
    case 'fnWin':
    case 'fnMac': {
      const sys = name === 'fnWin' ? 0 : 1
      return changedEntries(4, 128).map(k => [CMD.setFn, sys, 0, k, 0, 0, 0, 0, ...after.subarray(4 * k, 4 * k + 4)])
    }
    case 'km0': case 'km1': case 'km2': case 'km3': {
      const son = Number(name[2])
      const parts = chunks(after, 56)
      return parts.map((d, p) => [CMD.setKeymap, profile, 255, p, d.length, p === parts.length - 1 ? 1 : 0, son, 0, ...d])
    }
    case 'macros': {
      return changedEntries(MACRO_SIZE, MACRO_SLOTS).flatMap(slot => {
        const m = after.subarray(slot * MACRO_SIZE, (slot + 1) * MACRO_SIZE)
        // Only the pages holding the macro and its 4-byte end mark (the official driver does the same); at most 4, so a
        // write can never run past the 256-byte slot into the next macro. The length comes from the decoded macro, not
        // from trailing zeros: the last step's own zero bytes would otherwise cut the end mark short.
        const dm = decodeMacro(m)
        const n = Math.min(4, Math.max(1, Math.ceil((dm && dm !== 'raw' ? macroBytes(dm) : 4) / 56)))
        return chunks(m.subarray(0, n * 56), 56).map((d, p) => [CMD.setMacro, slot, p, 56, p === n - 1 ? 1 : 0, 0, 0, 0, ...d])
      })
    }
    case 'snap': {
      // Hardware (firmware 3.09): whole-table writes of the Snap Key table are ignored; written per key, as the
      // official driver does: `65 09 00 key last 00 00 ck partner`.
      return changedEntries(1, 128).map((k, i, all) => [CMD.setMagnet, MAG_OP.snap, 0, k, i === all.length - 1 ? 1 : 0, 0, 0, 0, after[k]])
    }
    case 'dksActions': {
      // Read as 4 tables of 128 (one per bound key); written per key as its 4 bytes (op 8).
      const keys = Array.from({ length: 128 }, (_, k) => k).filter(k => [0, 1, 2, 3].some(r => before[128 * r + k] !== after[128 * r + k]))
      return keys.map((k, i) => [CMD.setMagnet, MAG_OP.dksActionsWrite, 0, k, i === keys.length - 1 ? 1 : 0, 0, 0, 0,
        after[k], after[128 + k], after[256 + k], after[384 + k]])
    }
    default: {
      const op = MAG_OP[name]
      const parts = chunks(after, 56)
      return parts.map((d, p) => [CMD.setMagnet, op, 1, p, p === parts.length - 1 ? 1 : 0, 0, 0, 0, ...d])
    }
  }
}

/**
 * Several magnetic tables as one batch, the way the official driver sends them (setMultiMagnetismInfo): the "last"
 * flag (byte 4) only on the final packet. Hardware: with the flag on every table, the keyboard kept the first table and
 * dropped the next one (presumably still saving the first to flash).
 */
export function batchMagnet(groups: Packet[][]): Packet[] {
  const all = groups.flat().map(p => p.slice())
  all.forEach((p, i) => { if (p[0] === CMD.setMagnet) p[4] = i === all.length - 1 ? 1 : 0 })
  return all
}

/** Whether two copies of a region hold the same settings. Macros compare by content: bytes after a macro's end mark are
 *  leftovers the keyboard ignores (writes only cover the macro itself). */
export function sameRegion(name: RegionName, a: Uint8Array, b: Uint8Array) {
  if (name !== 'macros') return same(a, b)
  return Array.from({ length: MACRO_SLOTS }, (_, i) => i).every(i =>
    JSON.stringify(decodeMacro(a.subarray(i * MACRO_SIZE, (i + 1) * MACRO_SIZE))) === JSON.stringify(decodeMacro(b.subarray(i * MACRO_SIZE, (i + 1) * MACRO_SIZE))))
}

// ---- Device info (0x8F + 0xE6) ----------------------------------------------------------------------------------

export const X65HE_ID = 2268

export interface Info {
  id: number // the official driver's device id
  version: number // raw firmware version, e.g. 0x0309
  firmware: string // e.g. "3.09"
  known: boolean // an X65HE
  stepsPerMm: number // travel units per mm (100 = 0.01 mm)
}

export function decodeInfo(d: Uint8Array): Info {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const id = v.getUint32(1, true)
  const version = (d[8] << 8) | d[7]
  const features = d.subarray(64)
  // Travel precision (official getPrecisionEnum / getLegacy磁轴行程步进倍数): from the feature list when the firmware has
  // one (0xE6 byte 1 = 0xAA), else from the version. The X65HE (3.09) has none: 100 steps per mm.
  const stepsPerMm = features[1] === 0xaa ? ([100, 200, 1000][features[2]] ?? 0)
    : version < 768 ? 10 : version < 1280 ? 100 : 200
  return {
    id, version,
    firmware: `${(version >> 8).toString(16)}.${(version & 0xff).toString(16).padStart(2, '0')}`,
    known: id === X65HE_ID,
    stepsPerMm,
  }
}

// ---- Report rate (0x83 / 0x03) and options (0x89 / 0x09) -----------------------------------------------------------

export const POLLING_RATES = [8000, 4000, 2000, 1000, 500, 250, 125] // code = index
export const decodeReportRate = (d: Uint8Array) => POLLING_RATES[d[2]] ?? 0
export function encodeReportRate(raw: Uint8Array, hz: number) {
  const code = POLLING_RATES.indexOf(hz)
  if (code < 0) throw new Error(`unsupported polling rate ${hz}`)
  const d = raw.slice()
  d[2] = code
  return d
}

export interface Options {
  os: number // 0 Windows, 1 Mac (2 iOS, 3 Android on other models): picks the Fn layer
  fnLayer: number // Fn layer slot; the X65HE has one per OS
  antiMistouch: boolean // "anti-accidental trigger mode"
  rtStab: number // RT stabilisation, % (0–125 in steps of 25)
  wasdSwap: boolean // WASD ↔ arrow keys
}
export const RT_STAB = [0, 25, 50, 75, 100, 125]

export function decodeOptions(d: Uint8Array): Options {
  return { os: d[1], fnLayer: d[2], antiMistouch: !!d[3], rtStab: d[4] > 5 ? 0 : d[4] * 25, wasdSwap: d[5] === 1 }
}

/** Patches only the fields that differ from what `raw` decodes to, so values this driver doesn't know are kept. */
export function encodeOptions(raw: Uint8Array, o: Options) {
  const d = raw.slice()
  const was = decodeOptions(raw)
  if (o.os !== was.os) d[1] = o.os
  if (o.fnLayer !== was.fnLayer) d[2] = o.fnLayer
  if (o.antiMistouch !== was.antiMistouch) d[3] = +o.antiMistouch
  if (o.rtStab !== was.rtStab) d[4] = Math.round(o.rtStab / 25)
  if (o.wasdSwap !== was.wasdSwap) d[5] = +o.wasdSwap
  return d
}

// ---- Key entries: key map layers (0x8A / 0x0A) and Fn layers (0x90 / 0x10), 128 × 4 bytes -----------------------

export type KeyAction =
  | { type: 'default' } // the key's factory entry (DEFAULT_KEYMAP / DEFAULT_FN_*)
  | { type: 'disabled' } // 00 00 00 00
  | { type: 'keys'; codes: [number, number, number] } // [0, a, b, c]: up to three usages pressed together
  | { type: 'mouse'; code: number; value: number } // [1, 0, code, value]: 240–244 buttons, 245 wheel (1 up, 255 down)
  | { type: 'system'; code: number } // [2, code, 0, 0]: 129 power, 130 sleep, 131 wake
  | { type: 'consumer'; usage: number } // [3, 0, lo, hi]
  | { type: 'macro'; index: number; mode: number } // [9, mode, slot, 0]; mode 0 repeat count, 1 toggle, 2 while held
  | { type: 'function'; bytes: number[] } // keyboard functions (types 4, 5, 8, 10, 13), named in describe.ts
  | { type: 'raw'; bytes: number[] } // anything else, kept byte-exact

export type Layer = 'base' | 'fnWin' | 'fnMac'
const DEFAULTS: Record<Layer, Uint8Array> = { base: DEFAULT_KEYMAP, fnWin: DEFAULT_FN_WIN, fnMac: DEFAULT_FN_MAC }
export const defaultEntry = (layer: Layer, k: number) => Array.from(DEFAULTS[layer].subarray(4 * k, 4 * k + 4))

const FUNCTION_TYPES = new Set([4, 5, 8, 10, 13])

export function encodeAction(a: KeyAction, layer: Layer, k: number): number[] {
  switch (a.type) {
    case 'default': return defaultEntry(layer, k)
    case 'disabled': return [0, 0, 0, 0]
    case 'keys': return [0, ...a.codes]
    case 'mouse': return [1, 0, a.code, a.value]
    case 'system': return [2, a.code, 0, 0]
    case 'consumer': return [3, 0, a.usage & 0xff, a.usage >> 8]
    case 'macro': return [9, a.mode, a.index, 0]
    case 'function':
    case 'raw': return a.bytes
  }
}

function parseAction([t, a, b, c]: number[]): KeyAction {
  if (t === 0 && a === 0 && b === 0 && c === 0) return { type: 'disabled' }
  switch (t) {
    case 0: return b === 1 || b === 3 ? { type: 'raw', bytes: [t, a, b, c] } : { type: 'keys', codes: [a, b, c] } // 1/3: error codes
    case 1: return { type: 'mouse', code: b, value: c }
    case 2: return { type: 'system', code: a }
    case 3: return { type: 'consumer', usage: b | (c << 8) }
    case 9: return { type: 'macro', mode: a, index: b }
    default: return FUNCTION_TYPES.has(t) ? { type: 'function', bytes: [t, a, b, c] } : { type: 'raw', bytes: [t, a, b, c] }
  }
}

/** Decodes one entry. Factory entries come back as 'default'; anything that wouldn't re-encode identically as 'raw'. */
export function decodeAction(bytes: ArrayLike<number>, layer: Layer, k: number): KeyAction {
  const b = Array.from(bytes)
  if (same(b, defaultEntry(layer, k))) return { type: 'default' }
  const a = parseAction(b)
  return same(encodeAction(a, layer, k), b) ? a : { type: 'raw', bytes: b }
}

export const decodeLayer = (d: Uint8Array, layer: Layer) => Array.from({ length: 128 }, (_, k) => decodeAction(d.subarray(4 * k, 4 * k + 4), layer, k))

export function encodeLayer(raw: Uint8Array, actions: KeyAction[], layer: Layer) {
  const d = raw.slice()
  actions.forEach((a, k) => d.set(encodeAction(a, layer, k), 4 * k))
  return d
}

/** A remapped key as the official driver writes it: `[0, usage, 0, 0]` (factory entries use `[0, 0, usage, 0]`;
 *  seen in a key map the official driver wrote on the test keyboard). */
export const plainKey = (usage: number): KeyAction => ({ type: 'keys', codes: [usage, 0, 0] })

/** Several keys pressed together (a shortcut), in the order given, as the official driver writes them: modifiers
 *  first, the key last (`[0, LCtrl, C, 0]`). At most three usages. */
export function shortcut(mods: number[], usage: number): KeyAction {
  const all = [...mods.slice(0, 2), usage, 0, 0]
  return { type: 'keys', codes: all.slice(0, 3) as [number, number, number] }
}

/** The usages a 'keys' entry presses, in order (zeros dropped). */
export const keyCodes = (a: Extract<KeyAction, { type: 'keys' }>) => a.codes.filter(Boolean)

// ---- Magnetic switch settings, per key (0xE5 / 0x65) -----------------------------------------------------------

/** Advanced function of a key (low 7 bits of its mode byte). Bit 7 of the mode byte is rapid trigger. */
export const ADV = { normal: 0, dks: 2, mt: 3, tglHold: 4, tglFire: 5, snap: 7 } as const
export type AdvKind = keyof typeof ADV

export interface KeyMagnet {
  mode: number // raw mode byte: low 7 bits = advanced function (ADV), bit 7 = rapid trigger
  actuation: number // press point, 0.01 mm
  release: number // release point, 0.01 mm (the official driver sets it equal to the press point unless "separate")
  rtPress: number // RT: travel down to press again, 0.01 mm
  rtRelease: number // RT: travel up to release, 0.01 mm
  deadZone: number // bottom dead zone, 0.01 mm
  dksTravel: number // DKS first/last point, 0.01 mm
  mtTime: number // Tap/Hold time, 10 ms units
  snap: number // Snap Key partner (key index)
  dks: [number, number, number, number] // DKS actions of bound keys 1–4: 2 bits per stage (stage 0 in bits 0–1)
  switchType: number // switch model id (SWITCHES)
}

export const rtOn = (m: KeyMagnet) => !!(m.mode & 0x80)
export const advKind = (m: KeyMagnet): AdvKind | null => (Object.keys(ADV) as AdvKind[]).find(k => ADV[k] === (m.mode & 0x7f)) ?? null
export const withRt = (m: KeyMagnet, on: boolean): KeyMagnet => ({ ...m, mode: (m.mode & 0x7f) | (on ? 0x80 : 0) })
export const withAdv = (m: KeyMagnet, k: AdvKind): KeyMagnet => ({ ...m, mode: (m.mode & 0x80) | ADV[k] })

export type MagnetRegions = Pick<Record<RegionName, Uint8Array>, MagRegion>
export const MAGNET_REGIONS: MagRegion[] = ['mode', 'actuation', 'release', 'rtPress', 'rtRelease', 'dksTravel', 'mtTime', 'deadZone', 'snap', 'dksActions', 'switchType']

const u16 = (d: Uint8Array, k: number) => d[2 * k] | (d[2 * k + 1] << 8)
const set16 = (d: Uint8Array, k: number, v: number) => { d[2 * k] = v & 0xff; d[2 * k + 1] = (v >> 8) & 0xff }

export function decodeMagnet(r: MagnetRegions): KeyMagnet[] {
  return Array.from({ length: 128 }, (_, k) => ({
    mode: r.mode[k], actuation: u16(r.actuation, k), release: u16(r.release, k), rtPress: u16(r.rtPress, k),
    rtRelease: u16(r.rtRelease, k), deadZone: u16(r.deadZone, k), dksTravel: u16(r.dksTravel, k), mtTime: r.mtTime[k],
    snap: r.snap[k], dks: [r.dksActions[k], r.dksActions[128 + k], r.dksActions[256 + k], r.dksActions[384 + k]],
    switchType: r.switchType[k],
  }))
}

/** One magnetic table with the keys' values patched into a copy of `raw` (bytes past the 128 keys are kept). */
export function encodeMagnetRegion(name: MagRegion, raw: Uint8Array, keys: KeyMagnet[]): Uint8Array {
  const d = raw.slice()
  keys.forEach((m, k) => {
    switch (name) {
      case 'mode': d[k] = m.mode; break
      case 'mtTime': d[k] = m.mtTime; break
      case 'snap': d[k] = m.snap; break
      case 'switchType': d[k] = m.switchType; break
      case 'dksActions': m.dks.forEach((v, r) => { d[128 * r + k] = v }); break
      default: set16(d, k, m[name])
    }
  })
  return d
}

export const encodeMagnet = (raw: MagnetRegions, keys: KeyMagnet[]): MagnetRegions =>
  Object.fromEntries(MAGNET_REGIONS.map(n => [n, encodeMagnetRegion(n, raw[n], keys)])) as MagnetRegions

/** The mode table with every key whose advanced function differs between `now` and `want` set to a normal key (its
 *  rapid trigger bit kept): written first, so no key runs an advanced function while its data is half written. */
export const modeOff = (now: Uint8Array, want: Uint8Array) => now.map((m, k) => ((m & 0x7f) === (want[k] & 0x7f) ? m : m & 0x80))

// Limits in 0.01 mm (official driver for the X65HE: travel 0.10–3.30, RT 0.01–2.00, dead zone 0–1.00; DKS point
// 0.50–2.50; Tap/Hold 10–1000 ms). Defaults = what an untouched key reads (2.00 / 2.80, RT 0.20, dead zone 0.30).
export const TRAVEL = {
  actuation: { min: 10, max: 330 }, rt: { min: 1, max: 200 }, deadZone: { min: 0, max: 100 }, dks: { min: 50, max: 250 },
  rtWarn: 4, defaultActuation: 200, defaultRelease: 280, defaultRt: 20, defaultDeadZone: 30, defaultDks: 70, bottom: 330,
}
export const MT_TIME = { min: 10, max: 1000, default: 200 } // ms; stored in 10 ms units

/** Factory travel for a key: 2.00 mm press / 2.80 release, RT off (sensitivity 0.20 kept for when it's turned on),
 *  dead zone 0.30. The advanced function, its data and the switch type are kept. */
export const resetTravel = (m: KeyMagnet): KeyMagnet => withRt({
  ...m, actuation: TRAVEL.defaultActuation, release: TRAVEL.defaultRelease, rtPress: TRAVEL.defaultRt,
  rtRelease: TRAVEL.defaultRt, deadZone: TRAVEL.defaultDeadZone,
}, false)

/** Clamps a value into a limit range; NaN falls back to the minimum. */
export const clamp = (v: number, { min, max }: { min: number; max: number }) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min

// ---- DKS actions -------------------------------------------------------------------------------------------------
// Per bound key, one byte: 2 bits per stage (0 press past the point, 1 bottom, 2 lift from bottom, 3 release past the
// point). Cell values as the official editor (DksTriggerMode) writes them: 0 nothing, 1 tap, 2 held until the next
// stage, 3 held and continuing (a hold from stage a released at stage b is 3 … 3, 2 on stages a … b−1).

export type DksCell = 0 | 1 | 2 | 3
export const dksCells = (byte: number): DksCell[] => [0, 1, 2, 3].map(s => ((byte >> (2 * s)) & 3) as DksCell)
export const dksByte = (cells: DksCell[]) => cells.reduce<number>((b, v, s) => b | (v << (2 * s)), 0)

/** Hold from stage `from`, released at stage `to` (from < to ≤ 3). Cells it covers are replaced. */
export function dksHold(cells: DksCell[], from: number, to: number): DksCell[] {
  const c = cells.slice()
  for (let s = from; s < to; s++) c[s] = s === to - 1 ? 2 : 3
  return c
}

/** The stages a hold covers: from its first cell to the cell that ends it (value 2), or null if `stage` isn't held. */
export function dksHoldAt(cells: DksCell[], stage: number): [number, number] | null {
  if (cells[stage] < 2) return null
  let a = stage, b = stage
  while (a > 0 && cells[a - 1] === 3) a--
  while (b < 3 && cells[b] === 3) b++
  return [a, b]
}

/** Click on a cell: removes the hold it belongs to, or toggles a tap there. */
export function dksToggle(cells: DksCell[], stage: number): DksCell[] {
  const hold = dksHoldAt(cells, stage)
  const c = cells.slice()
  if (hold) for (let s = hold[0]; s <= hold[1]; s++) c[s] = 0
  else c[stage] = c[stage] ? 0 : 1
  return c
}

/** A new DKS key: the bound key held from the first press to the final release, like a plain key. */
export const DKS_NEW: DksCell[] = [3, 3, 2, 0]

// ---- Macros (0x8B / 0x0B): 50 slots × 256 bytes --------------------------------------------------------------------
// LE16 repeat count, then steps. Key / mouse button step: [code, 0x80 if press | wait] when the wait is 1–127 ms, else
// [code, 0x80 if press, wait lo, wait hi]. Codes 4–239 = keyboard usage, 240–244 = mouse left/right/middle/back/
// forward. 249 = mouse move (not created by this driver). Four zero bytes end the macro.

export interface MacroStep { code: number; press: boolean; delay: number } // delay = wait after this step, ms
export interface Macro { repeat: number; steps: MacroStep[] }

export const MOUSE_CODES: Record<number, string> = { 240: 'Left click', 241: 'Right click', 242: 'Middle click', 243: 'Back', 244: 'Forward' }

/** One slot; null when unused (empty or erased flash). Unsupported steps (mouse moves) make it read-only: 'raw'. */
export function decodeMacro(d: Uint8Array): Macro | 'raw' | null {
  const ended = (i: number) => i + 4 > d.length || (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 0 && d[i + 3] === 0)
  if (ended(2) || (d[2] === 0xff && d[3] === 0xff)) return null
  const steps: MacroStep[] = []
  let i = 2
  while (!ended(i)) {
    const [code, b] = [d[i], d[i + 1]]
    if (code < 4 || code > 244) return 'raw'
    const press = b >= 0x80
    if (b & 0x7f) { steps.push({ code, press, delay: b & 0x7f }); i += 2 }
    else { steps.push({ code, press, delay: d[i + 2] | (d[i + 3] << 8) }); i += 4 }
  }
  return { repeat: d[0] | (d[1] << 8), steps }
}

export function encodeMacro(m: Macro | null): Uint8Array {
  const d = new Uint8Array(MACRO_SIZE)
  if (!m || !m.steps.length) return d
  const out = [m.repeat & 0xff, m.repeat >> 8]
  for (const s of m.steps) {
    const dir = s.press ? 0x80 : 0
    if (s.delay >= 1 && s.delay <= 127) out.push(s.code, dir | s.delay)
    else out.push(s.code, dir, s.delay & 0xff, (s.delay >> 8) & 0xff)
  }
  if (out.length + 4 > MACRO_BYTES) throw new Error('macro too long')
  d.set(out)
  return d
}

/** Bytes a macro may use, end mark included: 4 write pages of 56 (writes never cover the rest of the slot). */
export const MACRO_BYTES = 4 * 56
export const macroBytes = (m: Macro | null) =>
  !m || !m.steps.length ? 0 : 2 + m.steps.reduce((n, s) => n + (s.delay >= 1 && s.delay <= 127 ? 2 : 4), 0) + 4

export const decodeMacros = (d: Uint8Array) => Array.from({ length: MACRO_SLOTS }, (_, i) => decodeMacro(d.subarray(i * MACRO_SIZE, (i + 1) * MACRO_SIZE)))

/** Writes the macros into a copy of `raw`; slots whose content didn't change keep their bytes (and aren't rewritten). */
export function encodeMacros(raw: Uint8Array, macros: (Macro | 'raw' | null)[]) {
  const d = raw.slice()
  macros.forEach((m, i) => {
    if (m === 'raw') return
    const old = decodeMacro(raw.subarray(i * MACRO_SIZE, (i + 1) * MACRO_SIZE))
    if (JSON.stringify(old) === JSON.stringify(m)) return
    d.set(encodeMacro(m), i * MACRO_SIZE)
  })
  return d
}
