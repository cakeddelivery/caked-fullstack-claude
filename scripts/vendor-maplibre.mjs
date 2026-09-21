// Copies MapLibre GL JS (BSD-3-Clause) from node_modules into public/vendor so the app serves it itself:
// the strict CSP never loads scripts from a CDN. Run after upgrading maplibre-gl:  npm run vendor:maplibre
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const source = 'node_modules/maplibre-gl/dist';
const target = 'public/vendor/maplibre';
await mkdir(target, { recursive: true });
for (const file of ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) await copyFile(join(source, file), join(target, file));
await copyFile('node_modules/maplibre-gl/LICENSE.txt', join(target, 'LICENSE.txt'));
console.info('MapLibre GL JS copied to ' + target);
