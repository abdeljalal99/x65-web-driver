// Human-readable differences between two sets of regions (keyboard now vs. a backup), for the restore preview.

import { KEYS } from './keys.ts'
import { describeAction, mm } from './describe.ts'
import {
  advKind, decodeLayer, decodeMacros, decodeMagnet, decodeOptions, decodeReportRate, rtOn, sameRegion, MAGNET_REGIONS,
  type KeyMagnet, type Layer, type MagnetRegions, type RegionName,
} from './protocol.ts'
import { switchName } from './switches.ts'
import type { Regions } from './backup.ts'

export interface DiffGroup { title: string; lines: string[] }

const KIND_NAMES: Record<string, string> = { normal: 'normal key', dks: 'DKS', mt: 'Tap / Hold', tglHold: 'Toggle', tglFire: 'Rapid fire', snap: 'Snap Key' }
const kindName = (m: KeyMagnet) => KIND_NAMES[advKind(m) ?? ''] ?? `function ${m.mode & 0x7f}`
const rtText = (m: KeyMagnet) => (!rtOn(m) ? 'off' : m.rtPress === m.rtRelease ? mm(m.rtPress) : `${mm(m.rtPress)} / ${mm(m.rtRelease)}`)

function travelChanges(a: KeyMagnet, b: KeyMagnet) {
  const out: string[] = []
  if (a.actuation !== b.actuation || a.release !== b.release) {
    const t = (m: KeyMagnet) => (m.actuation === m.release ? mm(m.actuation) : `${mm(m.actuation)} / ${mm(m.release)}`)
    out.push(`actuation ${t(a)} → ${t(b)} mm`)
  }
  if (rtOn(a) !== rtOn(b) || (rtOn(b) && (a.rtPress !== b.rtPress || a.rtRelease !== b.rtRelease))) out.push(`rapid trigger ${rtText(a)} → ${rtText(b)}`)
  if (a.deadZone !== b.deadZone) out.push(`dead zone ${mm(a.deadZone)} → ${mm(b.deadZone)} mm`)
  if (a.switchType !== b.switchType) out.push(`switch ${switchName(a.switchType)} → ${switchName(b.switchType)}`)
  return out
}

function advancedChange(a: KeyMagnet, b: KeyMagnet) {
  if ((a.mode & 0x7f) !== (b.mode & 0x7f)) return `${kindName(a)} → ${kindName(b)}`
  const kind = advKind(b)
  if (kind === 'normal') return null
  if (kind === 'dks' && (a.dksTravel !== b.dksTravel || a.dks.join() !== b.dks.join())) return 'DKS settings changed'
  if (kind === 'mt' && a.mtTime !== b.mtTime) return `hold time ${a.mtTime * 10} → ${b.mtTime * 10} ms`
  if (kind === 'snap' && a.snap !== b.snap) return 'Snap Key partner changed'
  return null
}

// Keys getting the same change share one line: "All 67 keys: …", "W, A, S, D: …", "Esc, 1, 2 and 12 more: …".
function grouped(changes: { label: string; text: string }[]) {
  const byText = new Map<string, string[]>()
  for (const c of changes) byText.set(c.text, [...(byText.get(c.text) ?? []), c.label])
  return [...byText].map(([text, labels]) => {
    const who = labels.length === KEYS.length ? `All ${labels.length} keys`
      : labels.length > 6 ? `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more`
      : labels.join(', ')
    return `${who}: ${text}`
  })
}

const has = (r: Regions, names: RegionName[]) => names.every(n => r[n])
const differs = (a: Regions, b: Regions, names: RegionName[]) => names.some(n => !sameRegion(n, a[n]!, b[n]!))

function layerLines(a: Uint8Array, b: Uint8Array, layer: Layer) {
  const x = decodeLayer(a, layer), y = decodeLayer(b, layer)
  const text = (k: (typeof KEYS)[number], act: ReturnType<typeof decodeLayer>[number]) =>
    act.type === 'default' ? (layer === 'base' ? 'original key' : 'default') : describeAction(act, k.label).long.replace(/^Key /, '')
  return grouped(KEYS.filter(k => JSON.stringify(x[k.index]) !== JSON.stringify(y[k.index]))
    .map(k => ({ label: k.label, text: `${text(k, x[k.index])} → ${text(k, y[k.index])}` })))
}

/** Every part that differs between `now` and `want`, with one line per changed key / setting / macro. */
export function diffRegions(now: Regions, want: Regions): DiffGroup[] {
  const out: DiffGroup[] = []
  const add = (title: string, lines: string[]) => { if (lines.length) out.push({ title, lines }) }

  if (has(now, MAGNET_REGIONS) && has(want, MAGNET_REGIONS) && differs(now, want, MAGNET_REGIONS)) {
    const a = decodeMagnet(now as MagnetRegions), b = decodeMagnet(want as MagnetRegions)
    add('Actuation & rapid trigger', grouped(KEYS.flatMap(k => {
      const c = travelChanges(a[k.index], b[k.index])
      return c.length ? [{ label: k.label, text: c.join(', ') }] : []
    })))
    add('Advanced keys', grouped(KEYS.flatMap(k => { const t = advancedChange(a[k.index], b[k.index]); return t ? [{ label: k.label, text: t }] : [] })))
  }
  if (now.km0 && want.km0 && differs(now, want, ['km0'])) add('Key map', layerLines(now.km0, want.km0, 'base'))
  if (has(now, ['km1', 'km2', 'km3']) && has(want, ['km1', 'km2', 'km3']) && differs(now, want, ['km1', 'km2', 'km3'])) {
    const keys = KEYS.filter(k => (['km1', 'km2', 'km3'] as const).some(n =>
      now[n]!.subarray(4 * k.index, 4 * k.index + 4).join() !== want[n]!.subarray(4 * k.index, 4 * k.index + 4).join()))
    add('Advanced key bindings', [`${keys.map(k => k.label).join(', ')}: keys bound by DKS / Tap-Hold`])
  }
  if (now.fnWin && want.fnWin && differs(now, want, ['fnWin'])) add('Fn layer (Windows)', layerLines(now.fnWin, want.fnWin, 'fnWin'))
  if (now.fnMac && want.fnMac && differs(now, want, ['fnMac'])) add('Fn layer (Mac)', layerLines(now.fnMac, want.fnMac, 'fnMac'))
  if (now.macros && want.macros && differs(now, want, ['macros'])) {
    const a = decodeMacros(now.macros), b = decodeMacros(want.macros)
    const text = (m: (typeof a)[number]) => (!m ? 'empty' : m === 'raw' ? 'unsupported steps' : `${m.steps.length} steps`)
    add('Macros', a.flatMap((m, i) => (JSON.stringify(m) === JSON.stringify(b[i]) ? [] : [`Macro ${i + 1}: ${text(m)} → ${text(b[i])}`])))
  }
  const settings: string[] = []
  if (now.reportRate && want.reportRate && differs(now, want, ['reportRate']))
    settings.push(`Polling rate ${decodeReportRate(now.reportRate)} → ${decodeReportRate(want.reportRate)} Hz`)
  if (now.options && want.options && differs(now, want, ['options'])) {
    const a = decodeOptions(now.options), b = decodeOptions(want.options)
    const onOff = (v: boolean) => (v ? 'on' : 'off')
    if (a.antiMistouch !== b.antiMistouch) settings.push(`Anti-accidental trigger ${onOff(a.antiMistouch)} → ${onOff(b.antiMistouch)}`)
    if (a.rtStab !== b.rtStab) settings.push(`RT stabilisation ${a.rtStab}% → ${b.rtStab}%`)
    if (a.wasdSwap !== b.wasdSwap) settings.push(`WASD ↔ arrows ${onOff(a.wasdSwap)} → ${onOff(b.wasdSwap)}`)
    if (a.os !== b.os) settings.push(`System ${a.os ? 'Mac' : 'Windows'} → ${b.os ? 'Mac' : 'Windows'}`)
    if (!settings.length) settings.push('Other option bytes')
  }
  add('Settings', settings)
  return out
}
