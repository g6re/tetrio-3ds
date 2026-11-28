# TETR.3DS: an unofficial 3DS / 2DS client for TETR.IO

A homebrew app (`.cia` / `.3dsx`) for the Nintendo 3DS family that connects to TETR.IO.
It is played by a human with the console buttons. There is no bot, solver or assist of any kind.

**Not affiliated with or endorsed by TETR.IO or osk.** TETR.IO is a trademark of osk.
The TETR.IO wordmark and the TETRA LEAGUE logo are used unmodified, following
<https://txt.osk.sh/branding/>.

*[Versión en español](README.es.md)*

<p>
  <img src="docs/screenshots/title.png" width="260" alt="Title screen">
  <img src="docs/screenshots/game.png" width="260" alt="40 LINES in progress">
  <img src="docs/screenshots/skins.png" width="260" alt="Skins menu with live preview">
</p>

## Status

| Feature | State |
|---|---|
| Solo: 40 LINES, BLITZ, ZEN (personal bests saved on the SD card) | works offline |
| Account login (incl. 2FA), guest login (CAPTCHA shown on screen), remembered session | works |
| HTTPS + WebSocket on the console (mbedTLS, certificate verification) | works |
| Room listing, join by code, room chat, spectating | implemented |
| TETRA CHANNEL: league leaderboard, 40L / Blitz records, player profiles (public API) | works |
| Handling (DAS, ARR, DCD, SDF, safelock, cancel, 20G, IRS, IHS), full button remapping | works |
| Menu themes, block skins, piece palettes | works |
| Languages: English and Spanish (Auto follows the console language) | works |
| Playing online: Quick Play (with mods), TETRA LEAGUE, custom rooms | works (tested in Quick Play) |
| ARCADE (not TETR.IO): marathon, dig, survival, 20G master, 4-wide, growing board | works offline |
| Performance preset, low-detail mode, FPS counter (for the original 3DS / 2DS) | works |

## Screenshots

| Home | Handling | Game (Aero theme) |
|---|---|---|
| <img src="docs/screenshots/home.png" width="240"> | <img src="docs/screenshots/handling.png" width="240"> | <img src="docs/screenshots/game-aero.png" width="240"> |

Menu themes: Dark (default), Aero, Wii, Night, Handheld, Sunset, Basic.

| Aero | Wii | Night | Basic | Handheld |
|---|---|---|---|---|
| <img src="docs/screenshots/theme-aero.png" width="150"> | <img src="docs/screenshots/theme-wii.png" width="150"> | <img src="docs/screenshots/theme-night.png" width="150"> | <img src="docs/screenshots/theme-basic.png" width="150"> | <img src="docs/screenshots/game-handheld.png" width="150"> |

Block skins: Classic, Candy, Flat, Bevel, Glass, Neon, Retro 8-bit, Minimal, Outline.
Palettes: Guideline, Pastel, Neon, Ocean, Sunset, Handheld, Monochrome.

Screenshots were taken in the Azahar emulator. The game shots use the app's demo mode, which feeds a
fixed sequence of button presses through the normal input path.

## Install

You need custom firmware (Luma3DS).

- **CIA:** install `tetrio3ds.cia` (from the Releases page, or `dist/` after building) with FBI (from the SD card, or *Remote Install → Scan QR Code*).
- **3DSX:** copy `tetrio3ds.3dsx` to `sdmc:/3ds/` and open it from the Homebrew Launcher.

Settings, the log and personal bests are stored in `sdmc:/3ds/tetrio3ds/`.

### Default controls (all remappable)

| Action | Button |
|---|---|
| Move | D-Pad / Circle Pad left-right |
| Soft drop / hard drop | Down / Up |
| Rotate CW / CCW / 180 | A / B or Y / X |
| Hold | L, R, ZL, ZR |
| Retry (solo) | SELECT |
| Pause / leave | START |

## How it works

- `source/main.c`: native host. citro2d graphics, non-blocking TCP + TLS sockets (mbedTLS), AES,
  the system keyboard and SD card files. It runs the app's JavaScript in QuickJS-ng.
- `js/tetrio/`: protocol (theorypack, ribbon, NetCodec) and engine from
  [tetrio-tui](https://github.com/twaldin/tetrio-tui) (MIT). Local changes are marked `tetrio-3ds`.
- `js/shims/`: Buffer, timers, `fetch` and a WebSocket client on top of the native sockets.
- `js/app/`: the dual-screen UI, settings, themes and session handling.
- `tools/gen_gfx.mjs`: generates the original artwork (backgrounds, pixel logo, icon, banner).

The JS protocol layer was checked against 5,009 captured ribbon packets: QuickJS on the 3DS decodes
them identically to Node.

## Building

### 1. Requirements

| Tool | What for | Get it |
|---|---|---|
| Node.js 18+ and npm | bundling the JavaScript app | <https://nodejs.org> |
| devkitPro: `3ds-dev`, `3ds-mbedtls` | compiling the 3DS binary | <https://devkitpro.org/wiki/Getting_Started> |
| makerom | packing the `.cia` (optional) | [Project_CTR releases](https://github.com/3DSGuy/Project_CTR/releases) |
| bannertool | HOME menu banner and icon for the `.cia` (optional) | [bannertool releases](https://github.com/diasurgical/bannertool/releases) |

Install the devkitPro packages with its package manager:

```sh
# Linux / macOS
sudo dkp-pacman -S 3ds-dev 3ds-mbedtls
# Windows (devkitPro MSYS2 shell)
pacman -S 3ds-dev 3ds-mbedtls
```

Without makerom and bannertool you still get the `.3dsx` for the Homebrew Launcher. For the `.cia`,
put both executables in `tools/bin/` (ignored by git), have them on your `PATH`, or set
`MAKEROM=...` / `BANNERTOOL=...`.

### 2. Build

```sh
git clone <this repo>
cd tetrio-3ds
npm ci
./build.sh          # -> dist/tetrio3ds.3dsx and dist/tetrio3ds.cia
```

`build.sh` runs three steps:

1. `node tools/bundle.mjs` bundles `js/` with esbuild into `romfs/app.js`.
2. `make` compiles `source/` and QuickJS with devkitARM, turns `gfx/` into a texture atlas (tex3ds) and
   embeds `romfs/` into `tetrio3ds.3dsx`.
3. bannertool and makerom build the banner and icon, then pack `dist/tetrio3ds.cia` from `meta/app.rsf`.

Platform notes:

- **Linux / macOS:** run it from a normal shell with `DEVKITPRO` set (the devkitPro installer sets it).
- **Windows:** run it from Git Bash or the devkitPro MSYS2 shell. If `make` isn't on the `PATH`, the
  compile step runs through MSYS2 at `C:\msys64` (change it with `MSYS2_ROOT`).

Other commands:

| Command | Does |
|---|---|
| `./build.sh clean` | removes all build outputs |
| `npm run typecheck` | TypeScript type check of `js/` |
| `npm run gfx` | regenerates the original artwork in `gfx/` (only if you change it) |
| `npm run meta` | regenerates the CIA icon and banner in `meta/` (downloads the official wordmark) |
| `npm run serve-cia -- <LAN-IP>` | serves `dist/` on port 8080 and writes `dist/qr-fbi.png` for FBI's *Scan QR Code* |

### 3. Testing without a console

- **Emulator:** open `dist/tetrio3ds.3dsx` (or install the `.cia`) in [Azahar](https://github.com/azahar-emu/azahar).
  Networking works there too.
- **Smoke test:** `qjs --std tools/qjs-harness.js` runs the bundled app in desktop
  [QuickJS-ng](https://github.com/quickjs-ng/quickjs/releases) (the same engine as on the console)
  and plays a few thousand frames of 40 LINES with stubbed graphics.
- **Screenshots (Windows):** `tools/capture.ps1 -Azahar <folder>` opens each screen through
  `sdmc:/3ds/tetrio3ds/autotest.txt` and saves them to `docs/screenshots/`.

### Project layout

```
source/main.c      native host: citro2d, TLS sockets (mbedTLS), AES, keyboard, SD card, QuickJS runtime
third_party/qjs/   QuickJS-ng sources (atomics disabled for the ARM11)
js/main.ts         entry point: shims and the frame loop
js/shims/          Buffer, timers, fetch + WebSocket on the native sockets, webcrypto subset
js/tetrio/         protocol from tetrio-tui (local changes marked "tetrio-3ds")
js/tetrio/official/ the official TETR.IO game core (used with permission) and its headless host
js/app/            UI: screens, menus, themes and skins, settings, online session
gfx/               textures for the atlas (original art + official TETR.IO logos)
romfs/             files embedded in the app (CA bundle; app.js and gfx/ are generated)
meta/              icon, banner and the CIA spec (app.rsf)
tools/             bundle, artwork, QR, screenshot and smoke-test scripts
```

## Credits and licenses

- [tetrio-tui](https://github.com/twaldin/tetrio-tui) by twaldin: protocol research and engine (MIT)
- [QuickJS-ng](https://github.com/quickjs-ng/quickjs) (MIT), [mbedTLS](https://github.com/Mbed-TLS/mbedtls) (Apache-2.0),
  devkitPro / libctru / citro2d (zlib), Mozilla CA bundle via curl (MPL-2.0)
- TETR.IO wordmark and TETRA LEAGUE logo © osk, used per the branding page
- `js/tetrio/official/core.js`: the game core of the official TETR.IO client © osk, used with
  permission from osk (not MIT). After a TETR.IO update, follow [docs/UPDATING.md](docs/UPDATING.md).
- Everything else in this repository: MIT
