# Updating after a TETR.IO update

TETR.3DS runs the official game core and network codec, extracted from the TETR.IO web client
(`js/tetrio/official/core.js`, used with permission from osk). When TETR.IO ships a new client, the
server expects the new simulation and codec, so the core has to be extracted again.

Signs that an update is needed: online games get rejected or kicked ("your play looks hacked",
`rejected`), solo record submissions fail, or the server reports an unknown client version.

## 1. Re-extract the core

```bash
node tools/official/extract.mjs                 # downloads https://tetr.io/js/tetrio.js
node tools/official/extract.mjs path/to/tetrio.js   # or use a saved copy
```

The extractor:

- copies the game core (from the RNG class to the options registry `fe.init()`), the network
  codec that follows it, and the small libraries the codec uses (Buffer, msgpackr, bit buffer);
- applies `PATCHES` (exact text replacements for QuickJS, e.g. the legality memo uses a `Map`);
- pre-rotates and inlines the codec's obfuscated strings, so it loads fast on a 3DS;
- writes `js/tetrio/official/core.js` and prints the names it found (`factory=…`, `options=…`).

If it stops with an error, the client's code changed shape:

| Error | What to look at |
|---|---|
| `RNG class not found` / `options class not found` | the start / end markers near the top of `extract.mjs` |
| `codec end not found` / `library block not found` | the codec end pattern (`)();const X=(()=>{`) and the `var t=…,o=` library chain |
| `replay struct / packer not found` | `send("game.replay",new X(` and `const …,ye=new(r[` |
| `patch applies 0 times` | a QuickJS patch in `PATCHES`: find the new text of that code and update it |
| a `ReferenceError` when the app starts | a new client-side global: add it to `GLOBALS` in `extract.mjs` (and a stub in `js/tetrio/official/host.ts` if game logic reads it) |

## 2. Check it

```bash
npx tsc --noEmit -p .
node tools/verify/run.mjs <capture.json> --official        # server states vs the core
node tools/verify/run.mjs <capture.json> --official-full   # whole games: attacks sent vs the server
```

Captures come from `tools/capture/capture-qp.ps1` (watches Quick Play, never plays). Then check that
QuickJS and Node agree (the console runs QuickJS):

```bash
npx esbuild tools/official/codec-test.ts --bundle --format=iife --target=es2022 --outfile=codec.js
node codec.js && qjs --std codec.js     # both lines must print the same fnv hash
```

`tools/official/load-bench.ts` measures how long the core takes to load (a 3DS is roughly 45x
slower than QuickJS on a PC; it is loaded once at boot).

## 3. Build and release

1. Bump `version` in `package.json` (and `VERSION` in `js/app/screens/menus.ts`). The CIA title
   version comes from `package.json`; a higher one makes the HOME Menu refresh the icon and banner.
2. `./build.sh`, then test in the emulator and on a console.

## When something goes wrong on the console

Every online game and every rejected one writes `sdmc:/3ds/tetrio3ds/lastgame.json` (options, every
replay chunk sent, the IGEs received, kicks and disconnects). On a PC:

```bash
node tools/verify/run-diag.mjs lastgame.json
```

It re-simulates exactly what the console sent and compares every state snapshot. If they match, the
problem is not the simulation (look at the codec, the options or the timing instead).

## Other assets

- `npm run meta` regenerates the CIA icon and banner (downloads the official icon and wordmark).
- `npm run gfx` regenerates the original artwork in `gfx/`.
