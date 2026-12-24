import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const vendorDir = path.join(distDir, 'vendor');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(vendorDir, { recursive: true });

// Copy root web app (shared with GitHub Pages!) into dist/
fs.cpSync(path.join(rootDir, 'src'), path.join(distDir, 'src'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(distDir, 'styles'), { recursive: true });
fs.cpSync(path.join(rootDir, 'icons'), path.join(distDir, 'icons'), { recursive: true });
fs.copyFileSync(path.join(rootDir, 'manifest.webmanifest'), path.join(distDir, 'manifest.webmanifest'));
fs.copyFileSync(path.join(rootDir, 'sw.js'), path.join(distDir, 'sw.js'));

let html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const FILES = [
  { name: 'tailwindcss.js', url: 'https://cdn.tailwindcss.com/3.4.17' },
  { name: 'three.min.js', url: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' },
  { name: 'peerjs.min.js', url: 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js' }
];

for (const item of FILES) {
  const dest = path.join(vendorDir, item.name);
  console.log(`[tauri-dist] downloading ${item.url} -> dist/vendor/${item.name}`);
  const res = await fetch(item.url);
  if (!res.ok) throw new Error(`Failed to fetch ${item.url}: HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  html = html.replace(item.url, `./vendor/${item.name}`);
}

fs.writeFileSync(path.join(distDir, 'index.html'), html, 'utf-8');
console.log('[tauri-dist] dist/ ready for Tauri build (root files untouched for GitHub Pages).');
