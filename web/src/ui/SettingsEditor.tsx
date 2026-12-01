// Keyboard-wide settings: polling rate (0x83 / 0x03) and options (0x89 / 0x09). Saved automatically like the other
// tabs; the encoders only touch the fields shown here and write every other byte back exactly as read.
// Also: live key travel test and "reset to defaults".

import { useEffect, useRef, useState } from 'react'
import { POLLING_RATES, RT_STAB, type Options } from '../lib/protocol.ts'
import { watchTravel, type Transport } from '../lib/hid.ts'
import { Toggle } from './TravelEditor.tsx'
import { mm } from '../lib/describe.ts'

const btn = 'rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40'

function Choice<T extends number>({ label, help, values, value, name, onChange }: {
  label: string; help: string; values: T[]; value: T; name: (v: T) => string; onChange: (v: T) => void
}) {
  return (
    <div>
      <div className="text-sm font-medium">{label}</div>
      <div className="text-xs text-mute">{help}</div>
      <div role="radiogroup" aria-label={label} className="mt-2 flex flex-wrap gap-1.5">
        {values.map(v => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-cap focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-40 ${
              value === v ? 'border-select bg-cap' : 'border-line'}`}>
            {name(v)}
          </button>
        ))}
      </div>
    </div>
  )
}

export function SettingsEditor({ rate, editRate, options, editOptions, transport, locked, saveBackup, resetAll }: {
  rate: number | undefined
  editRate: (hz: number) => void
  options: Options | undefined
  editOptions: (change: (o: Options) => Options) => void
  transport?: Transport // only when the keyboard is connected
  locked?: string
  saveBackup: () => void
  resetAll: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  return (
    <fieldset disabled={!!locked} className="grid gap-5">
      {locked && <p className="text-sm text-mute">{locked}</p>}

      {rate !== undefined && (
        <Choice label="Polling rate" help="How often the keyboard reports to the computer. Higher is faster but uses more CPU."
          values={POLLING_RATES.slice().reverse()} value={rate} name={hz => (hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`)} onChange={editRate} />
      )}

      {options && (
        <>
          <Choice label="System" help="Picks the Fn layer (and what Fn shortcuts send): Windows or Mac. Also switchable with Fn+S / Fn+A."
            values={[0, 1]} value={options.os > 1 ? 0 : options.os} name={v => (v ? 'Mac' : 'Windows')}
            onChange={os => editOptions(o => ({ ...o, os }))} />
          <Toggle label="Anti-accidental trigger" checked={options.antiMistouch}
            help="Compensates small travel differences (desk shake, switch tolerance) at the bottom of the press"
            onChange={on => editOptions(o => ({ ...o, antiMistouch: on }))} />
          <Choice label="RT stabilisation" help="Steadies rapid trigger at the bottom of the switch. Stronger is steadier but adds delay."
            values={RT_STAB} value={RT_STAB.includes(options.rtStab) ? options.rtStab : 0} name={v => (v ? `${v}%` : 'Off')}
            onChange={rtStab => editOptions(o => ({ ...o, rtStab }))} />
          <Toggle label="Swap WASD and arrow keys" checked={options.wasdSwap} help="W A S D send the arrows and the arrows send W A S D"
            onChange={on => editOptions(o => ({ ...o, wasdSwap: on }))} />
        </>
      )}

      {transport && <TravelTest transport={transport} />}

      <div className="grid gap-2 border-t border-line pt-5">
        <div>
          <div className="text-sm font-medium">Reset profile to defaults</div>
          <div className="text-xs text-mute">
            Puts every key of the active profile back to defaults: key map, actuation and rapid trigger, dead zones,
            advanced keys. The Fn layers, macros, switch types and the settings above are kept.
          </div>
        </div>
        {confirm ? (
          <div className="grid gap-2 rounded-md border border-write p-3 text-sm">
            <p><b className="font-medium">Reset this profile to defaults?</b> Save a backup first if you may want this setup back.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={saveBackup} className={btn}>Save backup file</button>
              <button type="button" onClick={() => { resetAll(); setConfirm(false) }}
                className="rounded-md bg-write px-3 py-1.5 font-medium text-plate focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
                Reset profile
              </button>
              <button type="button" onClick={() => setConfirm(false)} className={btn}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className={`${btn} justify-self-start text-write`}>
            Reset to defaults
          </button>
        )}
      </div>
    </fieldset>
  )
}

// Live key travel (official "simulation test"): the keyboard reports how far the key being pressed is down.
function TravelTest({ transport }: { transport: Transport }) {
  const [travel, setTravel] = useState<number | null>(null)
  const [peak, setPeak] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const stop = useRef<(() => Promise<void>) | null>(null)
  const on = travel !== null
  const toggle = async () => {
    setError(null)
    try {
      if (stop.current) {
        await stop.current()
        stop.current = null
        setTravel(null)
      } else {
        setPeak(0)
        stop.current = await watchTravel(transport, v => { setTravel(v); setPeak(p => Math.max(p, v)) })
        setTravel(0)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => () => { stop.current?.().catch(() => {}) }, []) // leaving the tab turns it off
  const MAX = 330
  return (
    <div className="grid gap-2 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">Key travel test</div>
          <div className="text-xs text-mute">Press a key to see how far down it is, live.</div>
        </div>
        <button type="button" onClick={toggle} className={btn}>{on ? 'Stop' : 'Start'}</button>
      </div>
      {on && (
        <div className="grid gap-1">
          <div className="h-3 overflow-hidden rounded-full bg-shallow" role="meter" aria-label="Key travel" aria-valuenow={travel} aria-valuemin={0} aria-valuemax={MAX}>
            <div className="h-full bg-deep transition-[width] duration-75" style={{ width: `${Math.min(100, (travel / MAX) * 100)}%` }} />
          </div>
          <p className="text-sm">{mm(travel)} mm <span className="text-mute">· deepest {mm(peak)} mm</span></p>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-write">{error}</p>}
    </div>
  )
}
