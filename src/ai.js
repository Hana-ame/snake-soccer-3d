// ==================== 4向战术 AI 引擎与自定义 JS AI 编译器 ====================
// 想优化 AI 走位、射门、守门或扩展 ctx 参数给玩家脚本，直接改本文件即可。

import {
  DIRS, SNAKE_BASE_SPEED, SNAKE_HEAD_R, MIN_BOOST_LEN,
  BALL_LINEAR_DRAG, WALL_RESTITUTION
} from './config.js';
import { state, aiConfig, ball } from './state.js';

// ==================== GEOMETRY HELPER ====================
export function distToSegmentSq(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-8) {
    const dx = px - ax, dz = pz - az;
    return dx * dx + dz * dz;
  }
  let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * abx;
  const cz = az + t * abz;
  const dx = px - cx, dz = pz - cz;
  return dx * dx + dz * dz;
}


export function stopCustomAIWorker(cfg) {
  if (cfg.aiTimeoutTimer) { try { clearTimeout(cfg.aiTimeoutTimer); } catch (_) {} cfg.aiTimeoutTimer = 0; }
  if (cfg.aiTimers) {
    for (const k of Object.keys(cfg.aiTimers)) { try { clearTimeout(cfg.aiTimers[k]); } catch (_) {} }
  }
  if (cfg.aiWorker) { try { cfg.aiWorker.terminate(); } catch (_) {} }
  cfg.aiWorker = null;
  cfg.aiWorkerReady = false;
  cfg.aiPending = false;
  cfg.aiPendingBySnake = Object.create(null);
  cfg.aiRequestedBySnake = Object.create(null);
  cfg.aiDecisionBySnake = Object.create(null);
  cfg.aiReqToSnake = Object.create(null);
  cfg.aiTimers = Object.create(null);
  cfg.aiDecision = null;
  cfg.aiDecisionAt = 0;
  cfg.compiledFn = null;
}

export function compileCustomAI(team) {
  const cfg = aiConfig[team];
  stopCustomAIWorker(cfg);
  try {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      throw new Error('当前环境不支持 Web Worker 沙箱');
    }
    const source = String(cfg.code == null ? '' : cfg.code);
    if (source.length > 20000) throw new Error('代码过长（上限 20000 字符）');
    // 主线程只做语法解析校验，不执行用户代码
    new Function('ctx', source);
    const workerSrc = `
      'use strict';
      const __post = self.postMessage.bind(self);
      let __fn = null;
      try {
        self.fetch = undefined; self.XMLHttpRequest = undefined; self.WebSocket = undefined;
        self.importScripts = undefined; self.EventSource = undefined; self.indexedDB = undefined;
        self.postMessage = function () {};
      } catch (_) {}
      self.onmessage = function (ev) {
        const d = ev.data || {};
        try {
          if (!__fn) __fn = new Function('ctx', ${JSON.stringify(source)});
          const res = __fn(d.ctx);
          let out = null;
          if (typeof res === 'number' && res >= 0 && res <= 3) out = { dir: Math.floor(res), boost: false };
          else if (res && typeof res === 'object') {
            const dir = (typeof res.dir === 'number' && res.dir >= 0 && res.dir <= 3) ? Math.floor(res.dir) : null;
            out = { dir, boost: !!res.boost };
          }
          __post({ id: d.id, snakeId: d.snakeId, ok: true, out });
        } catch (err) {
          __post({ id: d.id, snakeId: d.snakeId, ok: false, error: String((err && err.message) || err).slice(0, 160) });
        }
      };
      __post({ ready: true });
    `;
    const blobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
    let worker;
    try { worker = new Worker(blobUrl); } finally { URL.revokeObjectURL(blobUrl); }
    cfg.aiWorker = worker;
    cfg.aiWorkerReady = false;
    cfg.aiReqId = 0;
    cfg.aiPending = false;
    cfg.aiPendingBySnake = Object.create(null);
    cfg.aiRequestedBySnake = Object.create(null);
    cfg.aiDecisionBySnake = Object.create(null);
    cfg.aiReqToSnake = Object.create(null);
    cfg.aiTimers = Object.create(null);
    cfg.aiRequestedAt = 0;
    cfg.aiTimeoutTimer = 0;
    cfg.aiDecision = null;
    cfg.aiDecisionAt = 0;
    worker.onmessage = ev => {
      const d = ev.data || {};
      if (d.ready) { cfg.aiWorkerReady = true; return; }
      const snakeId = d.snakeId != null ? d.snakeId : cfg.aiReqToSnake[d.id];
      if (snakeId == null || cfg.aiReqToSnake[d.id] !== snakeId) return;
      delete cfg.aiReqToSnake[d.id];
      cfg.aiPendingBySnake[snakeId] = false;
      if (cfg.aiTimers[snakeId]) { clearTimeout(cfg.aiTimers[snakeId]); delete cfg.aiTimers[snakeId]; }
      cfg.aiPending = Object.keys(cfg.aiReqToSnake).length > 0;
      if (!d.ok) {
        cfg.lastError = '运行错误: ' + String(d.error || '未知错误').slice(0, 120);
        stopCustomAIWorker(cfg);
        return;
      }
      const decidedAt = performance.now();
      const out = d.out && (d.out.dir === null || (Number.isInteger(d.out.dir) && d.out.dir >= 0 && d.out.dir <= 3))
        ? { dir: d.out.dir, boost: !!d.out.boost } : null;
      cfg.aiDecisionBySnake[snakeId] = out ? { ...out, at: decidedAt } : null;
      cfg.aiDecision = out;
      cfg.aiDecisionAt = decidedAt;
    };
    worker.onerror = ev => {
      cfg.lastError = '沙箱 Worker 错误: ' + String((ev && ev.message) || '').slice(0, 120);
      stopCustomAIWorker(cfg);
    };
    // UI 只关心是否已编译；真正执行在隔离 Worker 中异步完成
    cfg.compiledFn = function customAiSandboxMarker() { return null; };
    cfg.lastError = '';
    return { ok: true };
  } catch (err) {
    cfg.lastError = '语法错误: ' + String((err && err.message) || err).slice(0, 120);
    return { ok: false, error: cfg.lastError };
  }
}

// ==================== 4-DIRECTION TACTICAL AI CONTROLLER ====================
export function isPointHazard(snake, px, pz, skipOwnNeckDist) {
  // 1. Pitch walls
  const wallPad = SNAKE_HEAD_R + 0.38;
  if (px < -state.HALF_W + wallPad || px > state.HALF_W - wallPad ||
      pz < -state.HALF_H + wallPad || pz > state.HALF_H - wallPad) {
    return 300;
  }

  let cost = 0;

  // 2. Poops
  for (const p of state.poops) {
    if (p.ownerId === snake.id && p.age < 0.45) continue;
    const dSq = (px - p.x) * (px - p.x) + (pz - p.z) * (pz - p.z);
    if (dSq < 2.25) return 260;
    if (dSq < 5.5) cost += 35;
  }

  // 2b. Severed-tail obstacles（和屎一样致命且被吃掉后消失，AI 同样避开）
  for (const blk of state.severedBlocks) {
    if (blk.ownerId === snake.id && blk.safeTimer > 0) continue;
    const dSq = (px - blk.x) * (px - blk.x) + (pz - blk.z) * (pz - blk.z);
    if (dSq < 3.24) return 265;
    if (dSq < 6.5) cost += 32;
  }

  // 3. Snakes' bodies (other snakes + own body beyond neck)
  for (const other of state.snakes) {
    if (!other.alive) continue;
    if (other === snake) {
      let acc = 0;
      for (let i = 0; i < snake.points.length - 1; i++) {
        const a = snake.points[i], b = snake.points[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        if (acc + segLen <= skipOwnNeckDist) { acc += segLen; continue; }
        let ax = a.x, az = a.z;
        if (acc < skipOwnNeckDist && segLen > 1e-5) {
          const t = (skipOwnNeckDist - acc) / segLen;
          ax = a.x + (b.x - a.x) * t;
          az = a.z + (b.z - a.z) * t;
        }
        const dSq = distToSegmentSq(px, pz, ax, az, b.x, b.z);
        if (dSq < 1.95) return 280;
        if (dSq < 4.5) cost += 28;
        acc += segLen;
      }
    } else {
      for (let i = 0; i < other.points.length - 1; i++) {
        const a = other.points[i], b = other.points[i + 1];
        const dSq = distToSegmentSq(px, pz, a.x, a.z, b.x, b.z);
        if (dSq < 2.45) return 270;
        if (dSq < 5.5) cost += 32;
      }
    }
  }
  return cost;
}

export function predictBallPos(t) {
  // Analytic ball trajectory predictor with exponential drag & wall bounce reflections
  if (t <= 0.01) return { x: ball.x, z: ball.z };
  const effT = (1 - Math.exp(-BALL_LINEAR_DRAG * t)) / BALL_LINEAR_DRAG;
  let px = ball.x + ball.vx * effT;
  let pz = ball.z + ball.vz * effT;
  const maxX = state.HALF_W - ball.r;
  const maxZ = state.HALF_H - ball.r;
  // Reflect off top/bottom walls (up to 2 bounces)
  for (let b = 0; b < 2; b++) {
    if (pz > maxZ) pz = maxZ - (pz - maxZ) * WALL_RESTITUTION;
    else if (pz < -maxZ) pz = -maxZ + (-maxZ - pz) * WALL_RESTITUTION;
  }
  // Reflect off side walls outside goal mouth
  if (Math.abs(pz) > state.GOAL_HALF_H - 0.3) {
    if (px > maxX) px = maxX - (px - maxX) * WALL_RESTITUTION;
    else if (px < -maxX) px = -maxX + (-maxX - px) * WALL_RESTITUTION;
  }
  return {
    x: Math.max(-state.HALF_W + 1.8, Math.min(state.HALF_W - 1.8, px)),
    z: Math.max(-state.HALF_H + 1.8, Math.min(state.HALF_H - 1.8, pz))
  };
}

export function evaluateRaySafety(snake, cDir) {
  const dv = DIRS[cDir];
  let maxImmediate = 0;
  let totalCost = 0;

  // Scale lookahead distance with snake speed so fast/boosting AI turns earlier
  const spdScale = Math.max(1.0, (snake.currentSpeed || SNAKE_BASE_SPEED) / SNAKE_BASE_SPEED);
  const probes = [
    { dist: 1.45 * spdScale, weight: 1.0,  lethalThresh: 200 },
    { dist: 2.75 * spdScale, weight: 0.55, lethalThresh: 200 },
    { dist: 4.40 * spdScale, weight: 0.25, lethalThresh: 999 }
  ];

  for (const pr of probes) {
    const px = snake.x + dv.x * pr.dist;
    const pz = snake.z + dv.z * pr.dist;
    const h = isPointHazard(snake, px, pz, 2.35);
    if (pr.dist <= 1.75 * spdScale && h >= pr.lethalThresh) {
      return { lethal: true, cost: 10000 };
    }
    if (pr.dist <= 3.0 * spdScale && h >= pr.lethalThresh) {
      maxImmediate = Math.max(maxImmediate, h);
    }
    totalCost += h * pr.weight;
  }

  const cfg = aiConfig[snake.team];
  const nx = snake.x + dv.x * 2.6 * spdScale;
  const nz = snake.z + dv.z * 2.6 * spdScale;

  // 2-ply dead-end check (enabled at IQ >= 2, stronger at IQ >= 3)
  if (cfg.iq >= 2) {
    const nextDirs = [cDir, (cDir + 1) % 4, (cDir + 3) % 4];
    let safeExits = 0;
    for (const nd of nextDirs) {
      const ndv = DIRS[nd];
      if (isPointHazard(snake, nx + ndv.x * 1.9, nz + ndv.z * 1.9, 2.35) < 200) {
        safeExits++;
      }
    }
    if (safeExits === 0) {
      totalCost += cfg.iq >= 3 ? 2600 : 1200;
    } else if (safeExits === 1) {
      totalCost += 50;
    }
  }

  // Moving snake head prediction (avoid head-on crashes unless shielded)
  if (cfg.iq >= 3 && snake.buffs.shield <= 0) {
    for (const other of state.snakes) {
      if (other === snake || !other.alive) continue;
      const odv = DIRS[other.dir] || DIRS[0];
      const oSpd = other.currentSpeed || SNAKE_BASE_SPEED;
      const oxF = other.x + odv.x * oSpd * 0.22;
      const ozF = other.z + odv.z * oSpd * 0.22;
      const dHead = Math.hypot(nx - oxF, nz - ozF);
      if (dHead < 2.2) {
        totalCost += other.team === snake.team ? 110 : 185;
      }
    }
  }

  // Fast-ball crush avoidance (enabled at IQ >= 2)
  const bSpd = Math.hypot(ball.vx, ball.vz);
  if (cfg.iq >= 2 && bSpd > 7.5 && snake.invulnTimer <= 0) {
    const bFuture = predictBallPos(0.26);
    const dFuture = Math.hypot(nx - bFuture.x, nz - bFuture.z);
    const headDotBallVel = (dv.x * ball.vx + dv.z * ball.vz) / bSpd;
    if (dFuture < ball.r + 1.9 && headDotBallVel > -0.45) {
      totalCost += 120;
    }
  }

  return { lethal: maxImmediate >= 250, cost: totalCost };
}

export function computeAI(snake) {
  const cfg = aiConfig[snake.team];
  const isBlue = snake.team === 'blue';

  // Run user-written JavaScript AI in an isolated Web Worker (no DOM/window/network; 120ms timeout)
  if (cfg.useCode && cfg.aiWorker && cfg.aiWorkerReady) {
    const nowMs = performance.now();
    const sid = snake.id;
    if (!cfg.aiPendingBySnake[sid] && nowMs - (cfg.aiRequestedBySnake[sid] || 0) >= 33) {
      try {
        // 深拷贝为纯净可结构化克隆的数据：脚本拿不到实体内部可变引用
        const ctx = {
          me: {
            id: snake.id,
            x: snake.x,
            z: snake.z,
            dir: snake.dir,
            length: snake.bodyLength,
            speed: snake.currentSpeed || SNAKE_BASE_SPEED,
            canBoost: snake.bodyLength > MIN_BOOST_LEN,
            team: snake.team,
            points: snake.points.map(p => Object.freeze({ x: p.x, z: p.z }))
          },
          ball: { x: ball.x, z: ball.z, vx: ball.vx, vz: ball.vz, r: ball.r },
          enemyGoal: { x: isBlue ? state.HALF_W : -state.HALF_W, z: 0 },
          ownGoal: { x: isBlue ? -state.HALF_W : state.HALF_W, z: 0 },
          foods: state.foods.map(f => ({ x: f.x, z: f.z, value: f.value })),
          poops: state.poops.map(p => ({ x: p.x, z: p.z })),
          powerups: state.powerups.map(pu => ({ x: pu.x, z: pu.z, id: pu.spec.id })),
          snakes: state.snakes.map(s => ({
            id: s.id, team: s.team, x: s.x, z: s.z, dir: s.dir,
            length: s.bodyLength, alive: s.alive, points: s.points.map(p => ({ x: p.x, z: p.z }))
          })),
          field: { halfW: state.HALF_W, halfH: state.HALF_H, goalHalfH: state.GOAL_HALF_H }
        };
        const reqId = (cfg.aiReqId || 0) + 1;
        cfg.aiReqId = reqId;
        cfg.aiPending = true;
        cfg.aiPendingBySnake[sid] = true;
        cfg.aiRequestedAt = nowMs;
        cfg.aiRequestedBySnake[sid] = nowMs;
        cfg.aiReqToSnake[reqId] = sid;
        cfg.aiWorker.postMessage({ id: reqId, snakeId: sid, ctx });
        if (cfg.aiTimers[sid]) clearTimeout(cfg.aiTimers[sid]);
        cfg.aiTimers[sid] = setTimeout(() => {
          if (!cfg.aiPendingBySnake[sid]) return;
          cfg.lastError = '运行超时（>120ms），自定义 AI 已停用';
          stopCustomAIWorker(cfg);
        }, 120);
      } catch (err) {
        cfg.lastError = '运行错误: ' + String((err && err.message) || err).slice(0, 120);
        stopCustomAIWorker(cfg);
      }
    }
    // 每条蛇使用自己的 Worker 决策缓存；尚未返回时先走内置 AI，避免阻塞主线程
    const dec = cfg.aiDecisionBySnake && cfg.aiDecisionBySnake[sid];
    if (dec && nowMs - (dec.at || 0) < 400) {
      const d = dec.dir;
      if (Number.isInteger(d) && d >= 0 && d <= 3) {
        return { dir: d, boost: !!dec.boost, urgent: true };
      }
    }
  }

  const attackDirX = isBlue ? 1 : -1;
  const ownGoalX = isBlue ? -state.HALF_W : state.HALF_W;
  const enemyGoalX = isBlue ? state.HALF_W : -state.HALF_W;

  // Wall-bounce-aware ball trajectory prediction scaled by IQ
  const distToBall = Math.hypot(ball.x - snake.x, ball.z - snake.z);
  const leadFactor = cfg.iq === 1 ? 0.0 : cfg.iq === 2 ? 0.42 : cfg.iq === 3 ? 0.78 : 1.0;
  const leadT = Math.min(0.75, Math.max(0.06, distToBall / ((snake.currentSpeed || SNAKE_BASE_SPEED) * 1.18))) * leadFactor;
  const pBall = predictBallPos(leadT);
  const pBallX = pBall.x;
  const pBallZ = pBall.z;

  const defBias = cfg.defense / 100;
  const aggrBias = cfg.aggression / 100;
  const dangerThresh = state.HALF_W * (0.22 + (1 - defBias) * 0.34);
  const ballInDangerZone = isBlue ? (pBallX < -dangerThresh) : (pBallX > dangerThresh);
  const ballHeadingOwnGoal = (ball.vx * attackDirX) < -2.4;

  // Dynamic teammate coordination: determine if this AI is the closest teammate to the ball
  let isPrimaryChaser = true;
  const myBallDist = Math.hypot(pBallX - snake.x, pBallZ - snake.z);
  for (const mate of state.snakes) {
    if (mate === snake || mate.team !== snake.team || !mate.alive) continue;
    const mateDist = Math.hypot(pBallX - mate.x, pBallZ - mate.z);
    if (mateDist + 1.8 < myBallDist) {
      isPrimaryChaser = false;
      break;
    }
  }

  // Predict incoming shot intersection with own goal line for proactive goalkeeper saves
  let incomingShotSaveZ = null;
  if (ballHeadingOwnGoal && Math.abs(ball.vx) > 2.2) {
    const saveLineX = ownGoalX + attackDirX * 3.8;
    const tToSave = (saveLineX - ball.x) / ball.vx;
    if (tToSave > 0 && tToSave < 2.2) {
      const zAtLine = ball.z + ball.vz * tToSave;
      if (Math.abs(zAtLine) <= state.GOAL_HALF_H + 2.4) {
        incomingShotSaveZ = Math.max(-state.GOAL_HALF_H + 0.6, Math.min(state.GOAL_HALF_H - 0.6, zAtLine));
      }
    }
  }

  let tx = pBallX;
  let tz = pBallZ;
  let wantStrike = false;
  let urgentSave = false;

  // 1. Emergency Goal-Line Save takes top priority when an enemy shot is heading on target!
  const actAsDefender = defBias >= 0.72 || (snake.role === 'defender' && defBias >= 0.25) || !isPrimaryChaser;
  if (incomingShotSaveZ !== null && (actAsDefender || ballInDangerZone)) {
    tx = ownGoalX + attackDirX * 3.8;
    tz = incomingShotSaveZ;
    urgentSave = true;
    wantStrike = true;
  }

  // 2. Opportunistic Powerup grab (value powerups highly when not saving a shot)
  let pickedSpecial = urgentSave;
  if (!pickedSpecial && !ballInDangerZone) {
    let bestPu = null, bestPuD = (isPrimaryChaser ? 9.5 : 16.0) + (1 - aggrBias) * 8.0;
    for (const pu of state.powerups) {
      const d = Math.hypot(pu.x - snake.x, pu.z - snake.z);
      if (d < bestPuD) { bestPuD = d; bestPu = pu; }
    }
    if (bestPu) {
      tx = bestPu.x;
      tz = bestPu.z;
      pickedSpecial = true;
    }
  }

  // 3. Smart Growth / Farming (unlock boost >= 4.5 fast, or farm when support/farmer)
  const targetGrowLen = (isPrimaryChaser ? 4.4 : 6.8) + (1 - aggrBias) * 10.0;
  if (!pickedSpecial && snake.bodyLength < targetGrowLen && !ballInDangerZone && distToBall > (isPrimaryChaser ? (5.5 + aggrBias * 5.0) : 3.5) && state.foods.length > 0) {
    let bestF = null, bestFScore = 1e9;
    for (const f of state.foods) {
      const d = Math.hypot(f.x - snake.x, f.z - snake.z);
      const effD = f.value === 2 ? d * 0.62 : d; // strongly prefer golden food
      if (effD < bestFScore && d < (14 + (1 - aggrBias) * 18)) {
        bestFScore = effD;
        bestF = f;
      }
    }
    if (bestF) {
      tx = bestF.x;
      tz = bestF.z;
      pickedSpecial = true;
    }
  }

  // 4. Tactical 4-Direction Soccer Positioning, Aimed Shooting & Support Play
  if (!pickedSpecial) {
    // Aim into the open enemy goal mouth rather than blindly parallel
    const goalAimZ = Math.max(-(state.GOAL_HALF_H - 1.4), Math.min(state.GOAL_HALF_H - 1.4, pBallZ * 0.45));
    const gdx = enemyGoalX - pBallX;
    const gdz = goalAimZ - pBallZ;
    const gdLen = Math.hypot(gdx, gdz) || 1;
    const aimUx = gdx / gdLen;
    const aimUz = gdz / gdLen;

    const strikeOffset = ball.r + 1.9;
    const behindBallX = Math.max(-state.HALF_W + 2.2, Math.min(state.HALF_W - 2.2, pBallX - aimUx * strikeOffset));
    const behindBallZ = Math.max(-state.HALF_H + 2.2, Math.min(state.HALF_H - 2.2, pBallZ - aimUz * strikeOffset));
    const isBehindBall = isBlue ? (snake.x < pBallX - 0.5) : (snake.x > pBallX + 0.5);

    if (!isPrimaryChaser && state.teamSize >= 2 && !ballInDangerZone) {
      // Support / Keeper role: don't crowd teammate on the ball!
      if (actAsDefender) {
        tx = ownGoalX * 0.56;
        tz = Math.max(-state.GOAL_HALF_H * 0.9, Math.min(state.GOAL_HALF_H * 0.9, pBallZ * 0.65));
      } else {
        // Attacking support: take far-post rebound lane ahead/opposite of ball
        tx = Math.max(-state.HALF_W + 6, Math.min(state.HALF_W - 6, pBallX + attackDirX * 8.0));
        tz = pBallZ >= 0 ? -state.GOAL_HALF_H * 0.72 : state.GOAL_HALF_H * 0.72;
      }
    } else if (actAsDefender && !ballInDangerZone && (isBlue ? pBallX > (10 - defBias * 18) : pBallX < (-10 + defBias * 18))) {
      tx = ownGoalX * 0.52;
      tz = Math.max(-state.GOAL_HALF_H, Math.min(state.GOAL_HALF_H, pBallZ * 0.62));
    } else if (ballInDangerZone && ballHeadingOwnGoal && !isBehindBall) {
      // Emergency clear: race back around the ball toward own goal
      tx = Math.max(-state.HALF_W + 2.4, Math.min(state.HALF_W - 2.4, pBallX - attackDirX * 3.8));
      tz = Math.max(-state.HALF_H + 2.8, Math.min(state.HALF_H - 2.8, pBallZ + (snake.z >= pBallZ ? 3.8 : -3.8)));
    } else {
      const ballOutWide = Math.abs(pBallZ) > state.GOAL_HALF_H - 0.3;
      if (ballOutWide && Math.abs(snake.x - pBallX) < 7.0) {
        // Cross the ball from the flank into the center scoring corridor
        const pushSign = pBallZ > 0 ? 1 : -1;
        const outerZ = Math.max(-state.HALF_H + 2.1, Math.min(state.HALF_H - 2.1, pBallZ + pushSign * (ball.r + 1.8)));
        const onOuterSide = pushSign > 0 ? (snake.z > pBallZ + 0.5) : (snake.z < pBallZ - 0.5);
        if (onOuterSide && Math.abs(snake.x - pBallX) < 2.0) {
          tx = pBallX;
          tz = pBallZ;
          wantStrike = true;
        } else {
          tx = pBallX;
          tz = outerZ;
        }
      } else if (isBehindBall) {
        // Properly behind the ball: if aligned on shot corridor, blast through the ball!
        if (Math.abs(snake.z - behindBallZ) < 1.9) {
          tx = pBallX + aimUx * 1.6;
          tz = pBallZ + aimUz * 1.6;
          wantStrike = true;
        } else {
          tx = behindBallX;
          tz = behindBallZ;
        }
      } else {
        // Wrong side of ball -> loop cleanly around vertically to avoid own goals!
        const bypassSign = snake.z >= pBallZ ? 1 : -1;
        let bypassZ = pBallZ + bypassSign * 4.6;
        if (bypassZ > state.HALF_H - 2.6) bypassZ = pBallZ - 4.6;
        if (bypassZ < -state.HALF_H + 2.6) bypassZ = pBallZ + 4.6;
        tx = behindBallX;
        tz = Math.max(-state.HALF_H + 2.4, Math.min(state.HALF_H - 2.4, bypassZ));
      }
    }
  }

  // Evaluate all 3 valid cardinal directions (never 180° opposite)
  const candidates = [snake.dir, (snake.dir + 1) % 4, (snake.dir + 3) % 4];
  const safety = {};
  for (const cDir of candidates) {
    safety[cDir] = evaluateRaySafety(snake, cDir);
  }

  const urgent = urgentSave || safety[snake.dir].lethal || safety[snake.dir].cost >= 180;
  let bestDir = snake.dir;
  let bestScore = -1e9;

  const dxT = tx - snake.x;
  const dzT = tz - snake.z;

  for (const cDir of candidates) {
    const dv = DIRS[cDir];
    const step = 3.0;
    const nx = snake.x + dv.x * step;
    const nz = snake.z + dv.z * step;

    const manhattan = Math.abs(tx - nx) + Math.abs(tz - nz);
    const euclid = Math.hypot(tx - nx, tz - nz);
    let score = -(manhattan * 0.72 + euclid * 0.70) - safety[cDir].cost;

    // Strict own-goal prevention: heavily penalize kicking the ball toward OWN goal!
    if (cfg.iq >= 2 && distToBall < 4.5) {
      const toBallX = ball.x - snake.x;
      const toBallZ = ball.z - snake.z;
      const towardBall = dv.x * toBallX + dv.z * toBallZ;
      if (towardBall > 0.6 && (dv.x * attackDirX) < 0 && Math.abs(ball.z) < state.GOAL_HALF_H + 3.0) {
        score -= 420;
      }
    }

    // Dominant-axis alignment bonus for crisp 4-way movement
    if (Math.abs(dxT) > Math.abs(dzT) + 1.1 && dv.x !== 0 && Math.sign(dv.x) === Math.sign(dxT)) {
      score += 1.5;
    } else if (Math.abs(dzT) > Math.abs(dxT) + 1.1 && dv.z !== 0 && Math.sign(dv.z) === Math.sign(dzT)) {
      score += 1.5;
    }

    if (cDir === snake.dir && !safety[cDir].lethal) {
      score += 0.85;
    }

    if (score > bestScore) {
      bestScore = score;
      bestDir = cDir;
    }
  }

  // Smart tactical boost: power strike, emergency goal save, or poop trap
  const dv = DIRS[snake.dir];
  const alignedToTarget = (dxT * dv.x + dzT * dv.z) > 1.6;
  const boostBias = cfg.boostFreq / 100;
  const minBoostLenAI = 8.8 - boostBias * 4.4; // 8.8 down to 4.4
  let wantPoopTrap = false;
  if (boostBias >= 0.65 && snake.bodyLength > minBoostLenAI + 0.6) {
    for (const other of state.snakes) {
      if (other.team !== snake.team && other.alive) {
        if (Math.hypot(other.x - snake.x, other.z - snake.z) < 10.5) {
          wantPoopTrap = true;
          break;
        }
      }
    }
  }
  const boost =
    boostBias > 0.04 &&
    snake.bodyLength > (urgentSave ? MIN_BOOST_LEN + 0.3 : minBoostLenAI) &&
    bestDir === snake.dir &&
    safety[snake.dir].cost < 40 &&
    ((wantStrike && distToBall < 13.0 && alignedToTarget) || (urgentSave && alignedToTarget) || wantPoopTrap);

  return { dir: bestDir, boost, urgent };
}

