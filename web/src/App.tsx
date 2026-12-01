import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import { useKeyboard, type Connection, type Write, type Writer } from './ui/useKeyboard.ts'
import { Keyboard, Presets, type Cap } from './ui/Keyboard.tsx'
import { TravelEditor } from './ui/TravelEditor.tsx'
import { BackupDialog } from './ui/BackupDialog.tsx'
import { SettingsEditor } from './ui/SettingsEditor.tsx'
import { PROFILES, type Backup, type Regions, type RestoreReport } from './lib/backup.ts'
import { describeAction, mm } from './lib/describe.ts'
import {
  advKind, decodeAction, decodeInfo, decodeLayer, decodeMacros, decodeMagnet, decodeOptions, decodeReportRate, defaultEntry,
  encodeLayer, encodeMacros, encodeOptions, encodeReportRate, resetTravel, rtOn,
  type KeyAction, type KeyMagnet, type Macro, type MagnetRegions, type Options, } from './lib/protocol.ts'
import { FN_KEY, KEYS, type Key } from './lib/keys.ts'
import { combine, type SaveState } from './lib/saver.ts'
import { useLive, useLiveRegion } from './ui/useLiveRegion.ts'
import { clearAdvanced, entry, saveBoard, setAction, setEntry, setMagnet, tidy, type Board } from './lib/board.ts'
import { KeyPicker } from './ui/KeyPicker.tsx'
import { AdvancedEditor } from './ui/AdvancedEditor.tsx'
import { ThemeSwitch } from './ui/theme.tsx'
import { MacroEditor } from './ui/MacroEditor.tsx'
import type { Transport } from './lib/hid.ts'

const TABS = ['Actuation & RT', 'Key map', 'Fn layer', 'Advanced', 'Macros', 'Settings'] as const
type Tab = (typeof TABS)[number]
type Slot = Macro | 'raw' | null

// Bottom line of a cap: "RT 0.10" when press = release, else "↓.30 ↑.50" (short enough for a 1u key).
const rtLabel = (m: KeyMagnet) =>
  !rtOn(m) ? undefined : m.rtPress === m.rtRelease ? `RT ${mm(m.rtPress)}` : `↓${mm(m.rtPress).replace(/^0/, '')} ↑${mm(m.rtRelease).replace(/^0/, '')}`

// Actuation range on the X65HE (official driver): 0.10–3.30 mm → depth 0–1.
const depthOf = (actuation: number) => Math.min(1, Math.max(0, (actuation - 10) / 320))

const KIND_SHORT: Record<string, string> = { dks: 'DKS', mt: 'Tap/Hold', tglHold: 'Toggle', tglFire: 'Fire', snap: 'Snap' }
// Advanced functions that use the key map entry (edited on the Advanced tab, locked on the Key map tab).
const USES_KEYMAP = new Set(['dks', 'mt', 'tglHold', 'tglFire'])


export default function App() {
  const kb = useKeyboard()
  return kb.conn.kind === 'device' || kb.conn.kind === 'file' ? (
    // Keyed by profile and generation: a profile switch or re-read starts fresh editors (old pending saves are refused).
    <Workspace key={`${kb.conn.profile}:${kb.conn.gen}`} conn={kb.conn} regions={kb.conn.regions} profile={kb.conn.profile} close={kb.close}
      reload={kb.reload} saveBackup={kb.saveBackup} write={kb.writerFor(kb.conn.gen)} exclusive={kb.exclusive}
      restoreBackup={kb.restoreBackup} switchProfile={kb.switchProfile} />
  ) : (
    <ConnectScreen conn={kb.conn} connect={kb.connect} openFile={kb.openFile} />
  )
}

function ConnectScreen({ conn, connect, openFile }: {
  conn: Connection
  connect: () => void
  openFile: (f: File) => void
}) {
  const busy = conn.kind === 'busy'
  return (
    <main className="mx-auto flex h-dvh max-w-6xl flex-col px-4 py-8">
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-[clamp(2rem,5vw,3.25rem)] font-semibold leading-none font-stretch-[80%]">ATTACK SHARK X65HE</h1>
        <ThemeSwitch />
      </div>
      <p className="mt-3 max-w-[60ch] text-mute">
        Tune actuation, rapid trigger and key mapping on your Attack Shark X65HE. Use Chrome or Edge, and close the official
        driver (qmk.top) first: only one app can talk to the keyboard at a time.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={connect}
          disabled={busy}
          className="rounded-lg bg-ink px-5 py-2.5 font-semibold text-plate focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60"
        >
          {busy ? conn.message : 'Connect keyboard'}
        </button>
        <label className="cursor-pointer rounded-lg border border-line px-5 py-2.5 font-medium focus-within:outline-2 focus-within:outline-ink">
          Open backup file
          <input type="file" accept=".json,application/json" className="sr-only" onChange={e => e.target.files?.[0] && openFile(e.target.files[0])} />
        </label>
      </div>
      {conn.kind === 'idle' && conn.message && <p role="alert" className="mt-4 max-w-[60ch] text-write">{conn.message}</p>}
      <div className="mt-8 min-h-0 flex-1 opacity-50" aria-hidden>
        <Keyboard cap={k => ({ legend: k.label })} selected={new Set()} setSelected={() => {}} disabled />
      </div>
    </main>
  )
}

type Status = { kind: 'idle' } | { kind: 'busy' | 'done' | 'error'; message: string }

function Workspace({ conn, regions, profile, close, reload, saveBackup, write, exclusive, restoreBackup, switchProfile }: {
  conn: Extract<Connection, { kind: 'device' | 'file' }>
  regions: Regions
  profile: number
  close: () => void
  reload?: () => void
  saveBackup: () => void
  write: Writer // must run inside `exclusive`
  exclusive: <T>(job: () => Promise<T>) => Promise<T>
  restoreBackup: (b: Backup) => Promise<RestoreReport>
  switchProfile: (p: number) => Promise<void>
}) {
  const [backups, setBackups] = useState(false)
  const [tab, setTab] = useState<Tab>('Actuation & RT')
  // Each tab keeps its own selection, so selecting keys to remap doesn't carry over to rapid trigger and back.
  // Actuation starts with every key selected: travel settings are usually the same for the whole board.
  const [selections, setSelections] = useState<Partial<Record<Tab, Set<number>>>>(() => ({ 'Actuation & RT': new Set(KEYS.map(k => k.index)) }))
  const selected = selections[tab] ?? new Set<number>()
  const setSelected = (u: SetStateAction<Set<number>>) =>
    setSelections(prev => {
      const cur = prev[tab] ?? new Set<number>()
      return { ...prev, [tab]: typeof u === 'function' ? u(cur) : u }
    })
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  // useMemo: decode only when the raw bytes change, not on every render.
  const d = useMemo(() => ({
    info: regions.info && decodeInfo(regions.info),
    rate: regions.reportRate && decodeReportRate(regions.reportRate),
    options: regions.options && decodeOptions(regions.options),
    fnWin: regions.fnWin && decodeLayer(regions.fnWin, 'fnWin'),
    fnMac: regions.fnMac && decodeLayer(regions.fnMac, 'fnMac'),
    macros: regions.macros && decodeMacros(regions.macros),
  }), [regions])

  // Each editor reports its own save state; the status line shows them combined, so an error in one region isn't
  // replaced by another region's "saved" (lib/saver.ts combine). The ref keeps them across renders without re-rendering.
  const saveStates = useRef(new Map<string, SaveState>())
  const reporter = (editor: string) => (st: SaveState) => {
    saveStates.current.set(editor, st)
    const all = combine([...saveStates.current.values()])
    setStatus(all === 'saving' ? { kind: 'busy', message: 'Saving to the keyboard…' }
      : all === 'saved' ? { kind: 'done', message: 'Saved to the keyboard.' }
      : all ? { kind: 'error', message: all.message } : { kind: 'idle' })
  }

  // The active profile (4 key map layers + magnetic switch settings) is edited and saved as one board, so the
  // cross-key rules (lib/board.ts) always hold and writes happen in a safe order.
  const savedBoard = useMemo<Board | undefined>(() => {
    const { km0, km1, km2, km3, mode, actuation, release, rtPress, rtRelease, dksTravel, mtTime, deadZone, snap, dksActions, switchType } = regions
    if (!km0 || !km1 || !km2 || !km3 || !mode || !actuation || !release || !rtPress || !rtRelease || !dksTravel || !mtTime || !deadZone || !snap || !dksActions || !switchType) return undefined
    return { layers: [km0, km1, km2, km3], magnet: decodeMagnet({ mode, actuation, release, rtPress, rtRelease, dksTravel, mtTime, deadZone, snap, dksActions, switchType } as MagnetRegions) }
  }, [regions])
  // One lock for every keyboard operation (ui/useKeyboard.ts); single-region editors take it per write.
  const lockedWrite: Write = (name, makeAfter) => exclusive(() => write.one(name, makeAfter))
  const savedRef = useRef(savedBoard)
  useEffect(() => { savedRef.current = savedBoard }, [savedBoard]) // what the keyboard holds, for saveBoard to pause advanced keys whose data changes
  const boardEd = useLive<Board>(savedBoard, b => exclusive(() => saveBoard(write.one, write.batch, b, savedRef.current)), reporter('board'))
  const editBoard = (change: (b: Board) => Board) => boardEd.edit(b => tidy(change(b)))
  const board = boardEd.value
  const keymap = useMemo(() => board && decodeLayer(board.layers[0], 'base'), [board])

  const fnWinEd = useLiveRegion<KeyAction>('fnWin', d.fnWin, (raw, v) => encodeLayer(raw, v, 'fnWin'), lockedWrite, reporter('fnWin'))
  const fnMacEd = useLiveRegion<KeyAction>('fnMac', d.fnMac, (raw, v) => encodeLayer(raw, v, 'fnMac'), lockedWrite, reporter('fnMac'))
  const [fnSys, setFnSys] = useState<'fnWin' | 'fnMac'>(d.options?.os === 1 ? 'fnMac' : 'fnWin')
  const fnEd = fnSys === 'fnWin' ? fnWinEd : fnMacEd
  const fnLayer = fnEd.values

  const macroEd = useLive<Slot[]>(d.macros, m => lockedWrite('macros', before => encodeMacros(before, m)), reporter('macros'))
  const rateEd = useLive<number>(d.rate, hz => lockedWrite('reportRate', before => encodeReportRate(before, hz)), reporter('reportRate'))
  const optEd = useLive<Options>(d.options, o => lockedWrite('options', before => encodeOptions(before, o)), reporter('options'))

  const changed = new Set(board && savedBoard ? KEYS.filter(k => JSON.stringify(board.magnet[k.index]) !== JSON.stringify(savedBoard.magnet[k.index])).map(k => k.index) : [])

  const [switching, setSwitching] = useState(false)
  const locked =
    switching ? 'Switching profile…'
    : conn.kind === 'file' ? 'You’re viewing a backup file. Connect the keyboard to change values.'
    : d.info && !d.info.known ? 'Editing is off: this isn’t an Attack Shark X65HE.'
    : d.info && d.info.stepsPerMm !== 100 ? 'Editing is off: this firmware uses a different travel precision.'
    : undefined

  const editMagnet = (change: (m: KeyMagnet) => KeyMagnet) => editBoard(b => [...selected].reduce((x, k) => setMagnet(x, k, change), b))
  // Reset the profile to defaults with ordinary writes (never the factory-reset command): every key back to a normal
  // key with its own key, factory travel and rapid trigger off. Switch types, Fn layers, macros and settings are kept.
  const resetAll = () => editBoard(b => KEYS.reduce((x, { index: k }) => {
    let y = clearAdvanced(x, k)
    y = setEntry(y, 0, k, defaultEntry('base', k))
    for (const l of [1, 2, 3]) y = setEntry(y, l, k, [0, 0, 0, 0])
    return setMagnet(y, k, m => ({ ...resetTravel(m), dksTravel: 0, mtTime: 0, dks: [0, 0, 0, 0] }))
  }, b))

  // Keys that can't be changed in the current tab.
  const advancedOnKeymap = new Set(board ? KEYS.filter(k => USES_KEYMAP.has(advKind(board.magnet[k.index]) ?? '')).map(k => k.index) : [])
  // Keys that send Fn in the key map (layer 0). Fn isn't tied to one physical key: it can be remapped on the Key map tab.
  const fnKeys = new Set(board ? KEYS.filter(k => entry(board, 0, k.index).join() === '10,1,0,0').map(k => k.index) : [])
  // Fn-layer "system keys" (Fn lock, Win lock, Windows/Mac mode, lighting, factory reset on Space), which the official
  // driver locks, can be remapped here; "Keyboard default" gives the built-in function back. Only the keys that send
  // Fn stay locked (Fn+Fn can't be pressed).
  const lockedKeys = tab === 'Fn layer' ? fnKeys
    : tab === 'Key map' ? advancedOnKeymap // Fn can be remapped here (the firmware allows it; an early official driver did)
    : tab === 'Advanced' ? new Set([FN_KEY]) : undefined
  const sel = [...selected].sort((a, b) => a - b)
  // Without a key sending Fn in the key map, the Fn layer (media keys, Win lock, …) can't be reached from the keyboard.
  const noFn = !!board && !fnKeys.size
  const targets = sel.filter(i => !lockedKeys?.has(i))
  const pickKey = (a: KeyAction) => editBoard(b => targets.reduce((x, k) => {
    // Picking the key's own key gives the factory entry back (not a copy of it in another byte order).
    const own = KEYS.find(key => key.index === k)?.usage
    const plain = a.type === 'keys' && a.codes.filter(Boolean).length === 1 && a.codes.find(Boolean) === own
    return setAction(x, k, plain ? { type: 'default' } : a)
  }, b))
  const pickFn = (a: KeyAction) => fnEd.edit(new Set(targets), () => a)

  // Warn before closing the tab while values are still being saved.
  const unsaved = status.kind === 'busy' || board !== savedBoard || fnWinEd.values !== d.fnWin || fnMacEd.values !== d.fnMac
    || macroEd.value !== d.macros || rateEd.value !== d.rate || optEd.value !== d.options
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  const changeProfile = async (p: number) => {
    if (p === profile || unsaved) return
    setSwitching(true)
    setStatus({ kind: 'busy', message: `Switching to profile ${p + 1}…` })
    try {
      await switchProfile(p)
      setSelections({})
      setStatus({ kind: 'done', message: `Profile ${p + 1} is active.` })
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setSwitching(false)
    }
  }

  const cap = (k: Key): Cap => {
    const m = board?.magnet[k.index]
    const kind = m && advKind(m)
    if (tab === 'Actuation & RT' && m) {
      if (kind === 'dks') return { legend: k.label, top: 'DKS', marked: changed.has(k.index) }
      return { legend: k.label, top: mm(m.actuation), bottom: rtLabel(m), depth: depthOf(m.actuation), marked: changed.has(k.index) }
    }
    if (tab === 'Key map' && kind && USES_KEYMAP.has(kind)) return { legend: KIND_SHORT[kind], bottom: k.label }
    const a = keymap?.[k.index]
    if (tab === 'Key map' && a && a.type !== 'default') return { legend: describeAction(a, k.label).short, bottom: k.label, marked: true }
    if (tab === 'Fn layer') {
      const f = fnLayer?.[k.index]
      // Show only what Fn + key does (custom ones marked), not the key's own name. A key that does nothing is blank,
      // whether it's empty by default or turned off.
      if (f && f.type !== 'default') return { legend: f.type === 'disabled' ? '' : describeAction(f).short, marked: true }
      const built = decodeAction(defaultEntry(fnSys, k.index), 'base', k.index)
      return { legend: built.type === 'disabled' ? '' : describeAction(built, k.label).short }
    }
    if (tab === 'Advanced' && kind && kind !== 'normal') return { legend: KIND_SHORT[kind] ?? '?', bottom: k.label, marked: true }
    return { legend: k.label }
  }

  const statusLine = (extra = '') => status.kind !== 'idle' && (
    <p role={status.kind === 'error' ? 'alert' : 'status'} className={`shrink-0 text-sm ${status.kind === 'error' ? 'text-write' : 'text-mute'} ${extra}`}>
      {status.message}
    </p>
  )
  const fnLayers: [string, KeyAction[] | undefined][] = [['Fn (Win)', fnWinEd.values], ['Fn (Mac)', fnMacEd.values]]

  return (
    <div className="mx-auto flex h-dvh max-w-[1920px] flex-col overflow-hidden px-4 pb-4">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-3">
        <h1 className="text-2xl font-semibold font-stretch-[80%]">ATTACK SHARK X65HE</h1>
        {d.info && <span className="text-mute">Firmware {d.info.firmware}</span>}
        {rateEd.value !== undefined && <span className="text-mute">{rateEd.value >= 1000 ? `${rateEd.value / 1000} kHz` : `${rateEd.value} Hz`}</span>}
        <div role="radiogroup" aria-label="On-board profile" className="flex items-center gap-1">
          <span className="mr-1 text-sm text-mute">Profile</span>
          {Array.from({ length: PROFILES }, (_, p) => (
            <button key={p} type="button" role="radio" aria-checked={p === profile}
              disabled={conn.kind !== 'device' || switching || (unsaved && p !== profile)}
              title={conn.kind !== 'device' ? 'This backup holds one profile' : unsaved ? 'Wait until changes are saved' : `Make profile ${p + 1} active`}
              onClick={() => changeProfile(p)}
              className={`size-7 rounded-md text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ink disabled:cursor-not-allowed ${
                p === profile ? 'bg-ink text-plate' : 'border border-line text-mute hover:text-ink disabled:opacity-40'}`}>
              {p + 1}
            </button>
          ))}
        </div>
        {conn.kind === 'file' && <span className="text-mute">Viewing {conn.name}, keyboard not connected</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ThemeSwitch />
          <HeaderButton onClick={() => setBackups(true)}>Backups</HeaderButton>
          {reload && <HeaderButton onClick={reload}>Read again</HeaderButton>}
          <HeaderButton onClick={close}>{conn.kind === 'device' ? 'Disconnect' : 'Close file'}</HeaderButton>
        </div>
      </header>

      {d.info && !d.info.known && (
        <p role="alert" className="mt-3 shrink-0 text-write">
          This keyboard reports device id {d.info.id}, which isn’t an X65HE ({2268}). Values may be wrong; don’t change anything.
        </p>
      )}

      {/* Tabs and content share one centred block (keyboard 900 px + gap + panel 380 px), so the tabs start where the keyboard starts. */}
      <div className="mx-auto flex min-h-0 w-full flex-1 flex-col lg:max-w-[1296px]">
        <nav role="tablist" aria-label="Sections" className="mt-3 flex shrink-0 gap-1 overflow-x-auto">
          {TABS.map(t => (
            <button
              key={t}
              role="tab"
              type="button"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-ink ${
                tab === t ? 'bg-ink text-plate' : 'text-mute hover:text-ink'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>

        {tab === 'Macros' ? (
          <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 pb-1">
            {macroEd.value
              ? <MacroEditor macros={macroEd.value} keymap={keymap} fnLayers={fnLayers} edit={macroEd.edit} locked={locked} unassign={slot => {
                  const plays = (a: KeyAction) => a.type === 'macro' && a.index === slot
                  editBoard(b => KEYS.reduce((x, { index: k }) => (keymap && plays(keymap[k]) ? setAction(x, k, { type: 'default' }) : x), b))
                  for (const [ed, layer] of [[fnWinEd, fnWinEd.values], [fnMacEd, fnMacEd.values]] as const)
                    if (layer) ed.edit(new Set(layer.flatMap((a, i) => (plays(a) ? [i] : []))), () => ({ type: 'default' }))
                }} />
              : <p className="text-mute">No macros in this backup.</p>}
            {statusLine()}
          </div>
        ) : tab === 'Settings' ? (
          <section className="mt-4 min-h-0 w-full max-w-xl flex-1 overflow-y-auto pb-4 [scrollbar-gutter:stable]">
            <SettingsEditor rate={rateEd.value} editRate={hz => rateEd.edit(() => hz)} options={optEd.value} editOptions={optEd.edit}
              transport={conn.kind === 'device' && !locked ? (conn as { transport: Transport }).transport : undefined}
              locked={locked} saveBackup={saveBackup} resetAll={resetAll} />
            {statusLine('mt-5 border-t border-line pt-3')}
          </section>
        ) : (
          // Wide screens: keyboard left, settings panel right. Narrow screens: panel under the keyboard.
          <div className="mt-3 flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:items-start">
            {/* Keyboard column: the board keeps its shape and only shrinks when the window is short; quick-select below it. */}
            <div className="flex min-h-0 shrink flex-col gap-3 lg:max-h-full lg:min-w-0 lg:max-w-[900px] lg:flex-1">
              <div className="aspect-[3.05] min-h-0 shrink">
                <Keyboard cap={cap} selected={selected} setSelected={setSelected} locked={lockedKeys} />
              </div>
              <Presets selected={selected} setSelected={setSelected} locked={lockedKeys} />
            </div>
            <aside className="flex min-h-0 shrink-0 flex-col gap-4 overflow-y-auto [scrollbar-gutter:stable] rounded-xl border border-line p-4 lg:max-h-full lg:w-[380px]" aria-live="polite">
              {tab === 'Actuation & RT' && board && <TravelEditor selected={sel} magnet={board.magnet} edit={editMagnet} locked={locked} />}
              {tab === 'Key map' && keymap && fnLayer && (
                <KeyPicker layer="base" selected={sel} targets={targets} keymap={keymap} other={fnLayer} macros={macroEd.value} pick={pickKey} locked={locked}
                  note={[
                    sel.length !== targets.length && 'Keys with an advanced function (Advanced tab) are left as they are.',
                    noFn && 'No key sends Fn now, so the Fn layer can’t be used. To get it back, pick Fn (under Keyboard functions) for a key, or Original key on the Fn key.',
                  ].filter(Boolean).join(' ') || undefined} />
              )}
              {tab === 'Fn layer' && keymap && fnLayer && (
                <>
                  <div role="radiogroup" aria-label="Fn layer" className="flex items-center gap-1.5 text-sm">
                    <span className="mr-1 text-mute">Fn layer for</span>
                    {(['fnWin', 'fnMac'] as const).map(s => (
                      <button key={s} type="button" role="radio" aria-checked={fnSys === s} onClick={() => { setFnSys(s); setSelected(new Set()) }}
                        className={`rounded-md border px-3 py-1 font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink ${fnSys === s ? 'border-select bg-cap' : 'border-line'}`}>
                        {s === 'fnWin' ? 'Windows' : 'Mac'}
                      </button>
                    ))}
                  </div>
                  <KeyPicker layer={fnSys} selected={sel} targets={targets} keymap={fnLayer} other={keymap} pick={pickFn} locked={locked}
                    note={sel.length !== targets.length ? 'Fn and the keys with built-in keyboard functions (lighting, system mode, Win lock, reset) keep them.' : undefined} />
                </>
              )}
              {tab === 'Advanced' && board && (
                <AdvancedEditor selected={targets} board={board} edit={editBoard} locked={locked} />
              )}
              {statusLine('mt-auto border-t border-line pt-3')}
            </aside>
          </div>
        )}
      </div>
      <BackupDialog open={backups} onClose={() => setBackups(false)} current={regions} profile={profile} save={saveBackup}
        restore={conn.kind === 'device' && !locked && !unsaved ? restoreBackup : undefined} />
    </div>
  )
}

function HeaderButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink">
      {children}
    </button>
  )
}
