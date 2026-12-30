// ==================== 游戏实体：3D连续管道蛇（含断尾求生）、食物、大便、道具、粒子 ====================
import {
  DIRS, SNAKE_BASE_SPEED, SNAKE_BOOST_SPEED, SNAKE_HEAD_R, SNAKE_BODY_R, SNAKE_HEAD_CENTER_Y,
  RADIAL_SEGS, START_BODY_LEN, MIN_BOOST_LEN, MAX_BODY_LEN,
  BOOST_SHRINK_RATE, POOP_INTERVAL, POWERUP_TYPES, SEVER_GHOST_TIME, SEVER_DASH_TIME,
  DIR_COUNT, DIR_STEP, TURN_RADIUS, FINE_DIRS,
  fineIndexFromCardinal, cardinalFromFine, computeTurnDelta
} from './config.js';
import { state, aiConfig, net, inputState, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import {
  scene, eyeWhiteGeo, eyePupilGeo, foodGeo, particleGeo,
  eyeWhiteMat, eyePupilMat, poopMat, poopHighlightMat,
  contactShadowGeo, contactShadowMat
} from './scene.js';
import { computeAI, distToSegmentSq } from './ai.js';
import { getMyNickname } from './network.js';

// ==================== PARTICLES (Pooled Materials + Hard Cap) ====================
const particleMatCache = {};
export function spawnParticles(x, y, z, color, count = 8, speed = 8) {
  const cap = Math.min(count, 8);
  let mat = particleMatCache[color];
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color });
    particleMatCache[color] = mat;
  }
  for (let i = 0; i < cap; i++) {
    if (state.particles.length >= 28) {
      const old = state.particles.shift();
      scene.remove(old.mesh);
    }
    const m = new THREE.Mesh(particleGeo, mat);
    m.position.set(x, y, z);
    const a = Math.random() * Math.PI * 2;
    const spd = (0.4 + Math.random() * 0.8) * speed;
    scene.add(m);
    state.particles.push({
      mesh: m,
      vx: Math.cos(a) * spd,
      vy: 3 + Math.random() * 6,
      vz: Math.sin(a) * spd,
      life: 0.38 + Math.random() * 0.3,
      maxLife: 0.68
    });
  }
}

export function updateParticles(dt) {
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      state.particles.splice(i, 1);
      continue;
    }
    p.vy -= 18 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y = Math.max(0.15, p.mesh.position.y + p.vy * dt);
    p.mesh.position.z += p.vz * dt;
    p.mesh.rotation.x += 6 * dt;
    p.mesh.rotation.y += 5 * dt;
    const s = Math.max(0.01, p.life / p.maxLife);
    p.mesh.scale.setScalar(s);
  }
}

// ==================== POOP & FOOD & POWERUPS ====================
export function createPoopMesh() {
  const g = new THREE.Group();
  const b1 = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.22, 8, 14), poopMat);
  b1.rotation.x = Math.PI / 2; b1.position.y = 0.22; b1.castShadow = true;
  const b2 = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.18, 8, 12), poopHighlightMat);
  b2.rotation.x = Math.PI / 2; b2.position.y = 0.48; b2.castShadow = true;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.35, 10), poopMat);
  tip.position.y = 0.72; tip.castShadow = true;

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.78, 18),
    new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;

  g.add(b1, b2, tip, ring);
  return g;
}

// 实体移除时释放独立的 GPU 资源；共享几何/材质（食物球、接触阴影、poopMat 等）不释放
function disposeUniqueMeshResources(obj, sharedGeo, sharedMat) {
  if (!obj) return;
  obj.traverse(child => {
    if (!child.isMesh) return;
    if (child.geometry && child.geometry !== sharedGeo && child.geometry !== foodGeo && child.geometry !== particleGeo) {
      child.geometry.dispose();
    }
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (mat === sharedMat || mat === contactShadowMat || mat === poopMat || mat === poopHighlightMat || mat === eyeWhiteMat || mat === eyePupilMat) continue;
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  });
}

export function disposeFoodMesh(mesh) {
  if (!mesh) return;
  if (mesh.material && mesh.material !== contactShadowMat) mesh.material.dispose();
  scene.remove(mesh);
}

export function disposePoopMesh(mesh) {
  disposeUniqueMeshResources(mesh, contactShadowGeo, contactShadowMat);
  scene.remove(mesh);
}

export function disposePowerupMesh(mesh) {
  disposeUniqueMeshResources(mesh, contactShadowGeo, contactShadowMat);
  scene.remove(mesh);
}

export function disposeBlockMesh(mesh) {
  disposeUniqueMeshResources(mesh);
  scene.remove(mesh);
}

export function spawnPoop(x, z, ownerId) {
  // 大便永久保留在场上，除非被蛇吃掉（不设数量上限淘汰、不按时间过期）
  const mesh = createPoopMesh();
  mesh.position.set(x, 0, z);
  scene.add(mesh);
  state.poops.push({ x, z, r: 0.65, mesh, age: 0, maxAge: Infinity, ownerId });
  sfx.play('poop');
  spawnParticles(x, 0.4, z, 0x84cc16, 4, 3);
}

export function spawnFood(x, z, isGolden = false) {
  if (state.foods.length >= state.foodMaxCount) return;
  const fx = x !== undefined ? x : (Math.random() - 0.5) * (state.FIELD_W - 6);
  const fz = z !== undefined ? z : (Math.random() - 0.5) * (state.FIELD_H - 5);
  const color = isGolden ? 0xfacc15 : 0x4ade80;
  const mat = new THREE.MeshLambertMaterial({
    color,
    emissive: color,
    emissiveIntensity: isGolden ? 0.55 : 0.35
  });
  const mesh = new THREE.Mesh(foodGeo, mat);
  mesh.position.set(fx, 0.7, fz);
  mesh.castShadow = true;
  scene.add(mesh);
  state.foods.push({ x: fx, z: fz, r: 0.68, mesh, value: isGolden ? 2 : 1, phase: Math.random() * 6.28 });
}

export function spawnPowerup() {
  if (state.powerups.length >= 3) return;
  const spec = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
  const px = (Math.random() - 0.5) * (state.FIELD_W - 12);
  const pz = (Math.random() - 0.5) * (state.FIELD_H - 8);

  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.85, 0),
    new THREE.MeshLambertMaterial({ color: spec.color, emissive: spec.color, emissiveIntensity: 0.55 })
  );
  core.castShadow = true;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.18, 0.08, 8, 24),
    new THREE.MeshBasicMaterial({ color: spec.color, transparent: true, opacity: 0.8 })
  );
  ring.rotation.x = Math.PI / 2;
  const shadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  shadow.scale.setScalar(1.05);
  shadow.position.y = -1.07;
  g.add(core, ring, shadow);
  g.position.set(px, 1.1, pz);
  scene.add(g);

  state.powerups.push({ x: px, z: pz, r: 1.15, spec, mesh: g, core, shadow, age: 0, maxAge: 16 });
}

// ==================== CONTINUOUS 3D TUBE SNAKE CLASS (4-DIRECTION) ====================
const MAX_TUBE_RINGS = 110;
const RADIAL_COS = Array.from({ length: RADIAL_SEGS }, (_, j) => Math.cos((j / RADIAL_SEGS) * Math.PI * 2));
const RADIAL_SIN = Array.from({ length: RADIAL_SEGS }, (_, j) => Math.sin((j / RADIAL_SEGS) * Math.PI * 2));

export class Snake {
  constructor(opts) {
    this.id = opts.id;
    this.name = opts.name;
    this.team = opts.team;
    this.controller = opts.controller; // 'p1' | 'p2' | 'ai'
    this.role = opts.role || 'striker';

    this.primaryHex = this.team === 'blue' ? 0x38bdf8 : 0xf43f5e;
    this.secondaryHex = this.team === 'blue' ? 0x0369a1 : 0xbe123c;
    // 本地玩家高亮色必须跟随所属队伍：蓝队亮蓝、红队亮红（之前 p1 一律强制蓝色，导致选红方/加入红方时蛇变蓝）
    // 联机模式下房主 controller='host'、房客 controller=net.myId，同样属于本地玩家
    const isLocalMe = this.controller === 'p1' || this.controller === 'p2' ||
      (state.controlMode === 'online' && this.controller === net.myId);
    if (isLocalMe) {
      // 本地红方必须用明确的红色（0xf43f5e，与红队主色一致），不能用偏粉的 0xfb7185
      this.primaryHex = this.team === 'blue' ? 0x0ea5e9 : 0xf43f5e;
    }

    this.cPrimary = new THREE.Color(this.primaryHex);
    this.cSecondary = new THREE.Color(this.secondaryHex);
    this.cBoost = new THREE.Color(0xfbbf24);
    // 无限加速（火焰爆射）状态色必须保留队伍色相：蓝队冰蓝/青、红队橙红，避免两队都变橙色分不清队伍
    this.cPower = this.team === 'blue' ? new THREE.Color(0x22d3ee) : new THREE.Color(0xff6b1a);

    this.headMat = new THREE.MeshLambertMaterial({ color: this.primaryHex });
    this.bodyMat = new THREE.MeshLambertMaterial({
      vertexColors: true
    });

    this.group = new THREE.Group();
    scene.add(this.group);

    // Continuous single-mesh 3D tube body with pre-allocated reusable VBO buffers (zero per-frame GC/VBO leak!)
    this.bodyGeo = new THREE.BufferGeometry();
    const maxVerts = MAX_TUBE_RINGS * RADIAL_SEGS + 1;
    const maxIndices = (MAX_TUBE_RINGS - 1) * RADIAL_SEGS * 6 + RADIAL_SEGS * 3;
    this._posArr = new Float32Array(maxVerts * 3);
    this._normArr = new Float32Array(maxVerts * 3);
    this._colArr = new Float32Array(maxVerts * 3);
    this._idxArr = new Uint16Array(maxIndices);
    this._posAttr = new THREE.BufferAttribute(this._posArr, 3);
    this._normAttr = new THREE.BufferAttribute(this._normArr, 3);
    this._colAttr = new THREE.BufferAttribute(this._colArr, 3);
    this._idxAttr = new THREE.BufferAttribute(this._idxArr, 1);
    this.bodyGeo.setAttribute('position', this._posAttr);
    this.bodyGeo.setAttribute('normal', this._normAttr);
    this.bodyGeo.setAttribute('color', this._colAttr);
    this.bodyGeo.setIndex(this._idxAttr);
    this.bodyMesh = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    this.bodyMesh.frustumCulled = false;
    this.group.add(this.bodyMesh);

    // Smooth organic sculpted head matching exact tube oval cross-section (radX=0.66, radY=0.528)
    this.headGroup = new THREE.Group();
    const headSphereGeo = new THREE.SphereGeometry(1, 12, 10);
    // Seamless neck joint sphere at origin so 90° turns never show a crease or gap
    const neckJoint = new THREE.Mesh(headSphereGeo, this.headMat);
    neckJoint.scale.set(SNAKE_BODY_R, SNAKE_BODY_R * 0.80, SNAKE_BODY_R);
    neckJoint.castShadow = true;
    // Smooth tapered snout dome flowing seamlessly forward from the neck
    const headDome = new THREE.Mesh(headSphereGeo, this.headMat);
    headDome.scale.set(1.02, SNAKE_BODY_R * 0.84, SNAKE_BODY_R * 1.06);
    headDome.position.set(0.32, 0.01, 0);
    const headShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    headShadow.scale.set(1.22, 1, 0.96);
    headShadow.position.set(0.24, -0.69, 0);
    this.headGroup.add(neckJoint, headDome, headShadow);

    // Eyes nestled smoothly on upper brow
    [-0.32, 0.32].forEach(ez => {
      const ew = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
      ew.position.set(0.68, 0.30, ez);
      const ep = new THREE.Mesh(eyePupilGeo, eyePupilMat);
      ep.position.set(0.83, 0.32, ez * 1.03);
      this.headGroup.add(ew, ep);
    });

    // Player indicator: glowing dual ground halo + forward chevron + floating overhead arrow
    this.playerHalo = null;
    this.playerArrow = null;
    if (this.controller !== 'ai') {
      const isLocalMe = (state.controlMode === 'online' ? this.controller === net.myId : (this.controller === 'p1' || this.controller === 'p2'));
      // 本地玩家光环/头顶箭头颜色跟随所属队伍：本地红方整条蛇（蛇头/蛇身/光环/箭头）都是红色 0xf43f5e
      const haloColor = isLocalMe
        ? (this.team === 'red' ? 0xf43f5e : (this.controller === 'p2' ? 0xfb7185 : 0xfacc15))
        : (this.team === 'blue' ? 0x38bdf8 : 0xf43f5e);

      this.playerHalo = new THREE.Group();
      this.playerHalo.position.y = -0.60;

      const innerRing = new THREE.Mesh(
        new THREE.RingGeometry(1.12, 1.50, 32),
        new THREE.MeshBasicMaterial({ color: haloColor, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
      );
      innerRing.rotation.x = -Math.PI / 2;

      const outerAura = new THREE.Mesh(
        new THREE.RingGeometry(1.50, 2.08, 32),
        new THREE.MeshBasicMaterial({ color: haloColor, side: THREE.DoubleSide, transparent: true, opacity: 0.30 })
      );
      outerAura.rotation.x = -Math.PI / 2;

      // Forward-pointing heading chevron on the ground halo
      const fwdChevron = new THREE.Mesh(
        new THREE.ConeGeometry(0.42, 0.85, 3),
        new THREE.MeshBasicMaterial({ color: haloColor, transparent: true, opacity: 0.95 })
      );
      fwdChevron.rotation.z = -Math.PI / 2;
      fwdChevron.position.set(1.92, 0.04, 0);

      this.playerHalo.add(innerRing, outerAura, fwdChevron);
      this.headGroup.add(this.playerHalo);

      if (isLocalMe) {
        // Floating downward-pointing 3D overhead marker arrow
        this.playerArrow = new THREE.Group();
        this.playerArrow.position.set(0, 2.85, 0);
        const arrowMat = new THREE.MeshBasicMaterial({ color: haloColor });
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.95, 4), arrowMat);
        tip.rotation.x = Math.PI;
        tip.position.y = -0.35;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.62, 8), arrowMat);
        shaft.position.y = 0.35;
        this.playerArrow.add(tip, shaft);
        this.headGroup.add(this.playerArrow);
      }
    }

    this.shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.48, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.28, wireframe: true })
    );
    this.shieldMesh.visible = false;
    this.headGroup.add(this.shieldMesh);

    this.group.add(this.headGroup);

    this.spawnPos = opts.spawnPos;
    this.spawnDir = opts.spawnDir;

    this.alive = true;
    this.respawnTimer = 0;
    this.invulnTimer = 0;
    this.kickImmunity = 0;
    this.boostPoopTimer = 0;
    this.severCooldown = 0;
    this.severGhostTimer = 0;
    this.dashTimer = 0;
    this.boosting = false;
    this.buffs = { power: 0, shield: 0, magnet: 0 };

    this.dir = this.spawnDir;                                        // 逻辑四向（AI / 自定义脚本 / 联机协议）
    this.headingIdx = fineIndexFromCardinal(this.spawnDir);         // 细方向网格航向（每格 3°）
    this.headingAngle = FINE_DIRS[this.headingIdx].angle;           // 连续航向角（转向积累用）
    this.steerTarget = this.headingIdx;                             // 当前操舵目标（细网格索引）
    this.turnSign = 0;                                              // 当前转向侧（+1/-1，0=已对准目标）；转向过程中锁定画弧侧
    this.lastTurnSign = 1;                                          // 上次转向侧（保留字段）
    this.lastPathHeading = this.headingIdx;                         // 最近一次写入蛇身折线的航向
    this.visualAngle = this.headingAngle;
    this.turnDistAccum = 1.0;
    this.aiTurnCooldown = 0;
    this.aiThinkTimer = Math.random() * 0.08;
    this.cachedAiBoost = false;
    this.vx = 0;
    this.vz = 0;

    this.bodyLength = START_BODY_LEN;
    this.points = []; // Exact 4-direction polyline: points[0] = head, points[last] = tail
    this.x = this.spawnPos.x;
    this.z = this.spawnPos.z;

    this.resetPosition();
  }

  resetPosition(keepLength = false) {
    const preservedLen = (keepLength && this.alive) ? Math.max(START_BODY_LEN, this.bodyLength) : START_BODY_LEN;
    this.alive = true;
    this.respawnTimer = 0;
    // 开局/复位无敌时间由 1.6s 减半为 0.8s
    this.invulnTimer = 0.8;
    this.kickImmunity = 0;
    this.boosting = false;
    this.severGhostTimer = 0;
    this.dashTimer = 0;
    this.boostPoopTimer = 0;
    this.buffs = { power: 0, shield: 0, magnet: 0 };
    this.bodyLength = preservedLen;
    this.dir = this.spawnDir;
    this.headingIdx = fineIndexFromCardinal(this.spawnDir);
    this.headingAngle = FINE_DIRS[this.headingIdx].angle;
    this.steerTarget = this.headingIdx;
    this.turnSign = 0;
    this.lastTurnSign = 1;
    this.lastPathHeading = this.headingIdx;
    this.visualAngle = this.headingAngle;
    this.turnDistAccum = 1.0;
    this.x = this.spawnPos.x;
    this.z = this.spawnPos.z;
    this.vx = 0;
    this.vz = 0;

    // Lay out preserved length behind spawnPos, folding neatly inside pitch bounds if very long
    const d = DIRS[this.dir];
    const maxBack = Math.max(1.0, state.HALF_W - 1.6 - Math.abs(this.x));
    if (this.bodyLength <= maxBack) {
      this.points = [
        { x: this.x, z: this.z },
        { x: this.x - d.x * this.bodyLength, z: this.z - d.z * this.bodyLength }
      ];
    } else {
      const backX = this.x - d.x * maxBack;
      const rem = this.bodyLength - maxBack;
      const foldZDir = this.z >= 0 ? -1 : 1;
      const maxFoldZ = Math.max(1.0, state.HALF_H - 1.6 - Math.abs(this.z) + state.HALF_H - 1.6);
      const foldLen = Math.min(rem, maxFoldZ);
      const endZ = Math.max(-state.HALF_H + 1.6, Math.min(state.HALF_H - 1.6, this.z + foldZDir * foldLen));
      this.points = [
        { x: this.x, z: this.z },
        { x: backX, z: this.z },
        { x: backX, z: endZ }
      ];
    }
    this.rebuildContinuousBody();
    this.group.visible = true;
  }

  // 转向意图（四向按键 / 触屏摇杆 / AI 选向）：目标永远是四向航向之一；返回是否被接受（供输入状态层重试/缓冲消费）
  requestTurn(newDir, immediate = false) {
    if (newDir === null || newDir === undefined) return false;
    return this.requestSteer(fineIndexFromCardinal(newDir));
  }

  // 四向锁定操舵：目标只能是四向航向（0/30/60/90 细索引）；传入任意其它细索引一律吸附到最近的四向。
  // 输入接受只比较离散四向索引（cardinal），不读取 headingAngle / 偏航角：
  //   同向返回 true；相邻 90° 立即接受并按顺时针/逆时针设置 turnSign；对向（索引差 2）返回 false 且不改变操舵目标。
  // 接受的目标只决定「朝哪转」，真实圆弧由固定 TURN_RADIUS 决定。
  requestSteer(fineIdx) {
    if (typeof fineIdx !== 'number' || !Number.isFinite(fineIdx)) return false;
    const raw = ((Math.round(fineIdx) % DIR_COUNT) + DIR_COUNT) % DIR_COUNT;
    const requested = cardinalFromFine(raw);
    const target = fineIndexFromCardinal(requested);
    const current = cardinalFromFine(this.steerTarget);
    const diff = (requested - current + 4) % 4;
    if (diff === 2) {
      // 180° 直接回头（离散对向）禁止：不改变 steerTarget / turnSign，返回 false 让输入层知道本次请求未被接受。
      return false;
    }
    if (diff === 0) {
      this.steerTarget = target;
      return true;
    }
    this.turnSign = diff === 1 ? 1 : -1;
    this.steerTarget = target;
    return true;
  }

  trimPolylineToLength() {
    let remaining = this.bodyLength;
    const trimmed = [this.points[0]];
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 1e-6) continue;
      if (segLen >= remaining) {
        const t = remaining / segLen;
        trimmed.push({
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t
        });
        remaining = 0;
        break;
      } else {
        trimmed.push(b);
        remaining -= segLen;
      }
    }
    if (trimmed.length < 2) {
      const d = DIRS[this.dir];
      trimmed.push({ x: this.x - d.x * 0.4, z: this.z - d.z * 0.4 });
    }
    this.points = trimmed;
  }

  // 自咬判定（几何与 physics.js 旧自咬死亡检测一致）：候选蛇头位置 (px,pz) 是否压到自己的蛇身。
  // 跳过头后 2.25 单位的脖子，保证真实转弯圆弧不被误判。
  hitsOwnBody(px, pz) {
    if (this.bodyLength <= 3.2) return false;
    const selfHitR = SNAKE_HEAD_R * 0.72 + SNAKE_BODY_R * 0.68;
    const selfHitRSq = selfHitR * selfHitR;
    const skipNeck = 2.25;
    let acc = 0;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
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
      if (distToSegmentSq(px, pz, ax, az, b.x, b.z) < selfHitRSq) return true;
      acc += segLen;
    }
    return false;
  }

  // Build a smooth, seamless continuous 3D tube mesh along the 4-direction polyline
  rebuildContinuousBody() {
    // 1. 蛇身折线就是真实航向逐帧落点的轨迹（细网格圆弧），按弧长等距重采样成管状脊柱（完整落在 MAX_TUBE_RINGS 预算内）
    const raw = this.points;
    let totalLen = 0;
    for (let i = 1; i < raw.length; i++) totalLen += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].z - raw[i - 1].z);
    const ringStep = Math.max(0.28, totalLen / (MAX_TUBE_RINGS - 1));
    const spine = [];
    if (raw.length >= 2 && totalLen > 1e-4) {
      spine.push({ x: raw[0].x, z: raw[0].z });
      let nextDist = ringStep;
      let walked = 0;
      for (let i = 1; i < raw.length && spine.length < MAX_TUBE_RINGS; i++) {
        const a = raw[i - 1], b = raw[i];
        const seg = Math.hypot(b.x - a.x, b.z - a.z);
        if (seg < 1e-6) continue;
        while (nextDist <= walked + seg + 1e-9 && spine.length < MAX_TUBE_RINGS) {
          const t = (nextDist - walked) / seg;
          spine.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
          nextDist += ringStep;
        }
        walked += seg;
      }
      const tailP = raw[raw.length - 1];
      const lastP = spine[spine.length - 1];
      if (spine.length < MAX_TUBE_RINGS && Math.hypot(tailP.x - lastP.x, tailP.z - lastP.z) > 1e-4) {
        spine.push({ x: tailP.x, z: tailP.z });
      }
      if (spine.length < 2) spine.push({ x: tailP.x, z: tailP.z });
    } else {
      const fd0 = FINE_DIRS[this.headingIdx];
      spine.push({ x: this.x, z: this.z }, { x: this.x - fd0.x * 0.4, z: this.z - fd0.z * 0.4 });
    }

    // Compute cumulative arc length along spine
    const arc = [0];
    for (let i = 1; i < spine.length; i++) {
      arc.push(arc[i - 1] + Math.hypot(spine[i].x - spine[i - 1].x, spine[i].z - spine[i - 1].z));
    }
    const totalArc = Math.max(0.01, arc[arc.length - 1]);

    // 2. Sweep continuous cross-section rings IN-PLACE into pre-allocated VBOs (zero allocation, zero GC!)
    const numRings = Math.min(spine.length, MAX_TUBE_RINGS);
    const positions = this._posArr;
    const normals = this._normArr;
    const colors = this._colArr;
    const indices = this._idxArr;

    if (!this._cTmp) this._cTmp = new THREE.Color();
    const cTmp = this._cTmp;

    for (let i = 0; i < numRings; i++) {
      const p = spine[i];
      let tx, tz;
      if (i === 0) {
        tx = spine[1].x - spine[0].x;
        tz = spine[1].z - spine[0].z;
      } else if (i === numRings - 1) {
        tx = spine[i].x - spine[i - 1].x;
        tz = spine[i].z - spine[i - 1].z;
      } else {
        tx = spine[i + 1].x - spine[i - 1].x;
        tz = spine[i + 1].z - spine[i - 1].z;
      }
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen; tz /= tLen;
      const rx = -tz;
      const rz = tx;

      const frac = arc[i] / totalArc;
      const taper = frac > 0.72 ? 1 - ((frac - 0.72) / 0.28) * 0.58 : 1.0;
      const radX = SNAKE_BODY_R * taper;
      const radY = SNAKE_BODY_R * 0.80 * taper;
      const centerY = radY + 0.04;

      if (this.buffs.power > 0) {
        // 火焰爆射持续期间：沿蛇身脉动的队伍色火焰（蓝队冰蓝/青、红队橙红），既醒目又能一眼分清队伍
        const firePulse = 0.5 + 0.5 * Math.sin(arc[i] * 3.8);
        cTmp.copy(this.cPrimary).lerp(this.cPower, 0.45 + firePulse * 0.55);
      } else if (this.boosting) {
        const pulse = 0.5 + 0.5 * Math.sin(arc[i] * 2.4);
        cTmp.copy(this.cBoost).lerp(this.cPrimary, pulse * 0.35);
      } else {
        const stripe = Math.floor(arc[i] / 1.15) % 2 === 0;
        cTmp.copy(stripe ? this.cPrimary : this.cSecondary);
      }

      for (let j = 0; j < RADIAL_SEGS; j++) {
        const cosT = RADIAL_COS[j];
        const sinT = RADIAL_SIN[j];
        const idx = (i * RADIAL_SEGS + j) * 3;
        positions[idx] = p.x + rx * cosT * radX;
        positions[idx + 1] = Math.max(0.03, centerY + sinT * radY);
        positions[idx + 2] = p.z + rz * cosT * radX;

        normals[idx] = rx * cosT;
        normals[idx + 1] = sinT;
        normals[idx + 2] = rz * cosT;

        colors[idx] = cTmp.r;
        colors[idx + 1] = cTmp.g;
        colors[idx + 2] = cTmp.b;
      }
    }

    // Tail cap tip vertex
    const tailP = spine[numRings - 1];
    const tipIdx = numRings * RADIAL_SEGS;
    positions[tipIdx * 3] = tailP.x;
    positions[tipIdx * 3 + 1] = 0.26;
    positions[tipIdx * 3 + 2] = tailP.z;
    normals[tipIdx * 3] = 0;
    normals[tipIdx * 3 + 1] = 1;
    normals[tipIdx * 3 + 2] = 0;
    colors[tipIdx * 3] = this.cSecondary.r;
    colors[tipIdx * 3 + 1] = this.cSecondary.g;
    colors[tipIdx * 3 + 2] = this.cSecondary.b;

    let ptr = 0;
    for (let i = 0; i < numRings - 1; i++) {
      const rowA = i * RADIAL_SEGS;
      const rowB = (i + 1) * RADIAL_SEGS;
      for (let j = 0; j < RADIAL_SEGS; j++) {
        const jNext = (j + 1) % RADIAL_SEGS;
        indices[ptr++] = rowA + j;
        indices[ptr++] = rowB + j;
        indices[ptr++] = rowB + jNext;
        indices[ptr++] = rowA + j;
        indices[ptr++] = rowB + jNext;
        indices[ptr++] = rowA + jNext;
      }
    }

    const lastRow = (numRings - 1) * RADIAL_SEGS;
    for (let j = 0; j < RADIAL_SEGS; j++) {
      const jNext = (j + 1) % RADIAL_SEGS;
      indices[ptr++] = lastRow + j;
      indices[ptr++] = tipIdx;
      indices[ptr++] = lastRow + jNext;
    }

    this._posAttr.needsUpdate = true;
    this._normAttr.needsUpdate = true;
    this._colAttr.needsUpdate = true;
    this._idxAttr.needsUpdate = true;
    this.bodyGeo.setDrawRange(0, ptr);

    // Update head transform (exact same centerY as tube ring i=0 for seamless join)
    const headCenterY = SNAKE_HEAD_CENTER_Y;
    this.headGroup.position.set(this.x, headCenterY, this.z);
    this.headGroup.rotation.y = -this.visualAngle;
    if (this.buffs.power > 0) {
      // 蛇头保留队伍色：在队伍主色与队伍火焰色之间脉动（蓝队青蓝、红队橙红）
      const hp = 0.5 + 0.5 * Math.sin(performance.now() * 0.012);
      this.headMat.color.copy(this.cPrimary).lerp(this.cPower, 0.7 + hp * 0.3);
    } else {
      this.headMat.color.copy(this.boosting ? this.cBoost : this.cPrimary);
    }
    this.shieldMesh.visible = this.buffs.shield > 0;
  }

  grow(amount = 1.6) {
    this.bodyLength = Math.min(MAX_BODY_LEN, this.bodyLength + amount);
  }

  severTail() {
    if (!this.alive || this.bodyLength < 5.0 || this.severCooldown > 0) return false;
    const keepLen = Math.max(START_BODY_LEN, this.bodyLength * 0.5);
    // Sample obstacle blocks along the severed back half of the polyline
    let acc = 0;
    let nextDrop = keepLen + 0.6;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i], b = this.points[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 1e-5) continue;
      while (nextDrop <= acc + segLen) {
        const t = (nextDrop - acc) / segLen;
        const bx = a.x + (b.x - a.x) * t;
        const bz = a.z + (b.z - a.z) * t;
        const blkMat = new THREE.MeshLambertMaterial({
          color: this.primaryHex,
          emissive: this.primaryHex,
          emissiveIntensity: 0.25
        });
        const ry = Math.random() * 0.6;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.92, 1.12), blkMat);
        mesh.position.set(bx, 0.50, bz);
        mesh.rotation.y = ry;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);
        state.severedBlocks.push({ x: bx, z: bz, r: 0.72, ry, mesh, age: 0, maxAge: Infinity, ownerId: this.id, safeTimer: 0.65 }); // 不随时间消失；被蛇吃掉或球接触时移除
        nextDrop += 1.25;
      }
      acc += segLen;
    }
    this.bodyLength = keepLen;
    this.trimPolylineToLength();
    // 断尾穿障：冲刺期间无视一切障碍（含自己的身体、弹柱、大便、断尾块与其他蛇），
    // 避免在包围圈/狭窄角落断尾后仍被自己或障碍卡死；结束时若仍重叠则按正常规则处理。
    this.severGhostTimer = SEVER_GHOST_TIME;
    this.invulnTimer = Math.max(this.invulnTimer, SEVER_GHOST_TIME);
    this.dashTimer = SEVER_DASH_TIME;
    this.severCooldown = 6.0;
    sfx.play('powerup');
    spawnParticles(this.x, 1.0, this.z, 0xfacc15, 12, 9);
    hooks.addFeed(`✂️ ${this.name} 断尾求生！留下路障并获得爆发冲刺`);
    return true;
  }

  getTailPos() {
    return this.points[this.points.length - 1] || { x: this.x, z: this.z };
  }

  die(reasonText, statKey) {
    if (!this.alive) return;
    if (this.buffs.shield > 0) {
      this.buffs.shield = 0;
      this.invulnTimer = 1.0;
      spawnParticles(this.x, 1.0, this.z, 0x38bdf8, 16, 10);
      sfx.play('bounce');
      hooks.addFeed(`🛡️ ${this.name} 护盾抵消致命一击!`);
      return;
    }

    this.alive = false;
    this.respawnTimer = 2.6;
    this.group.visible = false;
    sfx.play('die');
    state.screenShake = Math.max(state.screenShake, 0.35);

    spawnParticles(this.x, 1.0, this.z, this.primaryHex, 18, 11);
    const tail = this.getTailPos();
    spawnFood(this.x, this.z, false);
    if (this.bodyLength > 4.5) {
      spawnFood((this.x + tail.x) * 0.5, (this.z + tail.z) * 0.5, false);
    }

    if (statKey && state.stats[statKey] !== undefined) state.stats[statKey]++;
    hooks.addFeed(reasonText);
  }

  update(dt) {
    if (!this.alive) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.resetPosition();
        spawnParticles(this.x, 1, this.z, this.primaryHex, 10, 6);
      }
      return;
    }

    if (this.invulnTimer > 0) this.invulnTimer -= dt;
    if (this.kickImmunity > 0) this.kickImmunity -= dt;
    if (this.aiTurnCooldown > 0) this.aiTurnCooldown -= dt;
    if (this.aiThinkTimer > 0) this.aiThinkTimer -= dt;
    if (this.severCooldown > 0) this.severCooldown -= dt;
    if (this.severGhostTimer > 0) this.severGhostTimer = Math.max(0, this.severGhostTimer - dt);
    if (this.dashTimer > 0) this.dashTimer -= dt;

    for (const k of ['power', 'shield', 'magnet']) {
      if (this.buffs[k] > 0) this.buffs[k] = Math.max(0, this.buffs[k] - dt);
    }

    this.group.visible = this.invulnTimer <= 0 || Math.floor(this.invulnTimer * 14) % 2 === 0;

    // Determine boost intent & AI 4-direction steering (supports local p1/p2 & online multi-player IDs)
    let wantsBoost = false;
    if (this.controller === 'p1' || this.controller === 'host') {
      wantsBoost = inputState.p1Boost;
      // 触屏摇杆方向由 src/ui.js 的 syncHeldTurnOnRespawn 每帧统一对账，避免与键盘/联机输入双入口冲突
    } else if (this.controller === 'p2') {
      wantsBoost = inputState.p2Boost;
    } else if (this.controller !== 'ai') {
      wantsBoost = !!(net.guestConns[this.controller] && net.guestConns[this.controller].boost);
    } else {
      // Throttle AI thinking to ~30Hz so 60Hz physics stays ultra-fast with zero frame drops
      if (this.aiThinkTimer <= 0) {
        this.aiThinkTimer = 0.083;
        const ai = computeAI(this);
        const cfg = aiConfig[this.team];
        const baseCd = cfg.iq === 1 ? 0.28 : cfg.iq === 2 ? 0.16 : cfg.iq === 3 ? 0.09 : 0.045;
        if (ai.dir !== null && (ai.urgent || this.aiTurnCooldown <= 0)) {
          this.requestTurn(ai.dir);
          if (ai.dir !== this.dir) this.aiTurnCooldown = ai.urgent ? Math.min(0.045, baseCd) : baseCd;
        }
        this.cachedAiBoost = !!ai.boost;
      }
      wantsBoost = this.cachedAiBoost;
    }

    // 火焰爆射=无限加速状态：buff期间强制 boosting（自动加速、不耗长度、不掉便便、无视短身限制）。
    // 普通加速(手动Space/AI)仍受 MIN_BOOST_LEN 限制并消耗 bodyLength + 拉便便。
    const infiniteBoost = this.buffs.power > 0;
    const canBoost = this.bodyLength > MIN_BOOST_LEN;
    this.boosting = infiniteBoost || (wantsBoost && canBoost);

    if (infiniteBoost) {
      this.boostPoopTimer = 0; // 吃火焰爆射期间不掉便便，也不消耗长度
    } else if (this.boosting) {
      this.bodyLength = Math.max(MIN_BOOST_LEN, this.bodyLength - BOOST_SHRINK_RATE * dt);
      this.boostPoopTimer += dt;
      if (this.boostPoopTimer >= POOP_INTERVAL) {
        this.boostPoopTimer = 0;
        const tail = this.getTailPos();
        spawnPoop(
          Math.max(-state.HALF_W + 1.2, Math.min(state.HALF_W - 1.2, tail.x)),
          Math.max(-state.HALF_H + 1.2, Math.min(state.HALF_H - 1.2, tail.z)),
          this.id
        );
      }
      if (this.bodyLength <= MIN_BOOST_LEN) {
        this.boosting = false;
      }
    } else {
      this.boostPoopTimer = Math.max(0, this.boostPoopTimer - dt * 0.5);
    }

    // Move along the real heading — balanced diminishing-returns length speed bonus
    const frozen = state.freezeTeamTimer[this.team] > 0;
    const lengthSpeedBonus = Math.min(5.2, Math.sqrt(Math.max(0, this.bodyLength - START_BODY_LEN)) * 1.15);
    let speed = (this.boosting ? SNAKE_BOOST_SPEED : SNAKE_BASE_SPEED) + lengthSpeedBonus;
    if (this.dashTimer > 0) speed *= 1.45;
    if (frozen) speed *= 0.62;
    this.currentSpeed = speed;

    // ===== 真实转向 + 细网格子步积分：固定转弯半径 R（ω = v / R 走真实圆弧），航向量化到 DIR_COUNT 格（每格 3°）=====
    // 一帧总转角可能超过 3°（冲刺时更大），因此按 ≤3° 切成若干子步：每个子步转 ≤DIR_STEP、沿该细网格航向推进，
    // 每个 3° 格变化都把真实位置写入蛇身折线——整段圆弧上每一格 3° 都有采样点，撞击法向/切向逐格连续变化（切削球）。
    const targetAngle = FINE_DIRS[this.steerTarget].angle;
    const maxStep = (speed / TURN_RADIUS) * dt;
    const turn = computeTurnDelta(this.headingAngle, this.steerTarget, this.turnSign, maxStep);
    const turnStep = turn.delta;
    const subCount = Math.max(1, Math.ceil(Math.abs(turnStep) / (DIR_STEP * 0.999)));
    const subTurn = turnStep / subCount;
    const subDist = (speed * dt) / subCount;
    const pad = SNAKE_HEAD_R + 0.15;
    const boundW = state.suddenDeath ? Math.max(12, state.HALF_W - state.shrinkInset) : state.HALF_W;
    const boundH = state.suddenDeath ? Math.max(8, state.HALF_H - state.shrinkInset * 0.72) : state.HALF_H;
    const prevX = this.x, prevZ = this.z;
    let movedTotal = 0;

    for (let sub = 0; sub < subCount; sub++) {
      if (subTurn !== 0) {
        this.headingAngle += subTurn;
        this.headingAngle = ((this.headingAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      }
      const hidx = Math.round(this.headingAngle / DIR_STEP) % DIR_COUNT;
      const dd = FINE_DIRS[hidx];
      let nextX = Math.max(-boundW + pad, Math.min(boundW - pad, this.x + dd.x * subDist));
      let nextZ = Math.max(-boundH + pad, Math.min(boundH - pad, this.z + dd.z * subDist));

      // Keep snakes out of pinball bumper pillars（断尾穿障期间直接穿过弹柱）
      if (this.severGhostTimer <= 0) {
        for (const bmp of state.bumpers) {
          const dx = nextX - bmp.x, dz = nextZ - bmp.z;
          const dist = Math.hypot(dx, dz);
          const minD = bmp.r + SNAKE_HEAD_R + 0.08;
          if (dist < minD && dist > 1e-5) {
            nextX = bmp.x + (dx / dist) * minD;
            nextZ = bmp.z + (dz / dist) * minD;
          }
        }
      }

      // 自咬保护（玩家控制的蛇：p1 / p2 / 联机玩家）：禁止咬到自己——下一步会压到自己蛇身时，
      // 参照撞边一样原地停下（位置不推进），航向仍可在后续子步继续打方向，转开后就能走；不会死亡。
      // AI 蛇不在此列，自咬照常死亡（由 physics.js 负责判定）。
      // 断尾穿障期间同样直接穿过自己的身体（否则被自己围住时断尾也会原地卡死）。
      if (this.severGhostTimer <= 0 && this.controller !== 'ai' && this.hitsOwnBody(nextX, nextZ)) {
        nextX = this.x;
        nextZ = this.z;
      }

      const stepMoved = Math.hypot(nextX - this.x, nextZ - this.z);
      if (stepMoved > 1e-6) {
        // 细网格航向每变一格（≤3°），把当前真实位置作为转折点写入蛇身折线：有宽度的蛇身沿真实转弯圆弧对齐
        if (hidx !== this.lastPathHeading) {
          this.points[0] = { x: this.x, z: this.z };
          this.points.splice(1, 0, { x: this.x, z: this.z });
          this.lastPathHeading = hidx;
        }
        this.x = nextX;
        this.z = nextZ;
        this.points[0] = { x: this.x, z: this.z };
        movedTotal += stepMoved;
      }
    }

    if (turn.arrived) {
      if (this.turnSign !== 0) this.lastTurnSign = this.turnSign;
      this.turnSign = 0;
      this.headingAngle = targetAngle;
    } else {
      this.headingAngle = ((this.headingAngle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    }
    this.headingIdx = Math.round(this.headingAngle / DIR_STEP) % DIR_COUNT;
    this.dir = cardinalFromFine(this.headingIdx);
    this.visualAngle = FINE_DIRS[this.headingIdx].angle;
    this.vx = dt > 1e-5 ? (this.x - prevX) / dt : 0;
    this.vz = dt > 1e-5 ? (this.z - prevZ) / dt : 0;

    if (movedTotal > 1e-5) {
      this.turnDistAccum += movedTotal;
    } else {
      this.turnDistAccum = 1.0;
    }

    this.trimPolylineToLength();
  }

  destroy() {
    this.bodyGeo.dispose();
    scene.remove(this.group);
  }
}


export function clearEntities() {
  state.snakes.forEach(s => s.destroy()); state.snakes = [];
  state.foods.forEach(f => disposeFoodMesh(f.mesh)); state.foods = [];
  state.poops.forEach(p => disposePoopMesh(p.mesh)); state.poops = [];
  state.powerups.forEach(pu => disposePowerupMesh(pu.mesh)); state.powerups = [];
  state.particles.forEach(p => scene.remove(p.mesh)); state.particles = [];
  state.severedBlocks.forEach(b => disposeBlockMesh(b.mesh)); state.severedBlocks = [];
  state.activeEmotes.forEach(e => e.el.remove()); state.activeEmotes = [];
  if (hooks.hideReplayPowerups) hooks.hideReplayPowerups();
  extraBall.deactivate();
}

export function spawnTeams() {
  state.snakes.forEach(s => s.destroy());
  state.snakes = [];

  const zOffsets = state.teamSize === 1 ? [0] : state.teamSize === 2 ? [-state.HALF_H * 0.34, state.HALF_H * 0.34] : [-state.HALF_H * 0.50, 0, state.HALF_H * 0.50];
  const spawnXBase = state.HALF_W * 0.48;
  const spawnXStep = state.HALF_W * 0.11;
  const blueLobby = state.controlMode === 'online' ? net.lobbyPlayers.filter(p => p.team === 'blue') : [];
  const redLobby = state.controlMode === 'online' ? net.lobbyPlayers.filter(p => p.team === 'red') : [];
  const myNick = getMyNickname();

  for (let i = 0; i < state.teamSize; i++) {
    let ctrl = 'ai';
    let name = `蓝AI-${i + 1}`;
    if (state.controlMode === 'online') {
      if (blueLobby[i]) { ctrl = blueLobby[i].id; name = blueLobby[i].name; }
    } else if (state.controlMode === '2p') {
      if (i === 0) { ctrl = 'p1'; name = myNick || '蓝1P'; }
    } else {
      if (i === 0 && state.localSide === 'blue') { ctrl = 'p1'; name = myNick || '蓝1P'; }
    }
    state.snakes.push(new Snake({
      id: `blue_${i}`,
      name,
      team: 'blue',
      controller: ctrl,
      role: i === state.teamSize - 1 && state.teamSize > 1 ? 'defender' : 'striker',
      spawnPos: { x: -spawnXBase - (i % 2) * spawnXStep, z: zOffsets[i] },
      spawnDir: 0
    }));
  }

  for (let i = 0; i < state.teamSize; i++) {
    let ctrl = 'ai';
    let name = `红AI-${i + 1}`;
    if (state.controlMode === 'online') {
      if (redLobby[i]) { ctrl = redLobby[i].id; name = redLobby[i].name; }
    } else if (state.controlMode === '2p') {
      if (i === 0) { ctrl = 'p2'; name = '红2P'; }
    } else {
      if (i === 0 && state.localSide === 'red') { ctrl = 'p1'; name = myNick || '红1P'; }
    }
    state.snakes.push(new Snake({
      id: `red_${i}`,
      name,
      team: 'red',
      controller: ctrl,
      role: i === state.teamSize - 1 && state.teamSize > 1 ? 'defender' : 'striker',
      spawnPos: { x: spawnXBase + (i % 2) * spawnXStep, z: zOffsets[i] },
      spawnDir: 2
    }));
  }
}


hooks.clearEntities = clearEntities;
hooks.spawnTeams = spawnTeams;
