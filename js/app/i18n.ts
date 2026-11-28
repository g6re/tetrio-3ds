/**
 * UI translation. Every string drawn through gfx.text()/textS()/fit() goes through tr(), so screens
 * keep writing plain strings. Spanish ('es') maps from the English source strings; a few strings
 * that were written in Spanish map back to English for 'en'. Mode names (40 LINES, BLITZ,
 * TETRA LEAGUE, QUICK PLAY...) stay as in TETR.IO. Chat and usernames are drawn with textRaw().
 */
declare const N3DS: any;

export type Lang = 'en' | 'es';
export const LANGS: { id: 'auto' | Lang; name: string }[] = [
  { id: 'auto', name: 'Auto' },
  { id: 'en', name: 'English' },
  { id: 'es', name: 'Español' },
];

let LANG: Lang = 'en';
export function lang(): Lang { return LANG; }

/** 'auto' follows the console language (CFG: 1 = English, 5 = Spanish). */
export function applyLanguage(setting: string): void {
  memo.clear();
  if (setting === 'en' || setting === 'es') { LANG = setting; return; }
  let sys = 1;
  try { sys = N3DS.systemLanguage?.() ?? 1; } catch { /* desktop harness */ }
  LANG = sys === 5 ? 'es' : 'en';
}

const ES: Record<string, string> = {
  // generic / hints
  'A select   B back   D-Pad move': 'A elegir   B volver   Cruceta mover',
  'A select   D-Pad move': 'A elegir   Cruceta mover',
  'B back': 'B volver', 'B cancel': 'B cancelar', 'B leave': 'B salir', 'B leave queue': 'B salir de la cola',
  'BACK': 'VOLVER', 'CANCEL': 'CANCELAR', 'OK': 'OK', 'EXIT': 'SALIR', 'Exit': 'Salir',
  'Up/Down scroll · L/R page · B back': 'Arriba/Abajo mover · L/R página · B volver',
  'Left/Right adjust · L/R big step · B save & back': 'Izq/Der ajustar · L/R paso grande · B guardar y volver',
  'START cancel': 'START cancelar', 'loading…': 'cargando…', 'offline': 'sin conexión',
  'connecting…': 'conectando…', 'connecting': 'conectando', 'disconnected': 'desconectado',
  'WELCOME': 'BIENVENIDO', 'HOME': 'INICIO',
  // login
  'Log in': 'Iniciar sesión', 'Play as guest': 'Jugar como invitado', 'Play offline': 'Jugar sin conexión',
  'log in with your TETR.IO account (needed for TETRA LEAGUE and creating rooms)': 'entra con tu cuenta de TETR.IO (necesaria para TETRA LEAGUE y para crear salas)',
  'anonymous account: quick play and joining rooms': 'cuenta anónima: quick play y unirse a salas',
  'solo modes only (40 LINES, BLITZ, ZEN)': 'solo los modos individuales (40 LINES, BLITZ, ZEN)',
  'resume your saved session': 'retomar tu sesión guardada',
  'unofficial 3DS client for': 'cliente no oficial para 3DS de',
  'TETR.IO username': 'usuario de TETR.IO', 'password': 'contraseña', '2FA code': 'código 2FA',
  'logging in…': 'iniciando sesión…', 'logging in': 'iniciando sesión', 'joining as guest…': 'entrando como invitado…',
  'joining': 'entrando', 'resuming session…': 'retomando sesión…',
  'LOGGING IN': 'INICIANDO SESIÓN', 'JOINING': 'ENTRANDO', 'RESUMING': 'RETOMANDO',
  'CONNECTION FAILED': 'FALLÓ LA CONEXIÓN', 'LOGIN FAILED': 'FALLÓ EL INICIO DE SESIÓN',
  'VERIFICATION': 'VERIFICACIÓN', 'TETR.IO wants a quick check before creating a guest': 'TETR.IO pide una verificación antes de crear un invitado',
  'TYPE ANSWER': 'ESCRIBIR RESPUESTA', 'A type answer   B cancel': 'A escribir respuesta   B cancelar',
  'type the characters you see': 'escribe los caracteres que ves', 'wrong captcha, try again': 'captcha incorrecto, prueba otra vez',
  'captcha required': 'se necesita captcha', 'wifi is off / not connected': 'el wifi está apagado o sin conexión',
  // home
  'play online with friends and foes': 'juega online con amigos y rivales',
  'not connected — log in or play as guest first': 'sin conexión: inicia sesión o entra como invitado primero',
  'challenge yourself: 40 LINES, BLITZ, ZEN': 'ponte a prueba: 40 LINES, BLITZ, ZEN',
  'leaderboards and player profiles': 'clasificaciones y perfiles de jugadores',
  'handling, controls, video': 'handling, controles, video',
  'LOG OUT': 'CERRAR SESIÓN', 'DISCONNECT': 'DESCONECTAR', 'CONNECT': 'CONECTAR',
  'log in or play as guest': 'inicia sesión o entra como invitado', 'close TETR.3DS': 'cerrar TETR.3DS',
  // solo
  'clear 40 lines as fast as you can': 'haz 40 líneas lo más rápido posible',
  'score as much as possible in 2 minutes': 'consigue la mayor puntuación en 2 minutos',
  'no gravity, no pressure — just stack': 'sin gravedad ni presión: solo apilar',
  // multiplayer
  'scale the tower! how far can you get?': '¡escala la torre! ¿hasta dónde llegas?',
  'fight players of your skill in ranked duels': 'duelos clasificatorios contra jugadores de tu nivel',
  'requires a registered account (log in)': 'necesita una cuenta registrada (inicia sesión)',
  'create a room and invite friends with its code': 'crea una sala e invita a tus amigos con su código',
  'guests cannot create rooms': 'los invitados no pueden crear salas',
  'browse and join public rooms': 'explora y únete a salas públicas',
  'browse public rooms, spectate games and chat': 'explora salas públicas, espectea partidas y chatea',
  'enter a room code': 'escribe el código de una sala', 'room code': 'código de sala',
  'CUSTOM GAME': 'PARTIDA PERSONALIZADA', 'ROOM LISTING': 'LISTA DE SALAS', 'JOIN BY CODE': 'UNIRSE CON CÓDIGO',
  'online play is disabled: the server anticheat still rejects this client (see CONFIG > Experimental). You can spectate and chat.':
    'el juego online está desactivado: el anticheat del servidor todavía rechaza este cliente (ver CONFIG > Experimental). Puedes espectear y chatear.',
  'playing online is disabled (CONFIG > Experimental)': 'jugar online está desactivado (CONFIG > Experimental)',
  // quick play / league
  'press A to start climbing': 'pulsa A para empezar a escalar', 'joining the climb…': 'entrando a la escalada…',
  'TOWER LEADERS': 'LÍDERES DE LA TORRE', 'waiting for scores…': 'esperando puntuaciones…',
  'A climb   B leave': 'A escalar   B salir', 'CLIMB!': '¡ESCALAR!', 'STARTING…': 'EMPEZANDO…', 'LEAVE': 'SALIR',
  'get ready…': 'prepárate…', 'not in queue': 'fuera de la cola', 'READY': 'LISTO',
  'the match starts automatically when an opponent is found': 'la partida empieza sola cuando se encuentra un rival',
  'unranked': 'sin clasificar',
  // rooms
  'loading rooms…': 'cargando salas…', 'no public rooms right now': 'no hay salas públicas ahora',
  'A join   R spectate   X join by code   Y refresh   B back': 'A unirse   R espectear   X código   Y actualizar   B volver',
  'REFRESH': 'ACTUALIZAR', 'CODE…': 'CÓDIGO…', 'JOINING…': 'ENTRANDO…', 'waiting for the room…': 'esperando la sala…',
  'GAME IN PROGRESS': 'PARTIDA EN CURSO', 'LOBBY': 'SALA DE ESPERA', 'ROOM': 'SALA',
  'START start game · X chat · Y play/spectate · B leave': 'START empezar · X chat · Y jugar/espectear · B salir',
  'X chat · Y play/spectate · B leave': 'X chat · Y jugar/espectear · B salir',
  'CHAT': 'CHAT', 'PLAY': 'JUGAR', 'SPECTATE': 'ESPECTEAR', 'START': 'EMPEZAR', 'WATCH': 'VER',
  'LEAVE ROOM': 'SALIR DE LA SALA', 'chat message': 'mensaje de chat', 'left the room': 'saliste de la sala',
  'ready': 'listo', 'spec': 'espect.',
  // channel
  'TETRA LEAGUE leaderboard': 'Clasificación de TETRA LEAGUE', '40 LINES records': 'Récords de 40 LINES',
  'BLITZ records': 'Récords de BLITZ', 'Look up a player': 'Buscar un jugador', 'type a username': 'escribe un nombre de usuario',
  'username': 'nombre de usuario', 'My profile': 'Mi perfil', 'League APM / PPS / VS': 'APM / PPS / VS en League',
  // game
  'HOLD': 'RESERVA', 'NEXT': 'SIGUIENTE', 'TIME': 'TIEMPO', 'LINES': 'LÍNEAS', 'SCORE': 'PUNTOS', 'SENT': 'ENVIADO',
  'Time': 'Tiempo', 'Lines': 'Líneas', 'Score': 'Puntos', 'Pieces': 'Piezas', 'Inputs': 'Pulsaciones', 'Best': 'Récord',
  'RETRY': 'REINTENTAR', 'PAUSE': 'PAUSA', 'RESUME': 'CONTINUAR', 'PAUSED': 'PAUSA',
  'A resume  B quit  Y retry': 'A continuar  B salir  Y reintentar', 'A retry   B back': 'A reintentar   B volver',
  'START pause  ·  SELECT retry  ·  B (paused) quit': 'START pausa  ·  SELECT reintentar  ·  B (en pausa) salir',
  'LEAVE GAME?': '¿SALIR DE LA PARTIDA?', 'A leave (forfeit)   B stay': 'A salir (rendirse)   B quedarse',
  'FINISHED!': '¡TERMINADO!', 'GAME OVER': 'FIN DEL JUEGO', 'NEW PERSONAL BEST!': '¡NUEVO RÉCORD PERSONAL!',
  'GO!': '¡YA!', 'WAITING…': 'ESPERANDO…', 'SPECTATING': 'ESPECTEANDO', 'START: leave': 'START: salir',
  'START: leave game': 'START: salir de la partida', 'no opponents yet': 'todavía no hay rivales',
  'waiting for the game to start…': 'esperando a que empiece la partida…',
  'YOU WIN! waiting for the next round…': '¡GANASTE! esperando la siguiente ronda…',
  'SINGLE': 'SIMPLE', 'DOUBLE': 'DOBLE', 'TRIPLE': 'TRIPLE',
  // config
  'tweak your TETR.IO experience': 'ajusta tu experiencia de TETR.IO',
  'DAS, ARR, DCD, SDF and other handling settings': 'DAS, ARR, DCD, SDF y otros ajustes de handling',
  'remap every action to any button': 'asigna cada acción al botón que quieras',
  'ghost, grid, opponent boards, effects': 'fantasma, cuadrícula, tableros rivales, efectos',
  'CONTROLS': 'CONTROLES', 'Language': 'Idioma', 'app language (Auto follows the console)': 'idioma de la app (Auto usa el de la consola)',
  'Remember login': 'Recordar sesión',
  'Keep the session token on the SD card so you do not have to type your password again.': 'Guarda la sesión en la SD para no volver a escribir la contraseña.',
  'Verify TLS certificates': 'Verificar certificados TLS',
  'Leave ON. Only turn off if connecting fails with a certificate error.': 'Déjalo activado. Apágalo solo si la conexión falla por un error de certificado.',
  'EXPERIMENTAL: play online': 'EXPERIMENTAL: jugar online',
  'Lets this client join online games. NOT WORKING YET: the server anticheat kicks it ("your play looks hacked"), which could get your account flagged. Leave OFF unless testing on an alt account.':
    'Permite unirse a partidas online. TODAVÍA NO FUNCIONA: el anticheat del servidor lo expulsa ("your play looks hacked") y podría marcar tu cuenta. Déjalo apagado salvo para pruebas con una cuenta alternativa.',
  'use an ALT account: you may get kicked/flagged': 'usa una cuenta ALTERNATIVA: te pueden expulsar o marcar',
  'Automatic Repeat Rate: how fast pieces move once auto-shift kicks in (0 = instant).': 'Automatic Repeat Rate: velocidad del movimiento automático (0 = instantáneo).',
  'Delayed Auto Shift: how long you hold left/right before the piece auto-shifts.': 'Delayed Auto Shift: cuánto mantener izq/der antes de que la pieza se mueva sola.',
  'DAS Cut Delay: pauses auto-shift after a rotation or new piece.': 'DAS Cut Delay: pausa el movimiento automático tras girar o con una pieza nueva.',
  'Soft Drop Factor: soft drop speed multiplier (41 = instant).': 'Soft Drop Factor: multiplicador de la caída suave (41 = instantánea).',
  'Prevent accidental hard drops': 'Evitar caídas rápidas accidentales',
  'Safelock: blocks a hard drop right after a piece locks by itself.': 'Safelock: bloquea la caída rápida justo después de que una pieza se fije sola.',
  'Cancel DAS on direction change': 'Cancelar DAS al cambiar de dirección',
  'When pressing the opposite direction, restart DAS.': 'Al pulsar la dirección contraria, reinicia el DAS.',
  'Allow 20G soft drop': 'Permitir caída suave 20G', 'Lets instant soft drop work even at high gravity.': 'La caída suave instantánea funciona incluso con gravedad alta.',
  'Initial Rotation (IRS)': 'Giro inicial (IRS)', 'Initial Hold (IHS)': 'Reserva inicial (IHS)',
  'Rotate the next piece as it spawns if a rotate key is pressed/held.': 'Gira la siguiente pieza al aparecer si pulsas/mantienes un botón de giro.',
  'Hold the next piece as it spawns if hold is pressed/held.': 'Reserva la siguiente pieza al aparecer si pulsas/mantienes reserva.',
  'Reset to defaults': 'Restablecer valores', 'handling reset': 'handling restablecido', 'INSTANT': 'INSTANTÁNEO',
  'Move left': 'Mover a la izquierda', 'Move right': 'Mover a la derecha', 'Soft drop': 'Caída suave', 'Hard drop': 'Caída rápida',
  'Rotate CW': 'Girar a la derecha', 'Rotate CCW': 'Girar a la izquierda', 'Rotate 180': 'Girar 180', 'Hold': 'Reserva',
  'Retry (solo)': 'Reintentar (solo)',
  'A: rebind (replace)   Y: add another button   X: clear': 'A: reasignar   Y: añadir otro botón   X: borrar',
  'A rebind · Y add button · X clear · B back · START = pause (fixed)': 'A reasignar · Y añadir · X borrar · B volver · START = pausa (fijo)',
  'Reset controls to defaults': 'Restablecer controles', 'controls reset': 'controles restablecidos',
  'Press a button to bind': 'Pulsa un botón para asignarlo', 'Press a button to ADD to this action': 'Pulsa un botón para AÑADIRLO a esta acción',
  '(D-Pad, Circle Pad, C-Stick, A/B/X/Y, L/R, ZL/ZR, SELECT)': '(Cruceta, Circle Pad, C-Stick, A/B/X/Y, L/R, ZL/ZR, SELECT)',
  'waiting for input…': 'esperando un botón…',
  'Ghost piece': 'Pieza fantasma', 'Show where the piece will land.': 'Muestra dónde va a caer la pieza.',
  'Board grid': 'Cuadrícula', 'Faint grid lines on the board.': 'Líneas suaves en el tablero.',
  'Opponent boards': 'Tableros rivales', 'Draw opponents on the bottom screen in multiplayer.': 'Muestra a los rivales en la pantalla de abajo.',
  'Board bounce': 'Rebote del tablero', 'Small shake on hard drop.': 'Pequeña sacudida con la caída rápida.',
  'Action text': 'Texto de jugadas', 'Show T-SPIN / QUAD / COMBO popups.': 'Muestra T-SPIN / QUAD / COMBO.',
  'new handling applies on next connection': 'el nuevo handling se aplica en la próxima conexión',
  'reconnecting to apply handling…': 'reconectando para aplicar el handling…', 'handling applied': 'handling aplicado',
  'skins reset': 'skins restablecidas',
  'Left/Right or A to change · B save & back': 'Izq/Der o A para cambiar · B guardar y volver',
  'Menu theme': 'Tema del menú', 'Block skin': 'Skin de las piezas', 'Color palette': 'Paleta de colores',
  'colors of the 7 pieces and garbage': 'colores de las 7 piezas y la basura', 'Reset (Dark)': 'Restablecer (Oscuro)',
  'BUTTON': 'BOTÓN', 'OPTION': 'OPCIÓN', '< > to change': '< > para cambiar',
  // themes / skins / palettes
  'Dark': 'Oscuro', 'Basic': 'Básico', 'Night': 'Noche', 'Handheld': 'Portátil', 'Sunset': 'Atardecer',
  'dark, flat and geometric, with colored section cards': 'oscuro, plano y geométrico, con tarjetas de color por sección',
  'Frutiger Aero: sky, bubbles, glass and gloss': 'Frutiger Aero: cielo, burbujas, vidrio y brillo',
  'The simplest: black, flat, no effects (fastest)': 'Lo más simple: negro, plano, sin efectos (el más rápido)',
  'White channel with soft stripes and pearl-grey buttons': 'Canal blanco con rayas suaves y botones gris perla',
  'Night Aero: deep blue sky and stars': 'Aero nocturno: cielo azul profundo y estrellas',
  'Four shades of green, pocket-console style': 'Cuatro tonos de verde, estilo consola de bolsillo',
  'Pink and orange gradient with falling petals': 'Degradé rosa y naranja con pétalos cayendo',
  'Candy': 'Caramelo', 'Flat': 'Plano', 'Classic': 'Clásico', 'Bevel': 'Bisel', 'Glass': 'Cristal', 'Neon': 'Neón',
  'Minimal': 'Mínimo', 'Outline': 'Contorno', 'Ocean': 'Océano', 'Monochrome': 'Monocromo',
  'shiny and rounded, Aero style': 'brillante y redondeado, estilo Aero',
  'solid color: pieces look like one block (jstris style)': 'color sólido: las piezas se ven de una pieza (estilo jstris)',
  'solid with a thin light and shadow edge': 'sólido con un borde fino de luz y sombra',
  'thick 3D bevel, guideline style': 'bisel grueso en 3D, estilo guideline',
  'translucent with a reflection': 'translúcido con reflejo', 'dark center and a glowing edge': 'centro oscuro y borde que brilla',
  'classic console block with an inner square': 'bloque de consola clásica con cuadro interior',
  'spaced squares, no details': 'cuadros con separación, sin detalles', 'only the edge, hollow inside': 'solo el borde, hueco por dentro',
  // quick play / opponents
  'PERFORMANCE PRESET': 'MODO RENDIMIENTO', 'least lag: Speed theme, Flat blocks, low detail, no grid / bounce / popups, no Quick Play opponents': 'el mínimo lag: tema Speed, bloques Flat, detalle bajo, sin rejilla / rebote / textos, sin rivales en Quick Play', 'performance preset applied': 'modo rendimiento activado',
  'TETR.IO-dark and completely flat: no images, gradients or effects (least lag)': 'oscuro estilo TETR.IO y totalmente plano: sin imágenes, degradados ni efectos (mínimo lag)',
  'extra offline modes (not TETR.IO): marathon, dig, survival, 20G, 4-wide, growing board': 'modos extra sin conexión (no son de TETR.IO): maratón, excavar, supervivencia, 20G, 4-wide, tablero que crece',
  '150 lines; gravity rises with every level': '150 líneas; la gravedad sube con cada nivel',
  'the bottom is always full of garbage: clear 100 lines': 'el fondo siempre está lleno de basura: limpia 100 líneas',
  'garbage rises every second: hold on as long as you can': 'sube basura cada segundo: aguanta todo lo que puedas',
  'maximum gravity (20G) from the first piece': 'gravedad máxima (20G) desde la primera pieza',
  'a 4 column well: chain the longest combo': 'un pozo de 4 columnas: encadena el combo más largo',
  'starts on a tiny 4x6 board that grows every few lines up to 10x20': 'empieza en un tablero de 4x6 que crece cada pocas líneas hasta 10x20',
  'STAGE': 'ETAPA',
  "Submit records to TETR.IO": "Enviar récords a TETR.IO",
  "Send your finished 40 LINES / BLITZ games to your TETR.IO profile (needs a logged-in account). Records are always saved on the SD card too.": "Envía tus partidas terminadas de 40 LINES / BLITZ a tu perfil de TETR.IO (necesita una cuenta conectada). Los récords se guardan también siempre en la SD.",
  "submitting to TETR.IO…": "enviando a TETR.IO…",
  "record saved on TETR.IO!": "¡récord guardado en TETR.IO!",
  "submitted to TETR.IO": "enviado a TETR.IO",
  'harder rules: more garbage, slower to cancel': 'reglas más duras: más basura y cuesta más cancelar',
  'the hold piece is disabled': 'no se puede usar el hold',
  'garbage holes jump around much more': 'los huecos de la basura cambian mucho más',
  'gravity gets heavier on every floor': 'la gravedad aumenta en cada piso',
  'big attacks hit twice as hard': 'los ataques grandes pegan el doble',
  'garbage comes with two holes': 'la basura llega con dos huecos',
  'your stack is invisible: it flashes every 5 seconds': 'tu tablero es invisible: parpadea cada 5 segundos',
  'every piece can spin; repeating the same clear is punished': 'todas las piezas hacen spin; repetir el mismo clear se castiga',
  "Quick Play chat, room chat and messages with friends": "chat de Quick Play, chat de salas y mensajes con amigos",
  "QUICK PLAY CHAT": "CHAT DE QUICK PLAY",
  "ROOM CHAT": "CHAT DE SALA",
  "MESSAGES": "MENSAJES",
  "WRITE": "ESCRIBIR",
  "BACK TO FRIENDS": "VOLVER A AMIGOS",
  "message": "mensaje",
  "no messages yet": "todavía no hay mensajes",
  "no messages yet: press A to write": "todavía no hay mensajes: pulsa A para escribir",
  "pick a friend on the bottom screen": "elige un amigo en la pantalla de abajo",
  "you are not in a room (MULTIPLAYER > CUSTOM GAME / ROOM LISTING)": "no estás en ninguna sala (MULTIJUGADOR > PARTIDA PERSONALIZADA / LISTA DE SALAS)",
  "leave your room to read the Quick Play chat": "sal de tu sala para leer el chat de Quick Play",
  "no friends yet: add some on tetr.io": "aún no tienes amigos: añádelos en tetr.io",
  "L/R channel · A/X write · up/down scroll · B back": "L/R canal · A/X escribir · arriba/abajo desplazar · B volver",
  "up/down + A: open · B back": "arriba/abajo + A: abrir · B volver",
  "L/R channel · B back": "L/R canal · B volver",
  'Show FPS': 'Mostrar FPS', 'Frame rate counter in the corner of the bottom screen.': 'Contador de fotogramas en la esquina de la pantalla de abajo.',
  'Low detail': 'Detalle bajo', 'Flat panels, no text shadows or grid: smoother on the original 3DS/2DS. AUTO turns it on there.': 'Paneles planos, sin sombras ni rejilla: más fluido en la 3DS/2DS original. AUTO lo activa ahí.', 'AUTO': 'AUTO', 'ON': 'SÍ', 'OFF': 'NO',
  'Quick Play opponents': 'Rivales en Quick Play', 'Follow 3 other climbers in Quick Play. Off = less lag.': 'Sigue a 3 escaladores en Quick Play. Apagado = menos lag.',
  'Altitude': 'Altitud', 'Floor': 'Piso', 'Speed': 'Velocidad', 'Place': 'Puesto', 'Sent / received': 'Enviada / recibida',
  'START: leave game  ·  CONFIG > VIDEO: Quick Play opponents': 'START: salir  ·  CONFIG > VIDEO: Rivales en Quick Play',
  'ALTITUDE': 'ALTITUD', 'FLOOR': 'PISO', 'SPEED': 'VELOCIDAD', 'PLACE': 'PUESTO', 'tap: next page': 'toca: siguiente página',
  // misc toasts
  'reconnect failed': 'falló la reconexión',
};

/** dynamic strings: [pattern, spanish replacement] */
const ES_PATTERNS: [RegExp, string | ((...m: string[]) => string)][] = [
  [/^MESSAGES · (.+)$/, 'MENSAJES · $1'],
  [/^(\d+) players in Quick Play$/, '$1 jugadores en Quick Play'],
  [/^(QUICK PLAY|ROOM|MESSAGES) \((\d+)\)$/, (_m, a, n) => `${({ 'QUICK PLAY': 'QUICK PLAY', ROOM: 'SALA', MESSAGES: 'MENSAJES' } as Record<string, string>)[a]} (${n})`],
  [/^(\d+) new$/, '$1 nuevos'],
  [/^TETR.IO did not accept it: (.*)$/, 'TETR.IO no lo aceptó: $1'],
  [/^connected as (.+)$/, 'conectado como $1'],
  [/^(\d+)\/(\d+) alive(.*)$/, '$1/$2 vivos$3'],
  [/^online · (.+)$/, 'en línea · $1'],
  [/^Continue as (.+)$/, 'Continuar como $1'],
  [/^v(\S+) · wifi ok$/, 'v$1 · wifi ok'],
  [/^v(\S+) · wifi OFF$/, 'v$1 · wifi APAGADO'],
  [/^players here: (.+)$/, 'jugadores aquí: $1'],
  [/^searching for an opponent… (.+)$/, 'buscando rival… $1'],
  [/^MATCH FOUND vs (.+) — press A when ready$/, 'RIVAL ENCONTRADO: $1 — pulsa A cuando estés listo'],
  [/^(\d+) playing {2}· {2}(\d+) spectating$/, '$1 jugando  ·  $2 espectando'],
  [/^code (\S+) {2}· {2}(.*)$/, 'código $1  ·  $2'],
  [/^code (\S+)$/, 'código $1'],
  [/^(\d+) players$/, '$1 jugadores'],
  [/^\+(\d+) more$/, '+$1 más'],
  [/^(\d+) entries$/, '$1 entradas'],
  [/^(\d+) opponent\(s\)$/, '$1 rival(es)'],
  [/^\+(\d+) garbage$/, '+$1 de basura'],
  [/^(\d+)\/40 lines$/, '$1/40 líneas'],
  [/^(\d+) lines$/, '$1 líneas'],
  [/^(\d+) pts$/, '$1 puntos'],
  [/^(\d+) pieces {2}· {2}(.+) PPS {2}· {2}(\d+) inputs$/, '$1 piezas  ·  $2 PPS  ·  $3 pulsaciones'],
  [/^defeated \((.+)\) — waiting…$/, 'derrota ($1) — esperando…'],
  [/^kicked: (.*)$/, 'expulsado: $1'],
  [/^disconnected: (.*)$/, 'desconectado: $1'],
  [/^DM from (.+)$/, 'mensaje de $1'],
  [/^reconnect failed: (.*)$/, 'falló la reconexión: $1'],
  [/^(.+) → (.+)$/, (_m, a, b) => `${tr(a)} → ${b}`],
];

// memo: the same strings are drawn every frame; regex patterns are too slow to run each time
const memo = new Map<string, string>();

export function tr(s: string): string {
  if (LANG === 'en' || !s) return s;
  const d = ES[s];
  if (d !== undefined) return d;
  const m = memo.get(s);
  if (m !== undefined) return m;
  // pure numbers / times / stats never need translation
  let out = s;
  if (!/^[\d\s.:,/()+%x-]*$/i.test(s)) {
    for (const [re, rep] of ES_PATTERNS) {
      if (re.test(s)) { out = typeof rep === 'string' ? s.replace(re, rep) : s.replace(re, rep as any); break; }
    }
  }
  if (memo.size > 1500) memo.clear();
  memo.set(s, out);
  return out;
}
