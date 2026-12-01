// Reading, verified writing, backup files and restore. A backup holds the keyboard-wide settings (polling rate,
// options, Fn layers, macros) and one on-board profile (its 4 key map layers and magnetic switch settings): the
// profile that was active when it was made. Restoring writes into the profile that is active now, so backup files
// double as extra profiles.

import {
  ADV, CMD, MAGNET_REGIONS, REGIONS, REGION_NAMES, batchMagnet, decodeInfo, decodeMagnet, isProfileRegion, modeOff, sameRegion, writePackets,
  type MagnetRegions, type RegionName, type WritableRegion,
} from './protocol.ts'
import { clearSnap, keysToPause, pauseKeys, rtOffFirst, type Board } from './board.ts'

export type Regions = Partial<Record<RegionName, Uint8Array>>
export interface Backup { date: string; profile: number; regions: Regions }

/** What the backup / restore code needs from the transport (lib/hid.ts), so tests can use a fake keyboard. */
export interface Io {
  read(packets: ArrayLike<number>[]): Promise<Uint8Array>
  send(packets: ArrayLike<number>[]): Promise<void>
}

export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let settleMs = 100 // pause after a write before reading back (the official driver waits 100 ms after each change)
export const setSettleMs = (ms: number) => { settleMs = ms } // tests
const PATIENCE = 30 // read-backs before giving up (about 3 s): the keyboard can take longer than settleMs to store a table

/** Reads `name` back until it matches `want`, or PATIENCE tries pass. Hardware: mode-table writes sometimes showed the
 *  old values 100 ms after the write but the new ones on a later read, so one read-back is not enough. */
async function readBack(t: Io, name: WritableRegion, profile: number, want: Uint8Array) {
  let now = await readRegion(t, name, profile)
  for (let i = 1; i < PATIENCE && !sameRegion(name, now, want); i++) {
    await sleep(settleMs)
    now = await readRegion(t, name, profile)
  }
  return now
}

/** Logs which bytes the keyboard didn't keep (index: wanted → got, plus what it held before), to debug rejected writes. */
function logMismatch(name: WritableRegion, before: Uint8Array, want: Uint8Array, got: Uint8Array) {
  const diff = Array.from(want.keys()).filter(i => want[i] !== got[i]).map(i => `${i}: ${before[i]} → want ${want[i]}, got ${got[i]}`)
  console.warn(`[x65] ${name} not kept, ${diff.length} byte(s) differ:\n${diff.slice(0, 40).join('\n')}`)
}

export const PROFILES = 3

export async function readProfile(t: Io): Promise<number> {
  const d = await t.read([[CMD.getProfile]])
  if (d[0] !== CMD.getProfile || d[1] >= PROFILES) throw new Error(`the keyboard reported an unknown profile (${d[1]})`)
  return d[1]
}

/** Switches the active on-board profile (what the keyboard uses from now on, and what profile regions refer to). */
export async function setProfile(t: Io, profile: number) {
  if (!(profile >= 0 && profile < PROFILES)) throw new Error(`no profile ${profile + 1}`)
  await t.send([[CMD.setProfile, profile]])
  await sleep(2 * settleMs) // official: 200 ms
}

export const readRegion = (t: Io, name: RegionName, profile: number) => t.read(REGIONS[name].reads(profile))

export async function readAll(t: Io, profile: number, onProgress?: (done: number, total: number) => void): Promise<Regions> {
  const out: Regions = {}
  for (let i = 0; i < REGION_NAMES.length; i++) {
    onProgress?.(i, REGION_NAMES.length)
    out[REGION_NAMES[i]] = await readRegion(t, REGION_NAMES[i], profile)
  }
  return out
}

/**
 * Writes one region safely: refuses if the keyboard no longer holds `before` (another app changed it since we read),
 * then writes only what changed and reads it back to confirm the keyboard kept it. Returns what the keyboard holds now.
 */
export async function writeVerified(t: Io, name: WritableRegion, profile: number, before: Uint8Array, after: Uint8Array) {
  const reg = REGIONS[name]
  if (after.length !== reg.size) throw new Error(`${name} must be ${reg.size} bytes`)
  if (!sameRegion(name, await readRegion(t, name, profile), before))
    throw new Error('The keyboard’s settings changed since they were read, maybe by another app. Click “Read again”, then redo your change.')
  const packets = writePackets(name, profile, before, after)
  if (!packets.length) return before
  await t.send(packets)
  await sleep(settleMs)
  const now = await readBack(t, name, profile, after)
  if (!sameRegion(name, now, after)) {
    logMismatch(name, before, after, now)
    throw new Error(`The keyboard didn’t keep the new values (${name}). Click “Read again” to see what it has now.`)
  }
  return now
}

export interface Change { name: WritableRegion; before: Uint8Array; after: Uint8Array }

/**
 * Like writeVerified, for several magnetic tables at once: checks them all, sends them as one batch (protocol.ts
 * batchMagnet: the official driver's way), waits 500 ms like the official driver, then reads them all back.
 * Returns what the keyboard holds now, per table.
 */
export async function writeVerifiedBatch(t: Io, profile: number, changes: Change[]) {
  const todo = changes.filter(c => !sameRegion(c.name, c.before, c.after))
  for (const c of todo) {
    if (c.after.length !== REGIONS[c.name].size) throw new Error(`${c.name} must be ${REGIONS[c.name].size} bytes`)
    if (!sameRegion(c.name, await readRegion(t, c.name, profile), c.before))
      throw new Error('The keyboard’s settings changed since they were read, maybe by another app. Click “Read again”, then redo your change.')
  }
  const out = new Map<WritableRegion, Uint8Array>()
  if (!todo.length) return out
  await t.send(batchMagnet(todo.map(c => writePackets(c.name, profile, c.before, c.after))))
  await sleep(5 * settleMs)
  const failed: string[] = []
  for (const c of todo) {
    const now = await readBack(t, c.name, profile, c.after)
    out.set(c.name, now)
    if (!sameRegion(c.name, now, c.after)) { logMismatch(c.name, c.before, c.after, now); failed.push(c.name) }
  }
  if (failed.length) throw new PartialWriteError(`The keyboard didn’t keep the new values (${failed.join(', ')}). Click “Read again” to see what it has now.`, out)
  return out
}

/** A batch where some tables were kept and others weren't: `now` holds what the keyboard has for every table of the
 *  batch, so callers can still record the ones that were written. */
export class PartialWriteError extends Error {
  readonly now: Map<WritableRegion, Uint8Array>
  constructor(message: string, now: Map<WritableRegion, Uint8Array>) {
    super(message)
    this.now = now
  }
}

// ---- Backup files ------------------------------------------------------------------------------------------------

const hex = (d: Uint8Array) => Array.from(d, x => x.toString(16).padStart(2, '0')).join(' ')

export function toJson(b: Backup): string {
  const regions = Object.fromEntries(Object.entries(b.regions).map(([k, v]) => [k, hex(v)]))
  const info = b.regions.info && decodeInfo(b.regions.info)
  return JSON.stringify({ format: 'x65-driver-backup', version: 1, date: b.date, firmware: info?.firmware, profile: b.profile + 1, regions }, null, 2)
}

/** Parses a backup file. Throws a readable error for anything that isn't a valid X65HE backup. */
export function fromJson(text: string): Backup {
  let j: unknown
  try { j = JSON.parse(text) } catch { throw new Error('not a JSON file') }
  const src = (j as { regions?: unknown })?.regions
  if (!src || typeof src !== 'object') throw new Error('no "regions" in this file; not an X65HE backup')
  const regions: Regions = {}
  for (const name of REGION_NAMES) {
    const v = (src as Record<string, unknown>)[name]
    if (v === undefined) continue
    const parts = typeof v === 'string' ? v.trim().split(/\s+/) : []
    if (parts.length !== REGIONS[name].size || !parts.every(x => /^[0-9a-f]{2}$/i.test(x)))
      throw new Error(`region "${name}" must be ${REGIONS[name].size} hex bytes`)
    regions[name] = Uint8Array.from(parts, x => parseInt(x, 16))
  }
  if (!Object.keys(regions).length) throw new Error('backup contains no known regions')
  if (!regions.info) throw new Error('backup has no device info, so it can’t be checked to be from an X65HE')
  if (!decodeInfo(regions.info).known) throw new Error('backup is from a different keyboard (not an X65HE)')
  // Values that are written back as they are: refuse anything the keyboard wouldn't have produced.
  const advanced = new Set<number>(Object.values(ADV))
  if (regions.reportRate && regions.reportRate[2] > 6) throw new Error('backup has an unknown polling rate')
  if (regions.options && (regions.options[1] > 3 || regions.options[4] > 5)) throw new Error('backup has unknown option values')
  if (regions.mode?.some(m => !advanced.has(m & 0x7f))) throw new Error('backup has an unknown advanced key function')
  if (regions.mode && regions.snap?.some((p, k) => (regions.mode![k] & 0x7f) === ADV.snap && p >= 128)) throw new Error('backup has a broken Snap Key pair')
  const p = Number((j as { profile?: unknown }).profile)
  return { date: String((j as { date?: unknown }).date ?? ''), profile: p >= 1 && p <= PROFILES ? p - 1 : 0, regions }
}

// ---- Restore -----------------------------------------------------------------------------------------------------

export interface RestoreReport { written: RegionName[]; unchanged: RegionName[] }

/** The profile as a board (lib/board.ts), if every table of it is there. */
export function boardOf(r: Regions): Board | null {
  const { km0, km1, km2, km3 } = r
  if (!km0 || !km1 || !km2 || !km3 || MAGNET_REGIONS.some(n => !r[n])) return null
  return { layers: [km0, km1, km2, km3], magnet: decodeMagnet(r as MagnetRegions) }
}

// Keyboard-wide settings, macros before the layers that play them, then the profile (lib/board.ts order).
export const RESTORE_ORDER: WritableRegion[] = ['options', 'reportRate', 'macros', 'fnWin', 'fnMac',
  'km0', 'km1', 'km2', 'km3', 'actuation', 'release', 'rtPress', 'rtRelease', 'deadZone', 'dksTravel', 'mtTime', 'dksActions', 'switchType', 'mode', 'snap']

/**
 * Writes every region of the backup that differs from the keyboard into the active profile, verifying each one.
 * Advanced keys are switched off first (mode table) and back on last, so no key runs an advanced function with half its
 * data written (same rule as lib/board.ts).
 */
export async function restore(t: Io, b: Backup, profile: number, now: Regions): Promise<RestoreReport> {
  const r: RestoreReport = { written: [], unchanged: [] }
  const cur: Regions = { ...now }
  const sync = async (name: WritableRegion, want: Uint8Array) => {
    const have = cur[name] ?? await readRegion(t, name, profile)
    if (sameRegion(name, have, want)) return false
    cur[name] = await writeVerified(t, name, profile, have, want)
    return true
  }
  const modeChanged = !!b.regions.mode && !!now.mode && !equal(b.regions.mode, now.mode)
  const prev = boardOf(cur), next = boardOf({ ...cur, ...b.regions })
  const pause = prev && next ? keysToPause(prev, next) : new Set<number>()
  // Snap Key partners are only kept for keys in Snap Key mode: clear old pairs first, write new ones after the mode.
  if (b.regions.snap && (cur.snap ?? now.snap)) {
    const have = cur.snap ?? now.snap!
    await sync('snap', clearSnap(have, b.regions.snap))
  }
  if (b.regions.mode && cur.mode) await sync('mode', rtOffFirst(pauseKeys(modeOff(cur.mode, b.regions.mode), pause), b.regions.mode))
  const batched = new Set<WritableRegion>(MAGNET_REGIONS.filter(n => n !== 'mode' && n !== 'snap'))
  for (const name of RESTORE_ORDER) {
    const want = b.regions[name]
    if (!want) continue
    if (batched.has(name)) {
      if (name !== RESTORE_ORDER.find(n => batched.has(n))) continue
      // The magnetic tables (except the mode table) as one batch, like the official driver.
      const changes: Change[] = []
      for (const n of RESTORE_ORDER.filter(x => batched.has(x) && b.regions[x])) {
        const have = cur[n] ?? await readRegion(t, n, profile)
        if (sameRegion(n, have, b.regions[n]!)) r.unchanged.push(n)
        else changes.push({ name: n, before: have, after: b.regions[n]! })
      }
      for (const [n, v] of await writeVerifiedBatch(t, profile, changes)) { cur[n] = v; r.written.push(n) }
      continue
    }
    const wrote = await sync(name, want)
    ;(wrote || (name === 'mode' && modeChanged) ? r.written : r.unchanged).push(name)
  }
  return r
}

// ---- Automatic backup every time the keyboard is read ---------------------------------------------------------------

const AUTO_KEY = 'x65-auto-backups'
const AUTO_KEEP = 5

const sameRegions = (a: Regions, b: Regions) => {
  const keys = Object.keys(a) as RegionName[]
  return keys.length === Object.keys(b).length && keys.every(k => b[k] && equal(a[k]!, b[k]!))
}

/**
 * Saves `regions` as the newest auto backup (keeps the last 5). Skipped when they match the newest one already kept,
 * so reconnecting without changes doesn't push older backups out. Returns false if storage is unavailable.
 */
export function saveAutoBackup(regions: Regions, profile: number, storage: Storage = localStorage, date = new Date().toISOString()): boolean {
  try {
    const kept = listAutoBackups(storage)
    if (kept[0] && kept[0].profile === profile && sameRegions(kept[0].regions, regions)) return true
    const list = [toJson({ date, profile, regions }), ...kept.map(toJson)].slice(0, AUTO_KEEP)
    storage.setItem(AUTO_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

export function listAutoBackups(storage: Storage = localStorage): Backup[] {
  try {
    return (JSON.parse(storage.getItem(AUTO_KEY) ?? '[]') as string[]).map(fromJson)
  } catch {
    return []
  }
}

/** Starts a browser download of the backup. */
export function downloadBackup(b: Backup) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([toJson(b)], { type: 'application/json' }))
  a.download = `x65-backup-profile${b.profile + 1}-${b.date.replace(/[:.]/g, '-')}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export { isProfileRegion }
