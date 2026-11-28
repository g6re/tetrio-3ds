// Extracts the game core (simulation, replay, garbage, Quick Play) from the official TETR.IO web
// client bundle into js/tetrio/official/core.js. Used with permission from osk.
//
//   node tools/official/extract.mjs [path/to/tetrio.js]     (default: download https://tetr.io/js/tetrio.js)
//
// The core is the block that starts with the RNG class and ends with the option registry
// (`class fe ... fe.init()`), right before the obfuscated network codec. It is wrapped in a function
// that receives the few client-side globals it references; js/tetrio/official/host.ts supplies them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'js', 'tetrio', 'official', 'core.js');

async function load(src) {
  if (src) return fs.readFileSync(src, 'utf8');
  const res = await fetch('https://tetr.io/js/tetrio.js', { headers: { 'User-Agent': 'tetrio-3ds-extractor' } });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  return res.text();
}

/** index of the brace that closes the one at `i` (skips strings and template literals) */
function matchBrace(s, i) {
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '"' || c === "'") { j++; while (s[j] !== c) { if (s[j] === '\\') j++; j++; } continue; }
    if (c === '`') { j++; while (s[j] !== '`') { if (s[j] === '\\') j++; else if (s[j] === '$' && s[j + 1] === '{') j = matchBrace(s, j + 1); j++; } continue; }
    if (c === '{') d++;
    else if (c === '}' && --d === 0) return j;
  }
  throw new Error('unbalanced braces');
}

/**
 * QuickJS-specific fixes, applied as exact text replacements (the build fails loudly if the source
 * changes so a patch no longer applies). Behaviour stays the same as in V8.
 */
const PATCHES = [
  // The legality memo is a sparse array cleared with `length = 0`; QuickJS-ng returns stale
  // entries from it. Same memo with Maps; negative keys survive a clear, as they do in V8.
  [
    'const i=[];function o(t,n,s,o,a=!1){const l=10+Math.ceil(s)*(2*e.W)+n;if(!a&&l in i){const e=i[l]>>2*o&3;if(1===e)return!0;if(2===e)return!1}',
    'const i=new Map,i_neg=new Map;function o(t,n,s,o,a=!1){const l=10+Math.ceil(s)*(2*e.W)+n,i_m=l<0?i_neg:i;if(!a&&i_m.has(l)){const e=i_m.get(l)>>2*o&3;if(1===e)return!0;if(2===e)return!1}',
  ],
  ['if(!a){i[l]|=(p?1:2)<<2*o}return p}function a(){i.length=0}', 'if(!a){i_m.set(l,(i_m.get(l)|0)|(p?1:2)<<2*o)}return p}function a(){i.clear()}'],
];
function applyPatches(code) {
  for (const [from, to] of PATCHES) {
    const n = code.split(from).length - 1;
    if (n !== 1) throw new Error(`patch applies ${n} times (expected 1): ${from.slice(0, 60)}`);
    code = code.replace(from, () => to);
  }
  return code;
}

const src = await load(process.argv[2]);
// start: the Park-Miller RNG class used by the game state
const rng = src.search(/class [\w$]+\{constructor\(e\)\{this\._seed=e%2147483647/);
if (rng < 0) throw new Error('RNG class not found');
// end: the options registry class (has `static OptionsList=`) and its init() call
const optMatch = /class ([\w$]+) extends [\w$]+\{static OptionsList=/.exec(src.slice(rng));
if (!optMatch) throw new Error('options class not found');
const optStart = rng + optMatch.index;
const optEnd = matchBrace(src, src.indexOf('{', optStart)) + 1;
const optName = optMatch[1];
const coreBody = src.slice(rng, optEnd);

// The network codec (binary structs + its msgpackr packer) follows the options class; its first
// statement starts with "<options>.init()," so the init call comes along. It ends right before the
// ribbon client module ("...)();const X=(()=>{").
const codecEndRe = /\(\);const [\w$]+=\(\(\)=>\{/g;
codecEndRe.lastIndex = optEnd;
const ce = codecEndRe.exec(src);
if (!ce) throw new Error('codec end not found');
const codec = src.slice(optEnd, ce.index + 2) + ';';
// libraries the codec uses, declared first in the bundle:
// "var t=<fast-equals>,e=<Buffer>,r=<msgpackr>,n=<bit buffer>,i=<...>,o=<PixiJS>..."
const libStart = src.indexOf('var t=function(t){');
const libEnd = /\}\(\{\}\),o=function\(t\)\{/.exec(src);
if (libStart < 0 || !libEnd) throw new Error('library block not found');
const libs = src.slice(libStart, libEnd.index + 5) + ';';
const body = libs + '\n' + applyPatches(coreBody) + '\n' + codec;

// names the game factory and helpers have in this build
const factory = /const [\w$]+=\d+,[\w$]+=\d+,[\w$]+=new Map,([\w$]+)=function\(e,t=\{\}\)\{const n=\{W:10/.exec(body);
if (!factory) throw new Error('game factory not found');
const rngName = /^class ([\w$]+)\{/.exec(coreBody)[1];
const zenith = /class ([\w$]+) extends [\w$]+\{static FloorDistance=/.exec(body);
const consts = /const ([\w$]+)=\{minotypes:\[/.exec(body);
const replayCls = /send\("game\.replay",new ([\w$]+)\(/.exec(body);
const packer = /const [\w$]+=[\w$]+,([\w$]+)=new\(r\[/.exec(codec);
if (!replayCls || !packer) throw new Error('replay struct / packer not found');

// client-side globals the core refers to (filled by host.ts); found by trying to run it
// (t, e, r, n, i are the bundled libraries above, so they are not globals)
const GLOBALS = process.env.GLOBALS ?? 'Vt C a m c at Ss zc Wl Bc bi fc At o Kl dc Js innerWidth Oc za bc Rt window Lt wi jt gc Ol innerHeight jl Zt Rc pn ks no xt lt la xn si Yl Ql pr Nl Xt qt Cr Ll cn Zc ac rc Ha Vo ec An sc ir kt btoa atob Sentry crypto TextEncoder TextDecoder Response';
const names = [...new Set(GLOBALS.split(/\s+/).filter(Boolean))];

const header = `/* eslint-disable */
// @ts-nocheck
/*
 * TETR.IO game core, extracted from the official web client (https://tetr.io/js/tetrio.js)
 * by tools/official/extract.mjs. (c) osk / TETR.IO. Used with permission from osk; this file is
 * NOT covered by the project's MIT license.
 */
`;
const code = `${header}export function createCore(g) {
  let { ${names.join(', ')} } = g;
  const performance = g.performance, localStorage = g.localStorage, document = g.document;
${body}
  return { createGame: ${factory[1]}, Options: ${optName}, RNG: ${rngName}, Zenith: ${zenith ? zenith[1] : 'null'}, Constants: ${consts ? consts[1] : 'null'},
    packReplay: (gameid, provisioned, frames) => ${packer[1]}.pack(new ${replayCls[1]}(gameid, provisioned, frames)) };
}
export const GLOBAL_NAMES = ${JSON.stringify(names)};
`;
fs.mkdirSync(path.dirname(out), { recursive: true });

/**
 * The obfuscated codec keeps its strings in arrays that a startup loop rotates (decrypting strings
 * each turn) until a checksum matches; on a 3DS that takes ~10 s. Run it once here, then store the
 * arrays already rotated so the loop stops at its first check. Same strings, same order.
 */
async function prerotate(src) {
  // "function X(){const e=[...strings...];return(X=function(){return e})()}"
  const heads = [...src.matchAll(/function ([\w$]+)\(\)\{const e=\[/g)];
  const found = [];
  for (const h of heads) {
    const name = h[1];
    const tail = `];return(${name}=function(){return e})()}`;
    const start = h.index + h[0].length - 1;
    const end = src.indexOf(tail, start);
    if (end > start) found.push({ name, from: h.index, to: end + tail.length });
  }
  const fns = found.map((f) => f.name);
  if (!fns.length) { console.log('no string arrays to pre-rotate'); return src; }
  const probe = src.replace('    packReplay:', `    __arrays: { ${fns.map((f) => `${f}: ${f}()`).join(', ')} },\n    packReplay:`);
  const tmp = path.join(path.dirname(out), `.probe-${process.pid}.mjs`);
  fs.writeFileSync(tmp, probe);
  try {
    const mod = await import(new URL(`file:///${tmp.replace(/\\/g, '/')}`).href);
    const bh = () => { const f = function () { return p; }; const p = new Proxy(f, { get: (_t, k) => (k === Symbol.toPrimitive || k === 'valueOf' ? () => 0 : k === 'toString' ? () => '' : k === 'then' ? undefined : p), set: () => true, apply: () => p, construct: () => p, has: () => false }); return p; };
    const g = {};
    for (const n of mod.GLOBAL_NAMES) g[n] = bh();
    Object.assign(g, {
      C: (e) => { const t = Object.prototype.toString.call(e); return t.substring(8, t.length - 1).toLowerCase(); },
      Vt: (e) => (e === undefined ? e : JSON.parse(JSON.stringify(e))), jt: () => false, Xt: (f) => f(), qt: () => {},
      c: { mode: 'production' }, no: 0, la: 0, pr: null, Sentry: undefined,
      btoa: globalThis.btoa, atob: globalThis.atob, crypto: globalThis.crypto, TextEncoder: globalThis.TextEncoder, TextDecoder: globalThis.TextDecoder, Response: globalThis.Response,
      at: { handling: { arr: 2, das: 10, dcd: 0, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap' }, video: { graphics: 'minimal' }, volume: {}, controls: { custom: {} }, gameoptions: {} },
      performance: { now: () => Date.now() }, localStorage: { getItem: () => null, setItem: () => {} }, document: bh(),
    });
    const arrays = mod.createCore(g).__arrays;
    // replace from the last one so earlier offsets stay valid
    for (const f of [...found].sort((a, b) => b.from - a.from)) {
      const lit = JSON.stringify(arrays[f.name]);
      src = src.slice(0, f.from) + `function ${f.name}(){const e=${lit};return(${f.name}=function(){return e})()}` + src.slice(f.to);
    }
    console.log(`pre-rotated string arrays: ${fns.join(', ')}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return src;
}

/** load a generated module in Node with stub globals; `extra` is spliced into createCore's return */
async function probeModule(src, extra) {
  const probe = src.replace('    packReplay:', `    ${extra},\n    packReplay:`);
  const tmp = path.join(path.dirname(out), `.probe-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmp, probe);
  try {
    const mod = await import(new URL(`file:///${tmp.replace(/\\/g, '/')}`).href);
    const bh = () => { const f = function () { return p; }; const p = new Proxy(f, { get: (_t, k) => (k === Symbol.toPrimitive || k === 'valueOf' ? () => 0 : k === 'toString' ? () => '' : k === 'then' ? undefined : p), set: () => true, apply: () => p, construct: () => p, has: () => false }); return p; };
    const g = {};
    for (const n of mod.GLOBAL_NAMES) g[n] = bh();
    Object.assign(g, {
      C: (e) => { const t = Object.prototype.toString.call(e); return t.substring(8, t.length - 1).toLowerCase(); },
      Vt: (e) => (e === undefined ? e : JSON.parse(JSON.stringify(e))), jt: () => false, Xt: (f) => f(), qt: () => {},
      c: { mode: 'production' }, no: 0, la: 0, pr: null, Sentry: undefined,
      btoa: globalThis.btoa, atob: globalThis.atob, crypto: globalThis.crypto, TextEncoder: globalThis.TextEncoder, TextDecoder: globalThis.TextDecoder, Response: globalThis.Response,
      at: { handling: { arr: 2, das: 10, dcd: 0, sdf: 6, safelock: true, cancel: false, may20g: true, irs: 'tap', ihs: 'tap' }, video: { graphics: 'minimal' }, volume: {}, controls: { custom: {} }, gameoptions: {} },
      performance: { now: () => Date.now() }, localStorage: { getItem: () => null, setItem: () => {} }, document: bh(),
    });
    return mod.createCore(g);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * Replace calls to the codec's top-level string decoders that have only literal arguments
 * (e.g. Fe(1724,3149,2242,"cqZ!",2187)) with the decoded string, computed once here. Names that a
 * nested scope redefines are left alone.
 */
async function inlineStrings(src) {
  const wrappers = new Set();
  for (const m of src.matchAll(/function ([\w$]+)\(e,t(?:,n,s,i)?\)\{(?:return [\w$]+\(|const n=)/g)) wrappers.add(m[1]);
  // keep only names declared exactly once (no shadowing by nested helpers)
  const names = [...wrappers].filter((n) => src.split(`function ${n}(`).length === 2);
  const core = await probeModule(src, `__dec: { ${names.map((n) => `${JSON.stringify(n)}: typeof ${n} === 'function' ? ${n} : undefined`).join(', ')} }`);
  const dec = core.__dec;
  const lit = '(?:-?\\d+(?:\\.\\d+)?|"(?:[^"\\\\]|\\\\.)*")';
  let count = 0;
  for (const n of names) {
    const fn = dec[n];
    if (typeof fn !== 'function') continue;
    const re = new RegExp(`(?<![\\w$.])${n.replace(/\$/g, '\\$')}\\((${lit}(?:,${lit}){1,4})\\)`, 'g');
    src = src.replace(re, (m, args) => {
      try {
        const v = fn(...JSON.parse(`[${args}]`));
        if (typeof v !== 'string') return m;
        count++;
        return JSON.stringify(v);
      } catch { return m; }
    });
  }
  console.log(`inlined ${count} decoded strings (${names.length} decoders)`);
  return src;
}

const finalCode = await inlineStrings(await prerotate(code));
fs.writeFileSync(out, finalCode);
console.log(`wrote ${path.relative(root, out)} (${(finalCode.length / 1024).toFixed(0)} KB) factory=${factory[1]} options=${optName} rng=${rngName}`);
