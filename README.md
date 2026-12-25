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

## 📱 手机真实全屏横屏与字号适配
游戏按横屏设计，手机端做了以下适配（`src/mobile.js` + `styles/main.css` 里的 `html.phone` 规则；桌面端不受影响）：

- **不用 CSS 旋转假横屏**：横屏只靠浏览器原生的「全屏 + 方向锁」实现（`requestFullscreen({ navigationUI: 'hide' })` → `screen.orientation.lock('landscape')`，Android Chrome / Edge 支持）。页面加载先静默试一次全屏；之后每一次点击 / 按键（`click` / `keydown`）都重试（未全屏才试，间隔 ≥400ms，最多 40 次，不吞点击），**触摸/点击即进入真实全屏横屏**；全屏期间或已安装 PWA 的 `fullscreen` 显示模式下不再重试；退出全屏后下一次点击会再次进入。iPhone Safari 没有全屏 API、无法强制横屏，保持普通竖屏排版。已安装的 PWA 由 `manifest.webmanifest` 的 `display: fullscreen` + `orientation: landscape` 直接全屏横屏启动。
- **横屏布局**（`html.phone.landscape`）：顶栏 HUD 压成约 38px 的细横栏（桌面版约 134px）；主菜单双栏（标题 / 规则 / 昵称 / 模式 / 安装 与设置区并排），「开始比赛」一屏可见；宽度 <620 的窄横屏整卡等比 `zoom` 缩小且按钮文字不折行。
- **竖屏布局**（`html.phone.portrait`，仅出现在触摸进入全屏横屏之前 / iOS 无全屏 API 时）：HUD 自动折成两行不溢出，主菜单单栏紧凑，字号同样收紧。
- **字号整体缩小**：手机端字号比桌面版再小 20%~35% —— 比分 17px、队名 / HUD 按钮 / 模式徽标 9~9.5px、计时 11.5px、菜单正文 9.5~10px、标题 18px、开始按钮 13px；摇杆 96px、加速 58px、断尾 44px。结算 / 暂停 / 大厅 / AI / 安装弹窗同步收紧留白并允许滚动，横屏高度下也能完整显示。
- **安全区**：`viewport-fit=cover` + `env(safe-area-inset-*)`，刘海 / 挖孔屏 HUD 与触屏控件不被遮挡。
- **宽度断点**：由 JS 按 `innerWidth` 给 `<html>` 切 `.ew-lt760 / .ew-lt620 / .ew-lt600` 类。

## ⚽ 真 3D 足球物理与即时回放
球不再只在地面滚动，而是一个真正的三维刚体（`src/physics.js` 的 `stepSingleBall` / `resolveCollisions`，参数在 `src/config.js`）：

- **受击上抛飞行**：蛇头撞到球时按三维球心距离判定碰撞，冲量沿三维法线分解（含竖直分量）；同时按击后水平速度给球一个上抛初速（`BALL_LOFT_FACTOR = 0.36`，3.6 ~ 12.5，火焰爆射再 +2.2）。之后球在重力（`BALL_GRAVITY = 26`）下走抛物线，落地按 `0.58` 反弹并逐次衰减；普通射门球心最高约 3~4 单位，可越过蛇身。
- **真 3D 碰撞**：蛇头-球、球-球（双球）、球-横梁都是三维球-球碰撞；球门柱只在横梁以下有效，横梁（高度 `GOAL_HEIGHT = 4.0`）是沿 z 方向的水平圆柱，球打中会被弹回；球从横梁上方飞过不算进球（门线上方视作挡板）；弹珠台弹柱只有球底低于 2.2 时才碰撞；球飞得高时不会碾压蛇身、不会撞碎断尾路障。
- **视觉**：球体随高度真实升起，接触阴影与地面光圈留在草皮上并随高度缩小。
- **即时回放修复**：回放帧现在记录球的高度 `y`/竖直速度 `vy`、能量道具、食物、大便、断尾路障；回放时隐藏实时物体、按帧复刻全部场上道具（含被吃掉/消失的时机），球按相邻帧位移真实滚动并保留飞行高度；回放结束 / 跳过后恢复实时物体。

## 一键发版 Windows `.exe`
1. 合并覆盖到你原有的 `snake-soccer-3d` 仓库即可，不影响现有 GitHub Pages。
2. 在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Read and write permissions**。
3. 推送标签 `git tag v1.0.0 && git push origin v1.0.0`（或在 Actions 手动点 **Build Windows EXE Release**），即可在 **Releases** 拿到 `.exe` 安装包。
