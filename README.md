# 蛇球大战 3D · 网页版 + Tauri v2 桌面版（同仓合一）

本仓库**完全兼容原 GitHub Pages 目录结构**：`index.html`、`src/`、`styles/` 全部保持在根目录，一套代码同时发布 **GitHub Pages 网页版**、**Windows `.exe` 桌面版**与 **macOS `.dmg` 桌面版**，并且各端可直接通过 PeerJS 房间号互通联机。

## 目录结构（与原 Pages 仓库 100% 一致）
- `index.html` / `src/` / `styles/`：核心游戏源码（GitHub Pages 直接部署）
- `manifest.webmanifest` / `sw.js` / `icons/` / `src/pwa.js`：PWA 支持（手机主屏幕安装 + 离线应用外壳）
- `src-tauri/`：Tauri v2 桌面壳配置与图标
- `scripts/prepare-tauri-dist.mjs`：编译 `.exe` 时自动把根目录网页打包进临时 `dist/` 并拉取本地离线依赖（不改动根目录源码）
- `scripts/generate-pwa-icons.py`：重新生成 `icons/` 下的 PWA 图标
- `.github/workflows/`：同时包含 Pages 部署与 Windows `.exe` + macOS `.dmg` 桌面版自动发版工作流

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

## ⏱️ 比赛时长（3 分钟一局）

- 每局时长 `MATCH_DURATION = 180` 秒（HUD 从 `03:00` 开始倒计时）；平局仍进入缩圈加时·金球决胜。
- 进球基础分 5 档按 180 秒均分，每 36 秒 +1 分（见下方「进球动态得分」）。
- 中场狂欢事件从开赛 30 秒起每 30 秒触发一次：`state.nextChaosTime = MATCH_DURATION - 30`（剩余 150 / 120 / 90 / 60 / 30 秒时各触发一次）；最后 35 秒仍是「终场冲刺」双球时刻。

## ⚽ 真 3D 足球物理与即时回放
球不再只在地面滚动，而是一个真正的三维刚体（`src/physics.js` 的 `stepSingleBall` / `resolveCollisions`，参数在 `src/config.js`）：

- **全部符合物理，无任何特殊处理**：没有任何"上抛魔法公式"或隐形挡板/高度豁免。球被踢飞的高度完全来自 3D 冲量沿真实球心连线法线的竖直分量（蛇头是球体，球心在蛇头顶面之上，法线天然向上），踢球恢复系数只是材质属性（1.15）。之后球在重力（`BALL_GRAVITY = 26`）下走真实抛物线，落地按 `0.58` 反弹并逐次衰减。
- **真实 3D 几何碰撞体（`sphere-AABB / sphere-capsule / sphere-OBB`）**：
  - 球场是真实笼式围网：四周围挡从地面到 `CAGE_HEIGHT = 12`（厚 `WALL_THICKNESS = 0.8`），球必在围网内；缩圈加时赛的红色激光护栏是与画面一一对应的真实 3D 碰撞盒（高 1.4、厚 0.35）：南北两条整段内缩，东西两条在 `|z| < GOAL_HALF_H` 留出球门口通道，球必须穿过该通道才能打门；
  - 球门：门柱是地面到横梁高度的竖直圆柱，横梁是沿 z 贯穿门口的 `GOAL_HEIGHT = 4.0` 水平圆柱；横梁上方到笼顶是真实围网面板；门内有后网 / 两侧网 / 顶网（厚 `NET_THICKNESS = 0.12`，低恢复系数 `NET_RESTITUTION`）；进球要求球心越过门线、在门框宽度内且 `b.y < GOAL_HEIGHT`；巨型足球（`giantBallTimer > 0`）还要求越线瞬间贴地平稳滚动（球底离地高度 `b.y - b.r ≤ GIANT_GOAL_GROUND_EPS` 且 `|b.vy| ≤ GIANT_GOAL_GROUND_EPS`），只要稍微飞起/弹起就不算进球，立即回中圈重新发球（播报「巨型球飞起进门不算」）；
  - 弹珠台弹柱是地面到 `BUMPER_HEIGHT = 2.2` 的竖直圆柱，材料恢复系数 `BUMPER_RESTITUTION = 1.32` 直接沿三维接触法线反射（无额外倍率或 +8 速度特判）；球飞过柱顶不会碰；
  - 蛇头-球、球-球是按三维球心距离/三维法线的球-球碰撞（无 `vy` 硬上限）；蛇身碾压球、蛇身被球碾压都是球心到 3D 胶囊（蛇身折线 + 中心高 + 半径）的三维距离，主球与双球金球走同一套碾压规则；断尾路障是带绕 Y 旋转的 3D OBB：球接触路障时**单纯破坏路障、不对球产生任何物理效果**（不反弹、不推出、不改变球的位置/速度/自转，路障不随时间消失），蛇吃到路障则像吃屎一样路障消失且蛇死亡（护盾照常可抵消）；球飞得高时自然越过蛇身/路障；墙/柱法向碰撞不再额外衰减球自转；
- **视觉**：球体随高度真实升起，接触阴影与地面光圈留在草皮上并随高度缩小；围网用淡色线框画出（下段密、上段淡）。冰面球场采用深冰蓝底色（`#0d3349` / `#12435e` 条纹）+ 浅冰蓝场地线与霜点划痕，避免强光下过曝成一片白看不清蛇/球/食物与边线。
- **动态进球得分**：进球不再固定 +5，而是按「比赛进行时间 + 这粒球本次存活期间」的真实表现动态计分：基础分从开场 `GOAL_BASE_POINTS = 1` 起，随比赛进行按 5 档均匀上升（每 36 秒 +1，`goalBasePointsAt(state.timeLeft)`），最后 36 秒及加时赛达到 `GOAL_BASE_POINTS_MAX = 5`（开局直接命中 1 分）；球每碾死 1 条蛇（真正死亡，护盾抵消不算）+`GOAL_KILL_BONUS = 2`；球存活每满 `GOAL_ALIVE_SECONDS_PER_POINT = 10` 秒 +1（只在活跃比赛计时，回放/暂停不计）。主球与双球金球各自独立统计 `kills` / `aliveTime`；进球、出界回中、静止回中、双球重新激活都会清零重新累计。进球横幅与事件播报显示 `+总分（基础+基础分 · 击杀数 +击杀分 · 存活秒数 +存活分）`，HUD 常驻显示当前进球基础分；联机由房主随 `goal` 消息同步 `gi` 明细，房客显示同一分数。
- **即时回放修复**：回放帧记录球的三维位置、竖直速度、三维自转角速度 `wx/wy/wz`、能量道具、食物（与实时同一 `OctahedronGeometry(0.62,1)`）、大便、断尾路障（含绕 Y 朝向）；回放时隐藏实时物体、按帧复刻全部场上道具（含被吃掉/消失的时机），贴地按位移真实滚动、空中按记录的三维角速度自转并保留飞行高度，双球光环随球高度贴地；回放结束 / 跳过后恢复实时物体。
- **联机同步**：房主快照包含球的三维自转 `wx/wy/wz`、双球金球完整状态（位置/速度/高度/自转）、断尾路障（位置/朝向/颜色）、缩圈 `suddenDeath/shrinkInset` 与球门大小 `GOAL_HALF_H`；房客端在快照间按重力+落地反弹外推球高度与双球，复刻自转与光环颜色（主球弧线变青、金球恒金）、食物绿豆/金豆材质同步、道具接触阴影；自己的蛇按与主机相同的 ≤3° 子步转弯预测并在每帧重建蛇身管、钳制边界，复活或进球复位瞬间把 `steerTarget` 复位为快照航向；联机/离线本地蛇高亮色都跟随实际队伍（红方 `#f43f5e`），1P/房主选红方时操作提示也同步显示红方；进球暂停/回放阶段同样使用完整重力/自转外推。
- **出界立即回中圈**：球逃出笼式球场/球网外（或缩圈加时中落到红色激光护栏之外、且不在球门口通道内）时，下一步立即清空速度/自转并回到中圈重新发球（不等待 6.5s 静止超时；金球与主球同在中心附近时错位 ±3.2）；缩圈球门口通道内飞向球门的球不算出界。
- **大便永久保留**：拉出的大便不会按时间过期，也不会因数量超过 35 被淘汰；场上永久保留，只有被蛇吃掉时（物理碰撞判定吃屎暴毙）才移除。
- **断尾路障**：断尾产生的身体块不随时间消失（无 14s 过期，也不按数量淘汰）；被球接触时单纯破坏移除、不对球产生任何物理效果（不反弹/不改变速度与自转）；被蛇吃到时和屎一样路障消失并判蛇死亡（护盾可抵消）；新比赛开局清空场地。
- **开局无敌时间**：每次开局/复活/进球复位后的无敌时间由 1.6s 减半为 0.8s（`src/entities.js` `resetPosition`）。
- **玩家红蛇颜色修正**：本地玩家红方蛇（1P 选红、2P 红方、联机红方房主/房客）蛇头/蛇身/断尾块/地面光环/头顶箭头统一为明确红色 `0xf43f5e`，左上角状态圆点与屏外「你」指示箭头也随红方变红（修正之前偏粉的 `0xfb7185` 与黄色光环/箭头/UI 指示）；本地蓝方仍为 `0x0ea5e9`。
- **版本立即生效**：Service Worker 同源静态资源改为网络优先（断网回退缓存），并在新 SW 接管后自动刷新一次页面，避免旧缓存导致新版本延迟一版才可见。

## 🎯 进球动态得分

进球分值不再固定 `+5`，而是由**这粒球本次存活期间**的「击杀蛇数」和「存活时间」共同决定，数值集中在 `src/config.js`：

| 项目 | 规则 | 配置常量 |
|---|---|---|
| 基础分 | 开场 +1，按比赛时间从 1 分缓慢升至终场 5 分（180 秒均分 5 档，每 36 秒 +1；最后 36 秒与加时固定 5 分） | `GOAL_BASE_POINTS = 1` / `GOAL_BASE_POINTS_MAX = 5` / `goalBasePointsAt()` |
| 巨型球基础分加倍 | 巨型足球生效期间进球，**仅进球基础分** ×2（击杀加成、存活加成原样相加，不翻倍） | `GOAL_GIANT_MULTIPLIER = 2` |
| 击杀加成 | 这粒球每碾死 1 条蛇 +2（只算真正死亡；护盾抵消不算） | `GOAL_KILL_BONUS = 2` |
| 存活加成 | 这粒球本次存活每满 10 秒 +1（向下取整，不足 10 秒的部分不计） | `GOAL_ALIVE_SECONDS_PER_POINT = 10` |

公式：`进球分 = 基础分(比赛时间) × (巨型球生效 ? GOAL_GIANT_MULTIPLIER : 1) + kills × 2 + floor(aliveTime / 10)`，由 `src/physics.js` 的 `calcGoalPoints()` 计算。

- **巨型足球可进但难进**：`BALL_GIANT_SCALE = 1.34`（半径 1.809，贴地时离横梁下沿仅约 0.08 净空）。巨型足球必须**贴地平稳滚入**才算进球：越线瞬间只要稍微飞起/弹起（离地高度或竖直速度不为 0）就不算进球，改为按出界处理立即回中圈重新发球；贴地滚入的巨型球**仅基础分 ×2**（击杀/存活加成不加倍）。
- **火焰爆射 = 8 秒无限加速状态**：吃下 `power` 道具后，buff 期间蛇自动处于 `boosting`（速度取 `SNAKE_BOOST_SPEED` + 长度加成），不消耗 `bodyLength`、不掉便便、无视 `MIN_BOOST_LEN` 短身限制；手动按 Space 的普通加速规则不变（仍耗长、拉便便、需长度 >4）。buff 期间蛇身/蛇头呈**队伍色火焰脉动**：蓝队冰蓝/青（`0x22d3ee`）、红队橙红（`0xff6b1a`），既醒目又能一眼分清队伍；HUD 显示“🔥 无限加速中”与剩余秒数。旧版踢球恢复系数加成与 `powerFlash` 火圈已移除。
- 示例：击杀 3 条蛇、存活 25.3 秒 → `1 + 6 + 2 = 9` 分；巨型球期间同样数据 → `1 × 2 + 6 + 2 = 10` 分。击杀 0、存活 9.9 秒（含开局直接命中）→ `1` 分。
- 击杀统计：`resolveCollisions` 中球碾死蛇时，只有蛇真正 `die()` 死亡才给该球 `kills + 1`；护盾触发抵消（蛇存活）不计入。
- 存活计时：`stepSingleBall` 在活跃比赛步进（`checkGoal === true`）时累加 `aliveTime`；进球回放/暂停阶段（`checkGoal === false`）不计时。
- 清零时机：每次重新发球都会把该球的 `kills` 与 `aliveTime` 清零——进球后 `ball.reset()`、出界立即回中 `resetOutOfBoundsBall()`、静止 6.5 秒回中、双球 `activateDoubleBall()` 重新激活、`extraBall.deactivate()`。
- 双球独立：主球 `ball` 与双球金球 `extraBall` 各有一份 `kills / aliveTime`；金球进球按金球自己的数据计分，不串用主球数据。
- 展示：进球横幅 `#banner-sub` 与事件播报显示明细，如 `蓝队 破门得分 +9!（基础+1 · 击杀3 +6 · 存活25秒 +2）`，其中括号内依次是基础分、击杀加成与存活加成；HUD 常驻提示当前进球基础分。
- 联机同步：房主在 `goal` 消息里附带 `gi` 明细（`total/base/kills/killPts/alive/timePts`），房客在 `src/network.js` 收到后把 `msg.gi` 传给 `showGoalBanner()` 显示同一分数；总分仍由房主快照 `sb/sr` 同步。
- 实现位置：`src/config.js`（三个常量）、`src/state.js`（`ball` / `extraBall` 的 `kills`、`aliveTime` 与重置）、`src/physics.js`（计时、击杀计数、`calcGoalPoints`、`onGoalScored`、`showGoalBanner`）、`src/network.js`（`goal.gi`）、`index.html`（规则卡与横幅默认文案）。
- 验证：`verify-ice-dynamic.mjs` 覆盖公式、护盾不计数、碾压击杀 +1、暂停不计时、出界清零、金球独立统计、guest 横幅明细、`ball.reset()` 清零。

## 📶 联机网络波动：暂停等待玩家（房客不再瞬移）

联机由房主权威模拟、房客在 60Hz 快照间外推。网络不好时旧逻辑会让房客继续按旧快照外推，新快照到达后再被硬拉回去，表现为不停瞬移。现在改为**先暂停、等待网络恢复再继续**：

- **房主检测**：房主记录每个在线房客的 `lastHeardAt` / `lastAckAt` / 平滑 RTT（`src/network.js` `updateNetHealth`）。房客每 4 个快照回传一次 `{t:'ack', sq}`；超过 `NET_STALL_MS = 350ms` 没收到消息/ack，或平滑 RTT 超过 `NET_BAD_RTT_MS = 400ms`，房主立即进入网络暂停：冻结 60Hz 模拟（时间、蛇、球、道具、输入全部停止），广播 `netpause`，并在快照中附带 `np: 1` / `npr` / `sq`。暂停期间仍以 20Hz 发送冻结快照并接收房客 ack，用来探测网络恢复。
- **房客检测**：房客若超过 350ms 收不到房主快照，本地立即冻结（停止球/自己的蛇外推与预测），显示等待层；收到 `netpause` 或快照 `np: 1` 时保持等待，不会单边继续跑。
- **恢复防抖**：房主要求所有房客重新持续回 ack / 收快照且 RTT 回落到 `NET_HEALTHY_RTT_MS = 280ms` 以下并稳定保持 `NET_RESUME_STABLE_MS = 600ms`，才发送 `netresume` 并继续对局；房客本地断流同样要连续 600ms 收到快照才解除等待，避免来回抖动。
- **等待提示**：`#net-pause-overlay` 显示原因（哪位玩家）、已等待时间（`已等待 N 秒`）；等待超过 `NET_LEAVE_HINT_AFTER_MS = 5s` 后显示离开提示与按钮（房客「离开房间」/ 房主「结束联机」）。房客主动离开或断线后，房主端原有 `conn.on('close')` 逻辑会把该玩家的蛇交给 AI 接管（`controller = 'ai'`），随后自动解除剩余等待继续比赛。
- **验证**：`verify-net-pause.mjs` 覆盖健康不暂停、断流暂停与冻结、等待时间/离开提示、恢复防抖、高 RTT 暂停、离开后恢复、房客本地断流/恢复、房主暂停透传、ack/RTT 与暂停期间忽略输入。

## 🏁 终场哨响收尾动画

比赛结束（时间耗尽且非平局，或金球加时绝杀）时不再瞬间冻结全场并弹出结算，而是进入约 2.35 秒的 `ending` 收尾阶段：

- **哨响动画**：`#final-whistle` 显示哨子图标 + 三连哨声波扩散 + 「终场哨响! / FULL TIME · 全场比赛结束」文字；`src/audio.js` 新增 Web Audio 合成的「两短一长」裁判哨声 `whistle`（高频双载波 + 36Hz 颤音），同时触发轻微震屏与金色闪光。
- **所有蛇定身**：`state.gameState = 'ending'` 后不再调用 `snake.update` / `resolveCollisions`，蛇的位置、朝向、光环与头顶箭头全部静止。
- **球继续动一动**：`stepSimulation` 的 `ending` 分支只对球调用 `stepBallPhysics(fixedDt, false)`，球按原有真实物理惯性继续滚动 / 弹跳 / 自转（重力、地面摩擦、墙/门柱/球网/弹柱碰撞照常），不判定进球、不计分；网络房客收到 `end` 后也本地跑同一套球物理收尾。
- **结算入场**：收尾计时结束才切到 `gameover` 并弹出结算面板（带缩放入场动画），`startMatch` / `startGuestMatch` / 返回主菜单都会清掉哨响层与 `endSequence`。
- **验证**：`verify-final-whistle.mjs` 覆盖进入 ending、蛇定身、球位移、结算延时弹出与重开清理；截图 `shots/final-whistle.png`。

## 🧊 冰面球场（视觉重置）

原冰面主题的条纹是 `#bae6fd` / `#e0f2fe` 浅色，叠加场景半球光 + 平行光后在画面上过曝成一片白，白线、蓝蛇、足球、绿/金食物全部糊在一起。现已重置为深夜冰面配色（`src/scene.js` `createPitchTexture()`）：

- 条纹底色：`#0d3349` / `#12435e`（深冰蓝）；
- 场地线、中圈与点球点统一用浅冰蓝 `rgba(224,242,254,0.86)` / `#e0f2fe`，在深底上清晰可见；
- 冰面装饰：低对比霜点（`rgba(224,242,254,0.045)`，900 点）+ 浅冰蓝细划痕（`rgba(186,230,253,0.22)`，45 条）；
- 两侧禁区渐变透明度 0.24 → 0.32，蓝/红阵营区在深底上可辨；
- 仅影响 `ice` 主题，经典绿茵与弹球台配色保持不变。改前/改后对比截图：`ice-before.png`、`ice-after.png`（测试截图，不随仓库发布）。

## 🐍 四向锁定 + 真实转弯半径（转向途中切削球）
蛇的稳态行进方向始终锁定在四向（右/下/左/上，`DIRS` / `controller` 输入与 AI 意图都是四向），不会沿任意角度直线走；换向不是瞬间 90° 甩头，而是按固定转弯半径走真实圆弧（`src/entities.js` `update` / `requestTurn` / `requestSteer`，参数在 `src/config.js`）：

- **四向锁定**：`requestSteer(fineIdx)` 会把任何传入值吸附到最近的四向航向（`CARDINAL_STEP = 30`，细索引 0/30/60/90）；键盘 WASD/方向键、触屏摇杆（严格四向：按主轴吸附右/下/左/上，摇杆帽也只沿四条轴显示，18% 死区）、AI、联机 `{t:'turn'}` 全部只输出四向目标；转完后 `headingIdx` 精确落在四向上，`vx/vz` 为纯四向速度。
- **真实转弯半径**：`TURN_RADIUS = 1.5`，角速度 ω = 速度 / 半径，逐帧打方向（约 0.17s 转完 90°）；**禁止 180° 直接回头**：输入接受只比较离散四向索引（`cardinalFromFine(steerTarget)` 与请求方向索引差 2 即拒绝，`requestSteer` 返回 false 并保持原操舵目标，不读取偏航角 `headingAngle`），玩家必须通过两次 90° 转向掉头。同向与左右 90° 转向（含转弯途中改向）立即接受，沿固定半径真实圆弧走，不原地甩头。
- **闪烁中的蛇不杀其他蛇**：无敌 / 刚复活 / 断尾穿障 / 护盾触发时蛇会闪烁（`invulnTimer > 0` 或 `severGhostTimer > 0`）；此时它的蛇身不参与“撞上其他蛇身即死”的致命判定，其他蛇撞上/穿过它不会死亡；闪烁结束后恢复正常致命。
- **转弯途中细航向采样（子步积分）**：转弯过程中航向量化在 `DIR_COUNT = 120` 格细圆环上（每格 3°，弧长 ≈ 0.08）；一帧总转角超过 3°（基础 8°@12.6、冲刺更大）时，`Snake.update` 按 ≤3° 切成子步逐格推进并逐格写入折线顶点；撞球时的速度方向/接触切向随航向连续变化——直线正撞是纯轴向冲量，转弯途中（如 48°）撞球有真实切向分量，产生侧切与三维自转（见下节"物理切削"）。
- **任意位置都能转向（位置无粗格子）**：蛇头位置是连续坐标，没有任何"必须走到格子/格点才能转弯"的限制；圆弧轨迹每变 3° 就把真实位置写入蛇身折线，蛇身管道按弧长等距重采样（110 环内）沿真实圆弧对齐，有宽度的蛇身不切角。联机快照与回放帧携带 `hd`（细网格航向索引，包含转弯中的中间航向）。

## ⌨️ 键盘方向输入（按住状态层 + 每帧持续对账 + 150ms 输入缓冲）
按成熟动作游戏的做法，键盘方向输入分成两层（`src/ui.js`）：
- **held-key 状态层**：`heldDirCodes` 维护当前仍按住的方向键（按按下时间从旧到新排列，最近按下优先 last-input priority）。期望方向永远是「仍按住键里最后按下的那个」，不是一次性 `keydown` 事件；松开当前键会自动回退到较早仍按住的键并立刻生效，全部松开后保持蛇当前方向。
- **每帧持续对账**：`syncHeldTurnOnRespawn` 在 `animate` 每帧（`pumpSimulation` 前后各一次，保证复活当帧响应）与每次 keydown/keyup 都运行；只要方向键还按着，就把当前期望方向持续交给蛇的 `requestTurn`（四向锁定）。蛇的操舵目标只有四态（右/下/左/上），`requestSteer` 仅按离散四向索引判断：同向或 90° 立即接受并沿固定 `TURN_RADIUS` 走圆弧；对向（索引差 2）直接拒绝并保持原目标，全程不读取 `headingAngle`/偏航角。房客按住方向键期间立即发送 `turn`；若快照显示房主目标还未跟上（`hostTurnDir !== heldDir`）30ms 后立即补发，另有 120ms 兜底重发，房客本地仍按同一套四向/转弯半径/`turnSign` 做预测。
- **短时 press buffer**：在不可操作期间（死亡等待复活 / 暂停 / 进球回放）按下的方向键会保留 `DIR_INPUT_BUFFER_MS = 150ms`；恢复可操作第一帧若没有按住的方向键，就尝试消费最近一次 press，只有蛇真正接受转向请求（`requestTurn` 返回 true）才消费，过期自动丢弃；按住键期间也不会再无条件吞掉缓冲。
- **失焦重置**：`window.blur` / `visibilitychange`（隐藏）时清空键盘按住状态、方向缓冲、房客转向重发状态与加速键，避免浏览器不补发 `keyup` 导致卡键或卡加速；失焦后如果浏览器只补发带 `repeat=true` 的 keydown，也会把仍按住的方向键重新补回 `heldDirCodes`。
- 验证：`verify-held-respawn.mjs` 覆盖死亡期间按住方向复活立即响应、2P、press/release 队列回退、复活前 150ms 内点按缓冲生效、过早松开过期不触发、失焦清空不卡键；`verify-input-reconcile.mjs` 覆盖「按下 → 按右 → 松开右立刻回退到下」、90° 转弯立即接管、180° 直接回头被拒绝并保持原方向、WASD 回退、失焦后 repeat keydown 恢复、联机 `st/ts` 透传；`turntest.mjs` 覆盖四向锁定、固定半径圆弧、转弯子步与 180° 拒绝。

## ⚽ 物理切削与三维自转（马格努斯弧线）
蛇的速度不是只有法向冲量，接触面的**切向滑动**同样按真实库仑摩擦处理（`resolveCollisions` / `stepBallPhysics`，参数见 `src/config.js`）：

- **蛇头切削**：蛇头-球接触时，球接触点速度（含球自转 `ω × (-r·n)`）相对蛇头速度（含其真实航向的切向分量）分解为法向 + 切向；法向冲量按恢复系数 1.15（材质属性）；切向若有滑动，则施加库仑摩擦冲量 `Jt = min(|u_t|/有效质量, μ·Jn)`（`BALL_SNAKE_FRICTION = 0.45`），其中蛇头为无转动平动体，切向等效逆质量 = `3.5·invB + invS`（`invB=1/m`，`invS=1/M`）。斜向/偏置撞球会把切向动量"切削"成球的线速度偏转 + 三维自转（侧旋、上旋、下旋），不再是写死的系数。原来手写的 `vt * 0.14` 水平切削与 `vt * 0.30` 标量 spin 已全部删除。
- **球-球切削**：双球碰撞同样在法向弹性冲量之外做接触点摩擦（`BALL_BALL_FRICTION = 0.25`），两球各自获得自转并交换切向速度。
- **三维角速度**：球用 `wx, wy, wz` 三维角速度（惯量 `I = 0.4·m·r²`）替代旧的标量 `spin`；自转空气衰减 `BALL_SPIN_DECAY = 1.05/s`，上限 `BALL_SPIN_MAX = 30 rad/s`。
- **三维马格努斯**：`a = MAGNUS_COEFF · (ω × v)`（0.085）：侧旋拉出横向弧线，上旋压球下坠、下旋托球上飘；球空中视觉自转按真实 `ω` 旋转（地面按位移滚动）。
- **实测**（headless，见 `cuttingtest.mjs`）：正撞 `wy=0`；偏 0.5 侧切撞球 `wy=-1.62 rad/s`；之后 0.5s 飞行中侧切球横移 `z=+2.83`、正撞球 `z=0`，同一时间 `x=11.1` vs `11.9`。
## 一键发版 Windows `.exe` 与 macOS `.dmg`
1. 合并覆盖到你原有的 `snake-soccer-3d` 仓库即可，不影响现有 GitHub Pages。
2. 在仓库 **Settings → Actions → General → Workflow permissions** 勾选 **Read and write permissions**。
3. 推送标签 `git tag v1.0.0 && git push origin v1.0.0`（或在 Actions 手动点 **Build Desktop Releases (Windows EXE + macOS DMG)**），工作流会并行执行：
   - `build-windows`（`windows-latest`）：`npx tauri build --bundles nsis`，产出 NSIS 安装包 `Snake Soccer 3D_<版本>_x64-setup.exe` 与便携版 `snake-soccer-3d.exe`，发布时统一重命名为 `SnakeSoccer3D-v<版本>-windows-x64-setup.exe` 与 `SnakeSoccer3D-v<版本>-windows-x64-portable.exe`；
   - `build-macos`（`macos-15-intel`）：安装 `aarch64-apple-darwin` 与 `x86_64-apple-darwin` 两个 Rust 目标，构建前用 `icons/icon-512.png` + `sips`/`iconutil` 生成 `src-tauri/icons/icon.icns`（`src-tauri/tauri.macos.conf.json` 指定 macOS 图标），再执行 `npx tauri build --target universal-apple-darwin --bundles dmg`，产出同时支持 Apple Silicon 与 Intel Mac 的通用包 `Snake Soccer 3D_<版本>_universal.dmg`，发布时统一重命名为 `SnakeSoccer3D-v<版本>-macos-universal.dmg`；
   - `release`（`ubuntu-latest`）：下载全部构建产物并通过 `softprops/action-gh-release@v2` 统一发布到 **Releases**（标签 `v<version>`），避免 Windows/macOS 并行任务互相竞争创建 Release；Android APK 对应命名为 `SnakeSoccer3D-v<版本>-android.apk`。
   - macOS 构建选用 `macos-15-intel` 而非 `macos-latest`：2026 年 11 月起 GitHub 托管 macOS arm64 runner 容量紧张，arm64 作业会长时间排队甚至被取消；Intel runner 交叉编译 `aarch64-apple-darwin` + `x86_64-apple-darwin` 并合并为 universal 包。
4. 全部桌面构建与发布都在 GitHub Actions 远程运行，不在本机编译；macOS 包未签名/公证，首次打开需右键 App → 打开，或执行 `xattr -dr com.apple.quarantine "/Applications/Snake Soccer 3D.app"`。
## 🐍 自咬保护（玩家蛇撞自己蛇身 = 撞边停下）
- 玩家控制的蛇（本地 1P/2P、联机玩家，`controller !== 'ai'`）禁止咬到自己：`Snake.update` 在推进位置前用 `hitsOwnBody(nextX, nextZ)` 检查下一位置是否会压到自己蛇身（跳过脖子 2.25 单位，与旧自咬判定几何一致），会撞上时像撞球场边缘一样原地停下（位置不推进、`vx/vz = 0`），不会死亡；停下后航向照常可打方向（180° 直接回头仍禁止，可先转 90° 再转 90° 脱困）。
- 别的蛇照常死亡：撞到其他蛇身（任意蛇）、吃屎、吃到断尾路障（路障同时消失）、被球碾杀对玩家蛇不变；AI 蛇不享受自咬保护，自咬仍按原规则当场死亡（`physics.js` 自咬判定只对 `controller === 'ai'` 生效）。
- 实测（headless，`selftest.mjs`）：玩家蛇撞向自己身体时停在距蛇身 1.14 处（自咬判定半径 1.068）、150 帧间距 0 且始终存活；打方向 60 帧后向北移动 16.01 单位并存活；撞别的蛇身照常死亡；AI 蛇同样几何自咬在 x=4.15 处死亡；AI 蛇撞别的蛇身照常死亡。
