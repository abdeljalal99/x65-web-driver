// X65HE key index map (docs/TECHNICAL.md §7). Every per-key table (key map layers, Fn layers, magnetic switch
// settings) uses these indices: index = column × 6 + row, as in the official driver's matrix.
// usage = the key's default HID usage (0 for Fn). w = width, gap = space before the key, both in key units (u).
// ponytail: geometry is a standard 65% guess from the official driver's picture; adjust w/gap if it doesn't match.

export interface Key { index: number; label: string; usage: number; w: number; gap: number }

type Row = [index: number, label: string, usage: number, w?: number, gap?: number][]

const RAW: Row[] = [
  [[1, 'Esc', 41], [7, '1', 30], [13, '2', 31], [19, '3', 32], [25, '4', 33], [31, '5', 34], [37, '6', 35], [43, '7', 36],
    [49, '8', 37], [55, '9', 38], [61, '0', 39], [67, '-', 45], [73, '=', 46], [79, 'Backspace', 42, 2], [85, 'Home', 74]],
  [[2, 'Tab', 43, 1.5], [8, 'Q', 20], [14, 'W', 26], [20, 'E', 8], [26, 'R', 21], [32, 'T', 23], [38, 'Y', 28], [44, 'U', 24],
    [50, 'I', 12], [56, 'O', 18], [62, 'P', 19], [68, '[', 47], [74, ']', 48], [80, '\\', 49, 1.5], [86, 'Del', 76]],
  [[3, 'Caps', 57, 1.75], [9, 'A', 4], [15, 'S', 22], [21, 'D', 7], [27, 'F', 9], [33, 'G', 10], [39, 'H', 11], [45, 'J', 13],
    [51, 'K', 14], [57, 'L', 15], [63, ';', 51], [69, "'", 52], [81, 'Enter', 40, 2.25], [87, 'PgUp', 75]],
  [[4, 'Shift', 225, 2.25], [16, 'Z', 29], [22, 'X', 27], [28, 'C', 6], [34, 'V', 25], [40, 'B', 5], [46, 'N', 17], [52, 'M', 16],
    [58, ',', 54], [64, '.', 55], [70, '/', 56], [76, 'Shift', 229, 1.75], [82, '↑', 82], [88, 'PgDn', 78]],
  [[5, 'Ctrl', 224, 1.25], [17, 'Win', 227, 1.25], [23, 'Alt', 226, 1.25], [41, 'Space', 44, 6.25], [65, 'Alt', 230, 1.25],
    [71, 'Fn', 0, 1.25], [77, '←', 80, 1, 0.5], [83, '↓', 81], [89, '→', 79]],
]

export const ROWS: Key[][] = RAW.map(row => row.map(([index, label, usage, w = 1, gap = 0]) => ({ index, label, usage, w, gap })))

export const KEYS: Key[] = ROWS.flat()

export const FN_KEY = 71 // the Fn key; it can be remapped on the Key map tab, but not given an advanced function or Fn-layer action

export const keyLabel = (i: number) => KEYS.find(k => k.index === i)?.label ?? `#${i}`

const NAMES: Record<number, string> = {
  39: '0', 40: 'Enter', 41: 'Esc', 42: 'Backspace', 43: 'Tab', 44: 'Space', 45: '-', 46: '=', 47: '[', 48: ']', 49: '\\',
  51: ';', 52: "'", 53: '`', 54: ',', 55: '.', 56: '/', 57: 'Caps', 70: 'PrtSc', 71: 'ScrLk', 72: 'Pause', 73: 'Ins',
  74: 'Home', 75: 'PgUp', 76: 'Del', 77: 'End', 78: 'PgDn', 79: '→', 80: '←', 81: '↓', 82: '↑', 101: 'Menu',
  83: 'NumLk', 84: 'Num /', 85: 'Num *', 86: 'Num -', 87: 'Num +', 88: 'Num Enter', 98: 'Num 0', 99: 'Num .',
  100: 'ISO \\', 224: 'LCtrl', 225: 'LShift', 226: 'LAlt', 227: 'LWin', 228: 'RCtrl', 229: 'RShift', 230: 'RAlt', 231: 'RWin',
}

/** Short display name for a HID keyboard usage (e.g. 0x6B → "F16"). */
export function usageName(u: number): string {
  if (u >= 4 && u <= 29) return String.fromCharCode(61 + u) // A–Z
  if (u >= 30 && u <= 38) return String(u - 29) // 1–9
  if (u >= 58 && u <= 69) return 'F' + (u - 57) // F1–F12
  if (u >= 104 && u <= 115) return 'F' + (u - 91) // F13–F24
  if (u >= 89 && u <= 97) return 'Num ' + (u - 88) // keypad 1–9
  return NAMES[u] ?? '0x' + u.toString(16)
}

export const isModifier = (u: number) => u >= 224 && u <= 231

// ---- Factory key maps (official driver, module ry5088_sg9023_dm_8k_rt002) ---------------------------------------
// 128 entries × 4 bytes. What a key does when its entry equals these is "default".

const entries = (list: [number, number[]][]) => {
  const d = new Uint8Array(512)
  for (const [i, e] of list) d.set(e, 4 * i)
  return d
}

/** Base layer: each key sends its own usage, `[0, 0, usage, 0]`; Fn is the keyboard function `[10, 1, 0, 0]`. */
export const DEFAULT_KEYMAP = entries(KEYS.map(k => [k.index, k.usage ? [0, 0, k.usage, 0] : [10, 1, 0, 0]]))

const FN_COMMON: [number, number[]][] = [
  [1, [0, 0, 53, 0]], [5, [10, 13, 0, 0]], [7, [0, 0, 58, 0]], [9, [10, 5, 1, 0]], [13, [0, 0, 59, 0]], [15, [10, 5, 0, 0]],
  [19, [0, 0, 60, 0]], [22, [10, 12, 0, 0]], [25, [0, 0, 61, 0]], [31, [0, 0, 62, 0]], [34, [3, 0, 205, 0]], [37, [0, 0, 63, 0]],
  [39, [3, 0, 112, 0]], [40, [3, 0, 182, 0]], [41, [10, 2, 0, 0]], [43, [0, 0, 64, 0]], [45, [3, 0, 111, 0]], [46, [3, 0, 181, 0]],
  [49, [0, 0, 65, 0]], [52, [3, 0, 226, 0]], [55, [0, 0, 66, 0]], [58, [3, 0, 234, 0]], [61, [0, 0, 67, 0]], [64, [3, 0, 233, 0]],
  [67, [0, 0, 68, 0]], [73, [0, 0, 69, 0]], [77, [13, 3, 1, 0]], [82, [13, 2, 1, 0]], [83, [13, 2, 2, 0]], [87, [13, 1, 0, 0]],
  [88, [13, 5, 1, 0]], [89, [13, 3, 2, 0]],
]
/** Fn layer, Windows: F-row on the number row, media keys, lighting on the arrows, Win lock, factory reset on Space. */
export const DEFAULT_FN_WIN = entries([...FN_COMMON,
  [17, [10, 3, 0, 0]], [51, [0, 0, 227, 43]], [57, [3, 0, 148, 1]], [63, [3, 0, 138, 1]], [69, [3, 0, 35, 2]], [85, [0, 0, 73, 0]]])
/** Fn layer, Mac: as Windows, but Mission Control / Launchpad and lighting on K, ; and '. */
export const DEFAULT_FN_MAC = entries([...FN_COMMON,
  [51, [0, 0, 224, 82]], [57, [3, 0, 160, 2]], [63, [13, 2, 2, 0]], [69, [13, 2, 1, 0]]])
