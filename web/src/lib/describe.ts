// Human-readable names for key entries (docs/TECHNICAL.md §6.4). Short = fits on a keycap, long = for the panel.

import { usageName } from './keys.ts'
import { keyCodes, MOUSE_CODES, type KeyAction } from './protocol.ts'

export const CONSUMER: Record<number, string> = {
  205: 'Play / Pause', 183: 'Stop', 182: 'Previous', 181: 'Next', 233: 'Volume up', 234: 'Volume down', 226: 'Mute',
  404: 'My Computer', 402: 'Calculator', 394: 'Email', 387: 'Media player', 547: 'Browser home', 545: 'Search',
  548: 'Browser back', 549: 'Browser forward', 551: 'Refresh', 554: 'Favorites', 111: 'Screen brighter',
  112: 'Screen dimmer', 671: 'Mission Control', 672: 'Launchpad',
}
const CONSUMER_SHORT: Record<number, string> = {
  205: 'Play', 183: 'Stop', 182: 'Prev', 181: 'Next', 233: 'Vol +', 234: 'Vol −', 226: 'Mute', 404: 'My PC', 402: 'Calc',
  394: 'Mail', 387: 'Media', 547: 'Home', 545: 'Search', 548: 'Back', 549: 'Fwd', 551: 'Reload', 554: 'Fav',
  111: 'Scr +', 112: 'Scr −', 671: 'Mission', 672: 'Launch',
}

export const SYSTEM: Record<number, string> = { 129: 'Power', 130: 'Sleep', 131: 'Wake' }

// Keyboard functions (official table `jy`, English names from its locale). [long, short].
export const FUNCTIONS: [number[], string, string][] = [
  [[10, 1, 0, 0], 'Fn', 'Fn'],
  [[10, 2, 0, 0], 'Factory reset', 'Reset'],
  [[10, 3, 0, 0], 'Win lock', 'Win lock'],
  [[10, 5, 0, 0], 'Windows mode', 'Win OS'],
  [[10, 5, 1, 0], 'Mac mode', 'Mac OS'],
  [[10, 5, 2, 0], 'Android mode', 'Android'],
  [[10, 5, 3, 0], 'Next system mode', 'OS'],
  [[10, 6, 0, 0], 'Office / gaming mode', 'Office'],
  [[10, 7, 0, 0], 'Keyboard lock', 'Lock'],
  [[10, 8, 0, 0], 'Check battery', 'Battery'],
  [[10, 9, 0, 0], 'Lights on / off', 'LED'],
  [[10, 10, 0, 0], 'Swap WASD and arrows', 'WASD'],
  [[10, 11, 0, 0], 'Change Fn layer', 'Fn layer'],
  [[10, 12, 0, 0], 'Power saving', 'Eco'],
  [[10, 13, 0, 0], 'Fn lock', 'Fn lock'],
  [[10, 14, 0, 0], 'Swap wheel', 'Wheel'],
  [[10, 15, 0, 0], 'Swap Caps Lock', 'Caps'],
  [[10, 16, 0, 0], 'Sleep on / off', 'Sleep'],
  [[10, 16, 1, 0], 'Next sleep time', 'Sleep t'],
  [[10, 17, 0, 0], 'Swap Caps Lock light', 'Caps LED'],
  [[10, 18, 0, 0], 'Power off', 'Off'],
  [[10, 19, 0, 0], 'Swap Fn key', 'Fn swap'],
  [[10, 20, 0, 0], 'Alt+Tab', 'Alt+Tab'],
  [[10, 21, 0, 0], 'Switch language', 'Lang'],
  [[10, 22, 0, 0], 'Charging light on / off', 'Chg LED'],
  [[10, 23, 0, 0], 'Swap App and Ctrl', 'App'],
  [[8, 0, 1, 0], 'Next profile', 'Prof +'],
  [[8, 0, 2, 0], 'Previous profile', 'Prof −'],
  [[8, 0, 3, 0], 'Cycle profiles', 'Profile'],
  [[5, 0, 1, 0], 'Polling rate up', 'Rate +'],
  [[5, 0, 2, 0], 'Polling rate down', 'Rate −'],
  [[5, 0, 3, 0], 'Cycle polling rate', 'Rate'],
  [[4, 1, 0, 0], 'Scroll up', 'Scroll ↑'],
  [[4, 2, 0, 0], 'Scroll down', 'Scroll ↓'],
  [[4, 3, 0, 0], 'Scroll left', 'Scroll ←'],
  [[4, 4, 0, 0], 'Scroll right', 'Scroll →'],
  // Lighting (not edited by this driver, named so the Fn layer reads correctly)
  [[13, 0, 0, 0], 'Lights on / off', 'LED'],
  [[13, 1, 0, 0], 'Next light effect', 'Effect'],
  [[13, 1, 1, 0], 'Next light effect', 'Effect +'],
  [[13, 1, 2, 0], 'Previous light effect', 'Effect −'],
  [[13, 2, 0, 0], 'Cycle brightness', 'Bright'],
  [[13, 2, 1, 0], 'Brightness up', 'Bri +'],
  [[13, 2, 2, 0], 'Brightness down', 'Bri −'],
  [[13, 3, 0, 0], 'Cycle light speed', 'Speed'],
  [[13, 3, 1, 0], 'Light speed up', 'Spd +'],
  [[13, 3, 2, 0], 'Light speed down', 'Spd −'],
  [[13, 5, 0, 0], 'Lighting direction', 'Dir'],
  [[13, 5, 1, 0], 'Next light colour', 'Colour'],
]
const fnName = (b: number[]) => FUNCTIONS.find(([x]) => x.every((v, i) => v === b[i]))

const MODS: Record<number, string> = { 224: 'Ctrl', 225: 'Shift', 226: 'Alt', 227: 'Win', 228: 'RCtrl', 229: 'RShift', 230: 'RAlt', 231: 'RWin' }
const codeName = (u: number) => MODS[u] ?? usageName(u)

// Macro play modes (key entry byte 1): 0 = the macro's repeat count, 1 = until pressed again, 2 = while held.
export const MACRO_PLAY: Record<number, string> = { 0: 'its set number of times', 1: 'until pressed again', 2: 'while held' }

/** `own` = what the key is by default (its label), used for 'default'. */
export function describeAction(a: KeyAction, own = 'Default'): { short: string; long: string } {
  switch (a.type) {
    case 'default': return { short: own, long: own }
    case 'disabled': return { short: 'Off', long: 'Nothing (key disabled)' }
    case 'keys': {
      const codes = keyCodes(a)
      const short = codes.length === 1 ? usageName(codes[0]) : codes.map(codeName).join('+')
      return { short, long: `Key ${short}` }
    }
    case 'consumer': return { short: CONSUMER_SHORT[a.usage] ?? 'Media', long: `Media: ${CONSUMER[a.usage] ?? 'usage ' + a.usage}` }
    case 'system': return { short: SYSTEM[a.code] ?? 'System', long: `System: ${SYSTEM[a.code] ?? a.code}` }
    case 'mouse': {
      const what = a.code === 245 ? (a.value === 1 ? 'Wheel up' : a.value === 255 ? 'Wheel down' : `Wheel ${a.value}`) : (MOUSE_CODES[a.code] ?? `button ${a.code}`)
      return { short: what, long: `Mouse: ${what}` }
    }
    case 'macro': return { short: `M${a.index + 1}`, long: `Macro ${a.index + 1}, plays ${MACRO_PLAY[a.mode] ?? 'mode ' + a.mode}` }
    case 'function': {
      const f = fnName(a.bytes)
      return f ? { short: f[2], long: f[1] } : { short: 'Fn ?', long: `Keyboard function ${a.bytes.join(' ')}` }
    }
    case 'raw': return { short: '?', long: `Unknown entry ${a.bytes.map(b => b.toString(16).padStart(2, '0')).join(' ')}` }
  }
}

/** 0.01 mm units → "0.10". */
export const mm = (v: number) => (v / 100).toFixed(2)
