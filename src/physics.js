// ==================== 纯刚体足球物理（含香蕉球/冰面/弹球柱/双球/缩圈）、表情气泡、狂欢事件与慢动作回放 ====================
import {
  FIELD_THEMES, DIRS, GOAL_DEPTH, POST_R, SNAKE_HEAD_R, SNAKE_BODY_R,
  BALL_BASE_R, BALL_LINEAR_DRAG, BALL_MAX_SPEED,
  WALL_RESTITUTION, NET_RESTITUTION,
  BALL_GRAVITY, BALL_AIR_DRAG, BALL_GROUND_RESTITUTION, BALL_BOUNCE_MIN_VY,
  BALL_LOFT_FACTOR, BALL_LOFT_MIN, BALL_LOFT_MAX, BALL_LOFT_POWER_BONUS, GOAL_HEIGHT, SNAKE_HEAD_CENTER_Y
} from './config.js';
import { state, net, ball, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import {
  scene, camera, ballGroup, ballMesh, ballRing,
  extraBallGroup, extraBallMesh, contactShadowGeo, contactShadowMat,
  buildStadium, updateShrinkVisuals
} from './scene.js';
import { distToSegmentSq } from './ai.js';
import { spawnParticles, spawnFood, createPoopMesh } from './entities.js';
import { broadcastToGuests, sendToHost } from './network.js';

const _replayAxis = new THREE.Vector3();

// ==================== PURE RIGID-BODY BALL PHYSICS ====================
export function resolveCircleBounce(b, cx, cz, cr, restitution, boostMult = 1.0) {
  const dx = b.x - cx;
  const dz = b.z - cz;
  const dist = Math.hypot(dx, dz);
  const minD = b.r + cr;
  if (dist < minD && dist > 1e-6) {
    const nx = dx / dist;
    const nz = dz / dist;
    b.x = cx + nx * (minD + 0.005);
    b.z = cz + nz * (minD + 0.005);
    const vn = b.vx * nx + b.vz * nz;
    if (vn < 0) {
      b.vx -= (1 + restitution) * vn * nx;
      b.vz -= (1 + restitution) * vn * nz;
      if (boostMult > 1.0) {
        b.vx *= boostMult;
        b.vz *= boostMult;
        const spd = Math.hypot(b.vx, b.vz);
        if (spd < 16) { b.vx += nx * 8; b.vz += nz * 8; }
        if (spd > BALL_MAX_SPEED) { const k = BALL_MAX_SPEED / spd; b.vx *= k; b.vz *= k; }
      }
      sfx.play(boostMult > 1.0 ? 'powerkick' : 'bounce');
      return true;
    }
  }
  return false;
}

export function stepSingleBall(b, dt, checkGoal) {
  const themeSpec = FIELD_THEMES[state.fieldTheme] || FIELD_THEMES.classic;
  const targetR = (b === ball && state.giantBallTimer > 0) ? BALL_BASE_R * 1.72 : BALL_BASE_R;
  b.r += (targetR - b.r) * Math.min(1, dt * 8);
  b.meshGroup.scale.setScalar(b.r / BALL_BASE_R);

  // Magnus curveball effect: angular spin bends ball trajectory laterally!
  if (Math.abs(b.spin) > 0.05) {
    const magAx = -b.vz * b.spin * 0.085;
    const magAz =  b.vx * b.spin * 0.085;
    b.vx += magAx * dt;
    b.vz += magAz * dt;
    b.spin *= Math.exp(-1.05 * dt);
  } else {
    b.spin = 0;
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
  if (grounded && Math.hypot(b.vx, b.vz) < 0.05) { b.vx = 0; b.vz = 0; }

  const wallRest = themeSpec.wallRest;
  const effH = state.suddenDeath ? Math.max(8, state.HALF_H - state.shrinkInset * 0.72) : state.HALF_H;

  // North & South pitch walls
  if (b.z - b.r < -effH) {
    b.z = -effH + b.r;
    if (b.vz < 0) { b.vz = -b.vz * wallRest; b.spin *= 0.7; sfx.play('bounce'); }
  } else if (b.z + b.r > effH) {
    b.z = effH - b.r;
    if (b.vz > 0) { b.vz = -b.vz * wallRest; b.spin *= 0.7; sfx.play('bounce'); }
  }

  // West & East walls: solid outside goal mouth (or above the crossbar), open inside goal mouth under the bar
  const inGoalMouthZ = Math.abs(b.z) < (state.GOAL_HALF_H - b.r * 0.15);
  const underBar = b.y - b.r * 0.35 < GOAL_HEIGHT;
  if (!inGoalMouthZ || !underBar) {
    if (b.x - b.r < -state.HALF_W) {
      b.x = -state.HALF_W + b.r;
      if (b.vx < 0) { b.vx = -b.vx * wallRest; b.spin *= 0.7; sfx.play('bounce'); }
    } else if (b.x + b.r > state.HALF_W) {
      b.x = state.HALF_W - b.r;
      if (b.vx > 0) { b.vx = -b.vx * wallRest; b.spin *= 0.7; sfx.play('bounce'); }
    }
  } else {
    const maxNetX = state.HALF_W + GOAL_DEPTH - b.r;
    if (b.x < -maxNetX) {
      b.x = -maxNetX;
      if (b.vx < 0) b.vx = -b.vx * NET_RESTITUTION;
    } else if (b.x > maxNetX) {
      b.x = maxNetX;
      if (b.vx > 0) b.vx = -b.vx * NET_RESTITUTION;
    }
    if (Math.abs(b.x) > state.HALF_W) {
      if (b.z - b.r < -state.GOAL_HALF_H) {
        b.z = -state.GOAL_HALF_H + b.r;
        if (b.vz < 0) b.vz = -b.vz * NET_RESTITUTION;
      } else if (b.z + b.r > state.GOAL_HALF_H) {
        b.z = state.GOAL_HALF_H - b.r;
        if (b.vz > 0) b.vz = -b.vz * NET_RESTITUTION;
      }
    }
  }

  // 4 circular goalposts (vertical posts: only below the crossbar height)
  if (b.y - b.r < GOAL_HEIGHT) {
    resolveCircleBounce(b, -state.HALF_W, -state.GOAL_HALF_H, POST_R, 0.85);
    resolveCircleBounce(b, -state.HALF_W,  state.GOAL_HALF_H, POST_R, 0.85);
    resolveCircleBounce(b,  state.HALF_W, -state.GOAL_HALF_H, POST_R, 0.85);
    resolveCircleBounce(b,  state.HALF_W,  state.GOAL_HALF_H, POST_R, 0.85);
  }

  // 3D crossbar: horizontal bars at (±HALF_W, GOAL_HEIGHT) spanning the goal mouth along z
  for (const sx of [-1, 1]) {
    if (Math.abs(b.z) > state.GOAL_HALF_H + POST_R) continue;
    const barX = sx * state.HALF_W;
    const cbx = b.x - barX;
    const cby = b.y - GOAL_HEIGHT;
    const cbd = Math.hypot(cbx, cby);
    const cbMin = b.r + POST_R;
    if (cbd < cbMin && cbd > 1e-5) {
      const cnx = cbx / cbd;
      const cny = cby / cbd;
      b.x = barX + cnx * (cbMin + 0.005);
      b.y = Math.max(b.r, GOAL_HEIGHT + cny * (cbMin + 0.005));
      const cbn = b.vx * cnx + b.vy * cny;
      if (cbn < 0) {
        b.vx -= 1.82 * cbn * cnx;
        b.vy -= 1.82 * cbn * cny;
        b.spin *= 0.7;
        sfx.play('bounce');
      }
    }
  }

  // Pinball neon bumpers (2.2 high): only collide while the ball is at/below bumper height
  for (const bmp of state.bumpers) {
    if (b.y - b.r < 2.2 && resolveCircleBounce(b, bmp.x, bmp.z, bmp.r, 1.0, 1.32)) {
      bmp.flash = 0.25;
      spawnParticles(bmp.x, 1.8, bmp.z, 0xe879f9, 8, 8);
    }
  }

  // Visual position (真 3D 高度) & rolling rotation + curveball ring tint
  const airH = Math.max(0, b.y - b.r); // 球底离地高度
  b.meshGroup.position.set(b.x, b.y, b.z);
  if (b.shadow) {
    // 接触阴影永远贴地，随高度缩小变淡（组内局部坐标 = 世界贴地 y - 球心 y）
    b.shadow.position.y = 0.03 - b.y;
    b.shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - airH * 0.055));
  }
  if (b.ring) b.ring.position.y = 0.08 - b.y;
  const bSpd = Math.hypot(b.vx, b.vz);
  if (bSpd > 0.05) {
    const axis = new THREE.Vector3(b.vz, 0, -b.vx).normalize();
    b.mesh.rotateOnWorldAxis(axis, (bSpd * dt) / b.r);
  }
  if (b === ball) {
    const curving = Math.abs(b.spin) > 2.2;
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
        b.vx = 0; b.vz = 0; b.spin = 0; b.idleTimer = 0;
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

  // Goal detection: ball CENTER crosses goal line inside goal mouth AND below the crossbar
  if (checkGoal && Math.abs(b.z) < state.GOAL_HALF_H && b.y < GOAL_HEIGHT) {
    if (b.x < -state.HALF_W) {
      onGoalScored('red');
    } else if (b.x > state.HALF_W) {
      onGoalScored('blue');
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

        // Clamp speeds & exchange subtle spin
        const s1 = Math.hypot(ball.vx, ball.vz);
        if (s1 > BALL_MAX_SPEED) { ball.vx = (ball.vx / s1) * BALL_MAX_SPEED; ball.vz = (ball.vz / s1) * BALL_MAX_SPEED; }
        const s2 = Math.hypot(extraBall.vx, extraBall.vz);
        if (s2 > BALL_MAX_SPEED) { extraBall.vx = (extraBall.vx / s2) * BALL_MAX_SPEED; extraBall.vz = (extraBall.vz / s2) * BALL_MAX_SPEED; }
        if (ball.vy > 16) ball.vy = 16;
        if (extraBall.vy > 16) extraBall.vy = 16;

        const avgSpin = (ball.spin + extraBall.spin) * 0.25;
        ball.spin = ball.spin * 0.7 - avgSpin;
        extraBall.spin = extraBall.spin * 0.7 + avgSpin;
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

  // Balls crush severed-tail obstacles on contact!（飞得高于路障时不会撞到）
  for (const b of activeBalls) {
    const bSpd = Math.hypot(b.vx, b.vz);
    if (bSpd > 1.8 && b.y - b.r < 1.25) {
      for (let i = state.severedBlocks.length - 1; i >= 0; i--) {
        const blk = state.severedBlocks[i];
        if (Math.hypot(b.x - blk.x, b.z - blk.z) < b.r + blk.r) {
          scene.remove(blk.mesh);
          state.severedBlocks.splice(i, 1);
          b.vx *= 0.94;
          b.vz *= 0.94;
          sfx.play('bounce');
          spawnParticles(blk.x, 0.6, blk.z, 0xfacc15, 7, 7);
        }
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
        const e = s.buffs.power > 0 ? 1.48 : 1.04;

        const rvx = b.vx - s.vx;
        const rvy = b.vy;
        const rvz = b.vz - s.vz;
        const vn = rvx * nx + rvy * ny + rvz * nz;

        if (vn < 0) {
          const j = -(1 + e) * vn / (1 / bMass + 1 / snakeMass);
          b.vx += (j / bMass) * nx;
          b.vy += (j / bMass) * ny;
          b.vz += (j / bMass) * nz;

          // Tangential slice imparts Magnus curveball spin! (水平切向)
          const tx = -nz, tz = nx;
          const vt = rvx * tx + rvz * tz;
          b.vx -= vt * 0.14 * tx;
          b.vz -= vt * 0.14 * tz;
          b.spin = Math.max(-14, Math.min(14, b.spin - vt * 0.30));

          // 受击飞行：击后水平速度越快上抛越高，火焰爆射再额外加高（之后在重力下走抛物线）
          const postH0 = Math.hypot(b.vx, b.vz);
          let loft = Math.min(BALL_LOFT_MAX, Math.max(BALL_LOFT_MIN, postH0 * BALL_LOFT_FACTOR));
          if (s.buffs.power > 0) loft = Math.min(BALL_LOFT_MAX + BALL_LOFT_POWER_BONUS, loft + BALL_LOFT_POWER_BONUS);
          if (b.vy < loft) b.vy = loft;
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
        if (postSpeed > 18 || s.buffs.power > 0) {
          sfx.play('powerkick');
          state.screenShake = Math.max(state.screenShake, 0.22);
          spawnParticles(b.x, b.y, b.z, Math.abs(b.spin) > 3.5 ? 0x22d3ee : 0xf97316, 10, 9);
        } else {
          sfx.play('kick');
          spawnParticles(b.x, b.y, b.z, 0xffffff, 5, 5);
        }
      }
    }

    // 1b. Snake hitting severed-tail obstacle dies!
    if (s.invulnTimer <= 0 && s.buffs.shield <= 0) {
      for (const blk of state.severedBlocks) {
        if (blk.ownerId === s.id && blk.safeTimer > 0) continue;
        if (Math.hypot(s.x - blk.x, s.z - blk.z) < SNAKE_HEAD_R + blk.r * 0.85) {
          s.die(`🧱💀 ${s.name} 一头撞上了断尾路障!`);
          break;
        }
      }
    }
    if (!s.alive) continue;

    // 2. TWIST: Ball crushing continuous snake BODY kills the snake!（真 3D：球底高于蛇身时从上方飞过不碾压）
    const ballSpeed = Math.hypot(ball.vx, ball.vz);
    if (s.invulnTimer <= 0 && ballSpeed > 2.4 && ball.y - ball.r < 1.25) {
      const hitR = ball.r + SNAKE_BODY_R * 0.80;
      const hitRSq = hitR * hitR;
      // Skip neck segment right behind head during brief kickImmunity
      const skipDist = s.kickImmunity > 0 ? 2.2 : 0.85;
      let acc = 0;
      let crushed = false;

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
        if (distToSegmentSq(ball.x, ball.z, ax, az, b.x, b.z) < hitRSq) {
          crushed = true;
          break;
        }
        acc += segLen;
      }

      if (crushed) {
        const kickerStr = ball.lastKicker && ball.lastKicker !== s
          ? `${ball.lastKicker.name} 踢球碾死了 ${s.name}!`
          : `${s.name} 被足球碾死!`;
        s.die(`⚽💀 ${kickerStr}`, 'crushes');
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
        scene.remove(f.mesh);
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
        scene.remove(pu.mesh);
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
          scene.remove(p.mesh);
          state.poops.splice(i, 1);
          s.die(`💩💀 ${s.name} 吃屎暴毙!`, 'poops');
          break;
        }
      }
    }
    if (!s.alive) continue;

    // 6. Hitting ANOTHER snake's body OR OWN body = INSTANT DEATH
    if (s.invulnTimer <= 0) {
      const hitBodyR = SNAKE_HEAD_R + SNAKE_BODY_R * 0.72;
      const hitBodyRSq = hitBodyR * hitBodyR;
      let dead = false;

      // Check other snakes
      for (const other of state.snakes) {
        if (other === s || !other.alive) continue;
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

      // Check self-collision (skip first 2.25 units of neck behind head so 90° turns are clean)
      if (!dead && s.bodyLength > 3.2) {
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
export function addScore(team, pts) {
  if (team === 'blue') state.scoreBlue += pts;
  else state.scoreRed += pts;
  document.getElementById('score-blue').textContent = state.scoreBlue;
  document.getElementById('score-red').textContent = state.scoreRed;
}

export function showGoalBanner(scoringTeam) {
  sfx.play('goal');
  state.screenShake = 0.65;
  const isBlue = scoringTeam === 'blue';
  spawnParticles(ball.x, 2, ball.z, isBlue ? 0x38bdf8 : 0xf43f5e, 32, 16);
  spawnParticles(ball.x, 2.5, ball.z, 0xfacc15, 22, 14);

  const banner = document.getElementById('center-banner');
  const title = document.getElementById('banner-title');
  const sub = document.getElementById('banner-sub');
  const card = document.getElementById('center-banner-card');

  title.textContent = 'GOAL! ⚽🔥';
  title.className = `text-3xl sm:text-5xl font-black tracking-tight ${isBlue ? 'text-sky-300' : 'text-rose-300'}`;
  sub.textContent = `${isBlue ? '蓝队' : '红队'} 破门得分 +5!`;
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
  extraBall.spin = 0;
  extraBall.idleTimer = 0;
  extraBall.r = BALL_BASE_R;
  extraBall.y = BALL_BASE_R;
  extraBall.vy = 0;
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
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 8, 6),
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
    b: [ball.x, ball.z, ball.r, ball.y, ball.vy],
    eb: extraBall.active ? [extraBall.x, extraBall.z, extraBall.r, extraBall.y, extraBall.vy] : null,
    pus: state.powerups.map(p => [p.x, p.z, p.spec.color]),
    foods: state.foods.map(f => [f.x, f.z, f.value]),
    poops: state.poops.map(p => [p.x, p.z]),
    blocks: state.severedBlocks.map(blk => [blk.x, blk.z, blk.ownerId]),
    snakes: state.snakes.map(s => ({
      id: s.id, a: s.alive, x: s.x, z: s.z, d: s.dir,
      pts: s.points.map(p => ({ x: p.x, z: p.z }))
    }))
  });
  if (state.replayBuffer.length > 150) state.replayBuffer.shift();
}

// 回放中按相邻帧位移让球真实滚动
function rollReplayBall(mesh, r, prev, x, z) {
  if (prev) {
    const dx = x - prev.x, dz = z - prev.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4 && d < 6 && r > 1e-3) {
      _replayAxis.set(dz / d, 0, -dx / d);
      mesh.rotateOnWorldAxis(_replayAxis, d / r);
    }
  }
  return { x, z };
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
  placeReplayBall(ball, ballGroup, ballMesh, ball.shadow, ball.ring, bx, by, bz, br);
  replayPrevBallPos = rollReplayBall(ballMesh, br, replayPrevBallPos, bx, bz);

  if (frame.eb) {
    const eb = frame.eb;
    const ex = eb[0], ez = eb[1], er = eb[2];
    const ey = eb.length > 3 ? eb[3] : er;
    extraBall.vy = eb.length > 4 ? eb[4] : 0;
    placeReplayBall(extraBall, extraBallGroup, extraBallMesh, extraBall.shadow, null, ex, ey, ez, er);
    replayPrevExtraPos = rollReplayBall(extraBallMesh, er, replayPrevExtraPos, ex, ez);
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

  // 断尾路障回放
  const frameBlocks = frame.blocks || [];
  for (let i = 0; i < frameBlocks.length; i++) {
    const [blx, blz, ownerId] = frameBlocks[i];
    const m = ensureReplayBlockMesh(i);
    m.visible = true;
    m.position.set(blx, 0.50, blz);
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
      s.visualAngle = DIRS[fs.d].angle;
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

export function onGoalScored(scoringTeam) {
  addScore(scoringTeam, 5);
  state.stats.goals++;
  showGoalBanner(scoringTeam);
  if (state.controlMode === 'online' && net.role === 'host') broadcastToGuests({ t: 'goal', team: scoringTeam });
  hooks.addFeed(`⚽ ${scoringTeam === 'blue' ? '蓝队' : '红队'} 进球! +5分`);

  if (state.suddenDeath) {
    hooks.addFeed(`🏆 金球绝杀！${scoringTeam === 'blue' ? '蓝队' : '红队'}赢得缩圈加时赛！`);
    state.suddenDeath = false;
    state.shrinkInset = 0;
    updateShrinkVisuals();
    setTimeout(() => hooks.endMatch(), 1400);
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
