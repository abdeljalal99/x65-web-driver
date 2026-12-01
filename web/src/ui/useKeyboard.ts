// React hook: owns the connection and the raw regions read from the keyboard (or loaded from a backup file).
// A hook is a function whose name starts with "use"; it can hold state (useState) and run side effects (useEffect),
// and any component that calls it re-renders when that state changes.
//
// Every operation on the keyboard (an editor's save, a profile switch, a restore, a re-read) runs under one lock
// (`exclusive`), so they never interleave. A profile switch or re-read starts a new "generation": saves still pending
// from the previous one are refused instead of being written into the wrong profile.

import { useCallback, useEffect, useRef, useState } from 'react'
import { grantedKeyboard, onDisconnect, requestKeyboard, type Transport } from '../lib/hid.ts'
import {
  downloadBackup, fromJson, readAll, readProfile, readRegion, restore, saveAutoBackup, setProfile, writeVerified, writeVerifiedBatch, PartialWriteError,
  type Backup, type Regions,
} from '../lib/backup.ts'
import { REGION_NAMES, isProfileRegion, sameRegion, type WritableRegion } from '../lib/protocol.ts'

export type Connection =
  | { kind: 'idle'; message?: string }
  | { kind: 'busy'; message: string }
  | { kind: 'device'; transport: Transport; regions: Regions; profile: number; gen: number }
  | { kind: 'file'; name: string; regions: Regions; profile: number; gen: number }

export type Write = (name: WritableRegion, makeAfter: (before: Uint8Array) => Uint8Array) => Promise<void>
/** `one` writes a region; `batch` writes several magnetic tables as one batch. Both must run inside `exclusive`. */
export interface Writer { one: Write; batch: (names: WritableRegion[], makeAfter: (name: WritableRegion, before: Uint8Array) => Uint8Array) => Promise<void> }

function explain(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  if (/open/i.test(msg)) return 'Couldn’t open the keyboard. Close the official driver (qmk.top / GearHub) and other driver tabs, then connect again.'
  return msg
}

export function useKeyboard() {
  const [conn, setConn] = useState<Connection>({ kind: 'idle' })
  // What the keyboard holds right now. Writes can be queued from timers created on earlier renders, so they read
  // this ref rather than the `conn` captured in their closure (which may be one write behind).
  const live = useRef<{ regions: Regions; profile: number } | null>(null)
  // Safety net: every time the keyboard is read, keep a copy of what it holds (browser storage, last 5, repeats
  // skipped). Writes are refused if that failed, unless the user saved a backup file this session instead.
  const backedUp = useRef(false)
  const gen = useRef(0)
  const lock = useRef<Promise<unknown>>(Promise.resolve())

  /** Runs `job` after every earlier keyboard operation has finished, and before any later one starts. */
  const exclusive = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const p = lock.current.then(job)
    lock.current = p.catch(() => {})
    return p
  }, [])

  const load = useCallback((transport: Transport) => exclusive(async () => {
    const g = ++gen.current
    live.current = null
    setConn({ kind: 'busy', message: 'Reading the keyboard…' })
    try {
      const profile = await readProfile(transport)
      const regions = await readAll(transport, profile, (done, total) =>
        setConn({ kind: 'busy', message: `Reading the keyboard… ${Math.round((100 * done) / total)}%` }))
      live.current = { regions, profile }
      backedUp.current = saveAutoBackup(regions, profile) || backedUp.current
      setConn({ kind: 'device', transport, regions, profile, gen: g })
    } catch (e) {
      setConn({ kind: 'idle', message: `Reading failed: ${explain(e)}` })
    }
  }), [exclusive])

  const connect = useCallback(async () => {
    if (!('hid' in navigator)) {
      setConn({ kind: 'idle', message: 'This browser can’t talk to USB keyboards. Open this page in Chrome or Edge on a computer.' })
      return
    }
    try {
      const t = await requestKeyboard()
      if (t) await load(t)
    } catch (e) {
      setConn({ kind: 'idle', message: explain(e) })
    }
  }, [load])

  const openFile = useCallback(async (file: File) => {
    try {
      const b = fromJson(await file.text())
      setConn({ kind: 'file', name: file.name, regions: b.regions, profile: b.profile, gen: ++gen.current })
    } catch (e) {
      setConn({ kind: 'idle', message: `${file.name}: ${explain(e)}` })
    }
  }, [])

  const close = useCallback(async () => {
    live.current = null
    gen.current++
    if (conn.kind === 'device') {
      await conn.transport.device.close().catch(() => {})
      await conn.transport.events?.close().catch(() => {})
    }
    setConn({ kind: 'idle' })
  }, [conn])

  const saveBackup = useCallback(() => {
    if (conn.kind === 'idle' || conn.kind === 'busy') return
    downloadBackup({ date: new Date().toISOString(), profile: conn.profile, regions: conn.regions })
    backedUp.current = true
  }, [conn])

  /** A writer for one generation: writes one region (read-check, write, read back), then updates the regions on
   *  screen. Must run inside `exclusive`. Refuses once the profile was switched or the keyboard re-read. */
  const writerFor = useCallback((g: number): Writer => {
    const ready = () => {
      const cur = live.current
      if (g !== gen.current || !cur) throw new Error('The keyboard was re-read or the profile changed before this edit was saved. Please redo it.')
      if (conn.kind !== 'device') throw new Error('Connect the keyboard to change settings.')
      if (!backedUp.current) throw new Error('Couldn’t keep a safety backup in this browser. Save a backup file first (Backups), then change the setting again.')
      return { cur, t: conn.transport }
    }
    const store = (now: Map<WritableRegion, Uint8Array>) => {
      if (!now.size) return
      const add = Object.fromEntries(now)
      // Merge into the latest regions, not a snapshot: another region's write may have finished meanwhile.
      if (live.current) live.current = { ...live.current, regions: { ...live.current.regions, ...add } }
      setConn(c => (c.kind === 'device' ? { ...c, regions: { ...c.regions, ...add } } : c))
    }
    const before = (cur: { regions: Regions }, name: WritableRegion) => {
      const b = cur.regions[name]
      if (!b) throw new Error(`No ${name} data was read from the keyboard.`)
      return b
    }
    return {
      one: async (name, makeAfter) => {
        const { cur, t } = ready()
        const b = before(cur, name), after = makeAfter(b)
        if (sameRegion(name, after, b)) return // nothing to change (e.g. a save step with no effect)
        store(new Map([[name, await writeVerified(t, name, cur.profile, b, after)]]))
      },
      batch: async (names, makeAfter) => {
        const { cur, t } = ready()
        const changes = names.map(name => { const b = before(cur, name); return { name, before: b, after: makeAfter(name, b) } })
        try {
          store(await writeVerifiedBatch(t, cur.profile, changes))
        } catch (e) {
          if (e instanceof PartialWriteError) store(e.now) // keep what the keyboard has now, so the next edit isn't refused
          throw e
        }
      },
    }
  }, [conn])

  /** Re-reads everything in place (not via load(), which would swap in the "Reading…" screen). Inside `exclusive`. */
  const refresh = useCallback(async (t: Transport, profile: number) => {
    const fresh = await readAll(t, profile)
    live.current = { regions: fresh, profile }
    backedUp.current = saveAutoBackup(fresh, profile) || backedUp.current
    setConn(c => (c.kind === 'device' ? { ...c, regions: fresh, profile } : c))
  }, [])

  /** Makes another on-board profile active and reads its settings. */
  const switchProfile = useCallback((profile: number) => exclusive(async () => {
    const cur = live.current
    if (conn.kind !== 'device' || !cur) return
    const g = ++gen.current // pending saves of the old profile are refused from here on
    live.current = null
    try {
      await setProfile(conn.transport, profile)
      const regions = { ...cur.regions }
      for (const name of REGION_NAMES.filter(isProfileRegion)) regions[name] = await readRegion(conn.transport, name, profile)
      live.current = { regions, profile }
      backedUp.current = saveAutoBackup(regions, profile) || backedUp.current
      setConn(c => (c.kind === 'device' ? { ...c, regions, profile, gen: g } : c))
    } catch (e) {
      // State unknown: read everything again, whatever profile is active now.
      const p = await readProfile(conn.transport).catch(() => cur.profile)
      await refresh(conn.transport, p).catch(() => {})
      setConn(c => (c.kind === 'device' ? { ...c, gen: g } : c))
      throw e
    }
  }), [conn, exclusive, refresh])

  /** Writes every part of `backup` that differs from the keyboard into the active profile, then re-reads everything. */
  const restoreBackup = useCallback((backup: Backup) => exclusive(async () => {
    const cur = live.current
    if (conn.kind !== 'device' || !cur) throw new Error('Connect the keyboard to restore a backup.')
    if (!backedUp.current) throw new Error('Couldn’t keep a safety backup in this browser. Save a backup file first, then restore again.')
    try {
      return await restore(conn.transport, backup, cur.profile, cur.regions)
    } finally {
      await refresh(conn.transport, cur.profile) // shows what the keyboard really has, even after a failed restore
    }
  }), [conn, exclusive, refresh])

  // Reconnect without the picker if the keyboard was granted before. The ref stops React's dev-mode double effect
  // from opening it twice.
  const tried = useRef(false)
  useEffect(() => {
    if (tried.current || !('hid' in navigator)) return
    tried.current = true
    grantedKeyboard().then(t => t && load(t)).catch(() => {})
  }, [load])

  // Drop back to the connect screen when the keyboard is unplugged.
  const transport = conn.kind === 'device' ? conn.transport : null
  useEffect(() => {
    if (!transport) return
    return onDisconnect(transport, () => {
      live.current = null
      gen.current++
      setConn({ kind: 'idle', message: 'The keyboard was unplugged.' })
    })
  }, [transport])

  return {
    conn, connect, openFile, close, saveBackup, writerFor, exclusive, restoreBackup, switchProfile,
    reload: transport ? () => load(transport) : undefined,
  }
}
