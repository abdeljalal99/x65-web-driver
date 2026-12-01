// Macro editing rules (format: docs/TECHNICAL.md §6.6). A macro is a list of steps; each step presses or releases a
// key and then waits `delay` ms before the next step. Each of the 50 slots has its own storage (224 bytes usable),
// and a macro also stores how many times it repeats when its key plays it "a number of times".

import { MACRO_BYTES, MOUSE_CODES, macroBytes, type Macro, type MacroStep } from './protocol.ts'
import { usageName } from './keys.ts'

export const WAIT = { min: 1, max: 65535, default: 20 } // ms
export const REPEAT = { min: 1, max: 65535 }

/** Bytes a macro uses and the room in its slot. */
export const usage = (m: Macro | null) => ({ used: macroBytes(m), total: MACRO_BYTES })
export const fits = (m: Macro | null) => macroBytes(m) <= MACRO_BYTES

export const isMouse = (s: MacroStep) => s.code >= 240
export const stepName = (s: MacroStep) => (isMouse(s) ? MOUSE_CODES[s.code] ?? `Mouse ${s.code}` : usageName(s.code))
export const keyStep = (code: number, press: boolean, delay: number): MacroStep => ({ code, press, delay })

/** Steps as saved: empty → null (slot unused), last step waits 0, other waits within limits. A step with no wait (the
 *  former last step, moved up) gets the default wait. */
export function normalize(m: Macro): Macro | null {
  const { steps } = m
  if (!steps.length) return null
  return {
    repeat: Math.min(REPEAT.max, Math.max(REPEAT.min, Math.round(m.repeat) || 1)),
    steps: steps.map((e, i) => ({ ...e, delay: i === steps.length - 1 ? 0 : (!e.delay ? WAIT.default : Math.min(WAIT.max, Math.max(WAIT.min, Math.round(e.delay)))) })),
  }
}

/** Keys the macro presses but never releases afterwards (they would stay held down). */
export function leftPressed(steps: MacroStep[]): number[] {
  const down = new Set<number>()
  for (const e of steps) { if (e.press) down.add(e.code); else down.delete(e.code) }
  return [...down]
}

// ---- Recording: browser key events → macro steps -------------------------------------------------------------------

// KeyboardEvent.code → HID usage (USB HID usage tables, keyboard page). Layout-independent: "KeyA" is the key in the
// A position whatever the system layout, which is also what the keyboard sends.
const CODES: Record<string, number> = {
  Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48,
  Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57,
  PrintScreen: 70, ScrollLock: 71, Pause: 72, Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78,
  ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumLock: 83, NumpadDivide: 84, NumpadMultiply: 85,
  NumpadSubtract: 86, NumpadAdd: 87, NumpadEnter: 88, Numpad0: 98, NumpadDecimal: 99, IntlBackslash: 100,
  ContextMenu: 101, ControlLeft: 224, ShiftLeft: 225, AltLeft: 226, MetaLeft: 227, ControlRight: 228, ShiftRight: 229,
  AltRight: 230, MetaRight: 231,
}
export function usageOf(code: string): number | undefined {
  let m
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1].charCodeAt(0) - 61 // A = 4
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1] === '0' ? 39 : Number(m[1]) + 29
  if ((m = /^Numpad([1-9])$/.exec(code))) return Number(m[1]) + 88
  if ((m = /^F([0-9]+)$/.exec(code))) { const n = Number(m[1]); return n <= 12 ? n + 57 : n <= 24 ? n + 91 : undefined }
  return CODES[code]
}

export interface Recorded { usage: number; press: boolean; time: number } // time in ms

/** Turns recorded presses/releases into steps: waits from the real timing, or `fixedWait` for every step. Keys still
 *  held at the end get a release, so a recording never leaves a key stuck down. */
export function fromRecording(events: Recorded[], fixedWait?: number): MacroStep[] {
  const held = leftPressed(events.map(e => keyStep(e.usage, e.press, 0)))
  const end = events.length ? events[events.length - 1].time : 0
  const all = [...events, ...held.map(usage => ({ usage, press: false, time: end }))]
  return all.map((e, i) => keyStep(e.usage, e.press, i === all.length - 1 ? 0 : fixedWait ?? Math.max(WAIT.min, Math.round(all[i + 1].time - e.time))))
}
