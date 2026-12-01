// Key map / Fn layer editor: pick what the selected keys send. Saved to the keyboard automatically (App). The Fn layer
// is what a key does while Fn is held; "default" there means the keyboard's own Fn function (or nothing).

import { useId, useMemo, useRef, useState } from 'react'
import { FN_CHOICE, GROUPS } from '../lib/choices.ts'
import { MACRO_PLAY, describeAction } from '../lib/describe.ts'
import { isModifier, keyLabel, usageName } from '../lib/keys.ts'
import { encodeAction, keyCodes, shortcut, type KeyAction, type Layer, type Macro } from '../lib/protocol.ts'
import { Heading } from './Inspector.tsx'

const MOD_USAGES: [number, string][] = [[224, 'Ctrl'], [225, 'Shift'], [226, 'Alt'], [227, 'Win']]

const same = (a: KeyAction, b: KeyAction, layer: Layer, k: number) => encodeAction(a, layer, k).join() === encodeAction(b, layer, k).join()

/** A 'keys' entry split into held modifiers and its main key (the last usage that isn't a modifier, else the last). */
function splitKeys(a: KeyAction) {
  if (a.type !== 'keys') return null
  const codes = keyCodes(a)
  const main = [...codes].reverse().find(c => !isModifier(c)) ?? codes[codes.length - 1]
  return { mods: codes.filter(c => c !== main), main }
}

export function KeyPicker({ layer, selected, targets, keymap, other, macros, pick, locked, note }: {
  layer: Layer
  selected: number[]
  targets: number[] // the selected keys that can change here
  keymap: KeyAction[] // the layer being edited
  other: KeyAction[] // the base layer (when editing Fn) or the Fn layer (when editing the base), for reference
  macros?: (Macro | 'raw' | null)[] // offered as choices (base layer only)
  pick: (a: KeyAction) => void // assigns to every target key
  locked?: string
  note?: string // why some selected keys aren't changed
}) {
  const fnLayer = layer !== 'base'
  const [query, setQuery] = useState('')
  const k0 = targets[0]
  const current = useMemo(() => targets.map(i => keymap[i]), [targets, keymap])
  const shared = useMemo(() => (current.length && current.every((a, n) => same(a, current[0], layer, targets[n])) ? current[0] : null), [current, layer, targets])
  const split = shared && splitKeys(shared)
  const btn = 'rounded-md border px-1.5 py-1 text-xs font-medium leading-tight hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40'
  const own = (i: number) => (fnLayer ? 'Keyboard default' : keyLabel(i))

  return (
    <fieldset disabled={!!locked} className="grid min-w-0 gap-3">
      <Heading selected={selected} />
      {locked && <p className="-mt-2 text-sm text-mute">{locked}</p>}
      {!selected.length && (
        <p className="-mt-2 text-sm text-mute">
          {fnLayer ? 'Click keys on the keyboard to choose what they do while Fn is held.' : 'Click keys on the keyboard to choose which ones to remap.'}
        </p>
      )}
      {note && <p className="-mt-2 text-sm text-mute">{note}</p>}

      {targets.length > 0 && (
        <p className="text-sm">
          <span className="text-mute">{fnLayer ? 'With Fn sends ' : 'Sends '}</span>
          {!shared ? 'different things'
            : shared.type === 'default' && fnLayer ? 'its built-in Fn function, if it has one'
            : describeAction(shared, targets.length === 1 ? own(k0) : 'their own keys').long.replace(/^Key /, '')}
          {targets.length === 1 && other[k0].type !== 'default' && (
            <span className="block text-xs text-mute">{fnLayer ? 'Without Fn' : 'With Fn'}: {describeAction(other[k0]).long}</span>
          )}
        </p>
      )}

      {/* Shortcut on one key: up to two modifiers held with the key (the entry holds up to three key codes). */}
      <div className="flex items-center gap-1.5">
        <span className="mr-1 text-xs font-semibold text-mute">Hold with it</span>
        {MOD_USAGES.map(([u, name]) => {
          const on = !!split?.mods.includes(u)
          const full = !!split && !on && split.mods.length >= 2
          return (
            <button key={name} type="button" aria-pressed={on} disabled={!split || full}
              title={!split ? 'Pick a key first' : full ? 'At most two modifiers' : `Send ${name} together with the key`}
              onClick={() => split && pick(shortcut(on ? split.mods.filter(m => m !== u) : [...split.mods, u], split.main))}
              className={`${btn} px-2.5 ${on ? 'border-select bg-cap' : 'border-line'}`}>
              {name}
            </button>
          )
        })}
      </div>

      {shared?.type === 'macro' && <MacroPlay value={shared} onChange={pick} />}

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!targets.length} onClick={() => pick({ type: 'default' })}
          className={`${btn} px-3 text-sm ${shared?.type === 'default' ? 'border-select bg-cap' : 'border-line'}`}>
          {fnLayer ? 'Keyboard default' : 'Original key'}
        </button>
        <button type="button" disabled={!targets.length} onClick={() => pick({ type: 'disabled' })}
          className={`${btn} px-3 text-sm ${shared?.type === 'disabled' ? 'border-select bg-cap' : 'border-line'}`}>
          {fnLayer ? 'Nothing' : 'Disable'}
        </button>
        <input type="search" value={query} onChange={e => setQuery(e.currentTarget.value)} placeholder="Search keys"
          aria-label="Search keys"
          className="min-w-0 flex-1 rounded-md border border-line bg-cap px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ink" />
      </div>

      {macros && (!query.trim() || 'macros'.includes(query.trim().toLowerCase())) && (
        <section>
          <h3 className="mb-1 text-xs font-semibold text-mute">Macros</h3>
          {macros.some(m => m && m !== 'raw') ? (
            <div className="grid grid-cols-4 gap-1">
              {macros.flatMap((m, i) => (m && m !== 'raw' ? [i] : [])).map(i => {
                const on = shared?.type === 'macro' && shared.index === i
                return (
                  <button key={i} type="button" aria-pressed={on} disabled={!targets.length}
                    onClick={() => pick(shared?.type === 'macro' ? { ...shared, index: i } : { type: 'macro', index: i, mode: 0 })}
                    className={`${btn} ${on ? 'border-select bg-cap' : 'border-line'}`}>
                    Macro {i + 1}
                  </button>
                )
              })}
            </div>
          ) : <p className="text-xs text-mute">No macros yet. Make one on the Macros tab.</p>}
        </section>
      )}
      <ChoiceGroups query={query} disabled={!targets.length} extra={fnLayer ? [] : [FN_CHOICE]}
        isOn={a => shared !== null && (same(shared, a, layer, k0) || (!!split && a.type === 'keys' && keyCodes(a)[0] === split.main))}
        onPick={a => pick(a.type === 'keys' && split?.mods.length ? shortcut(split.mods, keyCodes(a)[0]) : a)} />
    </fieldset>
  )
}

/** The picker's grouped buttons, filtered by `query`. `keysOnly` limits it to keyboard keys (no media / mouse).
 *  Shared with the Advanced and Macros tabs' key choices. */
export function ChoiceGroups({ query, keysOnly, disabled, extra = [], isOn, onPick }: {
  query: string
  keysOnly?: boolean
  disabled?: boolean
  extra?: { label: string; action: KeyAction }[] // appended to the "Keyboard" group
  isOn: (a: KeyAction) => boolean
  onPick: (a: KeyAction) => void
}) {
  const q = query.trim().toLowerCase()
  const groups = GROUPS.map(g => ({
    ...g,
    choices: [...g.choices, ...(g.name === 'Keyboard' ? extra : [])]
      .filter(c => (!keysOnly || c.action.type === 'keys') && (!q || c.label.toLowerCase().includes(q) || g.name.toLowerCase().includes(q))),
  })).filter(g => g.choices.length)
  const btn = 'rounded-md border px-1.5 py-1 text-xs font-medium leading-tight [overflow-wrap:anywhere] hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40'

  return (
    <>
      {groups.map(g => (
        <section key={g.name}>
          <h3 className="mb-1 text-xs font-semibold text-mute">{g.name}</h3>
          <div className="grid grid-cols-4 gap-1">
            {g.choices.map(c => {
              const on = isOn(c.action)
              return (
                <button key={c.label} type="button" aria-pressed={on} disabled={disabled} onClick={() => onPick(c.action)}
                  className={`${btn} ${on ? 'border-select bg-cap' : 'border-line'}`}>
                  {c.label}
                </button>
              )
            })}
          </div>
        </section>
      ))}
      {!groups.length && <p className="text-sm text-mute">Nothing matches “{query}”.</p>}
    </>
  )
}

// A key choice: a button showing the current key that opens the Key map tab's searchable grid in a popover
// (native `popover`: Esc and clicking outside close it).
export function KeySelect({ label, value, onChange, none, narrow, placeholder = 'Different keys' }: {
  label: string; value: number | null; onChange: (usage: number) => void; none?: boolean; narrow?: boolean
  placeholder?: string // shown when value is null
}) {
  const id = useId()
  const pop = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const choose = (usage: number) => { onChange(usage); pop.current?.hidePopover() }
  const name = value === null ? placeholder : value === 0 ? 'None' : usageName(value)

  return (
    <div className={`flex items-center gap-3 ${narrow ? '' : 'justify-between'}`}>
      {!narrow && <span className="text-sm font-medium">{label}</span>}
      <button type="button" popoverTarget={id} aria-label={`${label}: ${name}`}
        className={`${narrow ? 'w-full' : 'w-40'} flex items-center justify-between gap-1 rounded-md border border-line bg-cap px-2 py-1 text-left text-sm hover:border-mute focus-visible:outline-2 focus-visible:outline-ink ${
          value ? '' : 'text-mute'}`}>
        <span className="truncate">{name}</span>
        <svg viewBox="0 0 24 24" className="size-3.5 shrink-0 text-mute" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <div ref={pop} id={id} popover="auto" aria-label={`Choose ${label}`}
        onToggle={e => { if (e.newState === 'open') e.currentTarget.querySelector('input')?.focus() }}
        className="m-auto max-h-[80dvh] w-[min(440px,92vw)] overflow-auto rounded-lg border border-line bg-plate p-3 text-left text-ink shadow-xl backdrop:bg-black/30">
        <div className="grid gap-3">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{label}</h3>
            <input type="search" value={query} onChange={e => setQuery(e.currentTarget.value)} placeholder="Search keys" aria-label="Search keys"
              className="min-w-0 flex-1 rounded-md border border-line bg-cap px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ink" />
            {none && (
              <button type="button" onClick={() => choose(0)}
                className={`rounded-md border px-3 py-1 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink ${value === 0 ? 'border-select bg-cap' : 'border-line'}`}>
                None
              </button>
            )}
          </div>
          <ChoiceGroups query={query} keysOnly isOn={a => a.type === 'keys' && keyCodes(a)[0] === value} onPick={a => a.type === 'keys' && choose(keyCodes(a)[0])} />
        </div>
      </div>
    </div>
  )
}

// How a key plays its macro (key entry byte 1, official names): the macro's own repeat count (set on the Macros tab),
// until the key is pressed again, or while the key is held.
function MacroPlay({ value, onChange }: { value: Extract<KeyAction, { type: 'macro' }>; onChange: (a: KeyAction) => void }) {
  const field = 'rounded-md border border-line bg-cap px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ink'
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs font-semibold text-mute">Play</span>
      <select value={value.mode} aria-label="How the macro plays" className={field}
        onChange={e => onChange({ ...value, mode: Number(e.currentTarget.value) })}>
        {Object.entries(MACRO_PLAY).map(([m, label]) => <option key={m} value={m}>{label}</option>)}
        {!(value.mode in MACRO_PLAY) && <option value={value.mode}>mode {value.mode}</option>}
      </select>
    </label>
  )
}
