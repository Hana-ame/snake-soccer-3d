// ==================== Three.js 3D 场景、球场皮肤、缩圈围栏与镜头 ====================
import { FIELD_PRESETS, FIELD_THEMES, GOAL_DEPTH, POST_R, BALL_BASE_R, GOAL_HEIGHT, CAGE_HEIGHT, WALL_THICKNESS } from './config.js';
import { state, net, ball, extraBall, hooks } from './state.js';

// ==================== PROCEDURAL TEXTURES ====================
function createPitchTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 640;
  const ctx = c.getContext('2d');

  const stripes = 12;
  const sw = c.width / stripes;
  const isIce = state.fieldTheme === 'ice';
  if (isIce) {
    // 深夜冰面：深冰蓝底色，避免强光下过曝成一片白导致蛇/球/食物/场地线全部看不清
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#0d3349' : '#12435e';
      ctx.fillRect(i * sw, 0, sw + 1, c.height);
    }
    // 冰屑霜点与细划痕（低对比，不抢主体）
    ctx.fillStyle = 'rgba(224, 242, 254, 0.045)';
    for (let i = 0; i < 900; i++) {
      ctx.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
    }
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 45; i++) {
      const sx = Math.random() * c.width, sy = Math.random() * c.height;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (Math.random() - 0.5) * 90, sy + (Math.random() - 0.5) * 50);
      ctx.stroke();
    }
  } else if (state.fieldTheme === 'pinball') {
    ctx.fillStyle = '#0f1024';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = 'rgba(168, 85, 247, 0.24)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= c.width; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke();
    }
    for (let y = 0; y <= c.height; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(c.width, y); ctx.stroke();
    }
  } else {
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1e7e3c' : '#248f46';
      ctx.fillRect(i * sw, 0, sw + 1, c.height);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let i = 0; i < 1600; i++) {
      ctx.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
    }
  }

  ctx.strokeStyle = isIce ? 'rgba(224, 242, 254, 0.86)' : 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 6;
  const pad = 18;
  ctx.strokeRect(pad, pad, c.width - pad * 2, c.height - pad * 2);

  ctx.beginPath();
  ctx.moveTo(c.width / 2, pad);
  ctx.lineTo(c.width / 2, c.height - pad);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 85, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = isIce ? '#e0f2fe' : '#ffffff';
  ctx.beginPath();
  ctx.arc(c.width / 2, c.height / 2, 7, 0, Math.PI * 2);
  ctx.fill();

  const boxW = 140;
  const boxH = 290;
  ctx.strokeRect(pad, (c.height - boxH) / 2, boxW, boxH);
  ctx.strokeRect(c.width - pad - boxW, (c.height - boxH) / 2, boxW, boxH);

  const boxAlpha = isIce ? 0.32 : 0.24;
  const gradBlue = ctx.createLinearGradient(0, 0, 170, 0);
  gradBlue.addColorStop(0, `rgba(56, 189, 248, ${boxAlpha})`);
  gradBlue.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = gradBlue;
  ctx.fillRect(pad, (c.height - boxH) / 2, boxW, boxH);

  const gradRed = ctx.createLinearGradient(c.width, 0, c.width - 170, 0);
  gradRed.addColorStop(0, `rgba(244, 63, 94, ${boxAlpha})`);
  gradRed.addColorStop(1, 'rgba(244, 63, 94, 0)');
  ctx.fillStyle = gradRed;
  ctx.fillRect(c.width - pad - boxW, (c.height - boxH) / 2, boxW, boxH);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function createSoccerBallTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#111827';
  const spots = [
    [64, 64, 28], [192, 64, 28], [320, 64, 28], [448, 64, 28],
    [128, 128, 30], [256, 128, 30], [384, 128, 30], [0, 128, 30], [512, 128, 30],
    [64, 192, 28], [192, 192, 28], [320, 192, 28], [448, 192, 28]
  ];
  for (const [cx, cy, r] of spots) {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
  ctx.lineWidth = 3;
  for (let x = 0; x < 512; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }

  return new THREE.CanvasTexture(c);
}

// ==================== THREE.JS SCENE SETUP ====================
export const container = document.getElementById('canvas-container');
export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1320);
scene.fog = new THREE.Fog(0x0b1320, 95, 240);

export const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.5, 300);
camera.position.set(0, 52, 38);
camera.lookAt(0, 0, 1);

export const isTouchDevice = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window) || ((navigator.maxTouchPoints || 0) > 0);
export const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouchDevice ? 1.0 : 1.25));
renderer.shadowMap.enabled = false;
container.appendChild(renderer.domElement);

const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x14532d, 0.88);
scene.add(hemiLight);

export const dirLight = new THREE.DirectionalLight(0xffffff, 0.92);
dirLight.position.set(16, 42, 22);
scene.add(dirLight);

// ==================== BUILD STADIUM ====================
export const stadiumGroup = new THREE.Group();
scene.add(stadiumGroup);

export function buildStadium() {
  const disposeMaterial = mat => {
    if (!mat) return;
    if (mat.map) { try { mat.map.dispose(); } catch (_) {} }
    try { mat.dispose(); } catch (_) {}
  };
  while (stadiumGroup.children.length > 0) {
    const child = stadiumGroup.children[0];
    stadiumGroup.remove(child);
    child.traverse(o => {
      if (o.geometry) { try { o.geometry.dispose(); } catch (_) {} }
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(disposeMaterial);
        else disposeMaterial(o.material);
      }
    });
  }

  const apronGeo = new THREE.BoxGeometry(state.FIELD_W + 22, 1.2, state.FIELD_H + 18);
  const apronMat = new THREE.MeshLambertMaterial({ color: 0x0f172a });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.position.y = -0.65;
  apron.receiveShadow = true;
  stadiumGroup.add(apron);

  const pitchGeo = new THREE.PlaneGeometry(state.FIELD_W, state.FIELD_H);
  const pitchMat = new THREE.MeshLambertMaterial({
    map: createPitchTexture()
  });
  const pitch = new THREE.Mesh(pitchGeo, pitchMat);
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  stadiumGroup.add(pitch);

  const wallMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
  const wallH = 1.6;
  const wallT = WALL_THICKNESS;

  function addWall(x, z, w, depth, stripColor) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, depth), wallMat);
    m.position.set(x, wallH / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    stadiumGroup.add(m);

    const sMat = new THREE.MeshLambertMaterial({ color: stripColor, emissive: stripColor, emissiveIntensity: 0.45 });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w, 0.16, depth * 0.7), sMat);
    strip.position.set(x, wallH + 0.08, z);
    stadiumGroup.add(strip);
  }

  addWall(0, -state.HALF_H - wallT / 2, state.FIELD_W + wallT * 2, wallT, 0x94a3b8);
  addWall(0, state.HALF_H + wallT / 2, state.FIELD_W + wallT * 2, wallT, 0x94a3b8);

  const sideLen = state.HALF_H - state.GOAL_HALF_H;
  addWall(-state.HALF_W - wallT / 2, -(state.GOAL_HALF_H + sideLen / 2), wallT, sideLen, 0x38bdf8);
  addWall(-state.HALF_W - wallT / 2, +(state.GOAL_HALF_H + sideLen / 2), wallT, sideLen, 0x38bdf8);
  addWall(state.HALF_W + wallT / 2, -(state.GOAL_HALF_H + sideLen / 2), wallT, sideLen, 0xf43f5e);
  addWall(state.HALF_W + wallT / 2, +(state.GOAL_HALF_H + sideLen / 2), wallT, sideLen, 0xf43f5e);

  // 笼式围网（真实物理边界：从墙顶 wallH 一直到 CAGE_HEIGHT，与 physics.js 的碰撞盒一一对应）
  const fenceMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1, wireframe: true, transparent: true, opacity: 0.28 });
  const fenceTopMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1, wireframe: true, transparent: true, opacity: 0.10 });
  const FENCE_LOWER_TOP = 5.0; // 下段密网（1.6 → 5.0），上段继续延伸到 CAGE_HEIGHT 的高网（更淡）
  function addFencePanel(x, z, w, d, h, y, mat) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, Math.max(1, Math.round(w / 1.6)), 2, Math.max(1, Math.round(d / 1.6))), mat);
    f.position.set(x, y, z);
    stadiumGroup.add(f);
  }
  [-1, 1].forEach(sz => {
    const z = sz * (state.HALF_H + wallT / 2);
    addFencePanel(0, z, state.FIELD_W + wallT * 2, wallT, FENCE_LOWER_TOP - wallH, (FENCE_LOWER_TOP + wallH) / 2, fenceMat);
    addFencePanel(0, z, state.FIELD_W + wallT * 2, wallT, CAGE_HEIGHT - FENCE_LOWER_TOP, (CAGE_HEIGHT + FENCE_LOWER_TOP) / 2, fenceTopMat);
  });
  [-1, 1].forEach(sx => {
    const fx = sx * (state.HALF_W + wallT / 2);
    const sideCz = state.GOAL_HALF_H + sideLen / 2;
    [-1, 1].forEach(sz => {
      const z = sz * sideCz;
      addFencePanel(fx, z, wallT, sideLen, FENCE_LOWER_TOP - wallH, (FENCE_LOWER_TOP + wallH) / 2, fenceMat);
      addFencePanel(fx, z, wallT, sideLen, CAGE_HEIGHT - FENCE_LOWER_TOP, (CAGE_HEIGHT + FENCE_LOWER_TOP) / 2, fenceTopMat);
    });
    // 球门横梁上方的围网面板（横梁高度 → 围网顶）
    addFencePanel(fx, 0, wallT, state.GOAL_HALF_H * 2, CAGE_HEIGHT - GOAL_HEIGHT, (CAGE_HEIGHT + GOAL_HEIGHT) / 2, fenceMat);
  });

  function addGoal(side) {
    const sign = side === 'blue' ? -1 : 1;
    const gx = sign * state.HALF_W;
    const color = side === 'blue' ? 0x38bdf8 : 0xf43f5e;
    const postMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
    const goalH = GOAL_HEIGHT;

    [-state.GOAL_HALF_H, state.GOAL_HALF_H].forEach(zPos => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(POST_R, POST_R, goalH, 14), postMat);
      post.position.set(gx, goalH / 2, zPos);
      post.castShadow = true;
      stadiumGroup.add(post);
    });

    const bar = new THREE.Mesh(new THREE.CylinderGeometry(POST_R, POST_R, state.GOAL_HALF_H * 2, 14), postMat);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(gx, goalH, 0);
    bar.castShadow = true;
    stadiumGroup.add(bar);

    const netGeo = new THREE.BoxGeometry(GOAL_DEPTH, goalH, state.GOAL_HALF_H * 2);
    const netMat = new THREE.MeshLambertMaterial({
      color: color,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide
    });
    const net = new THREE.Mesh(netGeo, netMat);
    net.position.set(gx + sign * (GOAL_DEPTH / 2), goalH / 2, 0);
    stadiumGroup.add(net);

    const wire = new THREE.Mesh(
      new THREE.BoxGeometry(GOAL_DEPTH, goalH, state.GOAL_HALF_H * 2, 4, 4, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.3 })
    );
    wire.position.copy(net.position);
    stadiumGroup.add(wire);

    const gFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(GOAL_DEPTH, state.GOAL_HALF_H * 2),
      new THREE.MeshLambertMaterial({ color: color, emissive: color, emissiveIntensity: 0.25 })
    );
    gFloor.rotation.x = -Math.PI / 2;
    gFloor.position.set(gx + sign * (GOAL_DEPTH / 2), 0.02, 0);
    stadiumGroup.add(gFloor);
  }

  addGoal('blue');
  addGoal('red');

  const poleMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  [
    [-state.HALF_W - 3.5, -state.HALF_H - 3.5],
    [state.HALF_W + 3.5, -state.HALF_H - 3.5],
    [-state.HALF_W - 3.5, state.HALF_H + 3.5],
    [state.HALF_W + 3.5, state.HALF_H + 3.5]
  ].forEach(([px, pz]) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.4, 14, 8), poleMat);
    pole.position.set(px, 7, pz);
    stadiumGroup.add(pole);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 0.8), lampMat);
    lamp.position.set(px, 14, pz);
    lamp.lookAt(0, 0, 0);
    stadiumGroup.add(lamp);
  });

  // Pinball arena: 4 glowing neon elastic bumpers in midfield
  state.bumpers.length = 0;
  if (state.fieldTheme === 'pinball') {
    const bx = state.HALF_W * 0.28;
    const bz = state.HALF_H * 0.42;
    const bCoords = [[-bx, -bz], [bx, -bz], [-bx, bz], [bx, bz]];
    const bColors = [0x22d3ee, 0xe879f9, 0xe879f9, 0x22d3ee];
    bCoords.forEach(([x, z], idx) => {
      const col = bColors[idx];
      const bGroup = new THREE.Group();
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(1.55, 1.72, 2.2, 20),
        new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.65 })
      );
      cyl.position.y = 1.1;
      cyl.castShadow = true;
      const cap = new THREE.Mesh(
        new THREE.TorusGeometry(1.62, 0.16, 10, 24),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      cap.rotation.x = Math.PI / 2;
      cap.position.y = 2.15;
      bGroup.add(cyl, cap);
      bGroup.position.set(x, 0, z);
      stadiumGroup.add(bGroup);
      state.bumpers.push({ x, z, r: 1.70, mesh: bGroup, flash: 0 });
    });
  }
}

// Sudden Death shrinking red laser boundary rails（与 physics.js 的激光碰撞盒一一对应：
// 南北两条整段；东西两条在 |z| < GOAL_HALF_H 处留出球门口通道）
export const shrinkGroup = new THREE.Group();
shrinkGroup.visible = false;
scene.add(shrinkGroup);
const laserMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.82 });
const laserN = new THREE.Mesh(new THREE.BoxGeometry(1, 1.4, 0.35), laserMat);
const laserS = new THREE.Mesh(new THREE.BoxGeometry(1, 1.4, 0.35), laserMat);
const laserWn = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.4, 1), laserMat);
const laserWs = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.4, 1), laserMat);
const laserEn = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.4, 1), laserMat);
const laserEs = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.4, 1), laserMat);
shrinkGroup.add(laserN, laserS, laserWn, laserWs, laserEn, laserEs);

export function updateShrinkVisuals() {
  if (!state.suddenDeath || state.shrinkInset <= 0.05) {
    shrinkGroup.visible = false;
    return;
  }
  shrinkGroup.visible = true;
  const aw = Math.max(12, state.HALF_W - state.shrinkInset);
  const ah = Math.max(8, state.HALF_H - state.shrinkInset * 0.72);
  const GH = state.GOAL_HALF_H;
  laserN.scale.set(aw * 2 + 0.7, 1, 1); laserN.position.set(0, 0.70, -ah - 0.175);
  laserS.scale.set(aw * 2 + 0.7, 1, 1); laserS.position.set(0, 0.70, ah + 0.175);
  const segLen = Math.max(0.001, ah - GH);
  const zc = (ah + GH) / 2;
  const showSeg = ah > GH + 0.01;
  for (const [mesh, sx, sz] of [[laserWn, -1, -1], [laserWs, -1, 1], [laserEn, 1, -1], [laserEs, 1, 1]]) {
    mesh.visible = showSeg;
    mesh.scale.set(1, 1, segLen);
    mesh.position.set(sx * (aw + 0.175), 0.70, sz * zc);
  }
}

export function updateFieldSizeButtons() {
  document.querySelectorAll('.fsize-btn').forEach(b => {
    const active = b.dataset.fsize === state.fieldSizeKey;
    b.className = `fsize-btn px-3 py-1.5 rounded-xl text-xs font-bold transition ${
      active ? 'bg-amber-500 text-slate-950 shadow' : 'bg-white/10 text-slate-300 hover:bg-white/15'
    }`;
  });
}


export function updateFieldThemeButtons() {
  document.querySelectorAll('.ftheme-btn').forEach(b => {
    const active = b.dataset.ftheme === state.fieldTheme;
    b.className = `ftheme-btn px-3 py-1.5 rounded-xl text-xs font-bold transition ${
      active ? 'bg-emerald-500 text-slate-950 shadow' : 'bg-white/10 text-slate-300 hover:bg-white/15'
    }`;
  });
}

export function setFieldTheme(themeKey) {
  if (!FIELD_THEMES[themeKey]) return;
  state.fieldTheme = themeKey;
  buildStadium();
  updateFieldThemeButtons();
}

export function setFieldSize(sizeKey) {
  if (!FIELD_PRESETS[sizeKey]) return;
  state.fieldSizeKey = sizeKey;
  const p = FIELD_PRESETS[sizeKey];
  state.FIELD_W = p.w;
  state.FIELD_H = p.h;
  state.HALF_W = state.FIELD_W / 2;
  state.HALF_H = state.FIELD_H / 2;
  state.baseGoalHalfH = p.goalHalfH;
  state.GOAL_HALF_H = state.baseGoalHalfH;
  state.foodInitCount = p.foodInit;
  state.foodMaxCount = p.foodMax;

  // Lighting stays static & shadow-free for locked 60fps across all devices

  buildStadium();
  updateFieldSizeButtons();
}

buildStadium();

// ==================== SHARED GEOMETRIES ====================
export const eyeWhiteGeo = new THREE.SphereGeometry(0.22, 10, 10);
export const eyePupilGeo = new THREE.SphereGeometry(0.11, 8, 8);
export const foodGeo = new THREE.OctahedronGeometry(0.62, 1);
export const particleGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);

export const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
export const eyePupilMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
export const poopMat = new THREE.MeshLambertMaterial({ color: 0x6b3e1b });
export const poopHighlightMat = new THREE.MeshLambertMaterial({ color: 0x7c4a21 });


// ==================== SOCCER BALL ====================
export const contactShadowGeo = new THREE.CircleGeometry(1, 14);
contactShadowGeo.rotateX(-Math.PI / 2);
export const contactShadowMat = new THREE.MeshBasicMaterial({
  color: 0x020617,
  transparent: true,
  opacity: 0.34,
  depthWrite: false
});

export const ballGroup = new THREE.Group();
export const ballMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_BASE_R, 16, 12),
  new THREE.MeshLambertMaterial({ map: createSoccerBallTexture() })
);
ballGroup.add(ballMesh);

const ballShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
ballShadow.scale.setScalar(BALL_BASE_R * 1.12);
ballShadow.position.y = -BALL_BASE_R + 0.03;
ballGroup.add(ballShadow);

export const ballRing = new THREE.Mesh(
  new THREE.RingGeometry(BALL_BASE_R + 0.15, BALL_BASE_R + 0.45, 32),
  new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0 })
);
ballRing.rotation.x = -Math.PI / 2;
ballRing.position.y = -BALL_BASE_R + 0.08;
ballGroup.add(ballRing);
scene.add(ballGroup);


export const extraBallGroup = new THREE.Group();
export const extraBallMesh = new THREE.Mesh(
  new THREE.SphereGeometry(BALL_BASE_R, 16, 12),
  new THREE.MeshLambertMaterial({ map: createSoccerBallTexture(), color: 0xfde047 })
);
extraBallGroup.add(extraBallMesh);
const extraBallShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
extraBallShadow.scale.setScalar(BALL_BASE_R * 1.12);
extraBallShadow.position.y = -BALL_BASE_R + 0.03;
extraBallGroup.add(extraBallShadow);
export const extraBallRing = new THREE.Mesh(
  new THREE.RingGeometry(BALL_BASE_R + 0.15, BALL_BASE_R + 0.45, 32),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
);
extraBallRing.rotation.x = -Math.PI / 2;
extraBallRing.position.y = -BALL_BASE_R + 0.06;
extraBallGroup.add(extraBallRing);
extraBallGroup.visible = false;
scene.add(extraBallGroup);


// ==================== CAMERA UPDATE ====================
const camTarget = new THREE.Vector3(0, 0, 0);
const _projVec = new THREE.Vector3();
export function updateCamera(dt, t) {
  const scaleRatio = state.FIELD_W / 54;
  const edgeEl = document.getElementById('player-edge-arrow');
  if (state.gameState === 'menu') {
    camera.position.set(Math.sin(t * 0.25) * 26 * scaleRatio, 32 * scaleRatio, Math.cos(t * 0.25) * 32 * scaleRatio);
    camera.lookAt(0, 0, 0);
    if (edgeEl) edgeEl.classList.add('hidden');
    return;
  }

  let desiredPos, desiredLook;
  const myCtrl = state.controlMode === 'online' ? net.myId : 'p1';
  const p1 = state.snakes.find(s => s.controller === myCtrl);
  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  const aspectZoom = aspect < 1.35 ? Math.min(1.65, 1.35 / Math.max(0.65, aspect)) : 1.0;

  if (state.cameraMode === 'follow' && p1 && p1.alive) {
    const fx = p1.x * 0.82 + ball.x * 0.18;
    const fz = p1.z * 0.82 + ball.z * 0.18;
    const distPB = Math.hypot(ball.x - p1.x, ball.z - p1.z);
    const extraH = Math.min(12, distPB * 0.18);
    desiredPos = new THREE.Vector3(fx, (24 + (scaleRatio - 1) * 4 + extraH) * Math.sqrt(aspectZoom), fz + (20 + (scaleRatio - 1) * 3 + extraH * 0.75) * Math.sqrt(aspectZoom));
    desiredLook = new THREE.Vector3(fx, 0, fz);
  } else {
    // Blend ball + player position and dynamically pull back so player snake never leaves viewport
    const hasP1 = !!(p1 && p1.alive);
    const bx = hasP1 ? (ball.x * 0.22 + p1.x * 0.26) : (ball.x * 0.22);
    const bz = hasP1 ? (ball.z * 0.18 + p1.z * 0.24) : (ball.z * 0.18);
    let fitBoost = 1.0;
    if (hasP1) {
      const spreadX = Math.abs(p1.x - bx) / (state.HALF_W * 0.68);
      const spreadZ = Math.abs(p1.z - bz) / (state.HALF_H * 0.68);
      fitBoost = Math.max(1.0, Math.min(1.38, 0.90 + Math.max(spreadX, spreadZ) * 0.34));
    }
    const zoomOut = aspectZoom * fitBoost;
    desiredPos = new THREE.Vector3(bx, 39 * scaleRatio * zoomOut, 29 * scaleRatio * zoomOut + bz);
    desiredLook = new THREE.Vector3(bx, 0, bz + 0.5);
  }

  camera.position.lerp(desiredPos, Math.min(1, dt * 6));
  camTarget.lerp(desiredLook, Math.min(1, dt * 7));

  if (state.screenShake > 0) {
    state.screenShake = Math.max(0, state.screenShake - dt * 1.8);
    camera.position.x += (Math.random() - 0.5) * state.screenShake * 2.2;
    camera.position.y += (Math.random() - 0.5) * state.screenShake * 1.4;
  }

  camera.lookAt(camTarget);

  // Off-screen screen-edge arrow fallback if player snake ever reaches viewport border
  if (edgeEl && p1 && p1.alive && (state.gameState === 'playing' || state.gameState === 'goal_pause')) {
    _projVec.set(p1.x, 1.0, p1.z).project(camera);
    const offScreen = _projVec.z > 1 || Math.abs(_projVec.x) > 0.92 || Math.abs(_projVec.y) > 0.90;
    if (offScreen) {
      let sx = _projVec.z > 1 ? -_projVec.x : _projVec.x;
      let sy = _projVec.z > 1 ? -_projVec.y : _projVec.y;
      const maxAxis = Math.max(Math.abs(sx) / 0.90, Math.abs(sy) / 0.86, 1e-4);
      sx /= maxAxis;
      sy /= maxAxis;
      const px = (sx * 0.5 + 0.5) * window.innerWidth;
      const py = (-sy * 0.5 + 0.5) * window.innerHeight;
      edgeEl.style.left = `${px}px`;
      edgeEl.style.top = `${py}px`;
      const angleDeg = Math.atan2(-sy, sx) * (180 / Math.PI) + 90;
      const rotEl = document.getElementById('player-edge-rot');
      if (rotEl) rotEl.style.transform = `rotate(${angleDeg}deg)`;
      edgeEl.classList.remove('hidden');
    } else {
      edgeEl.classList.add('hidden');
    }
  } else if (edgeEl) {
    edgeEl.classList.add('hidden');
  }
}


ball.meshGroup = ballGroup;
ball.mesh = ballMesh;
ball.ring = ballRing;
ball.shadow = ballShadow;
extraBall.meshGroup = extraBallGroup;
extraBall.mesh = extraBallMesh;
extraBall.ring = extraBallRing;
extraBall.shadow = extraBallShadow;

hooks.onBallReset = () => {
  ballMesh.visible = true;
  ballGroup.visible = true;
  ballGroup.position.set(0, BALL_BASE_R, 0);
  ballGroup.scale.set(1, 1, 1);
  ballShadow.position.y = -BALL_BASE_R + 0.03;
  ballShadow.scale.setScalar(BALL_BASE_R * 1.12);
  ballRing.position.y = -BALL_BASE_R + 0.08;
  ballRing.material.opacity = 0;
  ballRing.material.color.setHex(0xf97316);
};
