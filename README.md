# 🐍⚽ 蛇球大战 3D（Snake Soccer 3D）

零构建、纯原生 ES Modules 的 3D 贪吃蛇足球竞技场，直接推送到 GitHub Pages 即可在线游玩与 P2P 好友开黑。

## ✨ 核心特性
- **60Hz 固定步长物理引擎 + 4 向按键瞬间响应**：不卡帧、零瞬移。
- **断尾求生（Shift）**：身体够长时主动斩断后半段变成场上实体障碍（可拦蛇，也可被滚动足球直接碾碎），同时换取 0.55 秒无敌 + 爆发冲刺。
- **进球 2.5 秒慢动作回放（0.4x Instant Replay）**：进球后自动回放破门瞬间，支持 `Space` / 按钮一键跳过。
- **快捷表情气泡（1 / 2 / 3 / 4）**：蛇头上方弹出纯 Emoji 气泡（🔥 💩 😱 😂），支持 PeerJS 联机同步。
- **每 30 秒随机中场狂欢事件**：⚽⚽ 双球时刻、🥅 巨型球门、🌟 黄金食物雨。
- **旋转香蕉球（Magnus 弧线效应）**：高速侧切擦球赋予自旋，踢出绕防弧线球。
- **特殊球场皮肤与缩圈加时**：经典绿茵 / 冰面球场 / 弹球台（4 根霓虹弹性柱）+ 平局一球定胜负缩圈加时。

## 🚀 本地运行与部署
- **本地运行**：`npm run dev` 或 `python3 -m http.server 5173`，访问 `http://localhost:5173`。
- **GitHub Pages**：推送到 GitHub 仓库的 `main` 分支，在 Settings → Pages 选择 GitHub Actions，自动发布。

## 📁 模块结构
- `src/config.js`：球场尺寸、皮肤参数、物理数值、道具与 AI 预设。
- `src/state.js`：全局状态容器与模块钩子。
- `src/scene.js`：Three.js 3D 球场、冰面/弹球台材质、缩圈围栏与镜头。
- `src/entities.js`：连续 3D 管道蛇、断尾障碍、食物、大便、道具与粒子。
- `src/physics.js`：刚体足球、香蕉球、弹球柱、狂欢事件、表情气泡与慢动作回放。
- `src/ai.js`：4 向战术 AI 与自定义 JS AI 编辑器。
- `src/network.js`：PeerJS P2P 房间大厅与 60Hz 状态同步。
- `src/ui.js`：HUD、菜单交互、键鼠/触屏输入。
- `src/main.js`：比赛主流程与 60Hz 模拟循环。

## 🖥️ Windows 桌面版（Tauri v2）
- 桌面版工程位于 `desktop/`（不参与 GitHub Pages 网页版发布，网页版仍为仓库根目录）。
- 打 `v*` 标签或手动触发 `.github/workflows/release-exe.yml` 可构建 Windows 安装包与免安装 EXE，详见 `desktop/README.md`。
