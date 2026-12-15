import { readFile, writeFile } from 'node:fs/promises';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const [protocol, frame, ui] = await Promise.all(['protocol.js', 'frame.js', 'ui.js'].map(read));
const body = [protocol, frame].map(source => source
  .replace(/^import [^\n]+;\n?/gm, '')
  .replace(/^export \{[^\n]+\};\n?/gm, '')).join('\n');
await writeFile(new URL('client.js', import.meta.url), ui.replace('    /* Shared preview code */', () => body));
