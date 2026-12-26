// ==================== PeerJS P2P 多人联机大厅与状态同步 ====================
import {
  PEER_PREFIX, FIELD_PRESETS, FIELD_THEMES, AI_PRESETS, IQ_LABELS,
  MATCH_DURATION, SNAKE_BASE_SPEED, POWERUP_TYPES, BALL_BASE_R, FINE_DIRS, fineIndexFromCardinal
} from './config.js';
import { state, net, aiConfig, defaultNick, ball, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import { scene, ballGroup, extraBallGroup, setFieldSize, setFieldTheme, updateShrinkVisuals, buildStadium, contactShadowGeo, contactShadowMat } from './scene.js';
import { spawnFood, createPoopMesh } from './entities.js';

export function getMyNickname() {
  return (document.getElementById('input-nickname').value || '').trim().slice(0, 10) || defaultNick;
}


export function showOnlineEntryStatus(msg, isError = false) {
  const el = document.getElementById('online-entry-status');
  el.textContent = msg;
  el.className = `text-center text-xs font-semibold px-3 py-2 rounded-xl border ${
    isError
      ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
      : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
  }`;
  el.classList.remove('hidden');
}

export function destroyPeer() {
  if (net.hostConn) { try { net.hostConn.close(); } catch (_) {} net.hostConn = null; }
  for (const pid of Object.keys(net.guestConns)) {
    try { net.guestConns[pid].conn.close(); } catch (_) {}
  }
  net.guestConns = {};
  if (net.peer) { try { net.peer.destroy(); } catch (_) {} net.peer = null; }
  net.role = null;
  net.connected = false;
  net.roomCode = '';
  net.lobbyPlayers = [];
  net.myId = 'p1';
}

export function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export function sendToHost(data) {
  if (net.hostConn && net.hostConn.open) {
    try { net.hostConn.send(data); } catch (_) {}
  }
}

export function broadcastToGuests(data) {
  for (const pid of Object.keys(net.guestConns)) {
    const c = net.guestConns[pid].conn;
    if (c && c.open) {
      try { c.send(data); } catch (_) {}
    }
  }
}

export function openLobbyScreen() {
  document.getElementById('menu-overlay').classList.add('hidden');
  document.getElementById('lobby-overlay').classList.remove('hidden');
  document.getElementById('lobby-overlay').classList.add('flex');
  document.getElementById('lobby-room-code').textContent = net.roomCode;
  renderLobbyUI();
}

export function leaveLobbyToMenu() {
  destroyPeer();
  state.controlMode = '1p';
  document.getElementById('lobby-overlay').classList.add('hidden');
  document.getElementById('lobby-overlay').classList.remove('flex');
  document.getElementById('menu-overlay').classList.remove('hidden');
  document.getElementById('online-entry-status').classList.add('hidden');
}

export function renderLobbyUI() {
  const isHost = net.role === 'host';
  const bluePlayers = net.lobbyPlayers.filter(p => p.team === 'blue');
  const redPlayers = net.lobbyPlayers.filter(p => p.team === 'red');
  const me = net.lobbyPlayers.find(p => p.id === net.myId);

  document.getElementById('lobby-blue-count').textContent = `${bluePlayers.length}/${state.teamSize}`;
  document.getElementById('lobby-red-count').textContent = `${redPlayers.length}/${state.teamSize}`;

  const renderSlots = (containerId, list, team) => {
    const el = document.getElementById(containerId);
    const aiLabel = aiConfig[team].useCode ? '💻JS代码' : (AI_PRESETS[aiConfig[team].preset] ? AI_PRESETS[aiConfig[team].preset].label : '自定义');
    let html = '';
    for (let i = 0; i < state.teamSize; i++) {
      const p = list[i];
      if (p) {
        const isMe = p.id === net.myId;
        html += `<div class="flex items-center justify-between px-3 py-2 rounded-xl ${
          isMe ? 'bg-white/15 border border-white/30' : 'bg-white/5 border border-white/10'
        }">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs font-black text-white truncate">${p.isHost ? '👑 ' : ''}${p.name}</span>
            ${isMe ? '<span class="px-1.5 py-0.5 rounded bg-sky-500/30 text-sky-200 text-[10px] font-bold">你</span>' : ''}
          </div>
          <span class="text-[11px] font-bold shrink-0 ${p.isHost || p.ready ? 'text-emerald-300' : 'text-amber-300'}">
            ${p.isHost ? '房主' : (p.ready ? '✅ 已准备' : '⏳ 未准备')}
          </span>
        </div>`;
      } else {
        html += `<div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900/40 border border-dashed border-white/15 text-slate-400">
          <span class="text-xs font-semibold">🤖 AI 自动补位</span>
          <span class="text-[10px] text-slate-500">${aiLabel} · IQ${aiConfig[team].iq}</span>
        </div>`;
      }
    }
    el.innerHTML = html;
  };

  renderSlots('lobby-blue-slots', bluePlayers, 'blue');
  renderSlots('lobby-red-slots', redPlayers, 'red');

  const btnBlue = document.getElementById('btn-join-blue');
  const btnRed = document.getElementById('btn-join-red');
  const onBlue = me && me.team === 'blue';
  const onRed = me && me.team === 'red';
  btnBlue.textContent = onBlue ? '✓ 当前阵营' : (bluePlayers.length >= state.teamSize ? '已满' : '加入蓝队');
  btnBlue.disabled = onBlue || bluePlayers.length >= state.teamSize;
  btnBlue.className = `px-3 py-1 rounded-xl text-xs font-bold transition ${
    onBlue ? 'bg-sky-500/30 text-sky-200 cursor-default' :
    bluePlayers.length >= state.teamSize ? 'bg-white/5 text-slate-500 cursor-not-allowed' :
    'bg-sky-500 hover:bg-sky-400 text-slate-950'
  }`;

  btnRed.textContent = onRed ? '✓ 当前阵营' : (redPlayers.length >= state.teamSize ? '已满' : '加入红队');
  btnRed.disabled = onRed || redPlayers.length >= state.teamSize;
  btnRed.className = `px-3 py-1 rounded-xl text-xs font-bold transition ${
    onRed ? 'bg-rose-500/30 text-rose-200 cursor-default' :
    redPlayers.length >= state.teamSize ? 'bg-white/5 text-slate-500 cursor-not-allowed' :
    'bg-rose-500 hover:bg-rose-400 text-white'
  }`;

  document.querySelectorAll('.lobby-size-btn').forEach(b => {
    const sz = parseInt(b.dataset.lsize, 10);
    const active = sz === state.teamSize;
    b.disabled = !isHost;
    b.className = `lobby-size-btn px-2.5 py-1 rounded-lg font-bold transition ${
      active ? 'bg-emerald-500 text-slate-950' : 'bg-white/10 text-slate-300'
    } ${!isHost ? 'opacity-60 cursor-default' : 'hover:bg-white/20'}`;
  });
  document.querySelectorAll('.lobby-fsize-btn').forEach(b => {
    const active = b.dataset.lfsize === state.fieldSizeKey;
    b.disabled = !isHost;
    b.className = `lobby-fsize-btn px-2.5 py-1 rounded-lg font-bold transition ${
      active ? 'bg-amber-500 text-slate-950' : 'bg-white/10 text-slate-300'
    } ${!isHost ? 'opacity-60 cursor-default' : 'hover:bg-white/20'}`;
  });
  document.querySelectorAll('.lobby-ftheme-btn').forEach(b => {
    const active = b.dataset.lftheme === state.fieldTheme;
    b.disabled = !isHost;
    b.className = `lobby-ftheme-btn px-2 py-1 rounded-lg font-bold transition ${
      active ? 'bg-emerald-500 text-slate-950' : 'bg-white/10 text-slate-300'
    } ${!isHost ? 'opacity-60 cursor-default' : 'hover:bg-white/20'}`;
  });
  document.getElementById('btn-lobby-ai').classList.toggle('hidden', !isHost);

  document.getElementById('btn-lobby-start').classList.toggle('hidden', !isHost);
  const btnReady = document.getElementById('btn-lobby-ready');
  btnReady.classList.toggle('hidden', isHost);
  if (!isHost && me) {
    btnReady.textContent = me.ready ? '✅ 已准备（点击取消）' : '✋ 点击准备';
    btnReady.className = `shrink-0 px-6 py-3 rounded-2xl font-black text-sm shadow-lg transition ${
      me.ready ? 'bg-white/15 text-emerald-300 border border-emerald-400/40' : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
    }`;
  }

  document.getElementById('lobby-status-badge').textContent = `${net.lobbyPlayers.length} 名真人在线`;
}

export function broadcastLobbyState() {
  if (net.role !== 'host') return;
  renderLobbyUI();
  broadcastToGuests({
    t: 'lobby',
    teamSize: state.teamSize,
    fieldSizeKey: state.fieldSizeKey,
    fieldTheme: state.fieldTheme,
    players: net.lobbyPlayers,
    aiConfig: {
      blue: { preset: aiConfig.blue.preset, iq: aiConfig.blue.iq, useCode: aiConfig.blue.useCode },
      red: { preset: aiConfig.red.preset, iq: aiConfig.red.iq, useCode: aiConfig.red.useCode }
    }
  });
}

export function hostSwitchPlayerTeam(playerId, targetTeam) {
  const p = net.lobbyPlayers.find(x => x.id === playerId);
  if (!p || p.team === targetTeam) return;
  const count = net.lobbyPlayers.filter(x => x.team === targetTeam).length;
  if (count >= state.teamSize) return;
  p.team = targetTeam;
  broadcastLobbyState();
}

export function hostCreateRoom() {
  if (typeof Peer === 'undefined') {
    showOnlineEntryStatus('PeerJS 脚本加载失败，请检查网络连接。', true);
    return;
  }
  destroyPeer();
  state.controlMode = 'online';
  net.role = 'host';
  net.myId = 'host';
  net.roomCode = genRoomCode();
  showOnlineEntryStatus('正在创建房间并连接 PeerJS 服务器...');

  try {
    net.peer = new Peer(PEER_PREFIX + net.roomCode);
    net.peer.on('open', () => {
      net.connected = true;
      net.lobbyPlayers = [{
        id: 'host',
        name: getMyNickname(),
        team: 'blue',
        isHost: true,
        ready: true
      }];
      document.getElementById('online-entry-status').classList.add('hidden');
      openLobbyScreen();
    });

    net.peer.on('connection', conn => {
      const pid = 'g_' + Math.random().toString(36).slice(2, 7);
      net.guestConns[pid] = { conn, boost: false };

      conn.on('open', () => {
        const bCount = net.lobbyPlayers.filter(x => x.team === 'blue').length;
        const rCount = net.lobbyPlayers.filter(x => x.team === 'red').length;
        let autoTeam = rCount <= bCount ? 'red' : 'blue';
        if (net.lobbyPlayers.filter(x => x.team === autoTeam).length >= state.teamSize) {
          autoTeam = autoTeam === 'red' ? 'blue' : 'red';
        }
        if (net.lobbyPlayers.filter(x => x.team === autoTeam).length >= state.teamSize && state.teamSize < 3) {
          state.teamSize++;
        }
        net.lobbyPlayers.push({
          id: pid,
          name: '好友',
          team: autoTeam,
          isHost: false,
          ready: false
        });
        conn.send({ t: 'welcome', yourId: pid, roomCode: net.roomCode });
        broadcastLobbyState();
      });

      conn.on('data', msg => handleHostMessage(pid, msg));

      conn.on('close', () => {
        delete net.guestConns[pid];
        net.lobbyPlayers = net.lobbyPlayers.filter(x => x.id !== pid);
        if (state.gameState === 'menu' || !document.getElementById('lobby-overlay').classList.contains('hidden')) {
          broadcastLobbyState();
        } else {
          const s = state.snakes.find(x => x.controller === pid);
          if (s) {
            s.controller = 'ai';
            hooks.addFeed(`🔌 ${s.name} 掉线，已由 AI 接管`);
          }
        }
      });
    });

    net.peer.on('error', err => {
      showOnlineEntryStatus('创建房间失败：' + (err.type || err.message || '网络异常'), true);
    });
  } catch (e) {
    showOnlineEntryStatus('无法初始化 PeerJS：' + e.message, true);
  }
}

export function guestJoinRoom() {
  if (typeof Peer === 'undefined') {
    showOnlineEntryStatus('PeerJS 脚本加载失败，请检查网络连接。', true);
    return;
  }
  const raw = (document.getElementById('input-peer-code').value || '').trim().toUpperCase();
  if (!raw) {
    showOnlineEntryStatus('请先输入房主的 5 位房间码。', true);
    return;
  }
  destroyPeer();
  state.controlMode = 'online';
  net.role = 'guest';
  net.roomCode = raw;
  showOnlineEntryStatus(`正在加入房间 ${raw}...`);

  try {
    net.peer = new Peer();
    net.peer.on('open', () => {
      const conn = net.peer.connect(PEER_PREFIX + raw, { reliable: false });
      net.hostConn = conn;
      conn.on('open', () => {
        net.connected = true;
        sendToHost({ t: 'join', name: getMyNickname() });
      });
      conn.on('data', msg => handleGuestMessage(msg));
      conn.on('close', () => {
        net.connected = false;
        hooks.addFeed('🔌 与房主的连接已断开');
        leaveLobbyToMenu();
        showOnlineEntryStatus('与房主的连接已断开。', true);
      });
      conn.on('error', () => {
        showOnlineEntryStatus('P2P 连接异常，请确认房间码正确。', true);
      });
    });
    net.peer.on('error', err => {
      showOnlineEntryStatus('无法加入房间 ' + raw + '：' + (err.type || err.message || '请检查房间码'), true);
    });
  } catch (e) {
    showOnlineEntryStatus('无法初始化 PeerJS：' + e.message, true);
  }
}

export function handleHostMessage(pid, msg) {
  if (!msg || !msg.t) return;
  if (msg.t === 'join') {
    const p = net.lobbyPlayers.find(x => x.id === pid);
    if (p && msg.name) p.name = String(msg.name).slice(0, 10);
    broadcastLobbyState();
  } else if (msg.t === 'switch_team') {
    hostSwitchPlayerTeam(pid, msg.team === 'blue' ? 'blue' : 'red');
  } else if (msg.t === 'ready') {
    const p = net.lobbyPlayers.find(x => x.id === pid);
    if (p) { p.ready = !p.ready; broadcastLobbyState(); }
  } else if (msg.t === 'turn') {
    const s = state.snakes.find(x => x.controller === pid);
    if (s && s.alive) s.requestTurn(msg.dir, true);
  } else if (msg.t === 'sever') {
    const s = state.snakes.find(x => x.controller === pid);
    if (s && s.alive) s.severTail();
  } else if (msg.t === 'emote') {
    const s = state.snakes.find(x => x.controller === pid);
    if (s) hooks.triggerEmote(s.id, msg.emoji, false);
  } else if (msg.t === 'boost') {
    if (net.guestConns[pid]) net.guestConns[pid].boost = !!msg.on;
  }
}

export function broadcastStateToGuest() {
  if (net.role !== 'host' || Object.keys(net.guestConns).length === 0) return;
  broadcastToGuests({
    t: 'state',
    gs: state.gameState,
    time: Math.round(state.timeLeft * 10) / 10,
    sb: state.scoreBlue,
    sr: state.scoreRed,
    gb: Math.round(state.giantBallTimer * 10) / 10,
    ftb: Math.round(state.freezeTeamTimer.blue * 10) / 10,
    ftr: Math.round(state.freezeTeamTimer.red * 10) / 10,
    ball: [
      Math.round(ball.x * 100) / 100,
      Math.round(ball.z * 100) / 100,
      Math.round(ball.vx * 100) / 100,
      Math.round(ball.vz * 100) / 100,
      Math.round(ball.r * 100) / 100,
      Math.round(ball.y * 100) / 100,
      Math.round(ball.vy * 100) / 100,
      Math.round(ball.wx * 100) / 100,
      Math.round(ball.wy * 100) / 100,
      Math.round(ball.wz * 100) / 100
    ],
    eb: extraBall.active ? [
      Math.round(extraBall.x * 100) / 100,
      Math.round(extraBall.z * 100) / 100,
      Math.round(extraBall.r * 100) / 100,
      Math.round(extraBall.y * 100) / 100,
      Math.round(extraBall.vy * 100) / 100,
      Math.round(extraBall.vx * 100) / 100,
      Math.round(extraBall.vz * 100) / 100,
      Math.round(extraBall.wx * 100) / 100,
      Math.round(extraBall.wy * 100) / 100,
      Math.round(extraBall.wz * 100) / 100
    ] : null,
    sd: state.suddenDeath ? 1 : 0,
    si: Math.round(state.shrinkInset * 100) / 100,
    gh: state.GOAL_HALF_H,
    blocks: state.severedBlocks.map(blk => {
      const ry = (typeof blk.ry === 'number') ? blk.ry : (blk.mesh ? blk.mesh.rotation.y : 0);
      const col = blk.mesh && blk.mesh.material && blk.mesh.material.color ? blk.mesh.material.color.getHex() : 0xfacc15;
      return [Math.round(blk.x * 100) / 100, Math.round(blk.z * 100) / 100, Math.round(ry * 1000) / 1000, col];
    }),
    snakes: state.snakes.map(s => ({
      id: s.id,
      a: s.alive ? 1 : 0,
      x: Math.round(s.x * 100) / 100,
      z: Math.round(s.z * 100) / 100,
      d: s.dir,
      hd: s.headingIdx,
      b: s.boosting ? 1 : 0,
      l: Math.round(s.bodyLength * 10) / 10,
      sp: Math.round((s.currentSpeed || SNAKE_BASE_SPEED) * 10) / 10,
      iv: s.invulnTimer > 0 ? Math.round(s.invulnTimer * 10) / 10 : 0,
      rt: s.respawnTimer > 0 ? Math.round(s.respawnTimer * 10) / 10 : 0,
      bf: [Math.round(s.buffs.power * 10) / 10, Math.round(s.buffs.shield * 10) / 10, Math.round(s.buffs.magnet * 10) / 10],
      pts: s.points.map(p => [Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100])
    })),
    foods: state.foods.map(f => [Math.round(f.x * 10) / 10, Math.round(f.z * 10) / 10, f.value]),
    poops: state.poops.map(p => [Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10]),
    powerups: state.powerups.map(pu => [Math.round(pu.x * 10) / 10, Math.round(pu.z * 10) / 10, pu.spec.id])
  });
}

export function handleGuestMessage(msg) {
  if (!msg || !msg.t) return;
  if (msg.t === 'welcome') {
    net.myId = msg.yourId;
    net.roomCode = msg.roomCode;
    document.getElementById('online-entry-status').classList.add('hidden');
    openLobbyScreen();
  } else if (msg.t === 'lobby') {
    state.teamSize = msg.teamSize || 2;
    if (msg.fieldSizeKey && msg.fieldSizeKey !== state.fieldSizeKey) setFieldSize(msg.fieldSizeKey);
    if (msg.fieldTheme && msg.fieldTheme !== state.fieldTheme) setFieldTheme(msg.fieldTheme);
    net.lobbyPlayers = msg.players || [];
    if (msg.aiConfig) {
      aiConfig.blue = { ...msg.aiConfig.blue };
      aiConfig.red = { ...msg.aiConfig.red };
    }
    renderLobbyUI();
  } else if (msg.t === 'start') {
    state.teamSize = msg.teamSize || 2;
    if (msg.fieldSizeKey && msg.fieldSizeKey !== state.fieldSizeKey) setFieldSize(msg.fieldSizeKey);
    if (msg.fieldTheme && msg.fieldTheme !== state.fieldTheme) setFieldTheme(msg.fieldTheme);
    net.lobbyPlayers = msg.players || net.lobbyPlayers;
    startGuestMatch();
  } else if (msg.t === 'emote') {
    hooks.triggerEmote(msg.id, msg.emoji, false);
  } else if (msg.t === 'feed') {
    hooks.addFeed(msg.msg);
  } else if (msg.t === 'goal') {
    hooks.showGoalBanner(msg.team, msg.gi);
  } else if (msg.t === 'end') {
    state.scoreBlue = msg.sb; state.scoreRed = msg.sr; state.stats = msg.stats || state.stats;
    hooks.endMatch();
  } else if (msg.t === 'state') {
    applyGuestSnapshot(msg);
  }
}

export function startGuestMatch() {
  sfx.init();
  hooks.clearEntities();
  state.scoreBlue = 0;
  state.scoreRed = 0;
  state.timeLeft = MATCH_DURATION;
  state.giantBallTimer = 0;
  state.freezeTeamTimer = { blue: 0, red: 0 };

  const me = net.lobbyPlayers.find(p => p.id === net.myId);
  const myTeamLabel = me && me.team === 'blue' ? '蓝队' : '红队';
  const myColorCls = me && me.team === 'blue' ? 'text-sky-300' : 'text-rose-300';

  document.getElementById('score-blue').textContent = '0';
  document.getElementById('score-red').textContent = '0';
  document.getElementById('mode-badge').textContent = `${state.teamSize}v${state.teamSize} · ${FIELD_PRESETS[state.fieldSizeKey].label} · 🌐联机(${myTeamLabel})`;
  document.getElementById('hint-p2').classList.add('hidden');
  document.getElementById('hint-p1').innerHTML =
    `<strong class="${myColorCls}">🌐 你(${myTeamLabel}):</strong> WASD/方向键 四方向 · <kbd class="px-1.5 py-0.5 bg-white/10 rounded text-white">Space</kbd> 加速拉屎(需长度≥4)`;

  ball.reset();
  hooks.spawnTeams();

  document.getElementById('menu-overlay').classList.add('hidden');
  document.getElementById('lobby-overlay').classList.add('hidden');
  document.getElementById('lobby-overlay').classList.remove('flex');
  document.getElementById('pause-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.remove('flex');
  document.getElementById('center-banner').classList.add('hidden');
  const fw = document.getElementById('final-whistle');
  if (fw) fw.classList.remove('show');
  state.endSequence = null;
  document.getElementById('event-feed').innerHTML = '';

  state.gameState = 'playing';
  hooks.addFeed(`🌐 联机开战！你是${myTeamLabel}！`);
}

export function applyGuestSnapshot(st) {
  const wasGoalPause = state.gameState === 'goal_pause';
  if (state.gameState === 'menu' && st.gs === 'playing') startGuestMatch();
  if (st.gs === 'playing' && state.gameState === 'goal_pause') {
    document.getElementById('center-banner').classList.add('hidden');
    state.gameState = 'playing';
  }
  state.timeLeft = st.time;
  state.scoreBlue = st.sb;
  state.scoreRed = st.sr;
  document.getElementById('score-blue').textContent = state.scoreBlue;
  document.getElementById('score-red').textContent = state.scoreRed;
  state.giantBallTimer = st.gb;
  state.freezeTeamTimer.blue = st.ftb;
  state.freezeTeamTimer.red = st.ftr;

  // 缩圈加时赛 / 激光护栏 / 球门大小同步（让房客端与房主物理边界、视觉一致）
  const newSD = !!st.sd;
  const newSI = st.si || 0;
  if (state.suddenDeath !== newSD || Math.abs(state.shrinkInset - newSI) > 1e-4) {
    state.suddenDeath = newSD;
    state.shrinkInset = newSI;
    updateShrinkVisuals();
  }
  if (typeof st.gh === 'number' && Math.abs(state.GOAL_HALF_H - st.gh) > 1e-4) {
    state.GOAL_HALF_H = st.gh;
    buildStadium();
  }

  ball.x = st.ball[0]; ball.z = st.ball[1];
  ball.vx = st.ball[2]; ball.vz = st.ball[3];
  ball.r = st.ball[4];
  ball.y = st.ball.length > 5 ? st.ball[5] : ball.r;
  ball.vy = st.ball.length > 6 ? st.ball[6] : 0;
  ball.wx = st.ball.length > 7 ? st.ball[7] : 0;
  ball.wy = st.ball.length > 8 ? st.ball[8] : 0;
  ball.wz = st.ball.length > 9 ? st.ball[9] : 0;
  if (ball.y < ball.r) ball.y = ball.r;
  ballGroup.scale.setScalar(ball.r / BALL_BASE_R);
  ballGroup.position.set(ball.x, ball.y, ball.z);
  if (ball.shadow) {
    ball.shadow.position.y = 0.03 - ball.y;
    ball.shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - Math.max(0, ball.y - ball.r) * 0.055));
  }
  if (ball.ring) ball.ring.position.y = 0.08 - ball.y;

  // 双球金球同步（位置/速度/三维自转/高度），房客不再只看到一只球
  if (st.eb) {
    extraBall.active = true;
    extraBall.x = st.eb[0]; extraBall.z = st.eb[1]; extraBall.r = st.eb[2];
    extraBall.y = st.eb[3]; extraBall.vy = st.eb[4];
    extraBall.vx = st.eb[5]; extraBall.vz = st.eb[6];
    extraBall.wx = st.eb[7] || 0; extraBall.wy = st.eb[8] || 0; extraBall.wz = st.eb[9] || 0;
    if (extraBall.y < extraBall.r) extraBall.y = extraBall.r;
    extraBall.mesh.visible = true;
    extraBall.meshGroup.visible = true;
    extraBall.meshGroup.scale.setScalar(extraBall.r / BALL_BASE_R);
    extraBall.meshGroup.position.set(extraBall.x, extraBall.y, extraBall.z);
    if (extraBall.shadow) {
      extraBall.shadow.position.y = 0.03 - extraBall.y;
      extraBall.shadow.scale.setScalar(BALL_BASE_R * 1.12 * Math.max(0.5, 1 - Math.max(0, extraBall.y - extraBall.r) * 0.055));
    }
    if (extraBall.ring) extraBall.ring.position.y = 0.08 - extraBall.y;
  } else if (extraBall.active) {
    extraBall.deactivate();
  }

  for (const sn of st.snakes) {
    const s = state.snakes.find(x => x.id === sn.id);
    if (!s) continue;
    const mine = s.controller === net.myId;
    const mySteerTarget = s.steerTarget;
    const prevAlive = s.alive;
    s.alive = !!sn.a;
    s.x = sn.x; s.z = sn.z;
    s.dir = sn.d;
    s.headingIdx = (typeof sn.hd === 'number') ? sn.hd : fineIndexFromCardinal(sn.d);
    s.headingAngle = FINE_DIRS[s.headingIdx].angle;
    // 自己的蛇保留本地转向意图（不拿快照 headingIdx 覆盖 steerTarget），避免打断客户端转向预测；
    // 但复活（!prevAlive -> alive）或进球暂停结束复位瞬间必须把 steerTarget 复位为快照航向，
    // 否则死亡/进球前按下的陈旧转向意图会在新出生点把本地预测立刻拐错方向。
    const resetNow = (s.alive && !prevAlive) || (wasGoalPause && st.gs === 'playing');
    s.steerTarget = mine ? (resetNow ? s.headingIdx : mySteerTarget) : s.headingIdx;
    s.lastPathHeading = s.headingIdx;
    s.visualAngle = s.headingAngle;
    s.boosting = !!sn.b;
    s.bodyLength = sn.l;
    s.currentSpeed = sn.sp;
    s.invulnTimer = sn.iv;
    s.respawnTimer = sn.rt;
    s.buffs.power = sn.bf[0];
    s.buffs.shield = sn.bf[1];
    s.buffs.magnet = sn.bf[2];
    s.points = sn.pts.map(p => ({ x: p[0], z: p[1] }));
    if (!s.alive) {
      s.group.visible = false;
    } else {
      s.group.visible = s.invulnTimer <= 0 || Math.floor(s.invulnTimer * 14) % 2 === 0;
      s.rebuildContinuousBody();
    }
  }

  while (state.foods.length > st.foods.length) { scene.remove(state.foods.pop().mesh); }
  for (let i = 0; i < st.foods.length; i++) {
    const [fx, fz, fv] = st.foods[i];
    const f = state.foods[i];
    if (!f) spawnFood(fx, fz, fv === 2);
    else {
      f.x = fx; f.z = fz;
      if (f.value !== fv) {
        // 同一槽位被绿豆/金豆复用（金豆前移）时同步材质颜色与自发光，和实时食物一致
        f.value = fv;
        const fc = fv === 2 ? 0xfacc15 : 0x4ade80;
        f.mesh.material.color.setHex(fc);
        f.mesh.material.emissive.setHex(fc);
        f.mesh.material.emissiveIntensity = fv === 2 ? 0.55 : 0.35;
      }
    }
  }

  while (state.poops.length > st.poops.length) { scene.remove(state.poops.pop().mesh); }
  for (let i = 0; i < st.poops.length; i++) {
    const [px, pz] = st.poops[i];
    if (!state.poops[i]) {
      const mesh = createPoopMesh();
      mesh.position.set(px, 0, pz);
      scene.add(mesh);
      state.poops.push({ x: px, z: pz, r: 0.65, mesh, age: 1, maxAge: Infinity, ownerId: '' });
    } else {
      state.poops[i].x = px; state.poops[i].z = pz;
      state.poops[i].mesh.position.set(px, 0, pz);
    }
  }

  while (state.powerups.length > st.powerups.length) { scene.remove(state.powerups.pop().mesh); }
  for (let i = 0; i < st.powerups.length; i++) {
    const [px, pz, pid] = st.powerups[i];
    if (!state.powerups[i] || state.powerups[i].spec.id !== pid) {
      if (state.powerups[i]) scene.remove(state.powerups[i].mesh);
      const spec = POWERUP_TYPES.find(t => t.id === pid) || POWERUP_TYPES[0];
      const g = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.85, 0),
        new THREE.MeshLambertMaterial({ color: spec.color, emissive: spec.color, emissiveIntensity: 0.55 })
      );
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
      state.powerups[i] = { x: px, z: pz, r: 1.15, spec, mesh: g, core, shadow, age: 0, maxAge: 99 };
    } else {
      state.powerups[i].x = px; state.powerups[i].z = pz;
      state.powerups[i].mesh.position.x = px;
      state.powerups[i].mesh.position.z = pz;
    }
  }

  // 断尾路障同步（位置 + 绕 Y 朝向 + 颜色）
  const gBlocks = st.blocks || [];
  while (state.severedBlocks.length > gBlocks.length) {
    const blk = state.severedBlocks.pop();
    if (blk.mesh) scene.remove(blk.mesh);
  }
  for (let i = 0; i < gBlocks.length; i++) {
    const [bx, bz, bry, col] = gBlocks[i];
    if (!state.severedBlocks[i]) {
      const mat = new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.25 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.92, 1.12), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      state.severedBlocks[i] = { x: bx, z: bz, r: 0.72, ry: bry || 0, mesh, age: 0, maxAge: Infinity, ownerId: '', safeTimer: 0 };
    }
    const blk = state.severedBlocks[i];
    blk.x = bx; blk.z = bz; blk.ry = bry || 0;
    blk.mesh.position.set(bx, 0.50, bz);
    blk.mesh.rotation.y = blk.ry;
    blk.mesh.material.color.setHex(col);
    blk.mesh.material.emissive.setHex(col);
  }

  hooks.updateHUD();
}

