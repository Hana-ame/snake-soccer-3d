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

// 严格四方向: 0=右(+x), 1=下(+z), 2=左(-x), 3=上(-z)
export const DIRS = [
  { x: 1,  z: 0,  angle: 0 },
  { x: 0,  z: 1,  angle: Math.PI / 2 },
  { x: -1, z: 0,  angle: Math.PI },
  { x: 0,  z: -1, angle: -Math.PI / 2 }
];

// 蛇移动与成长参数
export const SNAKE_BASE_SPEED = 12.6;
export const SNAKE_BOOST_SPEED = 20.4;
export const SNAKE_HEAD_R = 0.86;
export const SNAKE_BODY_R = 0.66;
export const RADIAL_SEGS = 10;

export const START_BODY_LEN = 2.0;
export const MIN_BOOST_LEN = 4.0;
export const MAX_BODY_LEN = 26.0;
export const BOOST_SHRINK_RATE = 2.1;
export const POOP_INTERVAL = 0.52;

// 足球纯物理参数
export const BALL_BASE_R = 1.35;
export const BALL_LINEAR_DRAG = 0.60;
export const BALL_MAX_SPEED = 36.0;
export const WALL_RESTITUTION = 0.86;
export const NET_RESTITUTION = 0.30;

export const MATCH_DURATION = 120;

// 内部高频固定步长引擎（240Hz）
export const SIM_HZ = 240;
export const FIXED_DT = 1 / SIM_HZ;

export const POWERUP_TYPES = [
  { id: 'power',  label: '⚡ 火焰爆射', color: 0xf97316, duration: 8 },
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

const aiConfig = {
  blue: { preset: 'balanced', iq: 3, aggression: 65, boostFreq: 50, defense: 45, useCode: false, code: DEFAULT_CUSTOM_AI_CODE, compiledFn: null, lastError: '' },
  red:  { preset: 'balanced', iq: 3, aggression: 65, boostFreq: 50, defense: 45, useCode: false, code: DEFAULT_CUSTOM_AI_CODE, compiledFn: null, lastError: '' }
};
