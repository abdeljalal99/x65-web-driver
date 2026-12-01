// What a key can be remapped to, grouped for the picker (key entry types from docs/TECHNICAL.md §6.4).

import { CONSUMER, FUNCTIONS, SYSTEM } from './describe.ts'
import { usageName } from './keys.ts'
import { plainKey, type KeyAction } from './protocol.ts'

export interface Choice { label: string; action: KeyAction }
export interface Group { name: string; choices: Choice[] }

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const keys = (usages: number[]): Choice[] => usages.map(u => ({ label: usageName(u), action: plainKey(u) }))
const fns = (names: string[]): Choice[] => names.map(n => {
  const f = FUNCTIONS.find(([, long]) => long === n)!
  return { label: n, action: { type: 'function', bytes: f[0] } }
})

// Keyboard functions offered. Never offered: factory reset, and functions for hardware the X65HE doesn't have
// (battery, wireless sleep, side lights). Lighting functions are out of scope.
export const KEYBOARD_FUNCTIONS = ['Fn lock', 'Win lock', 'Windows mode', 'Mac mode', 'Next profile', 'Previous profile',
  'Cycle profiles', 'Swap WASD and arrows']

export const GROUPS: Group[] = [
  { name: 'Letters', choices: keys(range(4, 29)) },
  { name: 'Numbers', choices: keys(range(30, 39)) },
  { name: 'Function keys', choices: keys([...range(58, 69), ...range(104, 115)]) },
  { name: 'Symbols', choices: keys([53, 45, 46, 47, 48, 49, 51, 52, 54, 55, 56, 100]) },
  { name: 'Editing and navigation', choices: keys([41, 43, 57, 42, 40, 44, 73, 76, 74, 77, 75, 78, 82, 81, 80, 79, 70, 71, 72, 101]) },
  { name: 'Modifiers', choices: keys(range(224, 231)) },
  { name: 'Numpad', choices: keys([83, 84, 85, 86, 87, 88, ...range(89, 99)]) },
  {
    name: 'Media',
    choices: Object.entries(CONSUMER).map(([u, label]) => ({ label, action: { type: 'consumer', usage: Number(u) } })),
  },
  {
    name: 'Mouse',
    choices: [
      ...[[240, 'Left click'], [241, 'Right click'], [242, 'Middle click'], [243, 'Back'], [244, 'Forward']].map(([code, label]) =>
        ({ label: label as string, action: { type: 'mouse', code: code as number, value: 0 } as KeyAction })),
      { label: 'Wheel up', action: { type: 'mouse', code: 245, value: 1 } },
      { label: 'Wheel down', action: { type: 'mouse', code: 245, value: 255 } },
    ],
  },
  { name: 'System', choices: Object.entries(SYSTEM).map(([c, label]) => ({ label, action: { type: 'system', code: Number(c) } })) },
  { name: 'Keyboard', choices: fns(KEYBOARD_FUNCTIONS) },
]

/** The Fn function itself (only offered on the base layer: a second Fn key, e.g. on Caps Lock). */
export const FN_CHOICE: Choice = { label: 'Fn', action: { type: 'function', bytes: [10, 1, 0, 0] } }
