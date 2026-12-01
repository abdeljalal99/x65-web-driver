// The active profile as one unit ("board"): its 4 key map layers and every key's magnetic switch settings. The
// Actuation, Key map and Advanced tabs all edit the board; every edit goes through `tidy` and every save through
// `saveBoard`, so no editor can leave half a Snap Key pair or a key running an advanced function without its data.
//
// Layers: layer 0 is the key map. A DKS key's bound keys 1–4 are its entries in layers 0–3; a Tap/Hold key keeps
// "hold" in layer 0 and "tap" in layer 1; a Toggle key keeps its key in layer 0 (official driver, docs/TECHNICAL.md).

import { KEYS } from './keys.ts'
import {
  ADV, DKS_NEW, MAGNET_REGIONS, MT_TIME, TRAVEL, advKind, defaultEntry, dksByte, encodeMagnetRegion, modeOff, plainKey,
  encodeAction, withAdv, type AdvKind, type KeyAction, type KeyMagnet, type MagRegion, type ProfileRegion, type WritableRegion,
} from './protocol.ts'

export interface Board { layers: Uint8Array[]; magnet: KeyMagnet[] }

export const entry = (b: Board, layer: number, k: number) => Array.from(b.layers[layer].subarray(4 * k, 4 * k + 4))

/** A copy of the board with entry `k` of `layer` set to `bytes`. */
export function setEntry(b: Board, layer: number, k: number, bytes: number[]): Board {
  const layers = b.layers.slice()
  layers[layer] = layers[layer].slice()
  layers[layer].set(bytes, 4 * k)
  return { ...b, layers }
}

export const setAction = (b: Board, k: number, a: KeyAction) => setEntry(b, 0, k, encodeAction(a, 'base', k))
export const setMagnet = (b: Board, k: number, change: (m: KeyMagnet) => KeyMagnet): Board =>
  ({ ...b, magnet: b.magnet.map((m, i) => (i === k ? change(m) : m)) })

/** Keys whose advanced function keeps data in layers 1–3 or layer 0. */
const usesLayers = (k: AdvKind | null) => k === 'dks' || k === 'mt' || k === 'tglHold' || k === 'tglFire'
const ownUsage = (k: number) => KEYS.find(x => x.index === k)?.usage ?? 0

/**
 * Makes key `k` an advanced key of kind `kind` with sensible starting data, or a normal key again ('normal'). Snap Key
 * needs `partner` (the other key of the pair); both keys are set.
 */
export function setKind(b: Board, k: number, kind: AdvKind, partner?: number): Board {
  const own = ownUsage(k) || 4
  let next = clearAdvanced(b, k)
  if (kind === 'normal') return next
  const m = next.magnet[k]
  switch (kind) {
    case 'dks':
      next = setEntry(next, 0, k, encodeAction(plainKey(own), 'base', k))
      for (const l of [1, 2, 3]) next = setEntry(next, l, k, [0, 0, 0, 0])
      return setMagnet(next, k, x => withAdv({ ...x, dksTravel: m.dksTravel || TRAVEL.defaultDks, dks: [dksByte(DKS_NEW), 0, 0, 0] }, 'dks'))
    case 'mt':
      next = setEntry(next, 0, k, encodeAction(plainKey(224), 'base', k)) // hold: Left Ctrl
      next = setEntry(next, 1, k, encodeAction(plainKey(own), 'base', k)) // tap: the key itself
      return setMagnet(next, k, x => withAdv({ ...x, mtTime: m.mtTime || MT_TIME.default / 10 }, 'mt'))
    case 'tglHold':
    case 'tglFire':
      next = setEntry(next, 0, k, encodeAction(plainKey(own), 'base', k))
      return setMagnet(next, k, x => withAdv(x, kind))
    case 'snap': {
      if (partner === undefined || partner === k) return b
      next = clearAdvanced(next, partner)
      next = setMagnet(next, k, x => withAdv({ ...x, snap: partner }, 'snap'))
      return setMagnet(next, partner, x => withAdv({ ...x, snap: k }, 'snap'))
    }
  }
}

/** Key `k` back to a normal key: its key map entry back to the factory key if an advanced function used it, layers
 *  1–3 and DKS actions emptied, and (Snap Key) its partner made normal too. Travel and rapid trigger are kept. */
export function clearAdvanced(b: Board, k: number): Board {
  const kind = advKind(b.magnet[k])
  if (kind === 'normal' || kind === null) return b
  let next = b
  if (usesLayers(kind)) {
    next = setEntry(next, 0, k, defaultEntry('base', k))
    for (const l of [1, 2, 3]) next = setEntry(next, l, k, [0, 0, 0, 0])
    next = setMagnet(next, k, x => ({ ...x, dks: [0, 0, 0, 0] }))
  }
  const p = snapPartner(b, k)
  if (p !== undefined) next = setMagnet(next, p, x => withAdv(x, 'normal'))
  return setMagnet(next, k, x => withAdv(x, 'normal'))
}

/** Snap Key partner of `k`, if `k` is half of a valid pair. */
export function snapPartner(b: Board, k: number): number | undefined {
  if (advKind(b.magnet[k]) !== 'snap') return undefined
  const p = b.magnet[k].snap
  return p !== k && b.magnet[p] && advKind(b.magnet[p]) === 'snap' && b.magnet[p].snap === k ? p : undefined
}

/** Cross-key rule applied after every edit: a Snap Key whose partner is no longer paired with it becomes normal. */
export function tidy(b: Board): Board {
  let next = b
  KEYS.forEach(({ index: k }) => {
    if (advKind(next.magnet[k]) === 'snap' && snapPartner(next, k) === undefined) next = setMagnet(next, k, x => withAdv(x, 'normal'))
  })
  return next
}

/** How many keys use an advanced function (the official driver has no fixed limit on the X65HE). */
export const advancedCount = (b: Board) => KEYS.filter(k => (b.magnet[k.index].mode & 0x7f) !== ADV.normal).length

type Write = (name: ProfileRegion, makeAfter: (before: Uint8Array) => Uint8Array) => Promise<void>

/** Advanced keys of `prev` that keep their function in `next` but whose data (bindings, DKS actions and point, Tap/Hold
 *  time, Snap Key partner) changes: they're paused (made normal) while the board is saved. */
export function keysToPause(prev: Board, next: Board): Set<number> {
  const out = new Set<number>()
  for (const { index: k } of KEYS) {
    const a = prev.magnet[k], b = next.magnet[k]
    if ((a.mode & 0x7f) === ADV.normal) continue
    const data = (m: KeyMagnet, x: Board) => JSON.stringify([m.dks, m.dksTravel, m.mtTime, m.snap, [0, 1, 2, 3].map(l => entry(x, l, k))])
    if (data(a, prev) !== data(b, next)) out.add(k)
  }
  return out
}

/** Rapid trigger turned off in the first step for keys that end with it off: hardware, firmware 3.09, the keyboard
 *  ignored release-point writes for keys with rapid trigger on, and accepted them with it off. */
export const rtOffFirst = (mode: Uint8Array, final: Uint8Array) => mode.map((m, k) => (final[k] & 0x80 ? m : m & 0x7f))

/** The mode table with these keys made normal (rapid trigger bit kept). */
export const pauseKeys = (mode: Uint8Array, keys: Set<number>) => mode.map((m, k) => (keys.has(k) ? m & 0x80 : m))

/**
 * Saves a board in an order that never leaves a key running an advanced function with half its data written, even if
 * a step fails: 1. keys whose advanced function changes, or whose advanced data changes (vs `prev`, what the keyboard
 * holds), become normal keys, 2. layers and every other table, 3. the final functions. Steps that change nothing are
 * skipped by `write`.
 */
export async function saveBoard(write: Write, writeBatch: WriteBatch, b: Board, prev?: Board) {
  const finalMode = (before: Uint8Array) => encodeMagnetRegion('mode', before, b.magnet)
  const finalSnap = (before: Uint8Array) => encodeMagnetRegion('snap', before, b.magnet)
  const pause = prev ? keysToPause(prev, b) : new Set<number>()
  // Snap Key partners (written per key, lib/protocol.ts) may only be kept for keys in Snap Key mode (not verified):
  // old pairs are cleared while their keys still are Snap Keys, new ones are written once the keys have become Snap Keys.
  await write('snap', before => clearSnap(before, finalSnap(before)))
  await write('mode', before => rtOffFirst(pauseKeys(modeOff(before, finalMode(before)), pause), finalMode(before)))
  for (const [i, name] of (['km0', 'km1', 'km2', 'km3'] as const).entries()) await write(name, before => mergeLayer(before, b.layers[i]))
  // Every other magnetic table in one batch (lib/protocol.ts batchMagnet), as the official driver sends them.
  await writeBatch(MAGNET_REGIONS.filter((n): n is Exclude<MagRegion, 'mode' | 'snap'> => n !== 'mode' && n !== 'snap'), (name, before) => encodeMagnetRegion(name as MagRegion, before, b.magnet))
  await write('mode', finalMode)
  await write('snap', finalSnap)
}

/** The Snap Key table with the partners that end up empty (`FF`) already emptied, the others as they are. */
export const clearSnap = (snap: Uint8Array, final: Uint8Array) => snap.map((p, k) => (final[k] === 0xff ? 0xff : p))

type WriteBatch = (names: WritableRegion[], makeAfter: (name: WritableRegion, before: Uint8Array) => Uint8Array) => Promise<void>

// Layers hold 128 entries; only the keys that exist are taken from the board, the rest stay as the keyboard has them.
function mergeLayer(before: Uint8Array, layer: Uint8Array) {
  const d = before.slice()
  KEYS.forEach(({ index: k }) => d.set(layer.subarray(4 * k, 4 * k + 4), 4 * k))
  return d
}
