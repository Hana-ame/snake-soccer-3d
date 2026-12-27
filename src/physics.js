// ==================== 纯刚体足球物理（含香蕉球/冰面/弹球柱/双球/缩圈）、表情气泡、狂欢事件与慢动作回放 ====================
import {
  FIELD_THEMES, DIRS, FINE_DIRS, fineIndexFromCardinal, GOAL_DEPTH, POST_R, SNAKE_HEAD_R, SNAKE_BODY_R,
  BALL_BASE_R, BALL_GIANT_SCALE, POWER_SHOT_RESTITUTION, BALL_LINEAR_DRAG, BALL_MAX_SPEED,
  WALL_RESTITUTION, NET_RESTITUTION,
  BALL_GRAVITY, BALL_AIR_DRAG, BALL_GROUND_RESTITUTION, BALL_BOUNCE_MIN_VY,
  BALL_SNAKE_FRICTION, BALL_BALL_FRICTION, MAGNUS_COEFF, BALL_SPIN_DECAY, BALL_SPIN_MAX,
  GOAL_HEIGHT, CAGE_HEIGHT, WALL_THICKNESS, NET_THICKNESS, BUMPER_HEIGHT, SNAKE_HEAD_CENTER_Y,
  BUMPER_RESTITUTION, LASER_RESTITUTION,
  goalBasePointsAt, GOAL_KILL_BONUS, GOAL_ALIVE_SECONDS_PER_POINT, GOAL_GIANT_MULTIPLIER
} from './config.js';
import { state, net, ball, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import {
  scene, camera, ballGroup, ballMesh, ballRing,
  extraBallGroup, extraBallMesh, contactShadowGeo, contactShadowMat,
  buildStadium, updateShrinkVisuals, foodGeo
} from './scene.js';
import { distToSegmentSq } from './ai.js';
import { spawnParticles, spawnFood, createPoopMesh, disposeBlockMesh, disposeFoodMesh, disposePowerupMesh, disposePoopMesh } from './entities.js';
import { broadcastToGuests, sendToHost } from './network.js';

const _replayAxis = new THREE.Vector3();
const _spinAxis = new THREE.Vector3();

// ==================== PURE RIGID-BODY BALL PHYSICS（真 3D 几何体碰撞：球-AABB / 球-胶囊 / 球-球） ====================
// 最近点求解后的碰撞结果（模块级复用，避免每帧分配）
const _hit = { nx: 0, ny: 0, nz: 0, pen: 0 };

// 球 vs 轴对齐盒子：最近点 → 法线 → 穿透深度（球心在盒内时沿最浅面推出）
function sphereBoxHit(b, minX, maxX, minY, maxY, minZ, maxZ) {
  const cx = b.x < minX ? minX : (b.x > maxX ? maxX : b.x);
  const cy = b.y < minY ? minY : (b.y > maxY ? maxY : b.y);
  const cz = b.z < minZ ? minZ : (b.z > maxZ ? maxZ : b.z);
  const dx = b.x - cx, dy = b.y - cy, dz = b.z - cz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= b.r * b.r) return false;
  if (d2 < 1e-10) {
    const pxl = b.x - minX, pxr = maxX - b.x;
    const pyl = b.y - minY, pyr = maxY - b.y;
    const pzl = b.z - minZ, pzr = maxZ - b.z;
    const m = Math.min(pxl, pxr, pyl, pyr, pzl, pzr);
    if (m === pxl) { _hit.nx = -1; _hit.ny = 0; _hit.nz = 0; _hit.pen = pxl + b.r; }
    else if (m === pxr) { _hit.nx = 1; _hit.ny = 0; _hit.nz = 0; _hit.pen = pxr + b.r; }
    else if (m === pyl) { _hit.nx = 0; _hit.ny = -1; _hit.nz = 0; _hit.pen = pyl + b.r; }
    else if (m === pyr) { _hit.nx = 0; _hit.ny = 1; _hit.nz = 0; _hit.pen = pyr + b.r; }
    else if (m === pzl) { _hit.nx = 0; _hit.ny = 0; _hit.nz = -1; _hit.pen = pzl + b.r; }
    else { _hit.nx = 0; _hit.ny = 0; _hit.nz = 1; _hit.pen = pzr + b.r; }
  } else {
    const d = Math.sqrt(d2);
    _hit.nx = dx / d; _hit.ny = dy / d; _hit.nz = dz / d;
    _hit.pen = b.r - d;
  }
  return true;
}

// 球 vs 3D 胶囊（线段 + 半径）：门柱、横梁、弹柱都用它（真实圆柱/圆头几何）
function sphereCapsuleHit(b, ax, ay, az, bx, by, bz, radius) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const ab2 = abx * abx + aby * aby + abz * abz;
  let s = ab2 > 1e-9 ? ((b.x - ax) * abx + (b.y - ay) * aby + (b.z - az) * abz) / ab2 : 0;
  s = s < 0 ? 0 : (s > 1 ? 1 : s);
  const qx = ax + abx * s, qy = ay + aby * s, qz = az + abz * s;
  let dx = b.x - qx, dy = b.y - qy, dz = b.z - qz;
  const d2 = dx * dx + dy * dy + dz * dz;
  const minD = b.r + radius;
  if (d2 >= minD * minD) return false;
  let d = Math.sqrt(d2);
  if (d < 1e-6) { dx = 0; dy = 1; dz = 0; d = 1; }
  _hit.nx = dx / d; _hit.ny = dy / d; _hit.nz = dz / d;
  _hit.pen = minD - d;
  return true;
}

// 按当前 _hit 推出球并反射法向速度（恢复系数 restitution 为材质属性）；只有真正反弹时返回 true
function applyHitResponse(b, restitution) {
  const nx = _hit.nx, ny = _hit.ny, nz = _hit.nz;
  const pen = _hit.pen + 0.003;
  b.x += nx * pen; b.y += ny * pen; b.z += nz * pen;
  if (b.y < b.r) b.y = b.r;
  const vn = b.vx * nx + b.vy * ny + b.vz * nz;
  if (vn < 0) {
    b.vx -= (1 + restitution) * vn * nx;
    b.vy -= (1 + restitution) * vn * ny;
    b.vz -= (1 + restitution) * vn * nz;
    return true;
  }
  return false;
}

function collideBallBox(b, minX, maxX, minY, maxY, minZ, maxZ, restitution) {
  if (!sphereBoxHit(b, minX, maxX, minY, maxY, minZ, maxZ)) return false;
  return applyHitResponse(b, restitution);
}

function collideBallCapsule(b, ax, ay, az, bx, by, bz, radius, restitution) {
  if (!sphereCapsuleHit(b, ax, ay, az, bx, by, bz, radius)) return false;
  return applyHitResponse(b, restitution);
}

// 出界判定：球逃出笼式球场/球门网外，或缩圈加时中落在激光护栏之外（球门口通道内飞向球门不算出界）
// 高飞但仍在场内的球（y > 围网顶）不算出界：上方没有顶网，只有水平方向真正飞出场地才重置。
function isBallOutOfBounds(b) {
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z)) return true;
  if (b.y < -0.5) return true;
  const HW = state.HALF_W, NH = state.HALF_H, GH = state.GOAL_HALF_H;
  if (Math.abs(b.x) > HW + GOAL_DEPTH + NET_THICKNESS + 0.5) return true;
  if (Math.abs(b.z) > NH + WALL_THICKNESS + 0.5) return true;
  if (state.suddenDeath && state.shrinkInset > 0.05) {
    const aw = Math.max(12, HW - state.shrinkInset);
    const ah = Math.max(8, NH - state.shrinkInset * 0.72);
    const LT = 0.35;
    const inGoalCorridor = Math.abs(b.z) <= GH && Math.abs(b.x) <= HW + GOAL_DEPTH + NET_THICKNESS + 0.5;
    if (!inGoalCorridor && (Math.abs(b.x) > aw + LT || Math.abs(b.z) > ah + LT)) return true;
  }
  return false;
}

// 出界球立即回中圈重新发球（清空线速度/角速度/高度，金球与主球同在中心附近时错开）
function resetOutOfBoundsBall(b) {
  b.x = 0;
  b.z = (b === extraBall && Math.hypot(ball.x, ball.z) < 3.0) ? (Math.random() < 0.5 ? -3.2 : 3.2) : 0;
  b.y = b.r; b.vy = 0; b.vx = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.idleTimer = 0;
  b.kills = 0; b.aliveTime = 0; b.powerFlash = 0; // 重新发球，动态进球分累计清零
  b.mesh.visible = true;
  b.meshGroup.position.set(b.x, b.y, b.z);
  if (b.shadow) { b.shadow.position.y = 0.03 - b.y; b.shadow.scale.setScalar(BALL_BASE_R * 1.12); }
  if (b.ring) b.ring.position.y = 0.08 - b.y;
  spawnParticles(b.x, 1.4, b.z, b === extraBall ? 0xfacc15 : 0x38bdf8, 8, 9);
  sfx.play('powerup');
  hooks.addFeed(b === extraBall ? '⚽ 金球出界，立即回中圈重新发球！' : '⚽ 足球出界，立即回中圈重新发球！');
}

export function stepSingleBall(b, dt, checkGoal) {
  const themeSpec = FIELD_THEMES[state.fieldTheme] || FIELD_THEMES.classic;
  // 球存活计时：只在活跃比赛步进时累加（进球回放/暂停阶段不计时）
  if (checkGoal) b.aliveTime = (b.aliveTime || 0) + dt;
  const targetR = (b === ball && state.giantBallTimer > 0) ? BALL_BASE_R * BALL_GIANT_SCALE : BALL_BASE_R;
  b.r += (targetR - b.r) * Math.min(1, dt * 8);
  b.meshGroup.scale.setScalar(b.r / BALL_BASE_R);

  // Magnus effect（三维）：a = k·(ω × v)，侧旋拉出弧线、上/下旋压球或托球
  if (Math.abs(b.wx) + Math.abs(b.wy) + Math.abs(b.wz) > 0.05) {
    const magAx = MAGNUS_COEFF * (b.wy * b.vz - b.wz * b.vy);
    const magAy = MAGNUS_COEFF * (b.wz * b.vx - b.wx * b.vz);
    const magAz = MAGNUS_COEFF * (b.wx * b.vy - b.wy * b.vx);
    b.vx += magAx * dt;
    b.vy += magAy * dt;
    b.vz += magAz * dt;
    const dec = Math.exp(-BALL_SPIN_DECAY * dt);
    b.wx *= dec; b.wy *= dec; b.wz *= dec;
  } else {
    b.wx = 0; b.wy = 0; b.wz = 0;
  }

  // --- 真 3D 垂直运动：重力 + 落地弹跳（b.y 为球心高度，静止时 = b.r） ---
  b.vy -= BALL_GRAVITY * dt;
  b.y += b.vy * dt;
  let grounded = false;
  if (b.y <= b.r) {
    b.y = b.r;
    if (b.vy < -BALL_BOUNCE_MIN_VY) {
      b.vy = -b.vy * BALL_GROUND_RESTITUTION;
      sfx.play('bounce');
      spawnParticles(b.x, 0.25, b.z, 0xffffff, 4, 5);
    } else {
      b.vy = 0;
    }
    grounded = true;
  }

  // Integrate position
  b.x += b.vx * dt;
  b.z += b.vz * dt;

  // Continuous exponential drag: 地面滚动用主题阻力（冰面超滑），空中只有很小的空气阻力
  const damp = Math.exp(-(grounded ? themeSpec.drag : BALL_AIR_DRAG) * dt);
  b.vx *= damp;
  b.vz *= damp;
  if (!grounded) b.vy *= damp; // 空中阻力同样作用于竖直速度
  if (grounded && Math.hypot(b.vx, b.vz) < 0.05) { b.vx = 0; b.vz = 0; }

  const wallRest = themeSpec.wallRest;
  const effH = state.suddenDeath ? Math.max(8, state.HALF_H - state.shrinkInset * 0.72) : state.HALF_H;
  const HW = state.HALF_W, GH = state.GOAL_HALF_H, WT = WALL_THICKNESS, CH = CAGE_HEIGHT, NH = state.HALF_H;
  let bounced = false;

  // ---- 球场是带实体围网/球门网的笼式球场：每个碰撞体都是真实几何体，球对它们做 3D 最近点碰撞 ----
  // 南北围挡（缩圈时会向内移动）
  if (collideBallBox(b, -HW - WT, HW + WT, 0, CH, -effH - WT, -effH, wallRest)) bounced = true;
  if (collideBallBox(b, -HW - WT, HW + WT, 0, CH, effH, effH + WT, wallRest)) bounced = true;

  // 缩圈加时赛的红色激光护栏：与 scene.js 画出的激光实体一一对应（高 1.4、厚 0.35），
  // 南北两条整段；东西两条在 |z| < GOAL_HALF_H 处留出球门口通道（真实开口），球可从通道出去打门。
  if (state.suddenDeath && state.shrinkInset > 0.05) {
    const aw = Math.max(12, HW - state.shrinkInset);
    const ah = Math.max(8, NH - state.shrinkInset * 0.72);
    const LT = 0.35, LH = 1.4;
    if (collideBallBox(b, -aw - LT, aw + LT, 0, LH, -ah - LT, -ah, LASER_RESTITUTION)) bounced = true;
    if (collideBallBox(b, -aw - LT, aw + LT, 0, LH, ah, ah + LT, LASER_RESTITUTION)) bounced = true;
    if (ah > GH + 0.01) {
      for (const sx of [-1, 1]) {
        const xMin = sx > 0 ? aw : -aw - LT;
        const xMax = sx > 0 ? aw + LT : -aw;
        if (collideBallBox(b, xMin, xMax, 0, LH, GH, ah, LASER_RESTITUTION)) bounced = true;
        if (collideBallBox(b, xMin, xMax, 0, LH, -ah, -GH, LASER_RESTITUTION)) bounced = true;
      }
    }
  }

  for (const sx of [-1, 1]) {
    // 东西围挡：球门开口以外的两段（从地面到围网顶）
    const xMin = sx > 0 ? HW : -HW - WT;
    const xMax = sx > 0 ? HW + WT : -HW;
    if (collideBallBox(b, xMin, xMax, 0, CH, -NH - WT, -GH, wallRest)) bounced = true;
    if (collideBallBox(b, xMin, xMax, 0, CH, GH, NH + WT, wallRest)) bounced = true;
    // 球门横梁上方的围网（横梁高度 → 围网顶）：高球飞向门线会被真实围网挡回
    if (collideBallBox(b, xMin, xMax, GOAL_HEIGHT, CH, -GH, GH, wallRest)) bounced = true;

    // 球门内的三面网 + 顶网（真实薄板几何，网面恢复系数很低）
    const netXMin = sx > 0 ? HW : -HW - GOAL_DEPTH - NET_THICKNESS;
    const netXMax = sx > 0 ? HW + GOAL_DEPTH + NET_THICKNESS : -HW;
    if (collideBallBox(b, sx > 0 ? HW + GOAL_DEPTH : -HW - GOAL_DEPTH - NET_THICKNESS,
                       sx > 0 ? HW + GOAL_DEPTH + NET_THICKNESS : -HW - GOAL_DEPTH,
                       0, GOAL_HEIGHT, -GH - NET_THICKNESS, GH + NET_THICKNESS, NET_RESTITUTION)) bounced = true; // 后网
    if (collideBallBox(b, netXMin, netXMax, 0, GOAL_HEIGHT, -GH - NET_THICKNESS, -GH, NET_RESTITUTION)) bounced = true; // 侧网 -z
    if (collideBallBox(b, netXMin, netXMax, 0, GOAL_HEIGHT, GH, GH + NET_THICKNESS, NET_RESTITUTION)) bounced = true; // 侧网 +z
    if (collideBallBox(b, netXMin, netXMax, GOAL_HEIGHT, GOAL_HEIGHT + NET_THICKNESS, -GH - NET_THICKNESS, GH + NET_THICKNESS, NET_RESTITUTION)) bounced = true; // 顶网

    // 门柱：从地面到横梁高度的竖直圆柱（胶囊）
    for (const sz of [-1, 1]) {
      if (collideBallCapsule(b, sx * HW, 0, sz * GH, sx * HW, GOAL_HEIGHT, sz * GH, POST_R, 0.85)) bounced = true;
    }
    // 横梁：沿 z 方向的水平圆柱（胶囊），横跨整个球门口
    if (collideBallCapsule(b, sx * HW, GOAL_HEIGHT, -GH, sx * HW, GOAL_HEIGHT, GH, POST_R, 0.85)) bounced = true;
  }

  // 弹珠台弹柱：真实高度 2.2 的竖直圆柱（胶囊），柱体材料恢复系数 BUMPER_RESTITUTION（>1）
  // 命中时直接按三维接触法线做恢复系数反射（无额外加速度/额外倍率等特殊处理）
  for (const bmp of state.bumpers) {
    if (sphereCapsuleHit(b, bmp.x, 0, bmp.z, bmp.x, BUMPER_HEIGHT, bmp.z, bmp.r)) {
      const bvn = b.vx * _hit.nx + b.vy * _hit.ny + b.vz * _hit.nz;
      applyHitResponse(b, BUMPER_RESTITUTION);
      if (bvn < 0) {
        const bspd2 = Math.hypot(b.vx, b.vz);
        if (bspd2 > BALL_MAX_SPEED) { b.vx *= BALL_MAX_SPEED / bspd2; b.vz *= BALL_MAX_SPEED / bspd2; }
        bmp.flash = 0.25;
        spawnParticles(bmp.x, 1.8, bmp.z, 0xe879f9, 8, 8);
        sfx.play('powerkick');
      }
    }
  }
  if (bounced) sfx.play('bounce');

  // Visual position (真 3D 高度) & rolling rotation + curveball ring tint
  const airH = Math.max(0, b.y - b.r); // 球底离地高度
  b.meshGroup.position.set(b.x, b.y, b.z);
  if (b.shadow) {
    // 接触阴影永远贴地，随高度缩小变淡（组内局部坐标 = 世界贴地 y - 球心 y）
    b.shadow.position.y = 0.03 - b.y;
    b.shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - airH * 0.055));
  }
  if (b.ring) b.ring.position.y = 0.08 - b.y;
  if (b.powerFlash > 0) b.powerFlash = Math.max(0, b.powerFlash - dt);
  const bSpd = Math.hypot(b.vx, b.vz);
  const spinMag = Math.hypot(b.wx, b.wy, b.wz);
  if (!grounded && spinMag > 0.05) {
    // 空中：按真实三维角速度自转（侧旋/上旋/下旋清晰可见）
    _spinAxis.set(b.wx / spinMag, b.wy / spinMag, b.wz / spinMag);
    b.mesh.rotateOnWorldAxis(_spinAxis, spinMag * dt);
  } else if (bSpd > 0.05) {
    _spinAxis.set(b.vz, 0, -b.vx).normalize();
    b.mesh.rotateOnWorldAxis(_spinAxis, (bSpd * dt) / b.r);
  }
  if (b.powerFlash > 0) {
    // 火焰爆射命中后的短暂火焰金圈（按 powerFlash 剩余时间渐隐，纯视觉）
    b.ring.material.color.setHex(0xff5a1f);
    b.ring.material.opacity = Math.min(0.95, 0.35 + b.powerFlash * 1.4);
  } else if (b === ball) {
    const curving = spinMag > 2.2;
    b.ring.material.color.setHex(curving ? 0x22d3ee : 0xf97316);
    b.ring.material.opacity = bSpd > 2.2 ? Math.min(0.88, (bSpd - 2.2) / 14) : 0;
  } else {
    b.ring.material.color.setHex(0xfacc15);
    b.ring.material.opacity = 0.65;
  }

  // Idle ball detection: flash after 4.0s away from center, respawn at center after 6.5s（须已落地）
  if (checkGoal && state.gameState === 'playing') {
    const restingOnGround = airH < 0.06 && Math.abs(b.vy) < 0.8;
    if (restingOnGround && bSpd < 0.35 && (Math.abs(b.x) > 3.5 || Math.abs(b.z) > 3.5)) {
      b.idleTimer = (b.idleTimer || 0) + dt;
      if (b.idleTimer >= 6.5) {
        b.x = 0;
        b.z = (b === extraBall && Math.hypot(ball.x, ball.z) < 3.0) ? (Math.random() < 0.5 ? -3.2 : 3.2) : 0;
        b.y = b.r; b.vy = 0;
        b.vx = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; b.idleTimer = 0;
        b.kills = 0; b.aliveTime = 0;
        b.mesh.visible = true;
        b.meshGroup.position.set(b.x, b.y, b.z);
        if (b.shadow) { b.shadow.position.y = 0.03 - b.y; b.shadow.scale.setScalar(BALL_BASE_R * 1.12); }
        if (b.ring) b.ring.position.y = 0.08 - b.y;
        spawnParticles(b.x, 1.4, b.z, b === extraBall ? 0xfacc15 : 0x38bdf8, 8, 9);
        sfx.play('powerup');
        hooks.addFeed(b === extraBall ? '⚽ 金球长时间静止，已回中圈重新发球！' : '⚽ 足球长时间静止，已回中圈重新发球！');
      } else if (b.idleTimer >= 4.0) {
        b.mesh.visible = Math.floor(b.idleTimer * 12) % 2 === 0;
        b.ring.material.color.setHex(0xfacc15);
        b.ring.material.opacity = 0.85;
      } else {
        b.mesh.visible = true;
      }
    } else {
      b.idleTimer = 0;
      b.mesh.visible = true;
    }
  }

  // 出界的球立即回到中心（不等待 6.5s 静止超时；先于进球判定，避免逃出球网外的球被误判进球）
  if (checkGoal && state.gameState === 'playing' && isBallOutOfBounds(b)) {
    resetOutOfBoundsBall(b);
    return;
  }
  // Goal detection: 球心越过门线、在门框宽度内且低于横梁
  if (checkGoal && Math.abs(b.z) < state.GOAL_HALF_H && b.y < GOAL_HEIGHT) {
    if (b.x < -state.HALF_W) {
      onGoalScored('red', b);
    } else if (b.x > state.HALF_W) {
      onGoalScored('blue', b);
    }
  }
}

export function stepBallPhysics(dt, checkGoal) {
  stepSingleBall(ball, dt, checkGoal);
  if (extraBall.active) {
    stepSingleBall(extraBall, dt, checkGoal);
  }
  // Elastic ball-vs-ball collision during Double Ball!（真 3D：用球心三维距离与三维法线）
  if (extraBall.active) {
    let dx = extraBall.x - ball.x;
    let dy = extraBall.y - ball.y;
    let dz = extraBall.z - ball.z;
    let dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const minDist = ball.r + extraBall.r;
    if (dist < minDist) {
      if (dist < 0.0001) { dx = 1; dy = 0; dz = 0; dist = 1; }
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const m1 = ball.r * ball.r;
      const m2 = extraBall.r * extraBall.r;
      const inv1 = 1 / m1;
      const inv2 = 1 / m2;
      const invSum = inv1 + inv2;
      const overlap = minDist - dist;
      ball.x -= nx * overlap * (inv1 / invSum);
      ball.y = Math.max(ball.r, ball.y - ny * overlap * (inv1 / invSum));
      ball.z -= nz * overlap * (inv1 / invSum);
      extraBall.x += nx * overlap * (inv2 / invSum);
      extraBall.y = Math.max(extraBall.r, extraBall.y + ny * overlap * (inv2 / invSum));
      extraBall.z += nz * overlap * (inv2 / invSum);

      const rvx = extraBall.vx - ball.vx;
      const rvy = extraBall.vy - ball.vy;
      const rvz = extraBall.vz - ball.vz;
      const vn = rvx * nx + rvy * ny + rvz * nz;
      if (vn < 0) {
        const j = -(1 + 0.92) * vn / invSum;
        ball.vx -= j * inv1 * nx;
        ball.vy -= j * inv1 * ny;
        ball.vz -= j * inv1 * nz;
        extraBall.vx += j * inv2 * nx;
        extraBall.vy += j * inv2 * ny;
        extraBall.vz += j * inv2 * nz;

        // ===== 接触点库仑摩擦（切削）：两球接触面切向相对滑动 → 切向冲量 + 各自三维自转 =====
        // 球1接触点速度 = v1 + ω1 × (n·r1) = v1 + r1(ω1×n)；球2接触点速度 = v2 + ω2 × (-n·r2) = v2 - r2(ω2×n)
        const c1x = ball.wy * nz - ball.wz * ny;
        const c1y = ball.wz * nx - ball.wx * nz;
        const c1z = ball.wx * ny - ball.wy * nx;
        const c2x = extraBall.wy * nz - extraBall.wz * ny;
        const c2y = extraBall.wz * nx - extraBall.wx * nz;
        const c2z = extraBall.wx * ny - extraBall.wy * nx;
        let fux = (extraBall.vx - extraBall.r * c2x) - (ball.vx + ball.r * c1x);
        let fuy = (extraBall.vy - extraBall.r * c2y) - (ball.vy + ball.r * c1y);
        let fuz = (extraBall.vz - extraBall.r * c2z) - (ball.vz + ball.r * c1z);
        const fun = fux * nx + fuy * ny + fuz * nz;
        fux -= fun * nx; fuy -= fun * ny; fuz -= fun * nz;
        const fut = Math.sqrt(fux * fux + fuy * fuy + fuz * fuz);
        if (fut > 1e-4) {
          const fjt = Math.min(fut / (3.5 * invSum), BALL_BALL_FRICTION * j);
          const fjtx = -fux / fut * fjt, fjty = -fuy / fut * fjt, fjtz = -fuz / fut * fjt;
          // 法向冲量方向：extraBall 受 +j·n；摩擦冲量 jt 作用在 extraBall，ball 受 -jt
          extraBall.vx += fjtx * inv2; extraBall.vy += fjty * inv2; extraBall.vz += fjtz * inv2;
          ball.vx -= fjtx * inv1; ball.vy -= fjty * inv1; ball.vz -= fjtz * inv1;
          // Δω = -(n × jt) / (0.4·m·r)（两球力臂相反、冲量相反 → 自转方向相同）
          const nxjx = ny * fjtz - nz * fjty;
          const nxjy = nz * fjtx - nx * fjtz;
          const nxjz = nx * fjty - ny * fjtx;
          const k1 = 1 / (0.4 * m1 * ball.r);
          const k2 = 1 / (0.4 * m2 * extraBall.r);
          ball.wx -= nxjx * k1; ball.wy -= nxjy * k1; ball.wz -= nxjz * k1;
          extraBall.wx -= nxjx * k2; extraBall.wy -= nxjy * k2; extraBall.wz -= nxjz * k2;
        }

        // Clamp speeds
        const s1 = Math.hypot(ball.vx, ball.vz);
        if (s1 > BALL_MAX_SPEED) { ball.vx = (ball.vx / s1) * BALL_MAX_SPEED; ball.vz = (ball.vz / s1) * BALL_MAX_SPEED; }
        const s2 = Math.hypot(extraBall.vx, extraBall.vz);
        if (s2 > BALL_MAX_SPEED) { extraBall.vx = (extraBall.vx / s2) * BALL_MAX_SPEED; extraBall.vz = (extraBall.vz / s2) * BALL_MAX_SPEED; }
        for (const bb of [ball, extraBall]) {
          const wMag = Math.hypot(bb.wx, bb.wy, bb.wz);
          if (wMag > BALL_SPIN_MAX) { const kw = BALL_SPIN_MAX / wMag; bb.wx *= kw; bb.wy *= kw; bb.wz *= kw; }
        }
        ball.idleTimer = 0;
        extraBall.idleTimer = 0;
        sfx.play('bounce');
        spawnParticles((ball.x + extraBall.x) * 0.5, (ball.y + extraBall.y) * 0.5, (ball.z + extraBall.z) * 0.5, 0xfef08a, 5, 8);
      }
      ball.meshGroup.position.set(ball.x, ball.y, ball.z);
      extraBall.meshGroup.position.set(extraBall.x, extraBall.y, extraBall.z);
    }
  }
}
// ==================== COLLISIONS ====================
export function resolveCollisions(dt) {
  const activeBalls = extraBall.active ? [ball, extraBall] : [ball];

  // 球 vs 断尾身体块：路障不对球产生任何物理效果（不反弹、不推出、不改变球的位置/速度/自转），
  // 球接触即单纯把路障破坏移除；路障本身仍不随时间消失。
  for (const b of activeBalls) {
    for (let i = state.severedBlocks.length - 1; i >= 0; i--) {
      const blk = state.severedBlocks[i];
      const ry = (typeof blk.ry === 'number') ? blk.ry : (blk.mesh ? blk.mesh.rotation.y : 0);
      const c = Math.cos(ry), s = Math.sin(ry);
      const wx = b.x - blk.x, wz = b.z - blk.z;
      const lx = c * wx - s * wz;
      const lz = s * wx + c * wz;
      const ly = b.y - 0.50;
      const qx = Math.max(-0.56, Math.min(0.56, lx));
      const qy = Math.max(-0.46, Math.min(0.46, ly));
      const qz = Math.max(-0.56, Math.min(0.56, lz));
      const bdx = lx - qx, bdy = ly - qy, bdz = lz - qz;
      const d2 = bdx * bdx + bdy * bdy + bdz * bdz;
      if (d2 < b.r * b.r) {
        // 只销毁路障：不调用任何碰撞响应，球保持原位置、速度与三维自转
        if (blk.mesh) disposeBlockMesh(blk.mesh);
        state.severedBlocks.splice(i, 1);
        sfx.play('bounce');
        spawnParticles(blk.x, 0.6, blk.z, 0xfacc15, 7, 7);
      }
    }
  }

  for (const s of state.snakes) {
    if (!s.alive) continue;

    // 1. PURE PHYSICS Snake HEAD kicks active ball(s) — 真 3D 球-球碰撞（三维球心距离/法线，含竖直分量）+ Magnus spin
    for (const b of activeBalls) {
      const bMass = (b === ball && state.giantBallTimer > 0) ? 2.4 : 1.0;
      const dxB = b.x - s.x;
      const dyB = b.y - SNAKE_HEAD_CENTER_Y;
      const dzB = b.z - s.z;
      const distB = Math.sqrt(dxB * dxB + dyB * dyB + dzB * dzB);
      const minHeadBall = SNAKE_HEAD_R + b.r;

      if (distB < minHeadBall && distB > 1e-5) {
        const nx = dxB / distB;
        const ny = dyB / distB;
        const nz = dzB / distB;
        b.x = s.x + nx * (minHeadBall + 0.02);
        b.y = Math.max(b.r, SNAKE_HEAD_CENTER_Y + ny * (minHeadBall + 0.02));
        b.z = s.z + nz * (minHeadBall + 0.02);

        const snakeMass = 0.75 + Math.pow(s.bodyLength, 0.85) * 0.28;
        const hasPowerShot = s.buffs.power > 0;
        const e = hasPowerShot ? POWER_SHOT_RESTITUTION : 1.15;

        const rvx = b.vx - s.vx;
        const rvy = b.vy;
        const rvz = b.vz - s.vz;
        const vn = rvx * nx + rvy * ny + rvz * nz;

        if (vn < 0) {
          const invB = 1 / bMass, invS = 1 / snakeMass;
          const j = -(1 + e) * vn / (invB + invS);
          b.vx += j * invB * nx;
          b.vy += j * invB * ny;
          b.vz += j * invB * nz;

          // ===== 接触点库仑摩擦（切削）：蛇头速度带切向分量 → 摩擦冲量让球侧切 + 三维自转 =====
          // 球接触点速度 = v + ω × (-r·n) = v - r(ω×n)；蛇头接触点速度 = (s.vx, 0, s.vz)
          const crx = b.wy * nz - b.wz * ny;
          const cry = b.wz * nx - b.wx * nz;
          const crz = b.wx * ny - b.wy * nx;
          let fux = b.vx - b.r * crx - s.vx;
          let fuy = b.vy - b.r * cry;
          let fuz = b.vz - b.r * crz - s.vz;
          const fun = fux * nx + fuy * ny + fuz * nz; // ω×n ⟂ n → 法向就是 (v_ball - v_snake)·n
          fux -= fun * nx; fuy -= fun * ny; fuz -= fun * nz;
          const fut = Math.sqrt(fux * fux + fuy * fuy + fuz * fuz);
          if (fut > 1e-4) {
            const denom = 3.5 * invB + invS; // 球平动(1/m) + 球自转(2.5/m) + 蛇头平动(1/M，不旋转)
            const fjt = Math.min(fut / denom, BALL_SNAKE_FRICTION * j);
            const fjtx = -fux / fut * fjt, fjty = -fuy / fut * fjt, fjtz = -fuz / fut * fjt;
            b.vx += fjtx * invB; b.vy += fjty * invB; b.vz += fjtz * invB;
            // Δω = (-n × jt) / (0.4·m·r)
            const kSpin = 1 / (0.4 * bMass * b.r);
            b.wx -= (ny * fjtz - nz * fjty) * kSpin;
            b.wy -= (nz * fjtx - nx * fjtz) * kSpin;
            b.wz -= (nx * fjty - ny * fjtx) * kSpin;
            const wMag = Math.hypot(b.wx, b.wy, b.wz);
            if (wMag > BALL_SPIN_MAX) { const kw = BALL_SPIN_MAX / wMag; b.wx *= kw; b.wy *= kw; b.wz *= kw; }
          }
        }

        b.lastKicker = s;
        s.kickImmunity = 0.24;

        let postSpeed = Math.hypot(b.vx, b.vz);
        if (postSpeed > BALL_MAX_SPEED) {
          const k = BALL_MAX_SPEED / postSpeed;
          b.vx *= k;
          b.vz *= k;
          postSpeed = BALL_MAX_SPEED;
        }
        if (hasPowerShot) {
          // 火焰爆射命中：更强的爆发反馈（火焰金圈、橙色爆粒、震屏与更重的音效），让爆射效果一眼可见
          b.powerFlash = 0.45;
          sfx.play('powerkick');
          state.screenShake = Math.max(state.screenShake, 0.55);
          spawnParticles(b.x, b.y + 0.2, b.z, 0xff5a1f, 8, 13);
          spawnParticles(b.x, b.y + 0.2, b.z, 0xffe066, 8, 11);
          spawnParticles(b.x, b.y, b.z, Math.hypot(b.wx, b.wy, b.wz) > 3.5 ? 0x22d3ee : 0xff9a3c, 8, 10);
        } else if (postSpeed > 18) {
          sfx.play('powerkick');
          state.screenShake = Math.max(state.screenShake, 0.22);
          spawnParticles(b.x, b.y, b.z, Math.hypot(b.wx, b.wy, b.wz) > 3.5 ? 0x22d3ee : 0xf97316, 8, 9);
        } else {
          sfx.play('kick');
          spawnParticles(b.x, b.y, b.z, 0xffffff, 5, 5);
        }
      }
    }

    // 1b. Eating severed-tail obstacle = like poop: obstacle disappears, snake dies (shield can absorb via die())
    //     （蛇头球体 vs 带绕 Y 旋转的路障 OBB 的真实 3D 最近点判定）
    if (s.invulnTimer <= 0) {
      for (let i = state.severedBlocks.length - 1; i >= 0; i--) {
        const blk = state.severedBlocks[i];
        if (blk.ownerId === s.id && blk.safeTimer > 0) continue;
        const ry = (typeof blk.ry === 'number') ? blk.ry : (blk.mesh ? blk.mesh.rotation.y : 0);
        const c = Math.cos(ry), sn = Math.sin(ry);
        const wx = s.x - blk.x, wz = s.z - blk.z;
        const lx = c * wx - sn * wz;
        const lz = sn * wx + c * wz;
        const ly = SNAKE_HEAD_CENTER_Y - 0.50;
        const qx = Math.max(-0.56, Math.min(0.56, lx));
        const qy = Math.max(-0.46, Math.min(0.46, ly));
        const qz = Math.max(-0.56, Math.min(0.56, lz));
        const ddx = lx - qx, ddy = ly - qy, ddz = lz - qz;
        if (ddx * ddx + ddy * ddy + ddz * ddz < SNAKE_HEAD_R * SNAKE_HEAD_R) {
          const bcol = blk.mesh && blk.mesh.material && blk.mesh.material.color ? blk.mesh.material.color.getHex() : 0xfacc15;
          if (blk.mesh) disposeBlockMesh(blk.mesh);
          state.severedBlocks.splice(i, 1);
          spawnParticles(blk.x, 0.6, blk.z, bcol, 7, 7);
          s.die(`🧱💀 ${s.name} 吃掉了断尾路障!`);
          break;
        }
      }
    }
    if (!s.alive) continue;

    // 2. TWIST: Ball crushing continuous snake BODY kills the snake!（真 3D：球心到蛇身管（沿折线、高 HEAD_Y、半径 bodyR 的胶囊）的距离）
    // 主球与双球金球都参与判定，谁碾死就记谁的 lastKicker
    if (s.invulnTimer <= 0) {
      let crushedBy = null;
      for (const cb of activeBalls) {
        // 真 3D 速度阈值：球高速垂直砸落（vx/vz 很小但 vy 很大）同样会碾压蛇身
        const cbSpeed = Math.hypot(cb.vx, cb.vy, cb.vz);
        if (cbSpeed <= 2.4) continue;
        const bodyHitR = cb.r + SNAKE_BODY_R * 0.80;
        const bodyDy = cb.y - SNAKE_HEAD_CENTER_Y;
        const hitRSq = bodyHitR * bodyHitR - bodyDy * bodyDy;
        if (hitRSq <= 0) continue;
        // Skip neck segment right behind head during brief kickImmunity
        const skipDist = s.kickImmunity > 0 ? 2.2 : 0.85;
        let acc = 0;
        for (let i = 0; i < s.points.length - 1; i++) {
          const a = s.points[i];
          const b = s.points[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (acc + segLen <= skipDist) {
            acc += segLen;
            continue;
          }
          let ax = a.x, az = a.z;
          if (acc < skipDist && segLen > 1e-5) {
            const t = (skipDist - acc) / segLen;
            ax = a.x + (b.x - a.x) * t;
            az = a.z + (b.z - a.z) * t;
          }
          if (distToSegmentSq(cb.x, cb.z, ax, az, b.x, b.z) < hitRSq) {
            crushedBy = cb;
            break;
          }
          acc += segLen;
        }
        if (crushedBy) break;
      }

      if (crushedBy) {
        const kickerStr = crushedBy.lastKicker && crushedBy.lastKicker !== s
          ? `${crushedBy.lastKicker.name} 踢球碾死了 ${s.name}!`
          : `${s.name} 被${crushedBy === extraBall ? '金球' : '足球'}碾死!`;
        s.die(`⚽💀 ${kickerStr}`, 'crushes');
        // 只有真正死亡（未被护盾抵消）才计入这粒球的击杀数，用于动态进球分
        if (!s.alive) crushedBy.kills = (crushedBy.kills || 0) + 1;
      }
    }
    if (!s.alive) continue;

    // 3. Eating Food (+score, +length) + Magnet pull
    for (let i = state.foods.length - 1; i >= 0; i--) {
      const f = state.foods[i];
      const dx = s.x - f.x;
      const dz = s.z - f.z;
      const dist = Math.hypot(dx, dz);

      if (s.buffs.magnet > 0 && dist < 10.5 && dist > 0.1) {
        f.x += (dx / dist) * 14 * dt;
        f.z += (dz / dist) * 14 * dt;
      }

      if (dist < SNAKE_HEAD_R + f.r) {
        disposeFoodMesh(f.mesh);
        state.foods.splice(i, 1);
        s.grow(f.value === 2 ? 2.8 : 1.6);
        addScore(s.team, f.value);
        sfx.play('eat');
        spawnParticles(f.x, 0.7, f.z, 0x4ade80, 6, 5);
      }
    }

    // 4. Picking up Power-ups
    for (let i = state.powerups.length - 1; i >= 0; i--) {
      const pu = state.powerups[i];
      if (Math.hypot(s.x - pu.x, s.z - pu.z) < SNAKE_HEAD_R + pu.r) {
        disposePowerupMesh(pu.mesh);
        state.powerups.splice(i, 1);
        applyPowerup(s, pu.spec);
      }
    }

    // 5. Eating Poop = INSTANT DEATH
    if (s.invulnTimer <= 0) {
      for (let i = state.poops.length - 1; i >= 0; i--) {
        const p = state.poops[i];
        if (p.ownerId === s.id && p.age < 0.45) continue;
        if (Math.hypot(s.x - p.x, s.z - p.z) < SNAKE_HEAD_R + p.r * 0.78) {
          disposePoopMesh(p.mesh);
          state.poops.splice(i, 1);
          s.die(`💩💀 ${s.name} 吃屎暴毙!`, 'poops');
          break;
        }
      }
    }
    if (!s.alive) continue;

    // 6. Hitting ANOTHER snake's body = INSTANT DEATH
    //    自咬（撞到自己蛇身）：玩家控制的蛇已在 entities.js Snake.update 里像撞边一样被挡停（不死）；
    //    AI 蛇不享受该保护，仍按原规则自咬当场死亡。
    if (s.invulnTimer <= 0) {
      const hitBodyR = SNAKE_HEAD_R + SNAKE_BODY_R * 0.72;
      const hitBodyRSq = hitBodyR * hitBodyR;
      let dead = false;

      // Check other snakes
      for (const other of state.snakes) {
        if (other === s || !other.alive) continue;
        // 闪烁中的蛇（无敌 / 刚复活 / 断尾穿障 / 护盾触发）不能杀死其他蛇：它的蛇身不参与致命碰撞判定。
        if (other.invulnTimer > 0 || other.severGhostTimer > 0) continue;
        for (let i = 0; i < other.points.length - 1; i++) {
          const a = other.points[i];
          const b = other.points[i + 1];
          if (distToSegmentSq(s.x, s.z, a.x, a.z, b.x, b.z) < hitBodyRSq) {
            s.die(`🐍💀 ${s.name} 撞上 ${other.name} 的蛇身!`, null);
            dead = true;
            break;
          }
        }
        if (dead) break;
      }

      // Check self-collision for AI snakes only（玩家蛇：自咬被挡停、不判死；别的蛇照常死亡）
      if (!dead && s.controller === 'ai' && s.bodyLength > 3.2) {
        const selfHitR = SNAKE_HEAD_R * 0.72 + SNAKE_BODY_R * 0.68;
        const selfHitRSq = selfHitR * selfHitR;
        const skipNeck = 2.25;
        let acc = 0;
        for (let i = 0; i < s.points.length - 1; i++) {
          const a = s.points[i];
          const b = s.points[i + 1];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (acc + segLen <= skipNeck) {
            acc += segLen;
            continue;
          }
          let ax = a.x, az = a.z;
          if (acc < skipNeck && segLen > 1e-5) {
            const t = (skipNeck - acc) / segLen;
            ax = a.x + (b.x - a.x) * t;
            az = a.z + (b.z - a.z) * t;
          }
          if (distToSegmentSq(s.x, s.z, ax, az, b.x, b.z) < selfHitRSq) {
            s.die(`🐍💀 ${s.name} 咬到自己身亡!`, null);
            break;
          }
          acc += segLen;
        }
      }
    }
  }
}

export function applyPowerup(snake, spec) {
  sfx.play('powerup');
  spawnParticles(snake.x, 1.2, snake.z, spec.color, 14, 9);
  hooks.addFeed(`${spec.label} · ${snake.name} 获得!`);

  if (spec.id === 'power' || spec.id === 'shield' || spec.id === 'magnet') {
    snake.buffs[spec.id] = spec.duration;
  } else if (spec.id === 'freeze') {
    const enemyTeam = snake.team === 'blue' ? 'red' : 'blue';
    state.freezeTeamTimer[enemyTeam] = spec.duration;
  } else if (spec.id === 'giant') {
    state.giantBallTimer = spec.duration;
  }
}

// ==================== SCORING & FLOW ====================
// 进球动态得分：基础分随比赛时间从 1 分升至 5 分（goalBasePointsAt(state.timeLeft)）
// + 本球本次存活期间碾死的蛇数×GOAL_KILL_BONUS + 本球本次存活时间每满 GOAL_ALIVE_SECONDS_PER_POINT 秒 +1
// 巨型足球生效期间进球，整球总得分 ×GOAL_GIANT_MULTIPLIER（2倍，难进但高回报）。
// （双球各自独立统计，重新发球清零）。
export function calcGoalPoints(b = ball) {
  const kills = Math.max(0, Math.floor(b.kills || 0));
  const alive = Math.max(0, b.aliveTime || 0);
  const base = goalBasePointsAt(state.timeLeft);
  const killPts = kills * GOAL_KILL_BONUS;
  const timePts = Math.floor(alive / GOAL_ALIVE_SECONDS_PER_POINT);
  const subtotal = base + killPts + timePts;
  const giant = b === ball && state.giantBallTimer > 0;
  const multiplier = giant ? GOAL_GIANT_MULTIPLIER : 1;
  return {
    total: subtotal * multiplier,
    subtotal,
    base,
    kills,
    killPts,
    alive,
    timePts,
    giant,
    multiplier
  };
}

export function addScore(team, pts) {
  if (team === 'blue') state.scoreBlue += pts;
  else state.scoreRed += pts;
  document.getElementById('score-blue').textContent = state.scoreBlue;
  document.getElementById('score-red').textContent = state.scoreRed;
}

export function showGoalBanner(scoringTeam, goalInfo) {
  sfx.play('goal');
  state.screenShake = 0.65;
  const isBlue = scoringTeam === 'blue';
  const baseNow = goalBasePointsAt(state.timeLeft);
  const fallbackGiant = state.giantBallTimer > 0;
  const fallbackMult = fallbackGiant ? GOAL_GIANT_MULTIPLIER : 1;
  const g = goalInfo || { total: baseNow * fallbackMult, subtotal: baseNow, base: baseNow, kills: 0, killPts: 0, alive: 0, timePts: 0, giant: fallbackGiant, multiplier: fallbackMult };
  spawnParticles(ball.x, 2, ball.z, isBlue ? 0x38bdf8 : 0xf43f5e, 32, 16);
  spawnParticles(ball.x, 2.5, ball.z, 0xfacc15, 22, 14);

  const banner = document.getElementById('center-banner');
  const title = document.getElementById('banner-title');
  const sub = document.getElementById('banner-sub');
  const card = document.getElementById('center-banner-card');

  title.textContent = 'GOAL! ⚽🔥';
  title.className = `text-3xl sm:text-5xl font-black tracking-tight ${isBlue ? 'text-sky-300' : 'text-rose-300'}`;
  sub.textContent = `${isBlue ? '蓝队' : '红队'} 破门得分 +${g.total}!（基础+${g.base} · 击杀${g.kills} +${g.killPts} · 存活${Math.floor(g.alive)}秒 +${g.timePts}${g.giant ? ` · 巨型球×${g.multiplier}` : ''}）`;
  card.style.borderColor = isBlue ? 'rgba(56,189,248,0.75)' : 'rgba(244,63,94,0.75)';
  banner.classList.remove('hidden');
  state.gameState = 'goal_pause';
}

export function sendLocalEmote(emoji) {
  if (state.controlMode === 'online' && net.role === 'guest') {
    sendToHost({ t: 'emote', emoji });
    const meSnake = state.snakes.find(s => s.controller === net.myId);
    if (meSnake) triggerEmote(meSnake.id, emoji, false);
    return;
  }
  const myCtrl = (state.controlMode === 'online' && net.role === 'host') ? 'host' : 'p1';
  const meSnake = state.snakes.find(s => s.controller === myCtrl);
  if (meSnake) triggerEmote(meSnake.id, emoji, true);
}

export function triggerEmote(snakeId, emoji, broadcast = false) {
  const layer = document.getElementById('emote-layer');
  if (!layer) return;
  if (broadcast && state.controlMode === 'online' && net.role === 'host' && net.connected) {
    broadcastToGuests({ t: 'emote', id: snakeId, emoji });
  }
  const el = document.createElement('div');
  el.className = 'fixed text-3xl sm:text-4xl select-none -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_3px_10px_rgba(0,0,0,0.65)]';
  el.textContent = emoji;
  layer.appendChild(el);
  state.activeEmotes.push({ snakeId, el, age: 0, maxAge: 1.55 });
}

export function updateEmotes(dt) {
  const proj = new THREE.Vector3();
  for (let i = state.activeEmotes.length - 1; i >= 0; i--) {
    const em = state.activeEmotes[i];
    em.age += dt;
    if (em.age >= em.maxAge) {
      em.el.remove();
      state.activeEmotes.splice(i, 1);
      continue;
    }
    const s = state.snakes.find(x => x.id === em.snakeId);
    if (!s || !s.alive) {
      em.el.style.opacity = '0';
      continue;
    }
    const lift = 3.2 + em.age * 1.4;
    proj.set(s.x, lift, s.z).project(camera);
    if (proj.z > 1) {
      em.el.style.opacity = '0';
      continue;
    }
    const px = (proj.x * 0.5 + 0.5) * window.innerWidth;
    const py = (-proj.y * 0.5 + 0.5) * window.innerHeight;
    const scale = em.age < 0.16 ? (0.5 + (em.age / 0.16) * 0.65) : 1.05;
    const alpha = em.age > em.maxAge - 0.35 ? Math.max(0, (em.maxAge - em.age) / 0.35) : 1;
    em.el.style.left = `${px}px`;
    em.el.style.top = `${py}px`;
    em.el.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(2)})`;
    em.el.style.opacity = alpha.toFixed(2);
  }
}

export function activateDoubleBall(feedMsg) {
  if (extraBall.active) return;
  extraBall.active = true;
  extraBall.x = 0;
  extraBall.z = (Math.random() - 0.5) * (state.HALF_H * 0.6);
  extraBall.vx = (Math.random() < 0.5 ? -1 : 1) * 8;
  extraBall.vz = (Math.random() - 0.5) * 6;
  extraBall.wx = 0; extraBall.wy = 0; extraBall.wz = 0;
  extraBall.idleTimer = 0;
  extraBall.r = BALL_BASE_R;
  extraBall.y = BALL_BASE_R;
  extraBall.vy = 0;
  extraBall.kills = 0;
  extraBall.aliveTime = 0;
  extraBall.powerFlash = 0;
  extraBallMesh.visible = true;
  extraBallGroup.visible = true;
  extraBallGroup.position.set(extraBall.x, extraBall.y, extraBall.z);
  hooks.addFeed(feedMsg || '🎉 ⚽⚽ 双球时刻开启！两颗球都能进球，直到进球才消失！');
}

export function triggerChaosEvent() {
  const pool = extraBall.active ? ['giant_goal', 'golden_rain'] : ['double_ball', 'giant_goal', 'golden_rain'];
  const pick = pool[Math.floor(Math.random() * pool.length)];
  sfx.play('powerup');
  if (pick === 'double_ball') {
    activateDoubleBall('🎉 中场狂欢：⚽⚽ 双球时刻！持续至下次进球！');
  } else if (pick === 'giant_goal') {
    state.giantGoalTimer = 10.0;
    state.GOAL_HALF_H = Math.min(state.HALF_H - 2.4, state.baseGoalHalfH * 1.48);
    buildStadium();
    hooks.addFeed('🎉 中场狂欢：🥅 巨型球门（10秒）！快趁机狂轰滥炸！');
  } else {
    for (let i = 0; i < 6; i++) {
      spawnFood(undefined, undefined, true);
    }
    hooks.addFeed('🎉 中场狂欢：🌟 黄金食物雨！全场空投 6 颗双倍金豆！');
  }
}

const replayPowerupPool = [];
let replayPrevPowerups = [];
let replayPrevBallPos = null;
let replayPrevExtraPos = null;

// ---- 回放复刻池：能量道具 / 食物 / 大便 / 断尾路障（回放期间隐藏实时物体，按帧复刻显示，保证场上道具也参与回放） ----
export function ensureReplayPowerupMesh(idx) {
  while (replayPowerupPool.length <= idx) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.85, 0),
      new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.55 })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.18, 0.08, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 })
    );
    ring.rotation.x = Math.PI / 2;
    const shadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    shadow.scale.setScalar(1.05);
    shadow.position.y = -1.07;
    g.add(core, ring, shadow);
    g.visible = false;
    scene.add(g);
    replayPowerupPool.push({ group: g, core, ring, shadow });
  }
  return replayPowerupPool[idx];
}

const replayFoodPool = [];
function ensureReplayFoodMesh(idx) {
  while (replayFoodPool.length <= idx) {
    // 与实时食物完全同一几何体（scene.js 的 foodGeo = OctahedronGeometry(0.62, 1)）
    const mesh = new THREE.Mesh(
      foodGeo,
      new THREE.MeshLambertMaterial({ color: 0x4ade80, emissive: 0x4ade80, emissiveIntensity: 0.35 })
    );
    mesh.visible = false;
    scene.add(mesh);
    replayFoodPool.push(mesh);
  }
  return replayFoodPool[idx];
}

const replayPoopPool = [];
function ensureReplayPoopMesh(idx) {
  while (replayPoopPool.length <= idx) {
    const mesh = createPoopMesh();
    mesh.visible = false;
    scene.add(mesh);
    replayPoopPool.push(mesh);
  }
  return replayPoopPool[idx];
}

const replayBlockPool = [];
function ensureReplayBlockMesh(idx) {
  while (replayBlockPool.length <= idx) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.92, 1.12),
      new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25 })
    );
    mesh.position.y = 0.50;
    mesh.visible = false;
    scene.add(mesh);
    replayBlockPool.push(mesh);
  }
  return replayBlockPool[idx];
}

// 回放期间隐藏/恢复实时场上物体（能量道具、食物、大便、断尾路障）
function setLiveFieldItemsVisible(v) {
  for (const pu of state.powerups) pu.mesh.visible = v;
  for (const f of state.foods) f.mesh.visible = v;
  for (const p of state.poops) p.mesh.visible = v;
  for (const blk of state.severedBlocks) blk.mesh.visible = v;
}

export function hideReplayPowerups() {
  for (const rp of replayPowerupPool) rp.group.visible = false;
  for (const m of replayFoodPool) m.visible = false;
  for (const m of replayPoopPool) m.visible = false;
  for (const m of replayBlockPool) m.visible = false;
  replayPrevPowerups = [];
  replayPrevBallPos = null;
  replayPrevExtraPos = null;
  setLiveFieldItemsVisible(true);
}

export function recordReplayFrame() {
  state.replayBuffer.push({
    // [x, z, r, y, vy, wx, wy, wz]：记录球的三维位置、竖直速度与真实三维自转角速度
    b: [ball.x, ball.z, ball.r, ball.y, ball.vy, ball.wx, ball.wy, ball.wz],
    eb: extraBall.active ? [extraBall.x, extraBall.z, extraBall.r, extraBall.y, extraBall.vy, extraBall.wx, extraBall.wy, extraBall.wz] : null,
    pus: state.powerups.map(p => [p.x, p.z, p.spec.color]),
    foods: state.foods.map(f => [f.x, f.z, f.value]),
    poops: state.poops.map(p => [p.x, p.z]),
    blocks: state.severedBlocks.map(blk => [blk.x, blk.z, blk.ownerId, (typeof blk.ry === 'number') ? blk.ry : (blk.mesh ? blk.mesh.rotation.y : 0)]),
    snakes: state.snakes.map(s => ({
      id: s.id, a: s.alive, x: s.x, z: s.z, d: s.dir, hd: s.headingIdx,
      pts: s.points.map(p => ({ x: p.x, z: p.z }))
    }))
  });
  if (state.replayBuffer.length > 150) state.replayBuffer.shift();
}

// 回放球体姿态：空中按记录的三维角速度自转（与实时一致）；贴地滚动按相邻帧水平位移无滑动滚动
const REPLAY_DT = (1 / 60) * 0.4;
function rollReplayBall(mesh, r, prev, x, y, z, wx, wy, wz) {
  const spinMag = Math.hypot(wx || 0, wy || 0, wz || 0);
  const airborne = y > r + 0.015;
  if (airborne && spinMag > 0.05) {
    _replayAxis.set(wx / spinMag, wy / spinMag, wz / spinMag);
    mesh.rotateOnWorldAxis(_replayAxis, spinMag * REPLAY_DT);
  } else if (prev) {
    const dx = x - prev.x, dz = z - prev.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4 && d < 6 && r > 1e-3) {
      _replayAxis.set(dz / d, 0, -dx / d);
      mesh.rotateOnWorldAxis(_replayAxis, d / r);
    }
  }
  return { x, y, z };
}

// 回放中摆放球：含真实飞行高度与贴地阴影
function placeReplayBall(b, group, mesh, shadow, ring, x, y, z, r) {
  b.x = x; b.z = z; b.y = y; b.r = r;
  mesh.visible = true;
  group.visible = true;
  group.position.set(x, y, z);
  group.scale.setScalar(r / BALL_BASE_R);
  const airH = Math.max(0, y - r);
  if (shadow) {
    shadow.position.y = 0.03 - y;
    shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - airH * 0.055));
  }
  if (ring) ring.position.y = 0.08 - y;
}

export function applyReplayFrame(frame) {
  if (!frame) return;
  const rb = frame.b;
  const bx = rb[0], bz = rb[1], br = rb[2];
  const by = rb.length > 3 ? rb[3] : br;
  ball.vy = rb.length > 4 ? rb[4] : 0;
  ball.wx = rb.length > 5 ? rb[5] : 0;
  ball.wy = rb.length > 6 ? rb[6] : 0;
  ball.wz = rb.length > 7 ? rb[7] : 0;
  placeReplayBall(ball, ballGroup, ballMesh, ball.shadow, ball.ring, bx, by, bz, br);
  replayPrevBallPos = rollReplayBall(ballMesh, br, replayPrevBallPos, bx, by, bz, ball.wx, ball.wy, ball.wz);

  if (frame.eb) {
    const eb = frame.eb;
    const ex = eb[0], ez = eb[1], er = eb[2];
    const ey = eb.length > 3 ? eb[3] : er;
    extraBall.vy = eb.length > 4 ? eb[4] : 0;
    extraBall.wx = eb.length > 5 ? eb[5] : 0;
    extraBall.wy = eb.length > 6 ? eb[6] : 0;
    extraBall.wz = eb.length > 7 ? eb[7] : 0;
    placeReplayBall(extraBall, extraBallGroup, extraBallMesh, extraBall.shadow, extraBall.ring, ex, ey, ez, er);
    replayPrevExtraPos = rollReplayBall(extraBallMesh, er, replayPrevExtraPos, ex, ey, ez, extraBall.wx, extraBall.wy, extraBall.wz);
  } else {
    extraBallGroup.visible = false;
    replayPrevExtraPos = null;
  }

  // 能量道具回放
  const framePus = frame.pus || [];
  for (const prev of replayPrevPowerups) {
    const stillThere = framePus.some(p => Math.abs(p[0] - prev[0]) < 0.25 && Math.abs(p[1] - prev[1]) < 0.25);
    if (!stillThere) {
      spawnParticles(prev[0], 1.2, prev[1], prev[2], 6, 8);
      sfx.play('powerup');
    }
  }
  replayPrevPowerups = framePus;
  for (let i = 0; i < framePus.length; i++) {
    const [px, pz, col] = framePus[i];
    const rp = ensureReplayPowerupMesh(i);
    rp.group.visible = true;
    const py = 1.15 + Math.sin(state.replayCursor * 0.08 + i) * 0.22;
    rp.group.position.set(px, py, pz);
    rp.core.material.color.setHex(col);
    rp.core.material.emissive.setHex(col);
    rp.ring.material.color.setHex(col);
    rp.core.rotation.y += 0.06;
    rp.core.rotation.x += 0.03;
    rp.shadow.position.y = 0.03 - py;
    rp.shadow.scale.setScalar(1.18 - (py - 0.9) * 0.35);
  }
  for (let i = framePus.length; i < replayPowerupPool.length; i++) {
    replayPowerupPool[i].group.visible = false;
  }

  // 食物回放（含被吃掉的消失时机：帧里没有了就不显示）
  const frameFoods = frame.foods || [];
  for (let i = 0; i < frameFoods.length; i++) {
    const [fx, fz, fval] = frameFoods[i];
    const m = ensureReplayFoodMesh(i);
    m.visible = true;
    m.position.set(fx, 0.7 + Math.sin(state.replayCursor * 0.1 + i) * 0.08, fz);
    const fc = fval === 2 ? 0xfacc15 : 0x4ade80;
    m.material.color.setHex(fc);
    m.material.emissive.setHex(fc);
    m.material.emissiveIntensity = fval === 2 ? 0.55 : 0.35;
    m.rotation.y += 0.06;
  }
  for (let i = frameFoods.length; i < replayFoodPool.length; i++) replayFoodPool[i].visible = false;

  // 大便回放
  const framePoops = frame.poops || [];
  for (let i = 0; i < framePoops.length; i++) {
    const m = ensureReplayPoopMesh(i);
    m.visible = true;
    m.position.set(framePoops[i][0], 0, framePoops[i][1]);
  }
  for (let i = framePoops.length; i < replayPoopPool.length; i++) replayPoopPool[i].visible = false;

  // 断尾路障回放（含真实绕 Y 朝向）
  const frameBlocks = frame.blocks || [];
  for (let i = 0; i < frameBlocks.length; i++) {
    const [blx, blz, ownerId, bry] = frameBlocks[i];
    const m = ensureReplayBlockMesh(i);
    m.visible = true;
    m.position.set(blx, 0.50, blz);
    m.rotation.y = (typeof bry === 'number') ? bry : 0;
    const owner = state.snakes.find(x => x.id === ownerId);
    const bcol = owner ? owner.primaryHex : 0xfacc15;
    m.material.color.setHex(bcol);
    m.material.emissive.setHex(bcol);
  }
  for (let i = frameBlocks.length; i < replayBlockPool.length; i++) replayBlockPool[i].visible = false;

  // 蛇回放
  for (const fs of frame.snakes) {
    const s = state.snakes.find(x => x.id === fs.id);
    if (!s) continue;
    if (s._replayPrevAlive === true && !fs.a) {
      const dx = Number.isFinite(fs.x) ? fs.x : s.x;
      const dz = Number.isFinite(fs.z) ? fs.z : s.z;
      spawnParticles(dx, 0.85, dz, s.primaryHex, 8, 11);
      spawnParticles(dx, 0.85, dz, 0xfef08a, 5, 8);
      sfx.play('crush');
      state.screenShake = Math.max(state.screenShake, 0.35);
    }
    s._replayPrevAlive = fs.a;
    s.group.visible = fs.a;
    if (fs.a) {
      s.x = fs.x; s.z = fs.z; s.dir = fs.d;
      s.headingIdx = (typeof fs.hd === 'number') ? fs.hd : fineIndexFromCardinal(fs.d);
      s.headingAngle = FINE_DIRS[s.headingIdx].angle;
      s.steerTarget = s.headingIdx;
      s.turnSign = 0;
      s.lastPathHeading = s.headingIdx;
      s.visualAngle = s.headingAngle;
      s.points = fs.pts.map(p => ({ x: p.x, z: p.z }));
      s.headGroup.position.set(s.x, SNAKE_HEAD_CENTER_Y, s.z);
      s.headGroup.rotation.y = -s.visualAngle;
      s.rebuildContinuousBody();
    }
  }
}
export function skipReplay() {
  if (!state.replayActive) return;
  state.replayActive = false;
  hideReplayPowerups();
  if (!extraBall.active) extraBallGroup.visible = false;
  state.goalPauseTimer = 0.01;
  const rb = document.getElementById('replay-badge');
  if (rb) rb.classList.add('hidden');
}

export function onGoalScored(scoringTeam, scoringBall = ball) {
  const goalInfo = calcGoalPoints(scoringBall);
  addScore(scoringTeam, goalInfo.total);
  state.stats.goals++;
  showGoalBanner(scoringTeam, goalInfo);
  if (state.controlMode === 'online' && net.role === 'host') broadcastToGuests({ t: 'goal', team: scoringTeam, gi: goalInfo });
  hooks.addFeed(`⚽ ${scoringTeam === 'blue' ? '蓝队' : '红队'} 进球! +${goalInfo.total}分（基础+${goalInfo.base} · 击杀${goalInfo.kills}×${GOAL_KILL_BONUS} +${goalInfo.killPts} · 存活${Math.floor(goalInfo.alive)}秒 +${goalInfo.timePts}${goalInfo.giant ? ` · 巨型球×${goalInfo.multiplier}` : ''}）`);

  if (state.suddenDeath) {
    hooks.addFeed(`🏆 金球绝杀！${scoringTeam === 'blue' ? '蓝队' : '红队'}赢得缩圈加时赛！`);
    state.suddenDeath = false;
    state.shrinkInset = 0;
    updateShrinkVisuals();
    state.suddenDeathEndTimer = 1.4;
    state.goalPauseTimer = 2.0;
    return;
  }

  // Record exact goal-crossing frame, then immediately remove extraBall from live play
  recordReplayFrame();
  extraBall.deactivate();

  // Trigger 2.5s Instant Replay at 0.4x slow-mo
  if (state.replayBuffer.length >= 25 && !(state.controlMode === 'online' && net.role === 'guest')) {
    state.replayFrames = state.replayBuffer.slice();
    state.replayBuffer = [];
    state.replayCursor = 0;
    state.replayActive = true;
    const firstFrame = state.replayFrames[0];
    replayPrevBallPos = null;
    replayPrevExtraPos = null;
    setLiveFieldItemsVisible(false);
    replayPrevPowerups = (firstFrame && firstFrame.pus) ? firstFrame.pus : [];
    state.snakes.forEach(s => {
      const fs0 = firstFrame && firstFrame.snakes.find(x => x.id === s.id);
      s._replayPrevAlive = fs0 ? fs0.a : s.alive;
    });
    state.goalPauseTimer = (state.replayFrames.length / 60) / 0.4 + 0.4;
    const rb = document.getElementById('replay-badge');
    if (rb) rb.classList.remove('hidden');
  } else {
    state.goalPauseTimer = 2.0;
  }
}


hooks.showGoalBanner = showGoalBanner;
hooks.triggerEmote = triggerEmote;
hooks.sendLocalEmote = sendLocalEmote;
hooks.skipReplay = skipReplay;
hooks.hideReplayPowerups = hideReplayPowerups;
