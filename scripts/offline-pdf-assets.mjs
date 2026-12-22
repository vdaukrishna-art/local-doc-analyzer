import { cpSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(resolve('node_modules/pdfjs-dist', directory), resolve('out/renderer', directory), { recursive: true });
}

const dictionary = resolve('out/dictionary');
mkdirSync(dictionary, { recursive: true });
const wordnet = resolve('node_modules/wordnet-db');
cpSync(resolve(wordnet, 'LICENSE'), resolve(dictionary, 'LICENSE'));
for (const part of ['noun', 'verb', 'adj', 'adv']) {
  for (const kind of ['index', 'data']) {
    const file = kind + '.' + part;
    cpSync(resolve(wordnet, 'dict', file), resolve(dictionary, file));
  }
}
