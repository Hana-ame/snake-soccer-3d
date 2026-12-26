import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 为 Android (Capacitor) 准备离线可用的 webDir=www/：
// 与 GitHub Pages 同源，但把三个 CDN 脚本下载到 www/vendor/ 并改写 index.html，断网也能启动。
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
const vendorDir = path.join(wwwDir, 'vendor');

fs.rmSync(wwwDir, { recursive: true, force: true });
fs.mkdirSync(vendorDir, { recursive: true });

fs.cpSync(path.join(rootDir, 'src'), path.join(wwwDir, 'src'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(wwwDir, 'styles'), { recursive: true });
fs.cpSync(path.join(rootDir, 'icons'), path.join(wwwDir, 'icons'), { recursive: true });
fs.copyFileSync(path.join(rootDir, 'manifest.webmanifest'), path.join(wwwDir, 'manifest.webmanifest'));
fs.copyFileSync(path.join(rootDir, 'sw.js'), path.join(wwwDir, 'sw.js'));

let html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
const FILES = [
  { name: 'tailwindcss.js', url: 'https://cdn.tailwindcss.com/3.4.17' },
  { name: 'three.min.js', url: 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js' },
  { name: 'peerjs.min.js', url: 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js' }
];

for (const item of FILES) {
  const dest = path.join(vendorDir, item.name);
  console.log(`[android-www] downloading ${item.url} -> www/vendor/${item.name}`);
  const res = await fetch(item.url);
  if (!res.ok) throw new Error(`Failed to fetch ${item.url}: HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  html = html.split(item.url).join(`./vendor/${item.name}`);
}

fs.writeFileSync(path.join(wwwDir, 'index.html'), html, 'utf-8');
console.log('[android-www] www/ ready for Capacitor Android (root files untouched for GitHub Pages).');