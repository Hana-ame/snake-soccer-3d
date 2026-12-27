// ==================== 全局运行时状态容器 ====================
// 所有模块共享可变状态与跨模块钩子，避免循环依赖。

import { FIELD_PRESETS, AI_PRESETS, DEFAULT_CUSTOM_AI_CODE, MATCH_DURATION, BALL_BASE_R } from './config.js';

const initPreset = FIELD_PRESETS.medium;

export const state = {
  // 动态球场尺寸与主题
  fieldSizeKey: 'medium',
  fieldTheme: 'classic',
  FIELD_W: initPreset.w,
  FIELD_H: initPreset.h,
  HALF_W: initPreset.w / 2,
  HALF_H: initPreset.h / 2,
  GOAL_HALF_H: initPreset.goalHalfH,
  baseGoalHalfH: initPreset.goalHalfH,
  foodInitCount: initPreset.foodInit,
  foodMaxCount: initPreset.foodMax,
  bumpers: [],
  suddenDeath: false,
  shrinkInset: 0,

  // 比赛模式与流程
  gameState: 'menu', // 'menu' | 'playing' | 'paused' | 'goal_pause' | 'ending' | 'gameover'
  endSequence: null, // 终场哨响收尾动画 { t, duration }
  suddenDeathEndTimer: 0, // 金球绝杀结算延时（固定步长倒计时，替代 setTimeout）
  controlMode: '1p', // '1p' | '2p' | 'online'
  teamSize: 2,
  localSide: 'blue',
  cameraMode: 'broadcast',

  // AI 编辑器状态
  aiEditingTeam: 'blue',
  aiReturnState: 'menu',

  // 比分与计时
  scoreBlue: 0,
  scoreRed: 0,
  timeLeft: MATCH_DURATION,
  goalPauseTimer: 0,
  screenShake: 0,
  giantBallTimer: 0,
  freezeTeamTimer: { blue: 0, red: 0 },
  stats: { goals: 0, crushes: 0, poops: 0 },

  // 场景实体数组
  snakes: [],
  foods: [],
  poops: [],
  powerups: [],
  particles: [],
  severedBlocks: [],
  activeEmotes: [],

  // 中场狂欢事件与慢动作回放
  nextChaosTime: 90,
  giantGoalTimer: 0,
  doubleBallTimer: 0,
  finalDoubleBallTriggered: false,
  replayBuffer: [],
  replayFrames: [],
  replayRecordAccum: 0,
  replayActive: false,
  replayCursor: 0,

  // 刷怪计时
  foodSpawnTimer: 0,
  powerupSpawnTimer: 4,

  // 60Hz 模拟循环状态
  simLastTime: 0,
  simAccumulator: 0,
  simIntervalId: null,
  hudAccum: 0
};

export const aiConfig = {
  blue: { preset: 'balanced', ...AI_PRESETS.balanced, useCode: false, code: DEFAULT_CUSTOM_AI_CODE, compiledFn: null, lastError: '' },
  red:  { preset: 'balanced', ...AI_PRESETS.balanced, useCode: false, code: DEFAULT_CUSTOM_AI_CODE, compiledFn: null, lastError: '' }
};

export const defaultNick = '玩家' + Math.floor(10 + Math.random() * 89);

export const net = {
  role: 'none',       // 'none' | 'host' | 'guest'
  peer: null,
  hostConn: null,     // guest -> host connection
  guestConns: {},     // host -> { [playerId]: { conn, boost } }
  roomCode: '',
  myId: 'host',
  lobbyPlayers: [],   // [{ id, name, team: 'blue'|'red', isHost, ready }]
  connected: false,
  syncAccum: 0,
  // 联机网络波动暂停（房主权威检测 + 房客本地断流检测）
  paused: false,
  pauseReason: '',
  pauseStartedAt: 0,
  pauseShownSec: -1,
  snapshotSeq: 0,
  sentSnapshots: {},
  lastStateAt: 0,
  hostNetPaused: false,
  hostPauseReason: '',
  localStallPause: false,
  guestStableSince: 0,
  resumeStableSince: 0,
  lastPauseBroadcastAt: 0,
  lastAckSentSeq: -1
};

export const keys = {};
export const inputState = { p1Boost: false, p2Boost: false };
export const touchJoy = { active: false, dir: null, dirIdx: null };

export const ball = {
  x: 0, z: 0, y: BALL_BASE_R, vx: 0, vz: 0, vy: 0, wx: 0, wy: 0, wz: 0, idleTimer: 0, r: BALL_BASE_R,
  lastKicker: null,
  // 动态进球分：本球本次存活期间碾死的蛇数 / 存活时间（秒），每次重新发球清零
  kills: 0, aliveTime: 0, powerFlash: 0,
  meshGroup: null, mesh: null, ring: null, shadow: null,
  reset() {
    this.x = 0; this.z = 0; this.y = BALL_BASE_R;
    this.vx = 0; this.vz = 0; this.vy = 0;
    this.wx = 0; this.wy = 0; this.wz = 0;
    this.idleTimer = 0;
    this.r = BALL_BASE_R;
    this.lastKicker = null;
    this.kills = 0;
    this.aliveTime = 0;
    this.powerFlash = 0;
    if (hooks.onBallReset) hooks.onBallReset();
  }
};

export const extraBall = {
  active: false, x: 0, z: 0, y: BALL_BASE_R, vx: 0, vz: 0, vy: 0, wx: 0, wy: 0, wz: 0, idleTimer: 0, r: BALL_BASE_R,
  lastKicker: null,
  kills: 0, aliveTime: 0, powerFlash: 0,
  meshGroup: null, mesh: null, ring: null, shadow: null,
  deactivate() {
    this.active = false;
    this.vx = 0; this.vz = 0; this.vy = 0; this.wx = 0; this.wy = 0; this.wz = 0; this.idleTimer = 0;
    this.y = BALL_BASE_R;
    this.kills = 0;
    this.aliveTime = 0;
    this.powerFlash = 0;
    if (this.mesh) this.mesh.visible = true;
    if (this.ring) { this.ring.material.color.setHex(0xfacc15); this.ring.material.opacity = 0.65; }
    if (this.meshGroup) this.meshGroup.visible = false;
  }
};

// 轻量钩子表：解耦 main / ui / network / physics 之间的双向调用
export const hooks = {
  onBallReset: null,
  startMatch: null,
  pauseGame: null,
  resumeGame: null,
  endMatch: null,
  pumpSimulation: null,
  updateHUD: null,
  addFeed: null,
  showGoalBanner: null,
  updateAISummaryLabel: null,
  openAIModal: null,
  clearEntities: null,
  spawnTeams: null,
  triggerEmote: null,
  sendLocalEmote: null,
  skipReplay: null,
  hideReplayPowerups: null
};
