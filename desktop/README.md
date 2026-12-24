# 蛇球大战 3D · Tauri v2 桌面版 (Windows `.exe`)

基于 **Tauri v2** 打包的轻量级桌面版（安装包约 5–10MB），内嵌 Three.js / PeerJS / Tailwind 本地依赖，**支持与 GitHub Pages 网页版直接跨平台联机**。

## 方式一：用 GitHub Actions 自动编译发版（最省事，无需本地装 Rust）

1. 将本压缩包解压并推送到你的 GitHub 仓库。
2. 打开仓库的 **Settings → Actions → General → Workflow permissions**，勾选 **Read and write permissions** 并保存。
3. 推送一个版本标签（例如 `git tag v1.0.0 && git push origin v1.0.0`），或在 **Actions** 页面手动点击 **Build Windows EXE Release (Tauri v2) → Run workflow**。
4. 等待约 3–5 分钟，即可在仓库 **Releases** 页面下载 Windows `.exe` 安装包，也可在本次 Action 的 **Artifacts** 里下载免安装单文件 `snake-soccer-3d.exe`。

## 方式二：在 Windows 本地编译

需提前安装 [Node.js 18+](https://nodejs.org/) 和 [Rust 工具链](https://rustup.rs/)（以及 Visual Studio C++ Build Tools）：

```bash
npm install
npm run build
```

编译完成后：
- 安装包位于：`src-tauri/target/release/bundle/nsis/`
- 免安装单文件位于：`src-tauri/target/release/snake-soccer-3d.exe`

## 联机说明
- 内置 PeerJS WebRTC P2P 联机，可与网页版（GitHub Pages）直接用房间号互通。
- 首次点击「好友联机」时 Windows 防火墙可能会弹窗提示联网权限，点击**允许**即可。
