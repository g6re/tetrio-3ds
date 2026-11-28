# TETR.3DS: cliente no oficial de TETR.IO para 3DS / 2DS

App homebrew (`.cia` / `.3dsx`) para la familia 3DS que se conecta a TETR.IO.
Se juega a mano con los botones de la consola. No tiene bots, solvers ni ayudas.

**No está afiliada ni respaldada por TETR.IO ni por osk.** TETR.IO es una marca de osk.
El wordmark de TETR.IO y el logo de TETRA LEAGUE se usan sin modificar, según
<https://txt.osk.sh/branding/>.

*[English version](README.md)*

<p>
  <img src="docs/screenshots/title.png" width="260" alt="Pantalla de inicio">
  <img src="docs/screenshots/game.png" width="260" alt="40 LINES en juego">
  <img src="docs/screenshots/skins.png" width="260" alt="Menú de skins">
</p>

## Estado

| Función | Estado |
|---|---|
| Solo: 40 LINES, BLITZ, ZEN (récords guardados en la SD) | funciona sin conexión |
| Login con cuenta (con 2FA), invitado (CAPTCHA en pantalla), sesión recordada | funciona |
| HTTPS + WebSocket en la consola (mbedTLS, verificación de certificados) | funciona |
| Listado de salas, unirse por código, chat, espectar | implementado |
| TETRA CHANNEL: leaderboard, récords de 40L / Blitz, perfiles (API pública) | funciona |
| Handling (DAS, ARR, DCD, SDF, etc.) y remapeo completo de botones | funciona |
| Temas de menú, skins de piezas y paletas | funciona |
| Idiomas: inglés y español (Auto usa el idioma de la consola) | funciona |
| Jugar online: Quick Play (con mods), TETRA LEAGUE, salas | funciona (probado en Quick Play) |
| ARCADE (no es de TETR.IO): maratón, excavar, supervivencia, 20G, 4-wide, tablero que crece | funciona sin conexión |
| Modo rendimiento, detalle bajo y contador de FPS (para la 3DS / 2DS original) | funciona |

## Capturas

| Inicio | Handling | Partida (tema Aero) |
|---|---|---|
| <img src="docs/screenshots/home.png" width="240"> | <img src="docs/screenshots/handling.png" width="240"> | <img src="docs/screenshots/game-aero.png" width="240"> |

| Aero | Wii | Noche | Básico | Portátil |
|---|---|---|---|---|
| <img src="docs/screenshots/theme-aero.png" width="150"> | <img src="docs/screenshots/theme-wii.png" width="150"> | <img src="docs/screenshots/theme-night.png" width="150"> | <img src="docs/screenshots/theme-basic.png" width="150"> | <img src="docs/screenshots/game-handheld.png" width="150"> |

Las capturas son del emulador Azahar. Las de partida usan el modo demo de la app, que manda una
secuencia fija de botones por el camino normal de input.

## Instalar

Necesitas custom firmware (Luma3DS).

- **CIA:** instala `tetrio3ds.cia` (de la página de Releases, o `dist/` tras compilar) con FBI (desde la SD o con *Remote Install → Scan QR Code*).
- **3DSX:** copia `tetrio3ds.3dsx` a `sdmc:/3ds/` y ábrelo desde el Homebrew Launcher.

La config, el log y los récords se guardan en `sdmc:/3ds/tetrio3ds/`.

## Compilar

Necesitas Node 18+ y devkitPro con `3ds-dev` y `3ds-mbedtls`. Para el `.cia` también hacen falta
makerom y bannertool: ponlos en `tools/bin/` (git los ignora), en el `PATH`, o indícalos con
`MAKEROM=...` / `BANNERTOOL=...`.

```sh
npm ci
./build.sh          # -> dist/tetrio3ds.3dsx y dist/tetrio3ds.cia
./build.sh clean    # borra todo lo generado
```

En Windows ejecútalo desde Git Bash o la shell MSYS2 de devkitPro; si `make` no está en el `PATH`,
el script compila a través de MSYS2 en `C:\msys64` (se cambia con `MSYS2_ROOT`).

La guía completa (requisitos, pasos del build, pruebas sin consola y estructura del proyecto) está en
el [README en inglés](README.md#building).
