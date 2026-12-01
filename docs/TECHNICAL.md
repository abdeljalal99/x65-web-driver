# X65HE Driver: technical reference

Everything needed to understand, maintain or rebuild this driver: what it does and doesn't do, how it talks to the
keyboard, the full protocol as far as it is known, and what was verified on real hardware.

**Status legend:** ✅ verified on a real X65HE · 🔎 read from the real keyboard and matches the official driver, write
not tested yet · 📄 taken from the official driver's code, not tested here · ❌ tested, doesn't work on this keyboard.
Board used: Attack Shark X65HE, wired, USB `3151:502D`, official device id 2268, **firmware 3.09**.

---

## 1. Overview

The driver is a single-page web app (React 19, TypeScript, Vite, Tailwind v4) that talks to the keyboard over
**WebHID**, directly from the browser. There is no backend and nothing is installed; it works in Chromium browsers
(Chrome, Edge) on `localhost` or over HTTPS.

The X65HE uses a Rongyuan **RY5088** controller and the Rongyuan command set that the official web driver
(`qmk.top/v4`, "GearHub") uses for many keyboards. Settings live in **tables**: key map layers, Fn layers, one table
per magnetic-switch setting, macros. Tables are read and written with paged commands. The keyboard has **three
on-board profiles**; the key map layers and the magnetic-switch tables belong to the active profile.

The driver reads every table of the active profile on connect, edits a copy, and writes changed tables back.

### Code map (`web/src`)

| Path | What |
|---|---|
| `lib/hid.ts` | WebHID transport: feature reports, checksum, retries, one-job-at-a-time queue, **command allowlist**, live travel |
| `lib/protocol.ts` | Tables ("regions"): read packets, write packets, typed decode/encode (read-modify-write: unknown bytes are kept) |
| `lib/keys.ts` | The 67-key layout and its index map; HID usage names; the factory key map and Fn layers |
| `lib/board.ts` | Active profile as one unit (layers + magnetic settings): cross-key rules and the safe save order |
| `lib/backup.ts` | Reading, verified writes, backup files (JSON), automatic backups, restore, profile switching |
| `lib/macros.ts` | Macro step rules, storage accounting, recording (browser key events → steps) |
| `lib/saver.ts` | Debounced "save the newest value" queue used for auto-save |
| `lib/diff.ts` | Human-readable diff between two backups (restore preview) |
| `lib/choices.ts`, `describe.ts`, `switches.ts` | Key picker catalogue, labels, switch type names |
| `lib/fake.ts` | In-memory X65HE used by the tests |
| `ui/` | React components: one editor per tab, the keyboard view, theme switch, backups window |

`lib/` has no React in it and is covered by unit tests (`npm test`, Node's built-in test runner). Several tests run
against a real read of the test keyboard (`web/test/`), so decoders and encoders are checked byte for byte; writes
are checked end to end against the in-memory keyboard.

---

## 2. What it can and can't do

| Feature | Status | Notes |
|---|---|---|
| Read everything (profile, key map, Fn layers, travel, advanced keys, macros, settings) | ✅ | Values match the official driver |
| Per-key actuation (0.10–3.30 mm) and release point | 🔎 | Release point: see §6.5 (meaning not confirmed) |
| Rapid trigger (whole travel), press/release sensitivity 0.01–2.00 mm | 🔎 | Warning at ≤ 0.04 mm |
| Bottom dead zone (0–1.00 mm) | 🔎 | |
| Switch type per key | 🔎 | Only after fitting other switches |
| Three on-board profiles (switch, edit the active one) | 🔎 | |
| Key remapping (keys, media, mouse, system, keyboard functions, disable) | 🔎 | |
| Shortcut of up to three keys on one key | 🔎 | The official driver's "combo key" |
| Fn layers (Windows / Mac) | 🔎 | System keys can be remapped; keys that send Fn are locked (§6.4) |
| DKS (4 keys × 4 stages) | ✅ | Tested on the keyboard |
| Tap / Hold, Toggle, Rapid fire, Snap Key | ✅ | Tested on the keyboard; Snap Key partners are written per key (§6.5) |
| Macros: editor, recording, play N times / until pressed again / while held | ✅ / 🔎 | Recording, saving and playing from a key ✅; play modes other than the one tested 🔎. 32 of the 50 slots offered (§6.7) |
| Polling rate 125 Hz – 8 kHz, Windows/Mac mode, anti-accidental trigger, RT stabilisation, WASD ↔ arrows | 🔎 | |
| Live key travel test | 📄 | Official "simulation test" (§6.8) |
| Reset a profile to defaults | 🔎 | Normal writes, never the factory-reset command |
| Backups (save/restore with a diff preview), automatic backups | ✅ / 🔎 | Saving and the preview ✅; restore = the writes above |
| Lighting | not offered | Out of scope; its commands are refused |
| Calibration | not offered | Risky; use the official driver |
| Firmware update | not offered | |

**Other limitations**
- Chromium only (WebHID). Over a network the page must be served with **HTTPS**; `localhost` works without.
- Only one app should talk to the keyboard at a time: close the official driver first.
- Only device id 2268 with 0.01 mm travel units is editable; anything else opens read-only (§6.1).

---

## 3. Safety design

The keyboard can be bricked by the wrong commands (bootloader, flash), so the driver is built defensively:

- **Command allowlist** (`hid.ts`): reads `0x80 0x83 0x84 0x89 0x8A 0x8B 0x8F 0x90 0xE5 0xE6`; writes `0x03` polling
  rate, `0x04` profile, `0x09` options, `0x0A` key map, `0x0B` macro, `0x10` Fn layer, `0x1B` live travel on/off,
  `0x65` magnetic tables. For `0x65 / 0xE5` only tables 0–10 and 252 are allowed. Everything else is refused in code.
  Never sent: `0x01` factory reset, `0x07 / 0x08` lighting, `0x1C / 0x1E` calibration, `0x7F / 0xF8` enter
  bootloader, `0xBA` firmware upgrade, `0xAC` flash erase, table 254 (calibration data).
- **Read-modify-write:** encoders patch known fields into the bytes that were read; unknown bytes go back unchanged.
- **Verified writes:** before writing a table the driver re-reads it and refuses if it changed since it was read
  (another app), then writes, waits 100 ms, reads back and compares. Writes that wouldn't change anything are skipped.
- **Automatic backups:** every time the keyboard is read, a copy goes into browser storage (last 5, duplicates
  skipped). If that fails, writes are refused until the user saves a backup file.
- **Safe order for advanced keys** (`board.ts`, also used by restore): keys whose advanced function changes, or whose
  advanced data changes (bindings, DKS actions or point, Tap/Hold time, Snap Key partner), are made normal keys first,
  then the key map layers and data tables are written, then the final functions. No key ever runs an advanced
  function with half its data written, even if a write fails halfway.
- **One operation at a time** (`useKeyboard.ts`): every save, profile switch, restore and re-read runs under one lock.
  A profile switch or re-read starts a new generation; saves still pending from before are refused, never written into
  the wrong profile. Restore is disabled while edits are pending.
- **Backup files are checked** before restore: they must come from an X65HE, and values written back as they are
  (polling rate code, options, advanced functions, Snap Key partners) must be in range.
- **Unknown values are kept:** options this driver doesn't know are only overwritten when that field is edited; short
  HID answers are refused rather than padded.
- **Cross-key rules in one place:** a Snap Key half whose partner is no longer paired goes back to normal; making a key
  normal empties its bindings and DKS actions.
- **Locked keys:** the Fn key can be remapped on the Key map tab (a note warns when no key sends Fn, since the Fn layer is then unreachable; "Original key" brings it back), but not given an advanced function or a Fn-layer action. Fn-layer "system keys" (Fn lock, Windows/Mac mode, Win lock,
  lighting, and **factory reset on Fn+Space**), locked in the official driver, can be remapped there; "Keyboard default"
  gives the built-in function back. On the Fn layer tab the locked keys are whichever keys send Fn in the key map
  (none if Fn isn't assigned), not the physical Fn key.
- **Macro writes** only cover the pages of the macro itself (at most 4 × 56 bytes), so they can never spill into the
  next slot.
- **Auto-save:** edits are written 400 ms after the last change (newest value only). Each editor reports its own save
  state, so an error in one table can't be hidden by another's success.

---

## 4. USB device and transport

| Item | Value | |
|---|---|---|
| VID / PID | `0x3151` / `0x502D` | ✅ |
| Command collection | usagePage `0xFFFF`, usage `0x02`, **feature report 0, 64 bytes** | ✅ |
| Event collection | usagePage `0xFFFF`, usage `0x01`, input report 5 (31 bytes) | ✅ seen, used for live travel |
| Also | usagePage `0x0C` (consumer keys) | ✅ |

**Request:** a 64-byte feature report: command bytes, zero padding, and a checksum in **byte 7 = 255 − (sum of bytes
0–6 & 0xFF)** (official "Bit7" mode; lighting uses a byte-8 variant, not used here).
**Read:** send the request, wait, then `receiveFeatureReport(0)`: 64 bytes. Single-value commands answer with the
command byte first (`83 00 01 …`); paged tables answer with **raw data only** (no header). ✅
**Write:** send the request; there's no acknowledgement. The official driver waits ~10 ms between packets and 100 ms
after a change. ✅ (timings)

Timing on the test keyboard: 1.6 ms per read with no wait, 11 ms with the official 10 ms wait; answers are consistent
either way. The driver waits 2 ms (~3.5 ms per read; reading everything takes about a second). ✅

---

## 5. Command table

| Cmd | What | Status |
|---|---|---|
| `0x8F` | device id (LE32 at 1–4) and firmware version (byte 8 = major, byte 7 = minor) | ✅ |
| `0xE6` | feature list (byte 1 = `AA` if supported, byte 2 = travel precision) | ✅ not supported on 3.09 |
| `0x80` | RF version | ✅ 0 (wired) |
| `0x83` / `0x03` | polling rate: byte 2 code (0 8 kHz, 1 4 kHz, 2 2 kHz, 3 1 kHz, 4 500, 5 250, 6 125 Hz) | ✅ read · 🔎 write |
| `0x84` / `0x04` | active profile (byte 1, 0–2) | ✅ read · 🔎 write |
| `0x89` / `0x09` | options (§6.2) | ✅ read · 🔎 write |
| `0x8A` / `0x0A` | key map layers (§6.3) | ✅ read · 🔎 write |
| `0x90` / `0x10` | Fn layers (§6.4) | ✅ read · 🔎 write |
| `0xE5` / `0x65` | magnetic-switch tables (§6.5) | ✅ read · 🔎 write |
| `0x8B` / `0x0B` | macros (§6.7) | ✅ read · 🔎 write |
| `0x1B` | live travel reports on/off (§6.8) | 📄 |
| `0x85`, `0x86`, `0x91`, `0x97` | power saving, debounce, sleep times (wireless models), auto-OS | ✅ read, not used |
| `0x87`/`0x07`, `0x88`/`0x08`, `0x0C`, `0x12` | lighting, side lighting, per-key colours, animations | never sent (reads harmless) |
| `0x1C`, `0x1E` | calibration (min / max travel) | never send |
| `0x01` | factory reset | never send |
| `0x7F 55 AA 55 AA`, `0xF8 …`, `0xBA C0/C2` | enter bootloader (USB / RF), firmware upgrade | never send |
| `0xAC` | flash chip erase | never send |

---

## 6. Tables

All multi-byte numbers are little-endian. Distances are in 0.01 mm on this firmware (§6.1).

### 6.1 Device info (`0x8F` + `0xE6`)

| Byte (`0x8F` answer) | Field | Test board |
|---|---|---|
| 1–4 | official device id | 2268 (X65HE) |
| 7 / 8 | firmware minor / major | `09 03` → **3.09** |

**Travel precision** (steps per mm): from the feature list when `0xE6` byte 1 = `AA` (byte 2: 0 → 0.01 mm,
1 → 0.005, 2 → 0.001), else from the version: < 0x300 → 0.1 mm, < 0x500 → 0.01 mm, else 0.005 mm (official
`getLegacy磁轴行程步进倍数`). The X65HE (3.09, no feature list) uses **0.01 mm**. The driver opens anything that isn't
device 2268 with 0.01 mm units read-only.

### 6.2 Options (`0x89` / `0x09`)

`09 os fnLayer antiMistouch rtStab wasd` (the write packet takes bytes 1–5 of the read answer).

| Byte | Field | |
|---|---|---|
| 1 | system: 0 Windows, 1 Mac (2 iOS, 3 Android on other models); picks the Fn layer | 🔎 |
| 2 | Fn layer slot (the X65HE has one per system) | 🔎 kept |
| 3 | anti-accidental trigger 0/1 | 🔎 |
| 4 | RT stabilisation, 0–5 = 0–125 % | 🔎 |
| 5 | WASD ↔ arrows 0/1 | 🔎 |

### 6.3 Key map layers (`0x8A` / `0x0A`)

Per profile, **4 layers** of 128 entries × 4 bytes; key `k` at offset `4k`. Layer 0 is the key map; layers 1–3 hold
extra bindings of advanced keys (§6.6).

- Read: `8A profile FF page layer` for pages 0–7 (64 bytes each).
- Write (whole layer): `0A profile FF page len last layer ck` + `len` bytes, pages 0–9 (9 × 56 + 8 bytes); `last` = 1 on
  page 9. (The official driver also writes single keys: `0A profile key 00 00 save layer ck` + 4 bytes.)

| Byte 0 | Type | Encoding | |
|---|---|---|---|
| 0 | keys | `[0, a, b, c]`: up to three HID usages pressed together. Factory entries are `[0, 0, usage, 0]`; the official driver writes remaps as `[0, usage, 0, 0]` and shortcuts as `[0, mod, key, 0]` | ✅ read |
| 0 | disabled | `00 00 00 00` | 📄 |
| 1 | mouse | `[1, 0, code, value]`: 240 left, 241 right, 242 middle, 243 back, 244 forward; `245` wheel (value 1 up, 255 down) | 📄 |
| 2 | system | `[2, code, 0, 0]`: 129 power, 130 sleep, 131 wake | 📄 |
| 3 | consumer (media) | `[3, 0, usage lo, usage hi]` | ✅ read (Fn layer) |
| 4 | scroll | `[4, 1–4, 0, 0]` up / down / left / right | 📄 |
| 5 | polling rate | `[5, 0, 1/2/3, 0]` up / down / cycle | 📄 |
| 8 | profile | `[8, 0, 1/2/3, 0]` next / previous / cycle | 📄 |
| 9 | macro | `[9, mode, slot, 0]`; mode 0 = the macro's repeat count, 1 = until pressed again, 2 = while held | 📄 |
| 10 | keyboard function | `[10, id, arg, 0]`: 1 Fn, **2 factory reset**, 3 Win lock, 5 system (arg 0 Win, 1 Mac), 10 WASD swap, 12 power saving, 13 Fn lock, … | ✅ read (Caps → Fn on the test board) |
| 13 | lighting function | `[13, …]` (effect, brightness, speed, colour) | ✅ read, not offered |
| 11, 18, 20–24 | fire, Siri, DPI, gamepad, old-style Snap / MDS / MT | other models; kept as raw bytes | 📄 |

The driver never offers `[10, 2]` (factory reset).

### 6.4 Fn layers (`0x90` / `0x10`)

One layer per system: `90 sys 00 FF page` (sys 0 Windows, 1 Mac), pages 0–7. Written per key:
`10 sys 00 key 00 00 00 ck` + 4 bytes. Same entry format as §6.3; all zero = no function.

Factory Fn layers (identical to what the test keyboard reads): number row → F1–F12 (Esc → `` ` ``, Home → Insert),
Ctrl → Fn lock, Win → Win lock (Windows), A / S → Mac / Windows mode, X → power saving, **Space → factory reset**,
H / J → screen dimmer / brighter, V B N M , . → play, previous, next, mute, volume −/+, K → Win+Tab (Mac: Ctrl+↑),
L ; ' → My Computer, Mail, browser home (Mac: Launchpad and lighting), PgUp/PgDn/arrows → lighting. The official driver locks every Fn-layer key whose factory entry is a type 10 or 13 function
("system keys"); this driver lets them be remapped.

### 6.5 Magnetic-switch tables (`0xE5` / `0x65`)

Per profile (the active one). Read: `E5 op 01 page`. Write the whole table: `65 op 01 page last 00 00 ck` + 56-byte
chunks (no length field). When several tables change, send them as **one batch** with `last` = 1 only on the very
last packet, then wait ~500 ms (official setMultiMagnetismInfo). ✅ With `last` on every table, the keyboard dropped
the table sent right after the first one. Single key (official): `65 op 00 key last 00 00 ck` + value.
Tables 251 (top dead zone, firmware ≥ 4.00) and 254 (calibration data) aren't used; the X65HE answers 251 with an
echo (unsupported).

| Op | Table | Size | Test board |
|---|---|---|---|
| 7 | **mode**: low 7 bits = advanced function (0 normal, 2 DKS, 3 Tap/Hold, 4 Toggle, 5 Rapid fire, 7 Snap Key), bit 7 = **rapid trigger** | 128 × 1 | `0x80` on 66 keys |
| 0 | press (actuation) point | 128 × 2 | 0.10 mm |
| 1 | release point | 128 × 2 | 0.10 mm |
| 2 / 3 | RT press / release sensitivity | 128 × 2 | 0.01 mm |
| 6 | bottom dead zone | 128 × 2 | 0 |
| 4 | DKS point | 128 × 2 | |
| 5 | Tap/Hold time, 10 ms units | 128 × 1 | |
| 9 | Snap Key partner (key index); **written per key only** (`65 09 00 key last 00 00 ck partner`): whole-table writes are ignored ✅ | 128 × 1 | `FF` (none) |
| 10 (read) / 8 (write) | DKS actions: 4 rows of 128 bytes (one per bound key); written per key: `65 08 00 key last 00 00 ck r0 r1 r2 r3` | 4 × 128 | |
| 252 | switch type (`switches.ts`) | 128 × 1 | 0 (Gateron) |

An untouched key (Home on the test board) reads press 2.00, **release 2.80**, RT 0.20 / 0.20 (off), dead zone 0.30:
the factory defaults the driver's "reset" restores. The official driver's "separate press / release" switch is off by
default and then writes the same value to both tables; what exactly the firmware does with a release point deeper than
the press point is an open question (§10).

Limits (official, X65HE): travel 0.10–3.30, RT 0.01–2.00, dead zone 0–1.00, DKS point 0.50–2.50 (default 0.70),
Tap/Hold 10–1000 ms (default 200).

### 6.6 Advanced keys

| Function | Mode | Data |
|---|---|---|
| DKS | 2 | bound keys 1–4 = the key's entry in layers 0–3; DKS point (table 4); actions (table 10/8) |
| Tap / Hold | 3 | **hold** = layer 0, **tap** = layer 1; time (table 5) |
| Toggle ("long press") | 4 | key = layer 0 |
| Rapid fire ("连点") | 5 | key = layer 0 |
| Snap Key | 7 | both keys in mode 7, each pointing at the other in table 9 |

**DKS actions:** one byte per bound key, 2 bits per stage (stage 0 in bits 0–1): 0 press past the DKS point, 1 reach
the bottom, 2 lift from the bottom, 3 release past the point. Cell values as the official editor writes them:
0 nothing, 1 tap, 2 held until the next stage, 3 held and continuing. A hold from stage a released at stage b is
`3 … 3 2` on stages a … b−1. A new DKS key binds the key itself, held from press to release: `[3, 3, 2, 0]` = `0x2F`.

When a key stops being advanced, the official driver writes the key's own key to layer 0 and zeros to layers 1–3;
this driver does the same and also clears its DKS actions.

### 6.7 Macros (`0x8B` / `0x0B`)

50 slots × 256 bytes. Read: `8B slot page` (pages 0–3). Write: `0B slot page 38 last 00 00 ck` + 56 bytes, pages
0…n−1 only (n = pages holding the macro and its end mark, at most 4).

```
0–1      repeat count (LE16), used when the key plays it "a set number of times"
then     steps:  [code, 0x80 if press | wait]            wait 1–127 ms (2 bytes)
                 [code, 0x80 if press, wait lo, wait hi]  any other wait, 0 included (4 bytes)
         code 4–239 = key usage, 240–244 = mouse left/right/middle/back/forward, 249 = mouse move (not created here)
end      4 zero bytes
```

- A wait of 0 must use the 4-byte form: the official encoder writes `[code, 0x80]` for 0 ms, which its own decoder
  then misreads. This driver always uses the 4-byte form for 0.
- Room per macro: 224 bytes (4 pages), so a macro can never be written past its slot.
- Erased slots read `FF`; slots 33–36 of the test keyboard read zeros with a few stray `FF` bytes, so only slots 1–32
  are offered (all 50 are read and kept in backups).
- Deleting a macro writes zeros to its first page (the official driver doesn't clear the bytes at all).

### 6.8 Live key travel (`0x1B`)

`1B 01` turns travel reports on, `1B 00` off (official "simulation test"). While on, the event collection sends input
report 5 starting `1B lo hi`: the travel of the key being pressed, in 0.01 mm. 📄 (Calibration `0x1C / 0x1E` also
streams data through table 254; never used.)

---

## 7. Key index map

Every per-key table uses these indices: index = column × 6 + row, as in the official matrix. 67 keys.
Format `index = key / HID usage`:

```
1=Esc/41 7=1/30 13=2/31 19=3/32 25=4/33 31=5/34 37=6/35 43=7/36 49=8/37 55=9/38 61=0/39 67=-/45 73==/46 79=Backspace/42 85=Home/74
2=Tab/43 8=Q/20 14=W/26 20=E/8 26=R/21 32=T/23 38=Y/28 44=U/24 50=I/12 56=O/18 62=P/19 68=[/47 74=]/48 80=\/49 86=Del/76
3=Caps/57 9=A/4 15=S/22 21=D/7 27=F/9 33=G/10 39=H/11 45=J/13 51=K/14 57=L/15 63=;/51 69='/52 81=Enter/40 87=PgUp/75
4=LShift/225 16=Z/29 22=X/27 28=C/6 34=V/25 40=B/5 46=N/17 52=M/16 58=,/54 64=./55 70=//56 76=RShift/229 82=Up/82 88=PgDn/78
5=LCtrl/224 17=LWin/227 23=LAlt/226 41=Space/44 65=RAlt/230 71=Fn 77=Left/80 83=Down/81 89=Right/79
```

---

## 8. Firmware

Not explored. The official driver updates the RY5088 over USB by sending `7F 55 AA 55 AA` (enter bootloader) and then
64-byte chunks to the boot device; **never send these** without a verified recovery path.

---

## 9. Hardware test log (firmware 3.09)

| What | Result |
|---|---|
| Read every table (profile 1) and compare with the official driver | ✅ all values match (`web/test/` fixture) |
| Checksum and paging of reads | ✅ |
| Fn layers equal the official factory tables | ✅ |
| Read timing (no wait / 10 ms wait), answers consistent | ✅ |
| Actuation of all keys (whole table 0, 5 pages) | ✅ kept |
| Rapid fire on M (mode table + key map layer 0) | ✅ kept |
| Release table sent right after the actuation table, each with its own "last" flag | ❌ second table dropped: now all magnetic tables go out as one batch with the flag only on the final packet, then a 500 ms wait (official driver) |
| Release table (1) for keys with rapid trigger on: not kept (twice, sent after the actuation table); for a key with RT off (Home): kept | ❌ / ✅ so the driver only writes release points of keys without RT, and turns RT off before writing them (to confirm) |
| Rapid trigger on for all keys (mode table) | ✅ kept |
| Fn key (71) remapped in key map layer 0, then back to Fn with "Original key" | ✅ works: the firmware allows remapping Fn |
| Mode table (and Advanced edits) read back 100 ms after the write | ❌ old values, but a later "Read again" showed the new ones: the keyboard stores some tables slowly, so the driver now reads back up to 30 times, 100 ms apart (~3 s), before reporting a write as not kept |
| Snap Key on keys 9 + 21: mode table kept; partner table written whole: not kept (still `FF` after 3 s, also when written after the mode); written per key: kept at once | ❌ / ✅ the driver writes partners per key, clears old pairs before the mode write and sets new ones after it; Snap Key on A + D then saved without errors and worked |
| DKS, Tap / Hold, Toggle, Rapid fire: set from the Advanced tab | ✅ saved and work as expected |
| Macro recorded by typing, assigned to a key in the key map, played | ✅ saved and plays correctly |
| Other writes | not tested yet: see §11 for the order to test them in |

---

## 10. Open questions

- Release point (table 1): an untouched key reads 2.80 with a 2.00 press point. Is it a point, or measured otherwise?
- Whether the single-key key map write's byte 5 ("save") matters; this driver writes whole layers instead.
- What slots 33–36 of the macro area hold.
- Is the per-key switch type used for anything besides calibration curves?

---

## 11. How this was worked out (to replicate or extend it)

1. **Sources.** The official web driver (`qmk.top/v4`) is a Vite app; its JavaScript was downloaded and read. Device
   table entry: id 2268, `ry5088_sg9023_dm_8k_rt002`, layout `Common68_ZAP68`, 3 profiles, one Fn layer per system,
   magnetic, switch replaceable. The protocol is in the shared keyboard class (`FEA_CMD_*` constants), the X65HE
   module only holds its default matrices. The DKS editor, Tap/Hold and Snap Key logic and the English texts come from
   the UI chunks and the English locale.
2. **Read everything first.** With the official page open, every table was read with only `GET` commands and saved
   (`web/test/`). Decoded values were compared with what the official driver shows.
3. **One write at a time** (to do): enable each write type, test it on one key with a visible effect, check that only
   the expected bytes changed, and restore. Suggested order: polling rate, one key remap, actuation of one key, RT,
   dead zone, Fn layer key, macro, Tap/Hold, Toggle, Rapid fire, Snap Key, DKS, profile switch, restore a backup.
4. **Never** send flash, bootloader, calibration or factory-reset commands while experimenting.

To support another Rongyuan keyboard, find its entry in the official device table (`supported-devices` / the big
device list in the main bundle) and its module with the default matrices, then check the travel precision (§6.1),
profile count and key matrix size.
