// Actuation, rapid trigger, dead zone and switch type for the selected keys. Every edit is saved to the keyboard
// automatically (debounced in App).

import { useState } from 'react'
import { mm } from '../lib/describe.ts'
import { TRAVEL, advKind, clamp, resetTravel, rtOn, withRt, type KeyMagnet } from '../lib/protocol.ts'
import { SWITCHES, SWITCHES_BY_NAME, switchName } from '../lib/switches.ts'
import { Empty, Heading } from './Inspector.tsx'

type Limit = { min: number; max: number }

interface Props {
  selected: number[]
  magnet: KeyMagnet[] // draft values (what the caps show)
  edit: (change: (m: KeyMagnet) => KeyMagnet) => void // applies `change` to every selected key
  locked?: string // reason editing is off (e.g. viewing a backup file)
}

/** The shared value of `vals`, or null when the selected keys differ ("mixed"). */
const common = (vals: number[]) => (vals.every(v => v === vals[0]) ? vals[0] : null)
/** The help line, or the range of values when the selected keys differ (the field then shows "mixed"). */
const about = (vals: number[], help: string) =>
  common(vals) !== null ? help : `Differs between keys: ${mm(Math.min(...vals))}–${mm(Math.max(...vals))} mm. Type a value to set them all`
/** The low-sensitivity warning, naming how many keys it's about when not all of them. */
const tooLow = (vals: number[], what: string) => {
  const n = vals.filter(v => v <= TRAVEL.rtWarn).length
  if (!n) return false
  return n === vals.length ? `Too sensitive, may ${what} by itself` : `${n} of ${vals.length} keys too sensitive, may ${what} by themselves`
}

export function TravelEditor({ selected, magnet, edit, locked }: Props) {
  // Like the official driver: press and release points move together unless "separate release point" is on, and one
  // RT sensitivity is used for both directions unless "independent" is on. Hooks must run on every render, so these
  // sit before the early return below.
  const [separatePoint, setSeparatePoint] = useState(false)
  const [separateRt, setSeparateRt] = useState(false)
  if (!selected.length) return <Empty />
  const t = selected.map(i => magnet[i])
  const dks = t.filter(m => advKind(m) === 'dks').length
  const on = t.filter(rtOn).length
  const rtState = on === 0 ? 'off' : on === t.length ? 'on' : 'mixed'
  const withRtOn = t.filter(rtOn)
  // The release point only applies, and can only be written, while rapid trigger is off (firmware 3.09 ignores it
  // otherwise), so it's shown and edited for those keys only.
  const rtOff = t.filter(m => !rtOn(m))
  const pointsApart = separatePoint || rtOff.some(m => m.actuation !== m.release)
  const together = (m: KeyMagnet, v: number) => (rtOn(m) || pointsApart ? { ...m, actuation: v } : { ...m, actuation: v, release: v })
  const rtApart = separateRt || withRtOn.some(m => m.rtPress !== m.rtRelease)
  const sw = common(t.map(m => m.switchType))

  return (
    <fieldset disabled={!!locked} className="grid min-w-0 gap-3">
      <Heading selected={selected} />
      {locked && <p className="-mt-2 text-sm text-mute">{locked}</p>}
      {dks > 0 && <p className="-mt-2 text-sm text-mute">{dks === t.length ? 'DKS keys use' : 'DKS keys in the selection use'} the points set on the Advanced tab, not the actuation point.</p>}

      <MmField label={pointsApart ? 'Press point' : 'Actuation point'} value={common(t.map(m => m.actuation))} limit={TRAVEL.actuation}
        help={about(t.map(m => m.actuation), 'Where a press registers')}
        onChange={v => edit(m => together(m, v))} />
      {/* Always shown so the panel doesn't jump; greyed out while every selected key uses rapid trigger, which
          replaces the release point (and the keyboard ignores release-point writes then). */}
      <fieldset disabled={!rtOff.length} className={`grid min-w-0 gap-3 ${rtOff.length ? '' : 'opacity-50'}`}>
        <Toggle label="Separate release point" checked={rtOff.length > 0 && pointsApart}
          help="Release at a different depth than it presses"
          onChange={next => {
            setSeparatePoint(next)
            if (!next) edit(m => (rtOn(m) ? m : { ...m, release: m.actuation })) // back together: release where it presses
          }} />
        {rtOff.length > 0 && pointsApart && (
          <MmField label="Release point" value={common(rtOff.map(m => m.release))} limit={TRAVEL.actuation}
            help={about(rtOff.map(m => m.release), 'Where the key lets go (keys without rapid trigger)')} onChange={v => edit(m => (rtOn(m) ? m : { ...m, release: v }))} />
        )}
      </fieldset>

      <Toggle label="Rapid trigger" checked={rtState === 'on'}
        help={rtState === 'mixed' ? `On for ${on} of ${t.length} keys` : 'Press and release by direction, along the whole travel'}
        // Turning it off: the release point follows the press point (written after RT is off, lib/board.ts rtOffFirst).
        onChange={next => edit(m => (next ? withRt(m, true) : together(withRt(m, false), m.actuation)))} />

      {rtState !== 'off' && (
        <>
          <Toggle label="Independent release sensitivity" checked={rtApart} help="Set press and release separately"
            onChange={next => {
              setSeparateRt(next)
              if (!next) edit(m => (rtOn(m) ? { ...m, rtRelease: m.rtPress } : m))
            }} />
          {rtApart ? (
            <div className="grid grid-cols-2 gap-4">
              <MmField label="Press" value={common(withRtOn.map(m => m.rtPress))} limit={TRAVEL.rt}
                help={about(withRtOn.map(m => m.rtPress), 'Down again to re-press')} warn={tooLow(withRtOn.map(m => m.rtPress), 'press')}
                onChange={v => edit(m => (rtOn(m) ? { ...m, rtPress: v } : m))}
                reset={() => edit(m => (rtOn(m) ? { ...m, rtPress: TRAVEL.defaultRt } : m))} resetTo={TRAVEL.defaultRt} />
              <MmField label="Release" value={common(withRtOn.map(m => m.rtRelease))} limit={TRAVEL.rt}
                help={about(withRtOn.map(m => m.rtRelease), 'Up to release')} warn={tooLow(withRtOn.map(m => m.rtRelease), 'release')}
                onChange={v => edit(m => (rtOn(m) ? { ...m, rtRelease: v } : m))}
                reset={() => edit(m => (rtOn(m) ? { ...m, rtRelease: TRAVEL.defaultRt } : m))} resetTo={TRAVEL.defaultRt} />
            </div>
          ) : (
            <MmField label="Sensitivity" value={common(withRtOn.map(m => m.rtPress))} limit={TRAVEL.rt}
              help={about(withRtOn.map(m => m.rtPress), 'Movement needed to re-press or release')}
              warn={tooLow(withRtOn.map(m => Math.min(m.rtPress, m.rtRelease)), 'press or release')}
              onChange={v => edit(m => (rtOn(m) ? { ...m, rtPress: v, rtRelease: v } : m))}
              reset={() => edit(m => (rtOn(m) ? { ...m, rtPress: TRAVEL.defaultRt, rtRelease: TRAVEL.defaultRt } : m))} resetTo={TRAVEL.defaultRt} />
          )}
        </>
      )}

      <MmField label="Bottom dead zone" value={common(t.map(m => m.deadZone))} limit={TRAVEL.deadZone}
        help={about(t.map(m => m.deadZone), "Ignored travel at the bottom, so small wobbles there don’t release the key")}
        onChange={v => edit(m => ({ ...m, deadZone: v }))}
        reset={() => edit(m => ({ ...m, deadZone: TRAVEL.defaultDeadZone }))} resetTo={TRAVEL.defaultDeadZone} />

      <TravelGauge t={t} />

      <label className="grid gap-1">
        <span className="text-sm font-medium">Switch type</span>
        <select value={sw ?? ''} onChange={e => edit(m => ({ ...m, switchType: Number(e.currentTarget.value) }))}
          className="rounded-md border border-line bg-cap px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ink">
          {sw === null && <option value="" disabled>Different switches</option>}
          {sw !== null && !SWITCHES.some(([id]) => id === sw) && <option value={sw}>{switchName(sw)}</option>}
          {SWITCHES_BY_NAME.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <span className="text-xs text-mute">Only change this after fitting different switches: the keyboard reads each switch model differently.</span>
      </label>

      <button type="button" onClick={() => edit(resetTravel)}
        className="justify-self-center rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40">
        Reset to default
      </button>
    </fieldset>
  )
}

// A slider plus a number box in mm. The number box is "uncontrolled": it keeps its own text while you type and
// commits on Enter or when you leave it. `key` forces React to recreate it when the value changes elsewhere.
export function MmField({ label, value, limit, help, warn, onChange, reset, resetTo }: {
  label: string
  value: number | null
  limit: Limit
  help: string
  warn?: string | false // shown in red instead of the help lines (value at or below 0.04 mm)
  onChange: (v: number) => void
  reset?: () => void // shows a reset icon right of the number box
  resetTo?: number // the value `reset` sets, for its label
}) {
  const commit = (text: string) => {
    if (text.trim() === '') return
    onChange(clamp(parseFloat(text) * 100, limit))
  }
  const resetLabel = `Reset ${label.toLowerCase()}${resetTo === undefined ? '' : ` to ${mm(resetTo)} mm`}`
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={label} className="text-sm font-medium">{label}</label>
        <span className="flex items-baseline gap-1">
          <input
            id={label}
            key={value ?? 'mixed'}
            type="number"
            inputMode="decimal"
            step={0.01}
            min={limit.min / 100}
            max={limit.max / 100}
            defaultValue={value === null ? '' : mm(value)}
            placeholder="mixed"
            onBlur={e => commit(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Enter') commit(e.currentTarget.value) }}
            className="w-16 rounded-md border border-line bg-cap px-1.5 py-0.5 text-right text-sm focus-visible:outline-2 focus-visible:outline-ink"
          />
          <span className="text-xs text-mute">mm</span>
          {reset && (
            <button type="button" onClick={reset} title={resetLabel} aria-label={resetLabel}
              className="self-center rounded-md p-0.5 text-mute hover:bg-cap hover:text-ink focus-visible:outline-2 focus-visible:outline-ink">
              <ResetIcon />
            </button>
          )}
        </span>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={limit.min}
        max={limit.max}
        step={1}
        value={value ?? limit.min}
        onChange={e => onChange(Number(e.currentTarget.value))}
        className={`mt-1 w-full accent-[var(--color-deep)] ${value === null ? 'opacity-50' : ''}`}
      />
      {/* The warning takes the help lines' place (kept at least two lines tall), so nothing moves while dragging. */}
      {warn ? (
        <p role="alert" className="min-h-[2lh] text-xs text-write"
          title={`${mm(TRAVEL.rtWarn)} mm or less isn’t recommended: slight finger movements may trigger the key.`}>
          {warn}
        </p>
      ) : (
        <p className="text-xs text-mute">{help}<br />{mm(limit.min)}–{mm(limit.max)} mm</p>
      )}
    </div>
  )
}

// Two arrows turning in a circle.
export function ResetIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 3v5h5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 21v-5h-5" />
    </svg>
  )
}

export function Toggle({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs text-mute">{help}</div>
      </div>
      <Switch checked={checked} label={label} onChange={onChange} />
    </div>
  )
}

function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-40 ${
        checked ? 'bg-deep' : 'bg-line'
      }`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-cap shadow transition-[left] ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

// Side view of the key's travel: 0 mm (key up) on the left, 3.3 mm (bottomed out) on the right. The blue mark is the
// press point; the grey mark the release point when it differs; with rapid trigger, the orange bars show the release
// (top) and re-press (bottom) distances; the hatched end is the bottom dead zone.
function TravelGauge({ t }: { t: KeyMagnet[] }) {
  const MAX = TRAVEL.bottom, x = (v: number) => 20 + (v / MAX) * 280 // drawn at ~panel width so text stays ~12px
  const acts = t.map(k => k.actuation)
  const lo = Math.min(...acts), hi = Math.max(...acts)
  const k = t[0]
  const one = t.every(m => m.actuation === k.actuation && m.release === k.release && m.rtPress === k.rtPress
    && m.rtRelease === k.rtRelease && m.deadZone === k.deadZone && rtOn(m) === rtOn(k))
  return (
    <svg viewBox="0 0 320 58" className="w-full" role="img"
      aria-label={`Key travel: presses at ${mm(lo)}${lo === hi ? '' : `–${mm(hi)}`} mm of ${mm(MAX)} mm`}>
      {[0, 1, 2, 3].map(v => (
        <g key={v}>
          <text x={x(v * 100)} y={11} textAnchor="middle" fontSize={11} fill="var(--color-mute)">{v} mm</text>
          <line x1={x(v * 100)} x2={x(v * 100)} y1={15} y2={19} stroke="var(--color-mute)" />
        </g>
      ))}
      <rect x={x(0)} y={24} width={x(MAX) - x(0)} height={8} rx={2} fill="var(--color-shallow)" />
      {one && k.deadZone > 0 && <rect x={x(MAX - k.deadZone)} y={24} width={x(MAX) - x(MAX - k.deadZone)} height={8} fill="var(--color-mute)" opacity={0.45} />}
      {one && k.release !== k.actuation && <rect x={x(k.release) - 1} y={22} width={3} height={12} fill="var(--color-mute)" />}
      <rect x={x(lo)} y={20} width={Math.max(3, x(hi) - x(lo))} height={16} rx={1} fill="var(--color-deep)" />
      {one && rtOn(k) && (
        <>
          <rect x={x(k.actuation) - (x(k.rtRelease) - x(0))} y={42} width={x(k.rtRelease) - x(0)} height={5} fill="var(--color-select)" />
          <rect x={x(k.actuation)} y={50} width={x(k.rtPress) - x(0)} height={5} fill="var(--color-select)" opacity={0.55} />
        </>
      )}
    </svg>
  )
}
