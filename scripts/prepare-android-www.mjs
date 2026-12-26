import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// 为 Android (Capacitor) 准备离线可用的 webDir=www/：
// 前端依赖已自托管在仓库 vendor/，这里只做哈希校验与复制，不再从外部 CDN 拉取。
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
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

fs.rmSync(wwwDir, { recursive: true, force: true });
fs.mkdirSync(wwwDir, { recursive: true });

fs.cpSync(path.join(rootDir, 'src'), path.join(wwwDir, 'src'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(wwwDir, 'styles'), { recursive: true });
fs.cpSync(path.join(rootDir, 'icons'), path.join(wwwDir, 'icons'), { recursive: true });
fs.cpSync(vendorSrc, path.join(wwwDir, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(wwwDir, 'index.html'));
fs.copyFileSync(path.join(rootDir, 'manifest.webmanifest'), path.join(wwwDir, 'manifest.webmanifest'));
fs.copyFileSync(path.join(rootDir, 'sw.js'), path.join(wwwDir, 'sw.js'));

console.log('[android-www] www/ ready for Capacitor Android (vendored offline assets, SHA-256 verified).');