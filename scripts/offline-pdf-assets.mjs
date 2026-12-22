import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(resolve('node_modules/pdfjs-dist', directory), resolve('out/renderer', directory), { recursive: true });
}
