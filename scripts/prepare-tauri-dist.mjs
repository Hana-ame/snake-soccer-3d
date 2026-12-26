import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const vendorSrc = path.join(rootDir, 'vendor');

const EXPECTED_VENDOR_SHA256 = {
  'tailwindcss.js': '176e894661aa9cdc9a5cba6c720044cbbf7b8bd80d1c9a142a7c24b1b6c50d15',
  'three.min.js': '9274bbcec8d96168626c732b5d31c775aa8cfb7eaa0599bec0c175908a2c1ce2',
  'peerjs.min.js': 'ad5d8870d1e389914f9cba8d35be313c4327c69ee0a221e482e9bf7621136fe5'
};

for (const [name, expected] of Object.entries(EXPECTED_VENDOR_SHA256)) {
  const file = path.join(vendorSrc, name);
  if (!fs.existsSync(file)) throw new Error(`Missing vendored file: ${file}`);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (digest !== expected) throw new Error(`SHA-256 mismatch for vendor/${name}: got ${digest}, expected ${expected}`);
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

fs.cpSync(path.join(rootDir, 'src'), path.join(distDir, 'src'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(distDir, 'styles'), { recursive: true });
fs.cpSync(path.join(rootDir, 'icons'), path.join(distDir, 'icons'), { recursive: true });
fs.cpSync(vendorSrc, path.join(distDir, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(distDir, 'index.html'));
fs.copyFileSync(path.join(rootDir, 'manifest.webmanifest'), path.join(distDir, 'manifest.webmanifest'));
fs.copyFileSync(path.join(rootDir, 'sw.js'), path.join(distDir, 'sw.js'));

console.log('[tauri-dist] dist/ ready for Tauri build (vendored offline assets, SHA-256 verified).');