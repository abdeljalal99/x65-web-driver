# Attack Shark X65HE Web Driver

[![Tests](https://github.com/abdeljalal99/x65-web-driver/actions/workflows/test.yml/badge.svg)](https://github.com/abdeljalal99/x65-web-driver/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An unofficial, open-source driver for the **Attack Shark X65HE** magnetic (Hall effect) keyboard that runs in your
browser. Tune actuation and rapid trigger per key, remap keys, set up advanced keys and macros, switch between the
keyboard's three profiles, and keep backups of your setup, without installing anything.

![Actuation and rapid trigger: per-key values on the keyboard, settings for the selected keys on the right](docs/screenshots/actuation.png)

**Try it: [abdeljalal99.github.io/x65-web-driver](https://abdeljalal99.github.io/x65-web-driver/)** (Chrome or Edge;
no keyboard? use *Open backup file* with the backup in `web/test/`).

> **Unofficial project.** Not affiliated with or endorsed by Attack Shark. It talks to the keyboard with the same
> protocol as the official web driver (qmk.top / GearHub) and was checked against a real X65HE (firmware 3.09), but
> use it at your own risk and keep backups (the driver makes them for you).

## Features

- **Actuation & rapid trigger** per key: actuation 0.10–3.30 mm, separate release point, rapid trigger along the whole
  travel with separate press/release sensitivity down to 0.01 mm, bottom dead zone, and the **switch type** of each key
  (after fitting other switches). Keys are shaded by depth so you can see your setup at a glance.
- **Three on-board profiles**: switch the active profile from the header; each has its own key map, travel and
  advanced keys.
- **Key map and Fn layers** (Windows and Mac): remap to any key, media key, mouse button or wheel, system key,
  keyboard function (Fn lock, Win lock, profile switching, WASD swap…), a **shortcut of up to three keys** on one key,
  a second Fn key, or disable a key.
- **Advanced keys**: **DKS** (dynamic keystroke: up to 4 keys at 4 points of the press, with a visual stage editor),
  **Tap / Hold**, **Toggle**, **Rapid fire** and **Snap Key**.
- **Macros**: step editor, **recording by typing** with real timing, play a set number of times, until pressed again
  or while held.
- **Settings**: polling rate up to 8 kHz, Windows / Mac mode, anti-accidental trigger, RT stabilisation, WASD ↔ arrows,
  a **live key travel test**, and reset a profile to defaults.
- **Backups**: save the active profile plus the keyboard-wide settings to a file and restore it with a preview of what
  will change. Backup files work as extra profiles. An automatic backup is kept in the browser every time the
  keyboard is read.
- **Safe by design**: only known-safe commands can be sent (no firmware, bootloader, calibration, flash-erase or
  factory-reset commands), unknown bytes are written back unchanged, every write is verified by reading it back, and
  advanced keys are written in an order that never leaves a key half set up.
- Auto-save, multi-key selection (click, Ctrl+click, drag), light / dark / system theme.

Lighting isn't covered on purpose.

| **Key map** | **Fn layer** |
|---|---|
| ![Key map: Caps remapped to Fn, picker with keys, media and mouse buttons](docs/screenshots/keymap.png) | ![Fn layer: the keyboard's built-in Fn functions shown on the keys](docs/screenshots/fn-layer.png) |
| **Advanced keys** | **Macros** |
| ![Advanced keys: DKS, Tap / Hold, Rapid fire and Snap Key, with the DKS stage editor](docs/screenshots/advanced.png) | ![Macros: a recorded macro with its real timing](docs/screenshots/macros.png) |

## Getting started

Requirements: a Chromium browser (Chrome, Edge, Brave, Opera) and [Node.js](https://nodejs.org) 22 or newer.

```sh
cd web
npm install
npm run dev
```

Open the printed `localhost` address, close the official driver (qmk.top) if it's open (only one app should talk to
the keyboard at a time), and click **Connect keyboard**.

No X65HE? Click **Open backup file** and pick `web/test/x65-backup-*.json` to explore the whole app with a real
keyboard's settings (read-only).

### Hosting it

```sh
cd web
npm run build      # static files in web/dist
```

Serve `web/dist` with any static web server, at a domain root or in a subfolder (e.g. GitHub Pages); asset paths are
relative. WebHID only works in a secure context, so the page must be served over **HTTPS** (or opened on `localhost`).

### Development

```sh
npm test           # unit tests (protocol, backups, advanced keys, macros), incl. checks against a real X65HE read
npm run lint
npm run build      # type-check and production build
```

## Status

Every read was checked against a real X65HE and the official driver. Writes follow the official driver's packets
byte for byte and are verified by reading back, but each feature still has to be confirmed on the keyboard; the
technical reference lists what has been tested and what hasn't yet.

## How it works

The X65HE keeps its settings in tables (key map layers, Fn layers, one table per magnetic-switch setting, macros) that
are read and written with paged commands over a vendor HID interface, as 64-byte feature reports with a checksum. The
driver reads every table of the active profile on connect, edits a copy and writes back only what changed.

**[docs/TECHNICAL.md](docs/TECHNICAL.md)** documents everything: features and limitations, the safety design, the
complete protocol (packet format, command table, every table's byte layout, advanced keys, macros), the key index
map, the test log, and how it was worked out, so you can extend it or port it to a related keyboard.

## Project structure

```
web/          the driver (React 19 + TypeScript + Vite + Tailwind CSS)
  src/lib/    protocol, transport and logic, no UI code; unit tested
  src/ui/     React components (one editor per tab)
  test/       a real X65HE read used as a test fixture
docs/         technical reference and screenshots
```

## License

[MIT](LICENSE)
