#!/usr/bin/env bash
# Build TETR.3DS:  JS bundle -> .3dsx (devkitARM) -> .cia (makerom + bannertool)
#
#   ./build.sh            full build, outputs dist/tetrio3ds.3dsx and dist/tetrio3ds.cia
#   ./build.sh clean      remove build outputs
#
# Needs: node + npm, devkitPro with devkitARM (3ds-dev, 3ds-mbedtls).
# For the .cia also: makerom and bannertool (found via $MAKEROM / $BANNERTOOL, PATH, or tools/bin/).
# On Windows run it from Git Bash or the devkitPro MSYS2 shell; if `make` is not on PATH,
# MSYS2 at C:\msys64 (or $MSYS2_ROOT) is used for the compile step.
set -euo pipefail
cd "$(dirname "$0")"

if [ "${1:-}" = "clean" ]; then
  rm -rf build romfs/gfx romfs/app.js dist tetrio3ds.3dsx tetrio3ds.cia tetrio3ds.elf tetrio3ds.smdh
  echo "clean"
  exit 0
fi

# --- 1. JavaScript bundle -----------------------------------------------------
[ -d node_modules ] || npm ci
node tools/bundle.mjs

# --- 2. compile (.elf / .3dsx) ------------------------------------------------
export DEVKITPRO="${DEVKITPRO:-/opt/devkitpro}"
export DEVKITARM="${DEVKITARM:-$DEVKITPRO/devkitARM}"
rm -f tetrio3ds.3dsx   # romfs changes don't retrigger make on their own

if command -v make >/dev/null 2>&1 && [ -d "$DEVKITARM" ]; then
  PATH="$DEVKITPRO/tools/bin:$DEVKITARM/bin:$PATH" make -j"$(nproc 2>/dev/null || echo 4)"
else
  MSYS="${MSYS2_ROOT:-/c/msys64}"
  if [ ! -x "$MSYS/usr/bin/bash.exe" ]; then
    echo "error: devkitARM not found. Install devkitPro (https://devkitpro.org/wiki/Getting_Started)" >&2
    echo "       and set DEVKITPRO, or on Windows set MSYS2_ROOT to your MSYS2 folder." >&2
    exit 1
  fi
  WIN_DIR="$(pwd)"
  "$MSYS/usr/bin/bash.exe" -lc "export DEVKITPRO=/opt/devkitpro DEVKITARM=/opt/devkitpro/devkitARM; \
    export PATH=/opt/devkitpro/tools/bin:/opt/devkitpro/devkitARM/bin:\$PATH; cd '$WIN_DIR' && make -j4"
fi

mkdir -p dist
cp tetrio3ds.3dsx dist/

# --- 3. package (.cia) ----------------------------------------------------------
find_tool() { # name, env override
  local name="$1" override="${2:-}"
  if [ -n "$override" ] && [ -x "$override" ]; then echo "$override"; return; fi
  for c in "tools/bin/$name" "tools/bin/$name.exe"; do [ -x "$c" ] && { echo "$c"; return; }; done
  command -v "$name" 2>/dev/null || command -v "$name.exe" 2>/dev/null || true
}
MAKEROM_BIN="$(find_tool makerom "${MAKEROM:-}")"
BANNERTOOL_BIN="$(find_tool bannertool "${BANNERTOOL:-}")"

if [ -z "$MAKEROM_BIN" ] || [ -z "$BANNERTOOL_BIN" ]; then
  echo "note: makerom/bannertool not found, skipping .cia (the .3dsx is in dist/)."
  echo "      Put them in tools/bin/ or set MAKEROM / BANNERTOOL (see README)."
  exit 0
fi

mkdir -p build/cia
"$BANNERTOOL_BIN" makebanner -i meta/banner.png -a meta/banner.wav -o build/cia/banner.bnr >/dev/null
"$BANNERTOOL_BIN" makesmdh -s "TETR.3DS" -l "TETR.3DS - unofficial 3DS client for TETR.IO" -p "tetrio-3ds" \
  -i meta/icon.png -o build/cia/icon.icn >/dev/null
# title version from package.json: a higher version makes the HOME Menu refresh the icon/banner
IFS=. read -r V_MAJ V_MIN V_MIC <<< "$(node -p "require('./package.json').version")"
"$MAKEROM_BIN" -f cia -o dist/tetrio3ds.cia -elf tetrio3ds.elf -rsf meta/app.rsf -major "$V_MAJ" -minor "$V_MIN" -micro "$V_MIC" \
  -icon build/cia/icon.icn -banner build/cia/banner.bnr -target t -exefslogo

ls -l dist/
