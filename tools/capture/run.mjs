// Bundles and runs the Quick Play capture tool under Node.
import * as esbuild from 'esbuild';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(os.tmpdir(), 'tetrio3ds-capture.cjs');
await esbuild.build({
  entryPoints: [path.join(root, 'tools', 'capture', 'capture-qp.ts')],
  bundle: true, platform: 'node', format: 'cjs', target: 'node18', outfile: out, logLevel: 'warning',
  alias: { ws: path.join(root, 'tools', 'capture', 'ws-logging.ts'), 'ws-real': path.join(root, 'node_modules', 'ws', 'index.js') },
});
await import(pathToFileURL(out).href);
