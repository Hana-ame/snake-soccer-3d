# 蛇球大战 3D · 网页版 + Tauri v2 桌面版（同仓合一）

本仓库**完全兼容原 GitHub Pages 目录结构**：`index.html`、`src/`、`styles/` 全部保持在根目录，一套代码同时发布 **GitHub Pages 网页版** 与 **Windows `.exe` 桌面版**，并且两端可直接通过 PeerJS 房间号互通联机。

## 目录结构（与原 Pages 仓库 100% 一致）
- `index.html` / `src/` / `styles/`：核心游戏源码（GitHub Pages 直接部署）
- `src-tauri/`：Tauri v2 桌面壳配置与图标
- `scripts/prepare-tauri-dist.mjs`：编译 `.exe` 时自动把根目录网页打包进临时 `dist/` 并拉取本地离线依赖（不改动根目录源码）
- `.github/workflows/`：同时包含 Pages 部署与 Windows `.exe` 自动发版工作流

## 一键发版 Windows `.exe`
1. 合并覆盖到你原有的 `snake-soccer-3d` 仓库即可，不影响现有 GitHub Pages。
2. 在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Read and write permissions**。
3. 推送标签 `git tag v1.0.0 && git push origin v1.0.0`（或在 Actions 手动点 **Build Windows EXE Release**），即可在 **Releases** 拿到 `.exe` 安装包。
