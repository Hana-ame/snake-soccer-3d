# 蛇球大战 3D（Snake Soccer 3D）

基于原生 **ES Modules + Three.js + Tailwind CSS + PeerJS** 构建的零构建（Zero-Build）3D 贪吃蛇足球对战游戏，可直接推送部署到 **GitHub Pages**，代码按职责拆分为清晰模块，方便多人协作和二次魔改。

## 核心特性
- **240Hz 内部解耦物理引擎**：4ms 固定步长模拟与画面渲染解耦，按键当毫秒即响应转向。
- **纯刚体足球物理**：无球门吸附，长蛇增速（防滚雪球曲线）且推球更猛，球碾蛇身即死。
- **小 / 中 / 大三档球场**：实时重建 3D 球场并自动适配镜头、阴影、食物上限与联机同步。
- **可编程 JS AI + 战术预设**：支持滑块调参，也支持玩家直接在网页内写 JS 控制蛇 AI。
- **PeerJS P2P 好友联机**：房间码互联、自由选边（蓝队/红队）、AI 自动补位。

## 目录结构（改什么去哪找）
```text
.
├── index.html                  # 页面骨架与 CDN 引入
├── styles/
│   └── main.css                # 样式与动效
├── src/
│   ├── config.js               # 【最常改】数值平衡、球场大中小尺寸、道具时长、AI预设
│   ├── state.js                # 全局运行时状态与跨模块钩子
│   ├── ai.js                   # 【改AI】4向战术AI、反弹预判、守门拦截、自定义JS AI编译器
│   ├── physics.js              # 【改手感】纯刚体足球物理、碰撞判定、进球规则
│   ├── entities.js             # 【改外观/机制】3D连续管道蛇、食物、大便、道具、粒子
│   ├── scene.js                # Three.js 场景、灯光、草坪纹理、镜头追踪
│   ├── network.js              # PeerJS 房间大厅与 60Hz 联机状态同步
│   ├── ui.js                   # HUD、菜单按钮、AI代码编辑器、键鼠/触屏输入
│   ├── audio.js                # Web Audio API 合成音效
│   └── main.js                 # 比赛流程与 240Hz 固定步长主循环
├── .nojekyll                   # 禁用 Jekyll，保证静态资源原样部署
└── .github/workflows/deploy.yml # GitHub Actions 自动部署工作流
```

## 本地预览（需通过 HTTP 服务运行 ES Modules）
浏览器安全策略要求 `type="module"` 通过本地 HTTP 服务访问（不要直接双击打开 `index.html`）：
```bash
# 任选一种方式即可：
python3 -m http.server 8000
# 或
npx serve .
```
然后访问 `http://localhost:8000`。

## 一键部署到 GitHub Pages
1. 新建一个 GitHub 仓库，将本项目所有文件推送到 `main` 分支。
2. 打开仓库的 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**（或直接选择 `Deploy from a branch` → `main` / `root`）。
3. 等待几十秒，打开生成的 `https://<你的用户名>.github.io/<仓库名>/` 即可畅玩并把链接发给好友联机！
