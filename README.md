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

## 📱 手机横屏与字号适配
游戏按横屏设计，手机端做了以下适配（`src/mobile.js` + `styles/main.css` 里的 `html.phone` 规则；桌面端不受影响）：

- **竖屏引导**：手机竖握时弹出「请横屏游玩」引导层。点「🔄 一键横屏全屏」会请求全屏并锁定横屏（`screen.orientation.lock('landscape')`，Android Chrome / Edge 支持）；不支持时提示打开系统「自动旋转」后手动横握。点「仍然竖屏继续」可关闭。已安装的 PWA 由 `manifest.webmanifest` 的 `orientation: landscape` 直接横屏启动。
- **转屏自动暂停**：对局中把手机从横屏转回竖屏，引导层出现的同时自动暂停比赛，转回横屏后点「继续比赛」即可。
- **横屏布局**：顶栏 HUD 压成一条紧凑横栏（不再套用桌面版 30px 比分 / 78px 记分牌）；主菜单改双栏，标题 / 规则 / 昵称 / 模式 / 安装 与设置区并排，「开始比赛」一屏可见；667×375 这类窄横屏整卡等比缩放且按钮文字不折行。
- **字号**：手机端把 10 / 11 / 12px 的小字统一抬一档（11.5 / 12.5 / 13.5px），标签与按钮不竖排折行；横屏下摇杆、加速 / 断尾按钮缩小一档少挡球场；结算弹窗在横屏高度下也能完整显示（可滚动）。
- **安全区**：`viewport-fit=cover` + `env(safe-area-inset-*)`，刘海 / 挖孔屏横屏时 HUD 和触屏控件不被遮挡。
- **竖屏兜底**：选择「仍然竖屏继续」时 HUD 自动折成两行（记分牌一行、按钮一行），不再溢出屏幕。

## 一键发版 Windows `.exe`
1. 合并覆盖到你原有的 `snake-soccer-3d` 仓库即可，不影响现有 GitHub Pages。
2. 在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Read and write permissions**。
3. 推送标签 `git tag v1.0.0 && git push origin v1.0.0`（或在 Actions 手动点 **Build Windows EXE Release**），即可在 **Releases** 拿到 `.exe` 安装包。
