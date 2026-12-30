// ==================== 游戏核心配置与数值平衡 ====================
// 改数值、加球场尺寸、加主题、加道具或调整默认 AI 预设，直接修改本文件即可。

export const FIELD_PRESETS = {
  small:  { w: 54, h: 34, goalHalfH: 5.4, foodInit: 14, foodMax: 26, label: '小场' },
  medium: { w: 72, h: 46, goalHalfH: 6.8, foodInit: 20, foodMax: 36, label: '中场' },
  large:  { w: 92, h: 58, goalHalfH: 8.2, foodInit: 28, foodMax: 48, label: '大场' }
};

export const FIELD_THEMES = {
  classic: { label: '经典绿茵', drag: 0.60, wallRest: 0.86 },
  ice:     { label: '冰面球场', drag: 0.18, wallRest: 0.94 },
  pinball: { label: '弹球台',   drag: 0.48, wallRest: 0.90 }
};

export const EMOTE_LIST = ['🔥', '💩', '😱', '😂'];

export const GOAL_DEPTH = 4.2;
export const POST_R = 0.30;

// 逻辑四方向（按键/AI 意图）: 0=右(+x), 1=下(+z), 2=左(-x), 3=上(-z)
export const DIRS = [
  { x: 1,  z: 0,  angle: 0 },
  { x: 0,  z: 1,  angle: Math.PI / 2 },
  { x: -1, z: 0,  angle: Math.PI },
  { x: 0,  z: -1, angle: -Math.PI / 2 }
];

// ==================== 四向锁定 + 真实转弯半径 ====================
// 四向锁定（按键可以按四个方向，但 180° 直接回头被禁止；方向只决定目标，真实圆弧由固定 TURN_RADIUS 决定）；
// 换向不是瞬间 90° 甩头：按固定转弯半径 TURN_RADIUS 逐帧打方向（ω = v / R），走真实圆弧；
// 转弯途中航向量化在 DIR_COUNT 格细网格上（每格 3°），让撞球的法向/切向连续变化（切削球）且蛇身圆弧对齐。
// 每帧总转角可能超过 3°（冲刺时更大），Snake.update 会把一帧切成若干 ≤3° 的子步积分：每个 3° 格都真实推进并写入蛇身折线。
// 位置是连续坐标（没有粗格子，也不存在贴格子才能转弯的限制）：任意位置都能发起转向，
// 圆弧每变 3° 就把真实位置写入蛇身折线（弧长 ≈ 1.5×3° ≈ 0.08）。
export const DIR_COUNT = 120;
export const DIR_STEP = (Math.PI * 2) / DIR_COUNT;
export const TURN_RADIUS = 1.5;
export const CARDINAL_STEP = DIR_COUNT / 4;
export const FINE_DIRS = Array.from({ length: DIR_COUNT }, (_, i) => {
  const angle = i * DIR_STEP;
  return { x: Math.cos(angle), z: Math.sin(angle), angle };
});
export function fineIndexFromCardinal(k) { return (((k % 4) + 4) % 4) * CARDINAL_STEP; }
export function cardinalFromFine(i) { return Math.round((((i % DIR_COUNT) + DIR_COUNT) % DIR_COUNT) / CARDINAL_STEP) % 4; }
export function wrapAngleSigned(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}
export function wrapAnglePositive(a) {
  return ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
}
// 沿目标方向计算一帧的真实圆弧转角：转弯半径固定为 TURN_RADIUS（ω = v / R）。
// 目标由 Snake.requestSteer 按离散四向索引接受（同向或 90° 转向；对向 180° 直接回头会被拒绝）；turnSign 锁定画弧侧到转完。
export function computeTurnDelta(headingAngle, steerTarget, turnSign, maxStep) {
  const targetAngle = FINE_DIRS[steerTarget].angle;
  const dAng = wrapAngleSigned(targetAngle - headingAngle);
  if (Math.abs(dAng) <= 1e-7) return { delta: 0, arrived: true };
  if (turnSign !== 0) {
    const remaining = wrapAnglePositive((targetAngle - headingAngle) * turnSign);
    if (remaining <= 1e-7) return { delta: 0, arrived: true };
    if (remaining <= Math.PI + 1e-7) {
      const step = Math.min(maxStep, remaining);
      return { delta: turnSign * step, arrived: remaining <= maxStep + 1e-7 };
    }
    // turnSign 方向需要绕劣弧（> 180°）时，按最短弧回正，避免中途回退目标时兜近一整圈。
  }
  const delta = Math.max(-maxStep, Math.min(maxStep, dAng));
  return { delta, arrived: Math.abs(dAng) <= maxStep + 1e-7 };
}

// 蛇移动与成长参数
export const SNAKE_BASE_SPEED = 12.6;
export const SNAKE_BOOST_SPEED = 20.4;
export const SNAKE_HEAD_R = 0.86;
export const SNAKE_BODY_R = 0.66;
export const SNAKE_HEAD_CENTER_Y = SNAKE_BODY_R * 0.80 + 0.04; // 蛇头/蛇身管道中心离地高度（真 3D 碰撞用）
export const RADIAL_SEGS = 8;

export const START_BODY_LEN = 2.0;
export const MIN_BOOST_LEN = 4.0;
export const MAX_BODY_LEN = 26.0;
export const BOOST_SHRINK_RATE = 2.1;
export const POOP_INTERVAL = 0.52;

// 断尾求生：冲刺期间进入「断尾穿障」状态，无视一切障碍（含自己的身体、弹柱、大便、断尾块、其他蛇）
export const SEVER_GHOST_TIME = 0.65;
export const SEVER_DASH_TIME = 0.55;

// 足球纯物理参数
export const BALL_BASE_R = 1.35;
export const BALL_GIANT_SCALE = 1.34; // 巨型足球半径倍率：r=1.809，贴地时离横梁仅约0.08净空；巨型球必须贴地平稳滚入才有效，稍微飞起就不算进球
export const GIANT_GOAL_GROUND_EPS = 1e-3; // 巨型足球进球判定：越线瞬间球底离地高度与竖直速度都必须≤该容差（贴地滚动，无弹跳）
export const BALL_LINEAR_DRAG = 0.60;
export const BALL_MAX_SPEED = 36.0;
export const WALL_RESTITUTION = 0.86;
export const NET_RESTITUTION = 0.30;

// 真 3D 足球：垂直方向物理（重力、落地弹跳、空气阻力），全部由碰撞几何 + 冲量决定，无任何上抛"魔法"参数
export const BALL_GRAVITY = 26.0;             // 重力加速度（世界单位/s²）
export const BALL_AIR_DRAG = 0.12;            // 空中空气阻力（远小于地面滚动阻力）
export const BALL_GROUND_RESTITUTION = 0.58;  // 球-草地恢复系数（落地反弹系数）
export const BALL_BOUNCE_MIN_VY = 1.8;        // 落地法向速度低于该值不再弹起（能量被草地吸收）
export const BALL_SNAKE_FRICTION = 0.45;      // 蛇头-球接触面的滑动摩擦系数（切削：切向摩擦冲量让球侧切减速并自转）
export const BALL_BALL_FRICTION = 0.25;       // 球-球接触面摩擦系数
export const MAGNUS_COEFF = 0.085;            // 马格努斯效应：a = k·(ω × v)，三维自转 → 三维弧线
export const BALL_SPIN_DECAY = 1.05;          // 自转空气衰减（1/s）
export const BALL_SPIN_MAX = 30.0;            // 自转角速度上限（数值稳定）
export const GOAL_HEIGHT = 4.0;               // 球门横梁高度（与 scene.js 球门几何一致）
export const CAGE_HEIGHT = 12.0;              // 笼式围网高度（真实几何高度：巨人球全力上踢球心最高约 7.3，笼顶 12 保证球永远在真实围网内）
export const WALL_THICKNESS = 0.8;            // 围墙厚度（与 scene.js wallT 一致）
export const NET_THICKNESS = 0.12;            // 球网厚度（后网/侧网/顶网）
export const BUMPER_HEIGHT = 2.2;             // 弹珠台弹柱高度（与 scene.js 圆柱一致）
export const BUMPER_RESTITUTION = 1.32;       // 弹柱主动蓄能材料恢复系数（>1，沿三维接触法线反射，无额外加速度项）
export const LASER_RESTITUTION = 0.90;        // 缩圈激光护栏的恢复系数

export const MATCH_DURATION = 180; // 每局 3 分钟

// 动态进球得分：随比赛时间上升的基础分 + 球本次存活期间碾死的蛇数×每蛇加成 + 球存活每满 N 秒加成
export const GOAL_BASE_POINTS = 1;          // 开场基础分
export const GOAL_BASE_POINTS_MAX = 5;      // 终场基础分（比赛进行中从 1 分按档缓慢升到 5 分）
export const GOAL_GIANT_MULTIPLIER = 2;     // 巨型足球进球：仅进球基础分 ×2（击杀/存活加成不加倍）
export const GOAL_KILL_BONUS = 2;
export const GOAL_ALIVE_SECONDS_PER_POINT = 10;

// 进球基础分按比赛已进行时间线性分档：180 秒均分 5 档，每 36 秒 +1 分，最后 36 秒（及加时）为 5 分。
// 只读取比赛计时 timeLeft，不受球存活时间/击杀数影响。
export function goalBasePointsAt(timeLeft = MATCH_DURATION) {
  const tiers = GOAL_BASE_POINTS_MAX - GOAL_BASE_POINTS + 1;
  const tl = Math.max(0, Math.min(MATCH_DURATION, Number.isFinite(Number(timeLeft)) ? Number(timeLeft) : MATCH_DURATION));
  const elapsed = MATCH_DURATION - tl;
  const step = MATCH_DURATION / tiers; // 36s
  return Math.min(GOAL_BASE_POINTS_MAX, GOAL_BASE_POINTS + Math.floor((elapsed + 1e-6) / step));
}

// 60Hz 固定步长物理引擎
export const SIM_HZ = 60;
export const FIXED_DT = 1 / SIM_HZ;

export const POWERUP_TYPES = [
  { id: 'power',  label: '⚡ 火焰爆射', color: 0xf97316, duration: 8 }, // 8秒无限加速（自动boosting、不耗长度/不掉便便）
  { id: 'shield', label: '🛡️ 金钟罩',   color: 0x38bdf8, duration: 8.5 },
  { id: 'magnet', label: '🧲 美食磁铁', color: 0xa855f7, duration: 7.5 },
  { id: 'freeze', label: '❄️ 冰冻敌方', color: 0x22d3ee, duration: 3.6 },
  { id: 'giant',  label: '💣 巨型足球', color: 0xfacc15, duration: 7.5 }
];

export const AI_PRESETS = {
  balanced: { label: '均衡', iq: 3, aggression: 65, boostFreq: 50, defense: 45 },
  striker:  { label: '射手', iq: 3, aggression: 95, boostFreq: 75, defense: 15 },
  farmer:   { label: '巨蛇', iq: 3, aggression: 20, boostFreq: 25, defense: 35 },
  troll:    { label: '拉屎', iq: 3, aggression: 55, boostFreq: 100, defense: 30 },
  keeper:   { label: '铁桶', iq: 3, aggression: 45, boostFreq: 40, defense: 90 }
};

export const IQ_LABELS = { 1: '新手', 2: '普通', 3: '职业', 4: '大师' };

export const PEER_PREFIX = 'snakesoccer3d-';
export const DEFAULT_CUSTOM_AI_CODE = `// dir: 0=右(+x), 1=下(+z), 2=左(-x), 3=上(-z)
const { me, ball, enemyGoal, foods, poops, field } = ctx;

// 1. 绕到球后方准备朝敌方球门推射
const atkX = enemyGoal.x > 0 ? 1 : -1;
let tx = ball.x - atkX * (ball.r + 1.4);
let tz = ball.z;

// 已经在球后方且纵坐标对齐 -> 直接撞球射门！
const behindBall = atkX > 0 ? me.x < ball.x - 0.5 : me.x > ball.x + 0.5;
if (behindBall && Math.abs(me.z - ball.z) < 2.0) {
tx = ball.x;
tz = ball.z;
} else if (me.length < 4.5 && foods.length > 0) {
// 开局太短先吃最近的食物
tx = foods[0].x;
tz = foods[0].z;
}

// 2. 从3个合法方向（不可180°掉头）选最安全且最靠近目标的方向
const dirs = [
{ d: 0, dx: 1, dz: 0 },
{ d: 1, dx: 0, dz: 1 },
{ d: 2, dx: -1, dz: 0 },
{ d: 3, dx: 0, dz: -1 }
];
let bestDir = me.dir, bestScore = -1e9;
for (const c of dirs) {
if (c.d === (me.dir + 2) % 4) continue;
const nx = me.x + c.dx * 2.2;
const nz = me.z + c.dz * 2.2;
let score = -Math.hypot(tx - nx, tz - nz);
// 避墙
if (Math.abs(nx) > field.halfW - 1.5 || Math.abs(nz) > field.halfH - 1.5) score -= 500;
// 避屎
for (const p of poops) {
  if (Math.hypot(nx - p.x, nz - p.z) < 2.2) score -= 400;
}
if (score > bestScore) { bestScore = score; bestDir = c.d; }
}

const boost = me.canBoost && behindBall && Math.hypot(ball.x - me.x, ball.z - me.z) < 8;
return { dir: bestDir, boost };`;
