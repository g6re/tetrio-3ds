// Bundles tools/verify/verify-engine.ts with esbuild and runs it under Node.
// Usage: node tools/verify/run.mjs <capture.json>... [--game <id>] [--verbose]
import * as esbuild from 'esbuild';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(os.tmpdir(), 'tetrio3ds-verify.cjs');
await esbuild.build({
  entryPoints: [path.join(root, 'tools', 'verify', 'verify-engine.ts')],
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'warning',
  alias: { 'node:events': 'events', ws: path.join(root, 'js', 'shims', 'ws.ts') },
});
await import(pathToFileURL(out).href);
