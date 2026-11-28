// Bundles tools/verify/check-diag.ts and runs it: node tools/verify/run-diag.mjs lastgame.json
import * as esbuild from 'esbuild';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(os.tmpdir(), 'tetrio3ds-check-diag.cjs');
await esbuild.build({
  entryPoints: [path.join(root, 'tools', 'verify', 'check-diag.ts')],
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'warning',
  alias: { 'node:events': 'events', ws: path.join(root, 'js', 'shims', 'ws.ts') },
});
await import(pathToFileURL(out).href);
