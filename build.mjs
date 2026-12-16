import { readFile, writeFile } from 'node:fs/promises';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const [ui, ...shared] = await Promise.all(['ui.js', 'protocol.js', 'blocks.js', 'frame.js'].map(read));
const body = shared.map(source => source
  .replace(/^import [^\n]+;\n?/gm, '')
  .replace(/^export \{[^\n]+\};\n?/gm, '')).join('\n');
await writeFile(new URL('client.js', import.meta.url), ui.replace('    /* Shared preview code */', () => body));
