// Bundle the API + inline worker into a single CJS runtime artifact.
// Workspace TypeScript source is bundled; native/heavy runtime deps stay
// external and are resolved from /app/node_modules in the container.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [path.join(here, 'src/server.ts')],
  outfile: path.join(here, 'dist/server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  // Native addons and packages that spawn binaries or ship their own asset
  // layout must remain require()'d from node_modules, never inlined.
  external: [
    'better-sqlite3',
    'sharp',
    'esbuild',
    'jsdom',
    'fsevents',
    '*.node',
  ],
  loader: { '.node': 'copy' },
});

console.log('api bundle → dist/server.cjs');
