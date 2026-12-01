// Advanced keys: DKS, Tap / Hold (MT), Toggle, Rapid fire and Snap Key. The function lives in the key's mode byte
// (magnetic table 7); its data in the key map layers and other magnetic tables (lib/board.ts). Edits go to the whole
// board; App runs them through `tidy`, and `saveBoard` writes them in a safe order.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { keyLabel, usageName } from '../lib/keys.ts'
import { advancedCount, entry, setEntry, setKind, setMagnet, snapPartner, type Board } from '../lib/board.ts'
import {
  MT_TIME, TRAVEL, advKind, decodeAction, dksByte, dksCells, dksHold, dksHoldAt, dksToggle, encodeAction, plainKey,
  type AdvKind, type DksCell,
} from '../lib/protocol.ts'
import { describeAction, mm } from '../lib/describe.ts'
import { Heading } from './Inspector.tsx'
import { KeySelect } from './KeyPicker.tsx'
import { ResetIcon } from './TravelEditor.tsx'

type Mode = Exclude<AdvKind, 'normal'>

// Small line icons (24 × 24, currentColor).
const icon = (paths: ReactNode) => (
  <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {paths}
  </svg>
)
const MODES: { k: Mode; label: string; help: string; needs?: string; icon: ReactNode }[] = [
  { k: 'dks', label: 'DKS', needs: 'Select one key', help: 'Dynamic keystroke: up to 4 keys, each tapped or held at different points of the press.',
    icon: icon(<><path d="M12 3v18" /><path d="M8 6h8M9 11h6M10 16h4" /></>) },
  { k: 'mt', label: 'Tap / Hold', help: 'Tap sends one key, holding it sends another (e.g. tap Esc, hold Ctrl).',
    icon: icon(<><circle cx="5" cy="12" r="2" fill="currentColor" /><path d="M11 12h8" /><circle cx="19" cy="12" r="2" /></>) },
  { k: 'tglHold', label: 'Toggle', help: 'A tap keeps the key held down until you tap it again.',
    icon: icon(<><rect x="2" y="7" width="20" height="10" rx="5" /><circle cx="16" cy="12" r="2.5" fill="currentColor" /></>) },
  { k: 'tglFire', label: 'Rapid fire', help: 'While held, the key is pressed over and over (turbo).',
    icon: icon(<><path d="M5 12h2M10 12h2M15 12h2M20 12h0" /><path d="M4 7l3 5-3 5" /></>) },
  { k: 'snap', label: 'Snap Key', needs: 'Select exactly two keys', help: 'Two keys (e.g. A and D): while both are held, the last one pressed wins.',
    icon: icon(<><path d="M9 12H2m3-3-3 3 3 3" /><path d="M15 12h7m-3-3 3 3-3 3" /></>) },
]

export function AdvancedEditor({ selected, board, edit, locked }: {
  selected: number[]
  board: Board
  edit: (change: (b: Board) => Board) => void
  locked?: string
}) {
  const kinds = new Set(selected.map(i => advKind(board.magnet[i])))
  const kind = kinds.size === 1 ? [...kinds][0] : null
  const now = !selected.length ? 'Select keys on the keyboard.'
    : !kind ? 'Mixed functions selected.'
    : `Currently: ${MODES.find(m => m.k === kind)?.label ?? 'normal key'}`
  const used = advancedCount(board)
  const partners = selected.flatMap(i => { const p = snapPartner(board, i); return p !== undefined && !selected.includes(p) ? [p] : [] })
  const editKeys = (change: (b: Board, k: number) => Board) => edit(b => selected.reduce(change, b))

  const choose = (k: AdvKind) => {
    if (k === 'snap') {
      if (selected.length !== 2) return
      return edit(b => setKind(b, selected[0], 'snap', selected[1]))
    }
    if (k === 'dks' && selected.length !== 1) return
    editKeys((b, i) => (advKind(b.magnet[i]) === k ? b : setKind(b, i, k)))
  }

  const same = <T,>(xs: T[]) => (xs.every(x => x === xs[0]) ? xs[0] : null)
  const binding = (layer: number) => same(selected.map(i => { const a = decodeAction(entry(board, layer, i), 'base', i); return a.type === 'keys' ? a.codes.find(Boolean) ?? 0 : -1 }))
  const setBinding = (layer: number, u: number) => editKeys((b, i) => setEntry(b, layer, i, encodeAction(plainKey(u), 'base', i)))

  return (
    <fieldset disabled={!!locked} className="grid min-w-0 gap-4">
      <Heading selected={selected} />
      {locked && <p className="-mt-2 text-sm text-mute">{locked}</p>}
      {/* Always one line, so the panel doesn't jump when the selection changes. */}
      <p className="-mt-2 truncate text-sm text-mute">{now}</p>

      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Advanced function</span>
          <button type="button" disabled={!selected.some(i => advKind(board.magnet[i]) !== 'normal')} onClick={() => choose('normal')}
            className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40">
            <ResetIcon /> Normal key
          </button>
        </div>
        <div role="radiogroup" aria-label="Advanced function" className="grid grid-cols-5 gap-1">
          {MODES.map(m => {
            const wrongCount = (m.k === 'snap' && selected.length !== 2) || (m.k === 'dks' && selected.length !== 1)
            return (
              <button key={m.k} type="button" role="radio" aria-checked={kind === m.k}
                disabled={!selected.length || (kind !== m.k && wrongCount)} onClick={() => choose(m.k)}
                title={wrongCount && m.needs ? `${m.label}: ${m.needs.toLowerCase()}` : m.help}
                className={`flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[11px] leading-tight hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40 ${
                  kind === m.k ? 'border-select bg-cap' : 'border-line'}`}>
                {m.icon}{m.label}
              </button>
            )
          })}
        </div>
        <dl className="grid gap-1 rounded-md bg-cap px-3 py-2 text-xs">
          {MODES.map(m => (
            <div key={m.k}><dt className="inline font-medium">{m.label}: </dt><dd className="inline text-mute">{m.help}{m.needs && ` ${m.needs}.`}</dd></div>
          ))}
        </dl>
        <p className="text-xs text-mute">{used} {used === 1 ? 'key uses' : 'keys use'} an advanced function in this profile.</p>
      </div>

      {kind === 'mt' && (
        <>
          <KeySelect label="Tap" value={binding(1)} onChange={u => setBinding(1, u)} />
          <KeySelect label="Hold" value={binding(0)} onChange={u => setBinding(0, u)} />
          <HoldTime value={same(selected.map(i => board.magnet[i].mtTime))}
            onChange={t => editKeys((b, i) => setMagnet(b, i, m => ({ ...m, mtTime: t })))} />
        </>
      )}
      {(kind === 'tglHold' || kind === 'tglFire') && (
        <KeySelect label={kind === 'tglHold' ? 'Key to toggle' : 'Key to repeat'} value={binding(0)} onChange={u => setBinding(0, u)} />
      )}
      {kind === 'snap' && (
        <p className="-mt-2 text-xs text-mute">
          {[...new Set(selected.map(i => { const p = snapPartner(board, i); return p === undefined ? keyLabel(i) : [keyLabel(Math.min(i, p)), keyLabel(Math.max(i, p))].join(' + ') }))].join(', ')}
          {partners.length > 0 && ' (the other key of the pair changes too)'}
        </p>
      )}
      {kind === 'dks' && selected.length === 1 && <DksEditor k={selected[0]} board={board} edit={edit} />}
    </fieldset>
  )
}

// Hold time in ms (the keyboard stores it in 10 ms steps).
function HoldTime({ value, onChange }: { value: number | null; onChange: (tenMs: number) => void }) {
  const ms = value === null ? null : value * 10
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Hold time</span>
        <span className="text-sm">{ms === null ? 'different' : `${ms} ms`}</span>
      </div>
      <input type="range" aria-label="Hold time" min={MT_TIME.min} max={MT_TIME.max} step={10} value={ms ?? MT_TIME.default}
        onChange={e => onChange(Math.max(1, Math.round(Number(e.currentTarget.value) / 10)))}
        className={`mt-1 w-full accent-[var(--color-deep)] ${ms === null ? 'opacity-50' : ''}`} />
      <p className="text-xs text-mute">Hold longer than this to get the hold key<br />{MT_TIME.min}–{MT_TIME.max} ms</p>
    </div>
  )
}

// DKS: one travel point and a 4 × 4 grid (bound keys × stages), like the official DKS editor. Clicking a cell toggles a
// tap; dragging from one cell to a later one holds the key from the first stage and releases it where you let go.
const STAGES = [['Press', '↓'], ['Bottom', '⤓'], ['Lift', '↑'], ['Release', '⤒']]
const CELL_NAMES: Record<DksCell, string> = { 0: 'nothing', 1: 'tap', 2: 'hold, released next stage', 3: 'hold' }

// What a DKS cell draws: a dot for a press (a tap, or the start of a hold), bar halves for a hold passing through, and a
// tick where a hold is released.
function cellMarks(cells: DksCell[], stage: number) {
  const v = cells[stage]
  const heldBefore = stage > 0 && cells[stage - 1] >= 2
  return { dot: v === 1 || (v >= 2 && !heldBefore), left: heldBefore, right: v >= 2, tick: heldBefore && v < 2 }
}

function DksEditor({ k, board, edit }: { k: number; board: Board; edit: (change: (b: Board) => Board) => void }) {
  const m = board.magnet[k]
  const rows = [0, 1, 2, 3].map(r => ({ action: decodeAction(entry(board, r, k), 'base', k), cells: dksCells(m.dks[r]) }))
  const setCells = (r: number, f: (c: DksCell[]) => DksCell[]) =>
    edit(b => setMagnet(b, k, x => ({ ...x, dks: x.dks.map((v, i) => (i === r ? dksByte(f(dksCells(v))) : v)) as typeof x.dks })))
  // Like the official editor: click = tap on/off (or remove the hold it's part of); drag from one cell to a later one =
  // hold from the first stage, released at the cell you let go on. While dragging, the row shows the result as a
  // preview. The ref is the source of truth: pointer events can arrive faster than React re-renders.
  type Drag = { row: number; from: number; to: number }
  const dragRef = useRef<Drag | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const moveDrag = (d: Drag | null) => { dragRef.current = d; setDrag(d) }
  useEffect(() => {
    const up = () => {
      const d = dragRef.current
      if (!d) return
      moveDrag(null)
      setCells(d.row, c => (d.to > d.from ? dksHold(c, d.from, d.to) : dksToggle(c, d.from)))
    }
    window.addEventListener('pointerup', up)
    return () => window.removeEventListener('pointerup', up)
  })
  const [hover, setHover] = useState<{ row: number; stage: number } | null>(null)
  const preview = (row: number, c: DksCell[]) =>
    drag ? (drag.row === row && drag.to > drag.from ? dksHold(c, drag.from, drag.to) : c)
    : hover?.row === row ? dksToggle(c, hover.stage) : c
  const point = m.dksTravel || TRAVEL.defaultDks

  return (
    <div className="grid gap-3">
      <div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Trigger point</span>
          <span className="text-sm">{mm(point)} mm</span>
        </div>
        <input type="range" aria-label="DKS trigger point" min={TRAVEL.dks.min} max={TRAVEL.dks.max} step={5} value={point}
          onChange={e => edit(b => setMagnet(b, k, x => ({ ...x, dksTravel: Number(e.currentTarget.value) })))} className="mt-1 w-full accent-[var(--color-deep)]" />
        <p className="text-xs text-mute">Press and Release happen at this depth; Bottom and Lift at the bottom · {mm(TRAVEL.dks.min)}–{mm(TRAVEL.dks.max)} mm</p>
      </div>
      <div role="grid" aria-label="Dynamic keystroke actions" className="grid grid-cols-[minmax(0,1fr)_repeat(4,2.75rem)] items-center gap-y-1 text-center">
        <div role="row" className="contents">
          <span role="columnheader" className="text-left text-xs text-mute">Key</span>
          {STAGES.map(([name, ic]) => (
            <span key={name} role="columnheader" className="text-xs leading-tight"><span aria-hidden className="block">{ic}</span>{name}</span>
          ))}
        </div>
        {rows.map(({ action, cells }, r) => {
          const usage = action.type === 'keys' ? action.codes.find(Boolean) ?? 0 : 0
          const combo = action.type === 'keys' && action.codes.filter(Boolean).length > 1
          const bound = action.type !== 'disabled' && (action.type !== 'keys' || usage > 0)
          return (
            <div key={r} role="row" className="contents">
              <div role="gridcell" className="pr-2">
                {combo || (bound && action.type !== 'keys')
                  ? <span className="block truncate text-left text-sm" title="Set by another driver; pick a key to replace it">{describeAction(action, keyLabel(k)).short}</span>
                  : <KeySelect label={`Key ${r + 1}`} value={usage} none narrow
                      onChange={u => edit(b => {
                        const next = setEntry(b, r, k, u ? encodeAction(plainKey(u), 'base', k) : [0, 0, 0, 0])
                        return u ? next : setMagnet(next, k, x => ({ ...x, dks: x.dks.map((v, i) => (i === r ? 0 : v)) as typeof x.dks })) // None: clear its cells
                      })} />}
              </div>
              {STAGES.map(([name], stage) => {
                const now = cellMarks(cells, stage), next = cellMarks(preview(r, cells), stage)
                const mark = (x: keyof typeof now) => (now[x] || next[x] ? (now[x] === next[x] ? 'bg-deep' : 'bg-deep opacity-35') : null)
                const dot = mark('dot'), left = mark('left'), right = mark('right'), tick = mark('tick')
                return (
                  <button key={name} type="button" role="gridcell" disabled={!bound}
                    onPointerDown={e => {
                      if (e.button !== 0 || !bound) return // disabled buttons still get pointer events
                      e.currentTarget.releasePointerCapture(e.pointerId) // so the cells under the pointer get pointerenter
                      moveDrag({ row: r, from: stage, to: stage })
                    }}
                    onPointerEnter={() => {
                      if (bound) setHover({ row: r, stage })
                      const d = dragRef.current
                      if (d?.row === r) moveDrag({ ...d, to: Math.max(d.from, stage) })
                    }}
                    onPointerLeave={() => setHover(null)}
                    onClick={e => { if (e.detail === 0) setCells(r, c => dksToggle(c, stage)) }} // Enter / Space
                    aria-label={`Key ${r + 1}, ${name}: ${CELL_NAMES[cells[stage]]}${dksHoldAt(cells, stage) ? '' : now.tick ? ', released here' : ''}`}
                    className="relative h-8 touch-none rounded focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-30">
                    {left && <span className={`absolute top-1/2 left-0 h-1.5 w-1/2 -translate-y-1/2 ${left}`} />}
                    {right && <span className={`absolute top-1/2 right-0 h-1.5 w-1/2 -translate-y-1/2 ${right}`} />}
                    {dot && <span className={`relative inline-block size-3 rounded-full align-middle ${dot}`} />}
                    {tick && !dot && <span className={`relative inline-block h-3 w-1 align-middle ${tick}`} />}
                    {!dot && !left && !right && <span className="text-mute">+</span>}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
      {/* Legend drawn with the same marks as the cells, so it reads at a glance. */}
      <div className="grid gap-1 rounded-md bg-cap px-3 py-2 text-xs text-mute">
        <p className="flex items-center gap-1.5">
          <span className="inline-block size-3 shrink-0 rounded-full bg-deep" />
          <span><b className="font-medium text-ink">Click</b> a cell: tap (press and release) on or off.</span>
        </p>
        <p className="flex items-center gap-1.5">
          <span className="relative inline-flex w-9 shrink-0 items-center"><span className="size-3 rounded-full bg-deep" /><span className="h-1.5 flex-1 bg-deep" /><span className="h-3 w-1 bg-deep" /></span>
          <span><b className="font-medium text-ink">Drag</b> to a later cell: hold, released where you let go.</span>
        </p>
        <p>Click a hold to remove it. Bound keys: {rows.filter(x => x.action.type === 'keys' && x.action.codes.some(Boolean)).map(x => x.action.type === 'keys' ? usageName(x.action.codes.find(Boolean)!) : '').join(', ') || 'none'}.</p>
      </div>
    </div>
  )
}
