import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// CI 中在 `npx cap add android` 之后运行：
// 1) 原生横屏 + 全屏（不依赖 CSS 伪横屏）
// 2) 长期不变的 release 签名（keystore 来自 GitHub Secrets，参考 EhViewer 的 CI 方案）
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const manifestPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const stylesPath = path.join(rootDir, 'android', 'app', 'src', 'main', 'res', 'values', 'styles.xml');
const appGradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');

if (!fs.existsSync(manifestPath)) throw new Error('AndroidManifest.xml not found; run `npx cap add android` first');

// ---------- 1. AndroidManifest: 真实横屏（sensorLandscape，跟随传感器正反横屏） ----------
let manifest = fs.readFileSync(manifestPath, 'utf-8');
const activityRe = /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/;
const m = manifest.match(activityRe);
if (!m) throw new Error('MainActivity not found in AndroidManifest.xml');
if (!/android:screenOrientation=/.test(m[0])) {
  manifest = manifest.replace(activityRe, tag => tag.replace('<activity', '<activity android:screenOrientation="sensorLandscape"'));
}
fs.writeFileSync(manifestPath, manifest, 'utf-8');
console.log('[android-config] screenOrientation=sensorLandscape set on MainActivity');

// ---------- 2. styles.xml: 全屏沉浸（状态栏隐藏 + 刘海屏延展） ----------
let styles = fs.readFileSync(stylesPath, 'utf-8');
for (const styleName of ['AppTheme.NoActionBar', 'AppTheme.NoActionBarLaunch']) {
  const styleRe = new RegExp(`(<style\\s+name="${styleName.replace('.', '\\.')}"[^>]*>)([\\s\\S]*?)(<\\/style>)`);
  if (!styleRe.test(styles)) continue;
  styles = styles.replace(styleRe, (all, open, body, close) => {
    if (body.includes('android:windowFullscreen')) return all;
    return `${open}${body}        <item name="android:windowFullscreen">true</item>\n        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>\n    ${close}`;
  });
}
fs.writeFileSync(stylesPath, styles, 'utf-8');
console.log('[android-config] windowFullscreen=true + shortEdges cutout mode set');

// ---------- 2b. 启动图标：替换 Capacitor 模板默认图标为 Snake Soccer 3D 图标 ----------
const resDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const androidIconsSrc = path.join(rootDir, 'icons', 'android');
if (!fs.existsSync(androidIconsSrc)) throw new Error('icons/android not found; run `python scripts/generate-pwa-icons.py` first');
fs.cpSync(androidIconsSrc, resDir, { recursive: true });
const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
fs.mkdirSync(anydpiDir, { recursive: true });
fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf-8');
fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf-8');
const backgroundDrawableXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:startColor="#22c55e" android:endColor="#15803d" android:angle="270"/>
</shape>
`;
const drawableDir = path.join(resDir, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
fs.writeFileSync(path.join(drawableDir, 'ic_launcher_background.xml'), backgroundDrawableXml, 'utf-8');
const backgroundValueXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#16A34A</color>
</resources>
`;
fs.writeFileSync(path.join(resDir, 'values', 'ic_launcher_background.xml'), backgroundValueXml, 'utf-8');
console.log('[android-config] launcher icons replaced with icons/android (legacy + round + adaptive foreground; gradient background)');

// ---------- 3. app/build.gradle: 长期 release 签名（GitHub Secrets → 环境变量） ----------
for (const key of ['KEYSTORE_PATH', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) {
  if (!process.env[key]) throw new Error(`Missing signing env ${key}; configure repository secrets like EhViewer (KEYSTORE_BASE64/KEYSTORE_PASSWORD/KEY_ALIAS/KEY_PASSWORD)`);
}
let gradle = fs.readFileSync(appGradlePath, 'utf-8');
if (!gradle.includes('signingConfigs')) {
  const insertBeforeBuildTypes = `    signingConfigs {\n        release {\n            storeFile file(System.getenv("KEYSTORE_PATH"))\n            storePassword System.getenv("KEYSTORE_PASSWORD")\n            keyAlias System.getenv("KEY_ALIAS")\n            keyPassword System.getenv("KEY_PASSWORD")\n        }\n    }\n\n    buildTypes {`;
  if (!gradle.includes('    buildTypes {')) throw new Error('buildTypes block not found in app/build.gradle');
  gradle = gradle.replace('    buildTypes {', insertBeforeBuildTypes);
}
if (!/release\s*\{[\s\S]*?signingConfig\s+signingConfigs\.release/.test(gradle)) {
  gradle = gradle.replace(/(buildTypes\s*\{[\s\S]*?release\s*\{)/, '$1\n            signingConfig signingConfigs.release');
}
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf-8'));
const versionName = String(pkg.version || '1.2.0').slice(0, 32);
const semverParts = versionName.split('.').map(n => parseInt(n, 10) || 0);
const derivedVersionCode = semverParts[0] * 10000 + semverParts[1] * 100 + semverParts[2];
const versionCode = /^\d+$/.test(String(process.env.ANDROID_VERSION_CODE || '')) ? String(process.env.ANDROID_VERSION_CODE) : String(derivedVersionCode);
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
fs.writeFileSync(appGradlePath, gradle, 'utf-8');
console.log(`[android-config] release signingConfig wired to KEYSTORE_PATH/KEYSTORE_PASSWORD/KEY_ALIAS/KEY_PASSWORD; versionName=${versionName} versionCode=${versionCode}`);