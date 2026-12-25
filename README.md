# 蛇球大战 3D · 网页版 + Tauri v2 桌面版（同仓合一）

本仓库**完全兼容原 GitHub Pages 目录结构**：`index.html`、`src/`、`styles/` 全部保持在根目录，一套代码同时发布 **GitHub Pages 网页版** 与 **Windows `.exe` 桌面版**，并且两端可直接通过 PeerJS 房间号互通联机。

## 目录结构（与原 Pages 仓库 100% 一致）
- `index.html` / `src/` / `styles/`：核心游戏源码（GitHub Pages 直接部署）
- `manifest.webmanifest` / `sw.js` / `icons/` / `src/pwa.js`：PWA 支持（手机主屏幕安装 + 离线应用外壳）
- `src-tauri/`：Tauri v2 桌面壳配置与图标
- `scripts/prepare-tauri-dist.mjs`：编译 `.exe` 时自动把根目录网页打包进临时 `dist/` 并拉取本地离线依赖（不改动根目录源码）
- `scripts/generate-pwa-icons.py`：重新生成 `icons/` 下的 PWA 图标
- `.github/workflows/`：同时包含 Pages 部署与 Windows `.exe` 自动发版工作流

## 📲 安装到手机（PWA）
网页版已支持安装到手机主屏幕，像原生 App 一样全屏运行，并在首次打开后缓存核心资源，断网也能进入游戏（联机对战仍需联网）。

- **安卓（Chrome / Edge 等）**：打开网页版 → 点击主菜单里的「📲 安装到手机」→ 在系统弹窗中确认安装；若未弹出，可在浏览器菜单选择「安装应用 / 添加到主屏幕」。
- **iPhone / iPad（Safari）**：打开网页版 → 点击底部「分享」按钮 →「添加到主屏幕」→「添加」。
- **微信 / QQ 等内置浏览器**：先点右上角「···」→「在浏览器中打开」，再按上面的方式安装。
- **Tauri Windows 桌面版**：本身即为独立应用，主菜单不会显示安装入口。

## 📱 手机自动横屏与字号适配
游戏按横屏设计，手机端做了以下适配（`src/mobile.js` + `src/viewport.js` + `styles/main.css` 里的 `html.phone` 规则；桌面端不受影响）：

- **自动横屏（无需任何点击 / 设置）**：手机竖握打开时，`src/mobile.js` 给 `<html>` 加 `.rotate90`，整页用 CSS `rotate(90deg)` 顺时针转 90° 成横屏布局（不依赖系统「自动旋转」开关，也没有引导层或按钮）；渲染尺寸、相机宽高比、边缘箭头、表情气泡坐标都走 `src/viewport.js` 的「逻辑视口」（`view.w = innerHeight`、`view.h = innerWidth`），摇杆 / 滑屏触摸增量做逆旋转映射（`screenDeltaToLocal`），所以画面比例与操作方向都正常。
- **尽快自动全屏 + 切原生横屏**：浏览器规定全屏必须由用户手势触发，所以页面加载先静默试一次 `requestFullscreen({ navigationUI: 'hide' })`，之后每一次点击 / 按键（`click` / `keydown`）都再试（间隔 ≥400ms，未全屏才试，不吞点击），进入全屏后立即 `screen.orientation.lock('landscape')`（Android Chrome / Edge 支持）；全屏中 / PWA fullscreen 显示模式下不再重试。成功后系统视口变横屏、CSS 旋转自动撤掉，回到原生横屏；退出全屏后下一次点击会再次自动全屏；锁定失败则继续由 CSS 伪横屏兜底。iPhone 的 Safari 没有全屏 API，会一直保持 CSS 伪横屏，把手机横过来后即自然转正。已安装的 PWA 由 `manifest.webmanifest` 的 `display: fullscreen` + `orientation: landscape` 直接全屏横屏启动。
- **横屏布局**：顶栏 HUD 压成约 32px 的细横栏（桌面版约 134px）；主菜单双栏（标题 / 规则 / 昵称 / 模式 / 安装 与设置区并排），「开始比赛」一屏可见；逻辑宽度 <620 的窄横屏整卡等比 `zoom` 缩小且按钮文字不折行。
- **字号整体缩小**：手机端字号比桌面版再小 20%~35% —— 比分 17px、队名 / HUD 按钮 / 模式徽标 9~9.5px、计时 11.5px、菜单正文 9.5~10px、标题 18px、开始按钮 13px；摇杆 96px、加速 58px、断尾 44px。结算 / 暂停 / 大厅 / AI / 安装弹窗同步收紧留白并允许滚动，横屏高度下也能完整显示。
- **安全区**：`viewport-fit=cover` + `env(safe-area-inset-*)`，`.rotate90` 时把四条安全区对调到旋转后的逻辑边，刘海 / 挖孔屏不被遮挡。
- **有效宽度断点**：旋转后物理宽度仍只有 ~390px，CSS `@media (max-width)` 会误判，因此宽度断点改由 JS 按逻辑宽度给 `<html>` 切 `.ew-lt760 / .ew-lt620 / .ew-lt600` 类。

## 一键发版 Windows `.exe`
1. 合并覆盖到你原有的 `snake-soccer-3d` 仓库即可，不影响现有 GitHub Pages。
2. 在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Read and write permissions**。
3. 推送标签 `git tag v1.0.0 && git push origin v1.0.0`（或在 Actions 手动点 **Build Windows EXE Release**），即可在 **Releases** 拿到 `.exe` 安装包。
