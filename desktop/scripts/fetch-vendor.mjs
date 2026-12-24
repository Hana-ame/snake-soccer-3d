import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const vendorDir = path.resolve(__dirname, '../frontend/vendor');
fs.mkdirSync(vendorDir, { recursive: true });

const FILES = [
  { name: 'tailwindcss.js', url: 'https://cdn.tailwindcss.com/3.4.17' },
  { name: 'three.min.js', url: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' },
  { name: 'peerjs.min.js', url: 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js' }
];

for (const item of FILES) {
  const dest = path.join(vendorDir, item.name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) {
    console.log(`[vendor] cached: ${item.name}`);
    continue;
  }
  console.log(`[vendor] downloading ${item.url} -> frontend/vendor/${item.name}`);
  const res = await fetch(item.url);
  if (!res.ok) throw new Error(`Failed to fetch ${item.url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}
console.log('[vendor] all frontend libraries ready.');
