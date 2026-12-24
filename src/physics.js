// ==================== 纯刚体足球物理、碰撞判定与进球逻辑 ====================
import {
  GOAL_DEPTH, POST_R, SNAKE_HEAD_R, SNAKE_BODY_R,
  BALL_BASE_R, BALL_LINEAR_DRAG, BALL_MAX_SPEED,
  WALL_RESTITUTION, NET_RESTITUTION
} from './config.js';
import { state, net, ball, hooks } from './state.js';
import { sfx } from './audio.js';
import { scene, ballGroup, ballMesh, ballRing } from './scene.js';
import { distToSegmentSq } from './ai.js';
import { spawnParticles } from './entities.js';
import { broadcastToGuests } from './network.js';

// ==================== PURE RIGID-BODY BALL PHYSICS ====================
export function resolveCircleBounce(cx, cz, cr, restitution) {
  const dx = ball.x - cx;
  const dz = ball.z - cz;
  const dist = Math.hypot(dx, dz);
  const minD = ball.r + cr;
  if (dist < minD && dist > 1e-5) {
    const nx = dx / dist;
    const nz = dz / dist;
    ball.x = cx + nx * minD;
    ball.z = cz + nz * minD;
    const vn = ball.vx * nx + ball.vz * nz;
    if (vn < 0) {
      ball.vx -= (1 + restitution) * vn * nx;
      ball.vz -= (1 + restitution) * vn * nz;
      sfx.play('bounce');
    }
  }
}

export function stepBallPhysics(dt, checkGoal) {
  const targetR = state.giantBallTimer > 0 ? BALL_BASE_R * 1.72 : BALL_BASE_R;
  ball.r += (targetR - ball.r) * Math.min(1, dt * 8);
  ballGroup.scale.setScalar(ball.r / BALL_BASE_R);

  // Integrate position
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;

  // Continuous exponential rolling drag
  const damp = Math.exp(-BALL_LINEAR_DRAG * dt);
  ball.vx *= damp;
  ball.vz *= damp;
  if (Math.hypot(ball.vx, ball.vz) < 0.05) { ball.vx = 0; ball.vz = 0; }

  // Pure geometry walls: North & South pitch walls
  if (ball.z - ball.r < -state.HALF_H) {
    ball.z = -state.HALF_H + ball.r;
    if (ball.vz < 0) { ball.vz = -ball.vz * WALL_RESTITUTION; sfx.play('bounce'); }
  } else if (ball.z + ball.r > state.HALF_H) {
    ball.z = state.HALF_H - ball.r;
    if (ball.vz > 0) { ball.vz = -ball.vz * WALL_RESTITUTION; sfx.play('bounce'); }
  }

  // West & East pitch walls (outside the physical goal opening [-GOAL_HALF_H, +GOAL_HALF_H])
  if (Math.abs(ball.z) >= state.GOAL_HALF_H) {
    if (ball.x - ball.r < -state.HALF_W) {
      ball.x = -state.HALF_W + ball.r;
      if (ball.vx < 0) { ball.vx = -ball.vx * WALL_RESTITUTION; sfx.play('bounce'); }
    } else if (ball.x + ball.r > state.HALF_W) {
      ball.x = state.HALF_W - ball.r;
      if (ball.vx > 0) { ball.vx = -ball.vx * WALL_RESTITUTION; sfx.play('bounce'); }
    }
  } else {
    // Inside goal opening Z range: collide physically with interior goal net back & side walls
    if (ball.x < -state.HALF_W) {
      if (ball.x - ball.r < -state.HALF_W - GOAL_DEPTH) {
        ball.x = -state.HALF_W - GOAL_DEPTH + ball.r;
        if (ball.vx < 0) { ball.vx = -ball.vx * NET_RESTITUTION; sfx.play('bounce'); }
      }
      if (ball.z - ball.r < -state.GOAL_HALF_H) {
        ball.z = -state.GOAL_HALF_H + ball.r;
        if (ball.vz < 0) ball.vz = -ball.vz * NET_RESTITUTION;
      } else if (ball.z + ball.r > state.GOAL_HALF_H) {
        ball.z = state.GOAL_HALF_H - ball.r;
        if (ball.vz > 0) ball.vz = -ball.vz * NET_RESTITUTION;
      }
    } else if (ball.x > state.HALF_W) {
      if (ball.x + ball.r > state.HALF_W + GOAL_DEPTH) {
        ball.x = state.HALF_W + GOAL_DEPTH - ball.r;
        if (ball.vx > 0) { ball.vx = -ball.vx * NET_RESTITUTION; sfx.play('bounce'); }
      }
      if (ball.z - ball.r < -state.GOAL_HALF_H) {
        ball.z = -state.GOAL_HALF_H + ball.r;
        if (ball.vz < 0) ball.vz = -ball.vz * NET_RESTITUTION;
      } else if (ball.z + ball.r > state.GOAL_HALF_H) {
        ball.z = state.GOAL_HALF_H - ball.r;
        if (ball.vz > 0) ball.vz = -ball.vz * NET_RESTITUTION;
      }
    }
  }

  // 4 Physical Goalposts (pure circle-circle elastic bounce, zero suction)
  resolveCircleBounce(-state.HALF_W, -state.GOAL_HALF_H, POST_R, WALL_RESTITUTION);
  resolveCircleBounce(-state.HALF_W,  state.GOAL_HALF_H, POST_R, WALL_RESTITUTION);
  resolveCircleBounce( state.HALF_W, -state.GOAL_HALF_H, POST_R, WALL_RESTITUTION);
  resolveCircleBounce( state.HALF_W,  state.GOAL_HALF_H, POST_R, WALL_RESTITUTION);

  // Pure goal-line crossing check (ball CENTER crosses the goal line!)
  if (checkGoal && Math.abs(ball.z) < state.GOAL_HALF_H) {
    if (ball.x < -state.HALF_W) {
      onGoalScored('red');
    } else if (ball.x > state.HALF_W) {
      onGoalScored('blue');
    }
  }

  // Visual rolling rotation
  ballGroup.position.set(ball.x, ball.r, ball.z);
  const speed = Math.hypot(ball.vx, ball.vz);
  if (speed > 0.05) {
    const axis = new THREE.Vector3(ball.vz, 0, -ball.vx).normalize();
    ballMesh.rotateOnWorldAxis(axis, (speed * dt) / ball.r);
  }

  // Danger ring glow when moving
  if (speed > 2.2) {
    ballRing.material.opacity = Math.min(0.85, (speed - 2.2) / 14);
    ballRing.material.color.setHex(speed > 22 ? 0xef4444 : 0xf97316);
    if (speed > 20 && Math.random() < 0.45) {
      spawnParticles(ball.x, ball.r * 0.6, ball.z, 0xf97316, 1, 2.5);
    }
  } else {
    ballRing.material.opacity = 0;
  }
}

// ==================== COLLISIONS ====================
export function resolveCollisions(dt) {
  const ballSpeed = Math.hypot(ball.vx, ball.vz);
  const ballMass = state.giantBallTimer > 0 ? 2.4 : 1.0;

  for (const s of state.snakes) {
    if (!s.alive) continue;

    // 1. PURE PHYSICS Snake HEAD kicks the ball — kick force scales with snake body length!
    const dxB = ball.x - s.x;
    const dzB = ball.z - s.z;
    const distB = Math.hypot(dxB, dzB);
    const minHeadBall = SNAKE_HEAD_R + ball.r;

    if (distB < minHeadBall && distB > 1e-5) {
      const nx = dxB / distB;
      const nz = dzB / distB;
      // Separate penetration cleanly along normal
      ball.x = s.x + nx * (minHeadBall + 0.02);
      ball.z = s.z + nz * (minHeadBall + 0.02);

      // Balanced effective mass & elastic punch: longer snakes hit harder without uncontrollable teleport shots
      const snakeMass = 0.75 + Math.pow(s.bodyLength, 0.85) * 0.28;
      const e = s.buffs.power > 0 ? 1.48 : 1.04;

      const rvx = ball.vx - s.vx;
      const rvz = ball.vz - s.vz;
      const vn = rvx * nx + rvz * nz;

      if (vn < 0) {
        const j = -(1 + e) * vn / (1 / ballMass + 1 / snakeMass);
        ball.vx += (j / ballMass) * nx;
        ball.vz += (j / ballMass) * nz;

        // Subtle physical tangential friction transfer
        const tx = -nz, tz = nx;
        const vt = rvx * tx + rvz * tz;
        ball.vx -= vt * 0.14 * tx;
        ball.vz -= vt * 0.14 * tz;
      }

      ball.lastKicker = s;
      s.kickImmunity = 0.24;

      let postSpeed = Math.hypot(ball.vx, ball.vz);
      if (postSpeed > BALL_MAX_SPEED) {
        const k = BALL_MAX_SPEED / postSpeed;
        ball.vx *= k;
        ball.vz *= k;
        postSpeed = BALL_MAX_SPEED;
      }
      if (postSpeed > 18 || s.buffs.power > 0) {
        sfx.play('powerkick');
        state.screenShake = Math.max(state.screenShake, 0.22);
        spawnParticles(ball.x, ball.r, ball.z, 0xf97316, 10, 9);
      } else {
        sfx.play('kick');
        spawnParticles(ball.x, ball.r, ball.z, 0xffffff, 5, 5);
      }
    }

    // 2. TWIST: Ball crushing continuous snake BODY kills the snake!
    if (s.invulnTimer <= 0 && ballSpeed > 2.4) {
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

export function onGoalScored(scoringTeam) {
  addScore(scoringTeam, 5);
  state.stats.goals++;
  showGoalBanner(scoringTeam);
  if (state.controlMode === 'online' && net.role === 'host') broadcastToGuests({ t: 'goal', team: scoringTeam });
  hooks.addFeed(`⚽ ${scoringTeam === 'blue' ? '蓝队' : '红队'} 进球! +5分`);
  state.goalPauseTimer = 2.0;
}


hooks.showGoalBanner = showGoalBanner;
