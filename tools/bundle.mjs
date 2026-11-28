// Bundles js/main.ts (+ tetrio-tui protocol/engine + shims) into romfs/app.js for QuickJS.
import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shim = (p) => path.join(root, 'js', 'shims', p);

const result = await esbuild.build({
  entryPoints: [path.join(root, 'js', 'main.ts')],
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  target: 'es2022',
  mainFields: ['module', 'main'],
  outfile: path.join(root, 'romfs', 'app.js'),
  alias: {
    'node:events': 'events',
    ws: shim('ws.ts'),
    'node:crypto': shim('crypto.ts'),
    buffer: path.join(root, 'node_modules', 'buffer', 'index.js'),
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  minifySyntax: true,
  minifyWhitespace: true,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});
const out = Object.values(result.metafile.outputs)[0];
console.log(`romfs/app.js: ${(out.bytes / 1024).toFixed(0)} KiB`);
