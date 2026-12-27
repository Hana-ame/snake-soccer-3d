// ==================== 主入口：比赛流程与 60Hz 固定步长模拟/渲染循环 ====================
import {
  FIELD_PRESETS, FINE_DIRS, SNAKE_BASE_SPEED, MATCH_DURATION, FIXED_DT, SNAKE_HEAD_CENTER_Y, SNAKE_HEAD_R,
  TURN_RADIUS, DIR_STEP, DIR_COUNT, cardinalFromFine, computeTurnDelta, BALL_BASE_R, BALL_GRAVITY, BALL_BOUNCE_MIN_VY, BALL_GROUND_RESTITUTION
} from './config.js';
import { state, net, ball, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import {
  scene, camera, renderer, ballGroup, ballMesh,
  extraBallGroup, extraBallMesh,
  buildStadium, updateShrinkVisuals, updateCamera
} from './scene.js';
import { clearEntities, spawnTeams, spawnFood, spawnPowerup, updateParticles, disposePowerupMesh } from './entities.js';
import {
  stepBallPhysics, resolveCollisions, activateDoubleBall, triggerChaosEvent,
  hideReplayPowerups, recordReplayFrame, applyReplayFrame, updateEmotes
} from './physics.js';
import { broadcastToGuests, broadcastStateToGuest, updateNetHealth, resetNetHealth } from './network.js';
import { initUI, addFeed, updateHUD, syncHeldTurnOnRespawn } from './ui.js';
import { initPWA } from './pwa.js';
import { initMobile } from './mobile.js';

// 终场哨响收尾动画时长：蛇定身、球继续按物理惯性滚动/弹跳的时间
export const END_WHISTLE_DURATION = 2.35;

export function startMatch() {
  if (state.controlMode === 'online') {
    if (net.role !== 'host') return;
    resetNetHealth();
    broadcastToGuests({ t: 'start', teamSize: state.teamSize, fieldSizeKey: state.fieldSizeKey, fieldTheme: state.fieldTheme, players: net.lobbyPlayers });
    document.getElementById('lobby-overlay').classList.add('hidden');
    document.getElementById('lobby-overlay').classList.remove('flex');
  }
  sfx.init();
  clearEntities();
  state.scoreBlue = 0;
  state.scoreRed = 0;
  state.timeLeft = MATCH_DURATION;
  state.giantBallTimer = 0;
  state.giantGoalTimer = 0;
  state.doubleBallTimer = 0;
  state.finalDoubleBallTriggered = false;
  state.nextChaosTime = 90;
  state.suddenDeath = false;
  state.suddenDeathEndTimer = 0;
  state.shrinkInset = 0;
  if (state.GOAL_HALF_H !== state.baseGoalHalfH) { state.GOAL_HALF_H = state.baseGoalHalfH; buildStadium(); }
  updateShrinkVisuals();
  state.replayBuffer = [];
  state.replayFrames = [];
  state.replayActive = false;
  state.endSequence = null;
  const fwStart = document.getElementById('final-whistle');
  if (fwStart) fwStart.classList.remove('show');
  const rb = document.getElementById('replay-badge');
  if (rb) rb.classList.add('hidden');
  state.freezeTeamTimer = { blue: 0, red: 0 };
  state.stats = { goals: 0, crushes: 0, poops: 0 };

  document.getElementById('score-blue').textContent = '0';
  document.getElementById('score-red').textContent = '0';
  document.getElementById('mode-badge').textContent = `${state.teamSize}v${state.teamSize} · ${FIELD_PRESETS[state.fieldSizeKey].label} · ${state.controlMode === 'online' ? '🌐联机(房主)' : state.controlMode === '2p' ? '双人同屏' : '1P+AI'}`;
  document.getElementById('hint-p2').classList.toggle('hidden', state.controlMode !== '2p');
  const is2p = state.controlMode === '2p';
  let localTeam = state.localSide === 'red' ? 'red' : 'blue';
  if (is2p) localTeam = 'blue';
  else if (state.controlMode === 'online') {
    const me = net.lobbyPlayers.find(p => p.id === net.myId);
    localTeam = (me && me.team === 'red') ? 'red' : 'blue';
  }
  const hintColor = (!is2p && localTeam === 'red') ? 'text-rose-300' : 'text-sky-300';
  const hintLabel = is2p ? '蓝1P' : (state.controlMode === 'online'
    ? `🌐 你(${localTeam === 'blue' ? '蓝队' : '红队'})`
    : (localTeam === 'blue' ? '蓝1P' : '红1P'));
  document.getElementById('hint-p1').innerHTML =
    `<strong class="${hintColor}">${hintLabel}:</strong> WASD/方向键 四方向 · <kbd class="px-1.5 py-0.5 bg-white/10 rounded text-white">Space</kbd> 加速拉屎(需长度≥4)`;

  ball.reset();
  spawnTeams();

  for (let i = 0; i < state.foodInitCount; i++) spawnFood(undefined, undefined, i === 0);
  state.powerupSpawnTimer = 3.5;

  document.getElementById('menu-overlay').classList.add('hidden');
  document.getElementById('pause-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.remove('flex');
  document.getElementById('center-banner').classList.add('hidden');
  document.getElementById('event-feed').innerHTML = '';

  state.simLastTime = performance.now();
  state.simAccumulator = 0;
  state.gameState = 'playing';
  addFeed('⚽ 比赛开始！先吃食物变长，解锁加速与重炮射门！');
}

export function pauseGame() {
  state.gameState = 'paused';
  document.getElementById('pause-overlay').classList.remove('hidden');
  document.getElementById('pause-overlay').classList.add('flex');
}

export function resumeGame() {
  document.getElementById('pause-overlay').classList.add('hidden');
  document.getElementById('pause-overlay').classList.remove('flex');
  state.simLastTime = performance.now();
  state.simAccumulator = 0;
  state.gameState = 'playing';
}

function showFinalWhistle() {
  const el = document.getElementById('final-whistle');
  if (!el) return;
  el.classList.remove('show');
  void el.offsetWidth; // 重启 CSS 动画
  el.classList.add('show');
}

function finishEndMatch() {
  state.endSequence = null;
  const fw = document.getElementById('final-whistle');
  if (fw) fw.classList.remove('show');
  state.gameState = 'gameover';
  const go = document.getElementById('gameover-overlay');
  go.classList.remove('hidden');
  go.classList.add('flex');
}

export function endMatch() {
  if (state.gameState === 'ending' || state.gameState === 'gameover') return;
  if (state.controlMode === 'online' && net.role === 'host' && net.connected) {
    broadcastToGuests({ t: 'end', sb: state.scoreBlue, sr: state.scoreRed, stats: state.stats });
  }
  // 终场哨响：立即定住所有蛇，球进入单独的真实物理步进（见 stepSimulation 的 ending 分支），
  // 播完哨响动画后再弹出结算面板。
  state.gameState = 'ending';
  state.suddenDeathEndTimer = 0;
  state.endSequence = { t: 0, duration: END_WHISTLE_DURATION };
  state.replayActive = false;
  hideReplayPowerups();
  const rb = document.getElementById('replay-badge');
  if (rb) rb.classList.add('hidden');
  document.getElementById('center-banner').classList.add('hidden');
  document.getElementById('pause-overlay').classList.add('hidden');
  document.getElementById('pause-overlay').classList.remove('flex');
  const go = document.getElementById('gameover-overlay');
  go.classList.add('hidden');
  go.classList.remove('flex');
  document.getElementById('final-blue').textContent = state.scoreBlue;
  document.getElementById('final-red').textContent = state.scoreRed;
  document.getElementById('stat-goals').textContent = state.stats.goals;
  document.getElementById('stat-crushes').textContent = state.stats.crushes;
  document.getElementById('stat-poops').textContent = state.stats.poops;

  const title = document.getElementById('winner-title');
  const emoji = document.getElementById('winner-emoji');
  if (state.scoreBlue > state.scoreRed) {
    emoji.textContent = '🏆🔵';
    title.textContent = '蓝队获胜!';
    title.className = 'text-3xl font-black text-sky-300';
  } else if (state.scoreRed > state.scoreBlue) {
    emoji.textContent = '🏆🔴';
    title.textContent = '红队获胜!';
    title.className = 'text-3xl font-black text-rose-300';
  } else {
    emoji.textContent = '🤝⚽';
    title.textContent = '势均力敌 · 平局!';
    title.className = 'text-3xl font-black text-amber-300';
  }

  updateHUD();
  state.screenShake = Math.max(state.screenShake || 0, 0.32);
  showFinalWhistle();
  sfx.play('whistle');
}


// ==================== 60Hz FIXED-TIMESTEP INTERNAL SIMULATION + RENDER LOOP ====================

export function stepSimulation(fixedDt) {
  if (state.controlMode === 'online' && net.paused
      && (state.gameState === 'playing' || state.gameState === 'goal_pause')) return;
  if (state.gameState === 'playing') {
    if (state.controlMode === 'online' && net.role === 'guest') return;
    if (!state.suddenDeath) {
      state.timeLeft -= fixedDt;
      if (state.nextChaosTime > 0 && state.timeLeft <= state.nextChaosTime) {
        state.nextChaosTime -= 30;
        triggerChaosEvent();
      }
      if (!state.finalDoubleBallTriggered && state.timeLeft <= 35) {
        state.finalDoubleBallTriggered = true;
        if (!extraBall.active) {
          sfx.play('powerup');
          activateDoubleBall('🔥 终场冲刺：⚽⚽ 双球时刻！持续至进球才消失！');
        }
      }
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        if (state.scoreBlue === state.scoreRed) {
          state.suddenDeath = true;
          state.shrinkInset = 0.5;
          sfx.play('goal');
          addFeed('🔥 平局进入【缩圈加时·金球决胜】！下一粒进球直接定胜负！');
        } else {
          updateHUD();
          endMatch();
          return;
        }
      }
    } else {
      state.shrinkInset = Math.min(state.HALF_W * 0.40, state.shrinkInset + 1.15 * fixedDt);
      updateShrinkVisuals();
    }

    if (state.giantBallTimer > 0) state.giantBallTimer = Math.max(0, state.giantBallTimer - fixedDt);
    if (state.giantGoalTimer > 0) {
      state.giantGoalTimer -= fixedDt;
      if (state.giantGoalTimer <= 0) {
        state.GOAL_HALF_H = state.baseGoalHalfH;
        buildStadium();
        addFeed('🥅 球门恢复正常大小');
      }
    }
    for (const blk of state.severedBlocks) {
      // 断尾身体块不随时间过期消失（被蛇吃掉或球接触时移除，或新开比赛清空）
      blk.age += fixedDt;
      if (blk.safeTimer > 0) blk.safeTimer -= fixedDt;
    }
    for (const p of state.poops) p.age += fixedDt;
    for (const pu of state.powerups) pu.age += fixedDt;
    if (state.freezeTeamTimer.blue > 0) state.freezeTeamTimer.blue = Math.max(0, state.freezeTeamTimer.blue - fixedDt);
    if (state.freezeTeamTimer.red > 0) state.freezeTeamTimer.red = Math.max(0, state.freezeTeamTimer.red - fixedDt);

    state.foodSpawnTimer -= fixedDt;
    if (state.foodSpawnTimer <= 0) {
      state.foodSpawnTimer = 2.1;
      spawnFood(undefined, undefined, Math.random() < 0.14);
    }
    state.powerupSpawnTimer -= fixedDt;
    if (state.powerupSpawnTimer <= 0) {
      state.powerupSpawnTimer = 7.5;
      spawnPowerup();
    }

    state.snakes.forEach(s => s.update(fixedDt));
    stepBallPhysics(fixedDt, true);
    resolveCollisions(fixedDt);

    state.replayRecordAccum += fixedDt;
    if (state.replayRecordAccum >= 1 / 60) {
      state.replayRecordAccum = 0;
      recordReplayFrame();
    }

    if (state.controlMode === 'online' && net.role === 'host' && net.connected) {
      net.syncAccum += fixedDt;
      if (net.syncAccum >= 0.0166) { // 60Hz PeerJS state broadcast
        net.syncAccum = 0;
        broadcastStateToGuest();
      }
    }
  } else if (state.gameState === 'ending') {
    // 终场哨响收尾：所有蛇定身（不调用 snake.update / resolveCollisions），
    // 球仍按原有真实物理滚动/弹跳/自转（含重力、摩擦、墙/柱/球网碰撞），直到收尾动画结束。
    const seq = state.endSequence;
    if (!seq) return;
    seq.t += fixedDt;
    stepBallPhysics(fixedDt, false);
    if (seq.t >= seq.duration) finishEndMatch();
  } else if (state.gameState === 'goal_pause') {
    if (state.controlMode === 'online' && net.role === 'guest') return;
    if (state.suddenDeathEndTimer > 0) {
      state.suddenDeathEndTimer -= fixedDt;
      if (state.suddenDeathEndTimer <= 0) {
        state.suddenDeathEndTimer = 0;
        endMatch();
        return;
      }
    }
    if (state.replayActive && state.replayFrames.length > 0) {
      state.replayCursor += fixedDt * 60 * 0.4; // 0.4x slow-motion playback
      const idx = Math.min(state.replayFrames.length - 1, Math.floor(state.replayCursor));
      applyReplayFrame(state.replayFrames[idx]);
      if (state.replayCursor >= state.replayFrames.length - 1) {
        state.replayActive = false;
        state.goalPauseTimer = 0.01;
      }
    } else {
      stepBallPhysics(fixedDt, false);
    }
    state.goalPauseTimer -= fixedDt;
    if (state.goalPauseTimer <= 0) {
      state.replayActive = false;
      hideReplayPowerups();
      const rb = document.getElementById('replay-badge');
      if (rb) rb.classList.add('hidden');
      document.getElementById('center-banner').classList.add('hidden');
      ball.reset();
      extraBall.deactivate();
      state.snakes.forEach(s => s.resetPosition(true));
      state.gameState = 'playing';
      if (state.controlMode === 'online' && net.role === 'host') broadcastStateToGuest();
    } else if (state.controlMode === 'online' && net.role === 'host') {
      net.syncAccum += fixedDt;
      if (net.syncAccum >= 0.0166) { net.syncAccum = 0; broadcastStateToGuest(); }
    }
  }
}

export function pumpSimulation() {
  const now = performance.now();
  updateNetHealth(now);
  if (state.gameState !== 'playing' && state.gameState !== 'goal_pause' && state.gameState !== 'ending') {
    state.simLastTime = now;
    state.simAccumulator = 0;
    return;
  }
  if (state.controlMode === 'online' && net.paused
      && (state.gameState === 'playing' || state.gameState === 'goal_pause')) {
    // 网络波动暂停：冻结所有模拟与房客外推，等待网络恢复；
    // 房主继续以 20Hz 发送冻结快照（np=1），房客回 ack 以便房主测量 RTT/恢复。
    const rawElapsed = Math.min(0.05, Math.max(0, (now - state.simLastTime) / 1000));
    if (net.role === 'host' && net.connected) {
      net.syncAccum += rawElapsed;
      if (net.syncAccum >= 0.05) {
        net.syncAccum = 0;
        broadcastStateToGuest();
      }
    }
    state.simLastTime = now;
    state.simAccumulator = 0;
    return;
  }
  if (state.controlMode === 'online' && net.role === 'guest' && state.gameState !== 'ending') {
    state.simLastTime = now;
    state.simAccumulator = 0;
    return;
  }
  const elapsedSec = Math.min(0.05, Math.max(0, (now - state.simLastTime) / 1000));
  state.simLastTime = now;
  state.simAccumulator += elapsedSec;

  let steps = 0;
  while (state.simAccumulator >= FIXED_DT && steps < 4) {
    state.simAccumulator -= FIXED_DT;
    stepSimulation(FIXED_DT);
    steps++;
  }
  if (steps >= 4) state.simAccumulator = 0;
}

let lastTime = performance.now();
let animId = null;

const _guestAxis = new THREE.Vector3();
// 房客端两帧快照之间的球体预测：水平匀速 + 竖直重力/落地反弹，并复刻实时的高度、贴地阴影与三维自转
export function extrapolateGuestBall(b, mesh, group, shadow, ring, dt) {
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  if (b.y > b.r || b.vy > 0) {
    b.vy -= BALL_GRAVITY * dt;
    b.y += b.vy * dt;
    if (b.y <= b.r) {
      b.y = b.r;
      if (b.vy < -BALL_BOUNCE_MIN_VY) b.vy = -b.vy * BALL_GROUND_RESTITUTION;
      else b.vy = 0;
    }
  } else {
    b.y = b.r;
    if (b.vy < 0) b.vy = 0;
  }
  group.position.set(b.x, b.y, b.z);
  const airH = Math.max(0, b.y - b.r);
  if (shadow) {
    shadow.position.y = 0.03 - b.y;
    shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - airH * 0.055));
  }
  if (ring) ring.position.y = 0.08 - b.y;
  const spinMag = Math.hypot(b.wx, b.wy, b.wz);
  if (airH > 0.015 && spinMag > 0.05) {
    _guestAxis.set(b.wx / spinMag, b.wy / spinMag, b.wz / spinMag);
    mesh.rotateOnWorldAxis(_guestAxis, spinMag * dt);
  } else {
    const bSpd = Math.hypot(b.vx, b.vz);
    if (bSpd > 0.05 && b.r > 1e-3) {
      _guestAxis.set(b.vz, 0, -b.vx).normalize();
      mesh.rotateOnWorldAxis(_guestAxis, (bSpd * dt) / b.r);
    }
  }
}

// 房客端球体光环与物理/房主端完全一致：主球随三维角速度曲线球变青/橙，金球恒为金色
export function updateGuestBallRing(b) {
  if (!b || !b.ring || !b.ring.material) return;
  if (b.powerFlash > 0) {
    b.ring.material.color.setHex(0xff5a1f);
    b.ring.material.opacity = Math.min(0.95, 0.35 + b.powerFlash * 1.4);
    return;
  }
  const bSpd = Math.hypot(b.vx, b.vz);
  if (b === ball) {
    const spinMag = Math.hypot(b.wx, b.wy, b.wz);
    b.ring.material.color.setHex(spinMag > 2.2 ? 0x22d3ee : 0xf97316);
    b.ring.material.opacity = bSpd > 2.2 ? Math.min(0.88, (bSpd - 2.2) / 14) : 0;
  } else {
    b.ring.material.color.setHex(0xfacc15);
    b.ring.material.opacity = 0.65;
  }
}

// 房客端本地玩家蛇的单帧转向预测：与主机 Snake.update 相同的 ≤3° 子步、折线细格顶点、
// 弹柱避让、自咬挡停与缩圈边界钳制（导出供回归测试直接调用）
export function stepGuestLocalSnake(s, dt) {
  const spd = s.currentSpeed || SNAKE_BASE_SPEED;
  if (s.severGhostTimer > 0) s.severGhostTimer = Math.max(0, s.severGhostTimer - dt);
  const severGhost = s.severGhostTimer > 0;
  const pad = SNAKE_HEAD_R + 0.15;
  const boundW = state.suddenDeath ? Math.max(12, state.HALF_W - state.shrinkInset) : state.HALF_W;
  const boundH = state.suddenDeath ? Math.max(8, state.HALF_H - state.shrinkInset * 0.72) : state.HALF_H;
  const targetAngle = FINE_DIRS[s.steerTarget].angle;
  const maxStep = (spd / TURN_RADIUS) * dt;
  const turn = computeTurnDelta(s.headingAngle, s.steerTarget, s.turnSign, maxStep);
  const delta = turn.delta;
  const subCount = Math.max(1, Math.ceil(Math.abs(delta) / (DIR_STEP * 0.999)));
  const subTurn = delta / subCount;
  const subDist = (spd * dt) / subCount;
  for (let sub = 0; sub < subCount; sub++) {
    if (subTurn !== 0) {
      s.headingAngle = (((s.headingAngle + subTurn) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    }
    const hidx = Math.round(s.headingAngle / DIR_STEP) % DIR_COUNT;
    const dd = FINE_DIRS[hidx];
    let nextX = Math.max(-boundW + pad, Math.min(boundW - pad, s.x + dd.x * subDist));
    let nextZ = Math.max(-boundH + pad, Math.min(boundH - pad, s.z + dd.z * subDist));
    if (!severGhost) {
      for (const bmp of state.bumpers) {
        const bdx = nextX - bmp.x, bdz = nextZ - bmp.z;
        const bdist = Math.hypot(bdx, bdz);
        const minD = bmp.r + SNAKE_HEAD_R + 0.08;
        if (bdist < minD && bdist > 1e-5) {
          nextX = bmp.x + (bdx / bdist) * minD;
          nextZ = bmp.z + (bdz / bdist) * minD;
        }
      }
      if (s.hitsOwnBody(nextX, nextZ)) { nextX = s.x; nextZ = s.z; }
    }
    if (Math.hypot(nextX - s.x, nextZ - s.z) > 1e-6) {
      if (s.points.length > 0 && hidx !== s.lastPathHeading) {
        s.points[0] = { x: s.x, z: s.z };
        s.points.splice(1, 0, { x: s.x, z: s.z });
        s.lastPathHeading = hidx;
      }
      s.x = nextX; s.z = nextZ;
      if (s.points.length > 0) { s.points[0].x = s.x; s.points[0].z = s.z; }
    }
  }
  if (turn.arrived) {
    if (s.turnSign !== 0) s.lastTurnSign = s.turnSign;
    s.turnSign = 0;
    s.headingAngle = targetAngle;
  } else {
    s.headingAngle = ((s.headingAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  }
  s.headingIdx = Math.round(s.headingAngle / DIR_STEP) % DIR_COUNT;
  s.dir = cardinalFromFine(s.headingIdx);
  s.visualAngle = FINE_DIRS[s.headingIdx].angle;
  s.trimPolylineToLength();
}

export function animate(now) {
  animId = requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const elapsed = now / 1000;

  // Reconcile held direction intent before simulation ticks (so input lands this frame),
  // and again after ticks so a respawn during pumpSimulation consumes the press buffer immediately.
  syncHeldTurnOnRespawn();
  pumpSimulation();
  syncHeldTurnOnRespawn();
  const netFrozen = state.controlMode === 'online' && net.paused;

  if (state.gameState === 'playing' && state.controlMode === 'online' && net.role === 'guest' && !netFrozen) {
    // Guest client: smooth visual extrapolation between 60Hz host snapshots
    extrapolateGuestBall(ball, ballMesh, ballGroup, ball.shadow, ball.ring, dt);
    if (extraBall.active) extrapolateGuestBall(extraBall, extraBallMesh, extraBallGroup, extraBall.shadow, extraBall.ring, dt);
    updateGuestBallRing(ball);
    if (extraBall.active) updateGuestBallRing(extraBall);
    for (const s of state.snakes) {
      if (!s.alive) continue;
      const spd = s.currentSpeed || SNAKE_BASE_SPEED;
      const mine = s.controller === net.myId;
      const pad = SNAKE_HEAD_R + 0.15;
      const boundW = state.suddenDeath ? Math.max(12, state.HALF_W - state.shrinkInset) : state.HALF_W;
      const boundH = state.suddenDeath ? Math.max(8, state.HALF_H - state.shrinkInset * 0.72) : state.HALF_H;
      if (mine) {
        stepGuestLocalSnake(s, dt);
      } else {
        const dVec = FINE_DIRS[s.headingIdx] || FINE_DIRS[0];
        s.x = Math.max(-boundW + pad, Math.min(boundW - pad, s.x + dVec.x * spd * dt));
        s.z = Math.max(-boundH + pad, Math.min(boundH - pad, s.z + dVec.z * spd * dt));
        if (s.points.length > 0) { s.points[0].x = s.x; s.points[0].z = s.z; }
        s.trimPolylineToLength();
      }
      s.rebuildContinuousBody();
      s.headGroup.position.set(s.x, SNAKE_HEAD_CENTER_Y, s.z);
      s.headGroup.rotation.y = -s.visualAngle;
    }
    for (const f of state.foods) {
      f.mesh.rotation.y += 2.2 * dt;
      f.mesh.position.set(f.x, 0.7 + Math.sin(elapsed * 3.5 + f.phase) * 0.18, f.z);
    }
    for (let i = 0; i < state.powerups.length; i++) {
      state.powerups[i].core.rotation.y += 2.5 * dt;
      state.powerups[i].core.rotation.x += 1.4 * dt;
      state.powerups[i].mesh.position.y = 1.15 + Math.sin(elapsed * 4 + i) * 0.25;
      if (state.powerups[i].shadow) {
        state.powerups[i].shadow.position.y = 0.03 - state.powerups[i].mesh.position.y;
        state.powerups[i].shadow.scale.setScalar(1.18 - (state.powerups[i].mesh.position.y - 0.9) * 0.35);
      }
    }
  } else if (state.gameState === 'playing' && !netFrozen) {
    // Rebuild 3D tube meshes once per rendered frame (decoupled from 60Hz physics)
    state.snakes.forEach(s => { if (s.alive) s.rebuildContinuousBody(); });

    for (const f of state.foods) {
      f.mesh.rotation.y += 2.2 * dt;
      f.mesh.position.set(f.x, 0.7 + Math.sin(elapsed * 3.5 + f.phase) * 0.18, f.z);
    }
    for (const p of state.poops) {
      // 大便永久保留（除非被蛇吃掉，由 physics.js 移除）；age 在 stepSimulation 固定步长中累加
      p.mesh.rotation.y = Math.sin(elapsed * 0.8 + p.x) * 0.03;
    }
    for (let i = state.powerups.length - 1; i >= 0; i--) {
      const pu = state.powerups[i];
      pu.core.rotation.y += 2.5 * dt;
      pu.core.rotation.x += 1.4 * dt;
      pu.mesh.position.y = 1.15 + Math.sin(elapsed * 4 + i) * 0.25;
      if (pu.shadow) {
        pu.shadow.position.y = 0.03 - pu.mesh.position.y;
        pu.shadow.scale.setScalar(1.18 - (pu.mesh.position.y - 0.9) * 0.35);
      }
      // 房客的道具生命周期以房主快照为准，避免网络抖动时本地提前移除造成闪现
      if (!(state.controlMode === 'online' && net.role === 'guest') && pu.age > pu.maxAge) {
        disposePowerupMesh(pu.mesh);
        state.powerups.splice(i, 1);
      }
    }

    state.hudAccum += dt;
    if (state.hudAccum >= 0.05) { // ~20Hz HUD DOM update to eliminate main-thread layout thrash
      state.hudAccum = 0;
      updateHUD();
    }
  } else if (state.gameState === 'goal_pause') {
    if (state.controlMode === 'online' && net.role === 'guest' && !netFrozen) {
      // 进球暂停/回放阶段同样用完整物理外推（重力、落地反弹、贴地阴影/光环、三维自转、金球）
      extrapolateGuestBall(ball, ballMesh, ballGroup, ball.shadow, ball.ring, dt);
      updateGuestBallRing(ball);
      if (extraBall.active) {
        extrapolateGuestBall(extraBall, extraBallMesh, extraBallGroup, extraBall.shadow, extraBall.ring, dt);
        updateGuestBallRing(extraBall);
      }
    }
  }

  // Animate local player glowing halo pulse & overhead arrow bobbing
  // 终场哨响收尾时蛇全部定身，连光环/箭头也保持静止，只让球继续动。
  if (state.gameState !== 'ending' && !netFrozen) {
    for (const s of state.snakes) {
      if (!s.alive) continue;
      if (s.playerHalo) {
        const pulse = 1.0 + Math.sin(elapsed * 5.2) * 0.08;
        s.playerHalo.scale.set(pulse, 1, pulse);
      }
      if (s.playerArrow) {
        s.playerArrow.position.y = 2.85 + Math.sin(elapsed * 6.0) * 0.34;
        s.playerArrow.rotation.y = elapsed * 2.4;
      }
    }
  }

  if (!netFrozen) {
    for (const bmp of state.bumpers) {
      if (bmp.flash > 0) {
        bmp.flash = Math.max(0, bmp.flash - dt);
        const sc = 1 + bmp.flash * 0.9;
        bmp.mesh.scale.set(sc, 1, sc);
      } else {
        bmp.mesh.scale.set(1, 1, 1);
      }
    }
    updateParticles(dt * (state.replayActive ? 0.4 : 1));
    updateEmotes(dt);
  }
  updateCamera(dt, elapsed);
  renderer.render(scene, camera);
}

window.onload = () => {
  ball.reset();
  if (animId) cancelAnimationFrame(animId);
  if (state.simIntervalId) clearInterval(state.simIntervalId);
  state.simLastTime = performance.now();
  state.simAccumulator = 0;
  lastTime = performance.now();
  animate(lastTime);
};

hooks.startMatch = startMatch;
hooks.pauseGame = pauseGame;
hooks.resumeGame = resumeGame;
hooks.endMatch = endMatch;
hooks.pumpSimulation = pumpSimulation;

initMobile();
initUI();
initPWA();
