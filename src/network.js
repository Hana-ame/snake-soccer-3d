// ==================== PeerJS P2P 多人联机大厅与状态同步 ====================
import {
  PEER_PREFIX, FIELD_PRESETS, FIELD_THEMES, AI_PRESETS, IQ_LABELS, EMOTE_LIST,
  MATCH_DURATION, SNAKE_BASE_SPEED, POWERUP_TYPES, BALL_BASE_R, FINE_DIRS, DIR_COUNT, fineIndexFromCardinal, cardinalFromFine
} from './config.js';
import { state, net, aiConfig, defaultNick, ball, extraBall, hooks } from './state.js';
import { sfx } from './audio.js';
import { scene, ballGroup, extraBallGroup, setFieldSize, setFieldTheme, updateShrinkVisuals, buildStadium, contactShadowGeo, contactShadowMat } from './scene.js';
import { spawnFood, createPoopMesh, disposeFoodMesh, disposePoopMesh, disposePowerupMesh, disposeBlockMesh } from './entities.js';
import { stopCustomAIWorker } from './ai.js';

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
  resetNetHealth();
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
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(5);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 5; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < 5; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

// ==================== 联机网络波动检测：暂停比赛、等待玩家、恢复后继续 ====================
// 房主权威模拟；网络差时不再让房客端凭外推继续跑（会不停瞬移），而是冻结并等待网络恢复。
export const NET_STALL_MS = 350;          // 超过该时间没收到玩家 ack/消息 → 判定断流
export const NET_BAD_RTT_MS = 400;        // 平滑 RTT 超过该阈值 → 判定网络不佳
export const NET_HEALTHY_RTT_MS = 280;    // 恢复要求 RTT 回到该阈值以下
export const NET_RESUME_STABLE_MS = 600;  // 健康状态需保持该时长才恢复比赛（防抖）
export const NET_ACK_EVERY = 4;           // 房客每收到 4 个快照回传 1 次 ack（约 15Hz）
export const NET_LEAVE_HINT_AFTER_MS = 5000; // 等待超过该时长显示离开提示与离开按钮

function formatWaitSeconds(sec) {
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`;
}

function syncNetPauseUI() {
  const el = document.getElementById('net-pause-overlay');
  if (!el) return;
  const activeGame = state.gameState === 'playing' || state.gameState === 'goal_pause';
  const active = state.controlMode === 'online' && net.paused && activeGame;
  el.classList.toggle('show', active);
  if (!active) return;
  const now = performance.now();
  if (!net.pauseStartedAt) net.pauseStartedAt = now;
  const waitedMs = Math.max(0, now - net.pauseStartedAt);
  const sec = Math.floor(waitedMs / 1000);
  const title = document.getElementById('net-pause-title');
  const sub = document.getElementById('net-pause-sub');
  const wait = document.getElementById('net-pause-wait');
  const hint = document.getElementById('net-pause-hint');
  const leaveBtn = document.getElementById('btn-net-leave');
  if (title) title.textContent = '⏸ 网络波动 · 比赛已暂停';
  if (sub) sub.textContent = net.pauseReason || '正在等待玩家网络恢复…';
  if (wait && sec !== net.pauseShownSec) {
    net.pauseShownSec = sec;
    wait.textContent = `已等待 ${formatWaitSeconds(sec)}`;
  }
  const showLeave = waitedMs >= NET_LEAVE_HINT_AFTER_MS;
  if (hint) {
    hint.classList.toggle('hidden', !showLeave);
    if (showLeave) {
      hint.textContent = net.role === 'host'
        ? '等待较久：可结束联机回到主菜单；离开玩家的蛇将由 AI 接管。'
        : '等待较久：可离开房间回到主菜单；离开后你的蛇将由 AI 接管。';
    }
  }
  if (leaveBtn) {
    leaveBtn.classList.toggle('hidden', !showLeave);
    if (showLeave) leaveBtn.textContent = net.role === 'host' ? '结束联机' : '离开房间';
  }
}

// 新开比赛 / 销毁连接时清零网络健康状态与暂停 UI
export function resetNetHealth() {
  const now = performance.now();
  net.paused = false;
  net.pauseReason = '';
  net.pauseStartedAt = 0;
  net.pauseShownSec = -1;
  net.snapshotSeq = 0;
  net.sentSnapshots = Object.create(null);
  net.lastAppliedSeq = -1;
  net.lastStateAt = now;
  net.hostNetPaused = false;
  net.hostPauseReason = '';
  net.localStallPause = false;
  net.guestStableSince = 0;
  net.resumeStableSince = 0;
  net.lastPauseBroadcastAt = 0;
  net.lastAckSentSeq = -1;
  for (const pid of Object.keys(net.guestConns)) {
    const g = net.guestConns[pid];
    g.boost = false;
    g.lastHeardAt = now;
    g.lastAckAt = now;
    g.rttEma = 0;
  }
  state.simAccumulator = 0;
  state.simLastTime = now;
  syncNetPauseUI();
}

function setNetPausedHost(paused, reason = '') {
  if (net.paused === paused && net.pauseReason === (paused ? reason : '')) {
    syncNetPauseUI();
    return;
  }
  const now = performance.now();
  net.paused = paused;
  net.pauseReason = paused ? reason : '';
  if (paused) {
    net.pauseStartedAt = now;
    net.pauseShownSec = -1;
    for (const pid of Object.keys(net.guestConns)) net.guestConns[pid].boost = false;
    net.syncAccum = 0;
    net.lastPauseBroadcastAt = now;
    broadcastToGuests({ t: 'netpause', on: 1, reason: net.pauseReason });
    broadcastStateToGuest();
  } else {
    net.pauseStartedAt = 0;
    net.pauseShownSec = -1;
    net.resumeStableSince = 0;
    net.syncAccum = 0;
    broadcastToGuests({ t: 'netresume' });
    broadcastStateToGuest();
  }
  state.simLastTime = now;
  state.simAccumulator = 0;
  state.hudAccum = 0;
  syncNetPauseUI();
}

function kickGuest(pid, reason = '离开房间') {
  const g = net.guestConns[pid];
  if (!g) return;
  try { g.conn.close(); } catch (_) {}
  delete net.guestConns[pid];
  net.lobbyPlayers = net.lobbyPlayers.filter(x => x.id !== pid);
  const s = state.snakes.find(x => x.controller === pid);
  if (s) {
    s.controller = 'ai';
    hooks.addFeed(`🔌 ${s.name} ${reason}，已由 AI 接管`);
  }
  const lobby = document.getElementById('lobby-overlay');
  if (lobby && !lobby.classList.contains('hidden')) broadcastLobbyState();
}

function updateHostNetHealth(now) {
  const activeGame = state.gameState === 'playing' || state.gameState === 'goal_pause';
  if (!activeGame) {
    if (net.paused) { net.paused = false; net.pauseReason = ''; net.pauseStartedAt = 0; net.pauseShownSec = -1; }
    net.resumeStableSince = 0;
    syncNetPauseUI();
    return;
  }
  const entries = Object.entries(net.guestConns).filter(([, g]) => g.open);
  if (entries.length === 0) {
    // 只有在「暂停中」恢复为无房客时才重置模拟时钟；常规无房客路径（1v1 房客离开/单人开局）
    // 不能每帧清空 simLastTime/simAccumulator，否则房主模拟会被永久冻结。
    if (net.paused) {
      net.paused = false; net.pauseReason = ''; net.pauseStartedAt = 0; net.pauseShownSec = -1;
      state.simLastTime = performance.now();
      state.simAccumulator = 0;
    }
    net.resumeStableSince = 0;
    syncNetPauseUI();
    return;
  }
  const badNames = [];
  let anyBad = false;
  for (const [pid, g] of entries) {
    const silentFor = now - (g.lastHeardAt || 0);
    const ackSilent = now - (g.lastAckAt || 0);
    const rttBad = (g.rttEma || 0) > NET_BAD_RTT_MS;
    if (silentFor > NET_STALL_MS || ackSilent > NET_STALL_MS || rttBad) {
      anyBad = true;
      const p = net.lobbyPlayers.find(x => x.id === pid);
      const nm = (p && p.name) || '玩家';
      if (!badNames.includes(nm)) badNames.push(nm);
    }
  }
  if (!net.paused) {
    if (anyBad) {
      net.resumeStableSince = 0;
      setNetPausedHost(true, `正在等待玩家网络恢复：${badNames.join('、')}`);
    } else {
      syncNetPauseUI();
    }
    return;
  }
  // 暂停等待期间每 250ms 重发 netpause（快照本身也带 np/npr，丢包也能恢复）
  if (now - (net.lastPauseBroadcastAt || 0) >= 250) {
    broadcastToGuests({ t: 'netpause', on: 1, reason: net.pauseReason });
    net.lastPauseBroadcastAt = now;
  }
  let allHealthy = true;
  // 防止恶意/失联房客永不回 ack 把整局永久锁死：等待超过阈值后踢出卡顿玩家并由 AI 接管
  if (net.pauseStartedAt && now - net.pauseStartedAt >= NET_AUTO_KICK_MS) {
    const stalled = entries.filter(([, g]) => {
      const silentFor = now - (g.lastHeardAt || 0);
      const ackSilent = now - (g.lastAckAt || 0);
      return silentFor > NET_STALL_MS || ackSilent > NET_STALL_MS || (g.rttEma || 0) > NET_BAD_RTT_MS;
    }).map(([pid]) => pid);
    if (stalled.length) {
      for (const pid of stalled) kickGuest(pid, '网络长时间无响应');
      net.resumeStableSince = 0;
      syncNetPauseUI();
      return;
    }
  }
  for (const [, g] of entries) {
    const silentFor = now - (g.lastHeardAt || 0);
    const ackSilent = now - (g.lastAckAt || 0);
    if (silentFor > NET_STALL_MS || ackSilent > NET_STALL_MS) allHealthy = false;
    if ((g.rttEma || 0) > NET_HEALTHY_RTT_MS) allHealthy = false;
  }
  if (allHealthy) {
    if (!net.resumeStableSince) net.resumeStableSince = now;
    if (now - net.resumeStableSince >= NET_RESUME_STABLE_MS) {
      net.resumeStableSince = 0;
      setNetPausedHost(false);
      return;
    }
  } else {
    net.resumeStableSince = 0;
    if (badNames.length) {
      const reason = `正在等待玩家网络恢复：${badNames.join('、')}`;
      if (reason !== net.pauseReason) {
        net.pauseReason = reason;
        syncNetPauseUI();
      }
    }
  }
  syncNetPauseUI();
}

function updateGuestPauseState(now) {
  const activeGame = state.gameState === 'playing' || state.gameState === 'goal_pause';
  if (!activeGame) {
    net.paused = false;
    net.pauseReason = '';
    net.pauseStartedAt = 0;
    net.pauseShownSec = -1;
    net.localStallPause = false;
    net.guestStableSince = 0;
    syncNetPauseUI();
    return;
  }
  // 本地断流检测：一段时间收不到房主快照 → 冻结并等待；恢复快照后需稳定一小段才解除，避免来回抖动
  const staleFor = now - (net.lastStateAt || 0);
  if (net.localStallPause) {
    if (staleFor <= NET_STALL_MS) {
      if (!net.guestStableSince) net.guestStableSince = now;
      if (now - net.guestStableSince >= NET_RESUME_STABLE_MS) {
        net.localStallPause = false;
        net.guestStableSince = 0;
      }
    } else {
      net.guestStableSince = 0;
    }
  } else if (staleFor > NET_STALL_MS) {
    net.localStallPause = true;
    net.guestStableSince = 0;
  }
  const shouldPause = net.hostNetPaused || net.localStallPause;
  const reason = net.hostNetPaused
    ? (net.hostPauseReason || '正在等待玩家网络恢复…')
    : (net.localStallPause ? '网络波动，已暂停等待与房主重新同步…' : '');
  if (net.paused !== shouldPause || net.pauseReason !== reason) {
    if (shouldPause && !net.paused) {
      net.pauseStartedAt = now;
      net.pauseShownSec = -1;
    } else if (!shouldPause) {
      net.pauseStartedAt = 0;
      net.pauseShownSec = -1;
    }
    net.paused = shouldPause;
    net.pauseReason = shouldPause ? reason : '';
    state.simLastTime = now;
    state.simAccumulator = 0;
    state.hudAccum = 0;
  }
  syncNetPauseUI();
}

// 每帧由主循环调用：在线模式下维护房主/房客的暂停等待状态
export function updateNetHealth(now = performance.now()) {
  if (state.controlMode !== 'online') {
    if (net.paused) { net.paused = false; net.pauseReason = ''; net.pauseStartedAt = 0; net.pauseShownSec = -1; }
    syncNetPauseUI();
    return;
  }
  if (net.role === 'host') updateHostNetHealth(now);
  else if (net.role === 'guest') updateGuestPauseState(now);
  else syncNetPauseUI();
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
  state.gameState = 'menu';
  document.getElementById('lobby-overlay').classList.add('hidden');
  document.getElementById('lobby-overlay').classList.remove('flex');
  document.getElementById('menu-overlay').classList.remove('hidden');
  document.getElementById('online-entry-status').classList.add('hidden');
  const npOverlay = document.getElementById('net-pause-overlay');
  if (npOverlay) npOverlay.classList.remove('show');
}

function escapeLobbyHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

const MAX_LOBBY_PLAYERS = 6;
const MAX_SNAP_FOODS = 80;
const MAX_SNAP_POOPS = 240;
const MAX_SNAP_POWERUPS = 16;
const MAX_SNAP_BLOCKS = 240;
const NET_AUTO_KICK_MS = 12000;

function clampInt(v, min, max, def) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def;
}

function finiteOr(v, def, min = -1e6, max = 1e6) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

function sanitizeAiConfig(raw, fallback = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const basePreset = (fallback && fallback.preset) || 'balanced';
  const presetKey = typeof src.preset === 'string' && (src.preset === 'custom' || AI_PRESETS[src.preset])
    ? src.preset
    : (basePreset === 'custom' || AI_PRESETS[basePreset] ? basePreset : 'balanced');
  const preset = AI_PRESETS[presetKey] || null;
  return {
    preset: presetKey,
    iq: clampInt(src.iq, 1, 4, preset ? preset.iq : clampInt(fallback.iq, 1, 4, 3)),
    aggression: clampInt(src.aggression, 0, 100, preset ? preset.aggression : clampInt(fallback.aggression, 0, 100, 50)),
    boostFreq: clampInt(src.boostFreq, 0, 100, preset ? preset.boostFreq : clampInt(fallback.boostFreq, 0, 100, 50)),
    defense: clampInt(src.defense, 0, 100, preset ? preset.defense : clampInt(fallback.defense, 0, 100, 50)),
    useCode: !!src.useCode
  };
}

function sanitizeLobbyPlayers(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const p of raw.slice(0, MAX_LOBBY_PLAYERS)) {
    if (!p || typeof p !== 'object') continue;
    const id = String(p.id == null ? '' : p.id).slice(0, 24);
    if (!id) continue;
    out.push({
      id,
      name: String(p.name == null ? '玩家' : p.name).slice(0, 10),
      team: p.team === 'red' ? 'red' : 'blue',
      isHost: !!p.isHost,
      ready: !!p.ready
    });
  }
  return out;
}

function sanitizeSnapshot(st) {
  if (!st || typeof st !== 'object' || !Number.isInteger(st.sq) || st.sq < 1) return null;
  const ball = Array.isArray(st.ball) && st.ball.length >= 5 ? st.ball.slice(0, 11).map(v => finiteOr(v, 0, -500, 500)) : null;
  if (!ball) return null;
  const out = { ...st };
  out.sq = st.sq;
  out.np = st.np ? 1 : 0;
  out.npr = String(st.npr == null ? '' : st.npr).slice(0, 120);
  out.gs = ['playing', 'goal_pause', 'ending', 'paused', 'gameover', 'menu'].includes(st.gs) ? st.gs : 'playing';
  out.time = finiteOr(st.time, 0, 0, 900);
  out.sb = clampInt(st.sb, 0, 999, 0);
  out.sr = clampInt(st.sr, 0, 999, 0);
  out.gb = finiteOr(st.gb, 0, 0, 60);
  out.ftb = finiteOr(st.ftb, 0, 0, 60);
  out.ftr = finiteOr(st.ftr, 0, 0, 60);
  out.ball = ball;
  out.eb = Array.isArray(st.eb) && st.eb.length >= 5 ? st.eb.slice(0, 11).map(v => finiteOr(v, 0, -500, 500)) : null;
  out.sd = !!st.sd;
  out.si = finiteOr(st.si, 0, 0, Math.max(0, state.HALF_W * 0.5));
  out.gh = finiteOr(st.gh, state.GOAL_HALF_H, 1, Math.max(2, state.baseGoalHalfH * 1.55));
  out.snakes = (Array.isArray(st.snakes) ? st.snakes : []).slice(0, 6).map(sn => {
    if (!sn || typeof sn !== 'object') return null;
    const pts = (Array.isArray(sn.pts) ? sn.pts : []).slice(0, 480)
      .filter(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map(p => [p[0], p[1]]);
    return {
      id: sn.id,
      a: !!sn.a,
      x: finiteOr(sn.x, 0, -500, 500),
      z: finiteOr(sn.z, 0, -500, 500),
      d: clampInt(sn.d, 0, 3, 0),
      hd: clampInt(sn.hd, 0, DIR_COUNT - 1, undefined),
      st: clampInt(sn.st, 0, 3, undefined),
      ts: (sn.ts === 1 || sn.ts === -1) ? sn.ts : 0,
      b: !!sn.b,
      l: finiteOr(sn.l, 4, 1, 500),
      sp: finiteOr(sn.sp, SNAKE_BASE_SPEED, 0, 100),
      iv: finiteOr(sn.iv, 0, 0, 10),
      sg: finiteOr(sn.sg, 0, 0, 10),
      rt: finiteOr(sn.rt, 0, 0, 10),
      bf: [0, 1, 2].map(i => finiteOr(Array.isArray(sn.bf) ? sn.bf[i] : 0, 0, 0, 999)),
      pts
    };
  }).filter(Boolean);
  out.foods = (Array.isArray(st.foods) ? st.foods : []).slice(0, MAX_SNAP_FOODS).filter(a => Array.isArray(a) && a.length >= 3)
    .map(([x, z, v]) => [finiteOr(x, 0, -500, 500), finiteOr(z, 0, -500, 500), clampInt(v, 1, 2, 1)]);
  out.poops = (Array.isArray(st.poops) ? st.poops : []).slice(0, MAX_SNAP_POOPS).filter(a => Array.isArray(a) && a.length >= 2)
    .map(([x, z]) => [finiteOr(x, 0, -500, 500), finiteOr(z, 0, -500, 500)]);
  out.powerups = (Array.isArray(st.powerups) ? st.powerups : []).slice(0, MAX_SNAP_POWERUPS).filter(a => Array.isArray(a) && a.length >= 3)
    .map(([x, z, id]) => [finiteOr(x, 0, -500, 500), finiteOr(z, 0, -500, 500), POWERUP_TYPES.some(t => t.id === id) ? id : POWERUP_TYPES[0].id]);
  out.blocks = (Array.isArray(st.blocks) ? st.blocks : []).slice(0, MAX_SNAP_BLOCKS).filter(a => Array.isArray(a) && a.length >= 4)
    .map(([x, z, ry, col]) => [finiteOr(x, 0, -500, 500), finiteOr(z, 0, -500, 500), finiteOr(ry, 0, -10, 10), clampInt(col, 0, 0xffffff, 0xffffff)]);
  return out;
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
    const aiCfg = aiConfig[team] || {};
    const safeIq = clampInt(aiCfg.iq, 1, 4, 3);
    const aiLabel = aiCfg.useCode ? '💻JS代码' : (AI_PRESETS[aiCfg.preset] ? AI_PRESETS[aiCfg.preset].label : '自定义');
    let html = '';
    for (let i = 0; i < state.teamSize; i++) {
      const p = list[i];
      if (p) {
        const isMe = p.id === net.myId;
        html += `<div class="flex items-center justify-between px-3 py-2 rounded-xl ${
          isMe ? 'bg-white/15 border border-white/30' : 'bg-white/5 border border-white/10'
        }">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs font-black text-white truncate">${p.isHost ? '👑 ' : ''}${escapeLobbyHtml(String(p.name || '玩家').slice(0, 12))}</span>
            ${isMe ? '<span class="px-1.5 py-0.5 rounded bg-sky-500/30 text-sky-200 text-[10px] font-bold">你</span>' : ''}
          </div>
          <span class="text-[11px] font-bold shrink-0 ${p.isHost || p.ready ? 'text-emerald-300' : 'text-amber-300'}">
            ${p.isHost ? '房主' : (p.ready ? '✅ 已准备' : '⏳ 未准备')}
          </span>
        </div>`;
      } else {
        html += `<div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900/40 border border-dashed border-white/15 text-slate-400">
          <span class="text-xs font-semibold">🤖 AI 自动补位</span>
          <span class="text-[10px] text-slate-500">${escapeLobbyHtml(aiLabel)} · IQ${safeIq}</span>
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
      const lobbyOpen = !document.getElementById('lobby-overlay').classList.contains('hidden');
      const activeMatch = ['playing', 'goal_pause', 'ending', 'paused'].includes(state.gameState);
      const reject = reason => {
        try {
          conn.on('open', () => {
            try { conn.send({ t: 'reject', reason }); } catch (_) {}
            setTimeout(() => { try { conn.close(); } catch (_) {} }, 150);
          });
        } catch (_) {}
      };
      if (!lobbyOpen) { reject('not_in_lobby'); return; }
      if (activeMatch) { reject('match_started'); return; }
      if (net.lobbyPlayers.length >= MAX_LOBBY_PLAYERS || Object.keys(net.guestConns).length >= MAX_LOBBY_PLAYERS - 1) {
        reject('room_full'); return;
      }
      const pid = 'g_' + Math.random().toString(36).slice(2, 7);
      const nowOpen = performance.now();
      net.guestConns[pid] = {
        conn, boost: false, open: false, lastEmoteAt: 0,
        lastHeardAt: nowOpen, lastAckAt: nowOpen, rttEma: 0
      };

      conn.on('open', () => {
        const lobbyOpenNow = !document.getElementById('lobby-overlay').classList.contains('hidden');
        const activeMatchNow = ['playing', 'goal_pause', 'ending', 'paused'].includes(state.gameState);
        if (!lobbyOpenNow || activeMatchNow) {
          try { conn.send({ t: 'reject', reason: !lobbyOpenNow ? 'not_in_lobby' : 'match_started' }); } catch (_) {}
          delete net.guestConns[pid];
          setTimeout(() => { try { conn.close(); } catch (_) {} }, 150);
          return;
        }
        if (net.lobbyPlayers.length >= MAX_LOBBY_PLAYERS || Object.keys(net.guestConns).length > MAX_LOBBY_PLAYERS - 1) {
          try { conn.send({ t: 'reject', reason: 'room_full' }); } catch (_) {}
          delete net.guestConns[pid];
          setTimeout(() => { try { conn.close(); } catch (_) {} }, 150);
          return;
        }
        const g = net.guestConns[pid];
        if (g) {
          const t = performance.now();
          g.open = true;
          g.lastHeardAt = t;
          g.lastAckAt = t;
        }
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
  if (!msg || typeof msg.t !== 'string') return;
  const g = net.guestConns[pid];
  if (!g) return;
  const now = performance.now();
  g.lastHeardAt = now;
  if (msg.t === 'ack') {
    if (Number.isInteger(msg.sq) && msg.sq >= 1 && msg.sq <= net.snapshotSeq
        && msg.sq > (g.lastAckedSeq || 0)
        && Object.prototype.hasOwnProperty.call(net.sentSnapshots, msg.sq)) {
      g.lastAckAt = now;
      g.lastAckedSeq = msg.sq;
      const sentAt = net.sentSnapshots[msg.sq];
      if (Number.isFinite(sentAt)) {
        const rtt = Math.max(0, now - sentAt);
        g.rttEma = g.rttEma > 0 ? g.rttEma * 0.7 + rtt * 0.3 : rtt;
      }
    }
    return;
  }
  // 网络波动暂停期间不执行房客操作输入（仅继续处理 ack / 大厅 / 表情等）
  if (net.paused && (msg.t === 'turn' || msg.t === 'sever' || msg.t === 'boost')) return;
  const lobbyVisible = !!document.getElementById('lobby-overlay') && !document.getElementById('lobby-overlay').classList.contains('hidden');
  const playing = state.gameState === 'playing';
  if (msg.t === 'join') {
    if (!lobbyVisible) return;
    const p = net.lobbyPlayers.find(x => x.id === pid);
    if (p && typeof msg.name === 'string') {
      p.name = msg.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 10) || '玩家';
    }
    broadcastLobbyState();
  } else if (msg.t === 'switch_team') {
    if (!lobbyVisible) return;
    hostSwitchPlayerTeam(pid, msg.team === 'blue' ? 'blue' : 'red');
  } else if (msg.t === 'ready') {
    if (!lobbyVisible) return;
    const p = net.lobbyPlayers.find(x => x.id === pid);
    if (p) { p.ready = !p.ready; broadcastLobbyState(); }
  } else if (msg.t === 'turn') {
    if (!playing || !Number.isInteger(msg.dir) || msg.dir < 0 || msg.dir > 3) return;
    const s = state.snakes.find(x => x.controller === pid);
    if (s && s.alive) s.requestTurn(msg.dir, true);
  } else if (msg.t === 'sever') {
    if (!playing) return;
    const s = state.snakes.find(x => x.controller === pid);
    if (s && s.alive) s.severTail();
  } else if (msg.t === 'emote') {
    if (!EMOTE_LIST.includes(msg.emoji)) return;
    if (now - (g.lastEmoteAt || 0) < 600) return;
    g.lastEmoteAt = now;
    const s = state.snakes.find(x => x.controller === pid);
    if (s) {
      hooks.triggerEmote(s.id, msg.emoji, false);
      // 中继给除发送者外的其他房客，保证 3 人及以上联机都能看到该房客的表情
      for (const otherPid of Object.keys(net.guestConns)) {
        if (otherPid === pid) continue;
        const oc = net.guestConns[otherPid].conn;
        if (oc && oc.open) { try { oc.send({ t: 'emote', id: s.id, emoji: msg.emoji }); } catch (_) {} }
      }
    }
  } else if (msg.t === 'boost') {
    g.boost = playing ? !!msg.on : false;
  }
}

export function broadcastStateToGuest() {
  if (net.role !== 'host' || Object.keys(net.guestConns).length === 0) return;
  const seq = ++net.snapshotSeq;
  net.sentSnapshots[seq] = performance.now();
  if (seq % 30 === 0) {
    for (const k of Object.keys(net.sentSnapshots)) {
      if (Number(k) < seq - 90) delete net.sentSnapshots[k];
    }
  }
  broadcastToGuests({
    t: 'state',
    sq: seq,
    np: net.paused ? 1 : 0,
    npr: net.paused ? net.pauseReason : '',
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
      Math.round(ball.wz * 100) / 100,
      Math.round((ball.powerFlash || 0) * 100) / 100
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
      Math.round(extraBall.wz * 100) / 100,
      Math.round((extraBall.powerFlash || 0) * 100) / 100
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
      st: cardinalFromFine(s.steerTarget),
      ts: s.turnSign,
      b: s.boosting ? 1 : 0,
      l: Math.round(s.bodyLength * 10) / 10,
      sp: Math.round((s.currentSpeed || SNAKE_BASE_SPEED) * 10) / 10,
      iv: s.invulnTimer > 0 ? Math.round(s.invulnTimer * 10) / 10 : 0,
      sg: s.severGhostTimer > 0 ? Math.round(s.severGhostTimer * 100) / 100 : 0,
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
  if (!msg || typeof msg.t !== 'string') return;
  if (msg.t === 'welcome') {
    net.myId = String(msg.yourId || '').slice(0, 24);
    net.roomCode = String(msg.roomCode || '').slice(0, 12);
    document.getElementById('online-entry-status').classList.add('hidden');
    openLobbyScreen();
  } else if (msg.t === 'reject') {
    const why = msg.reason === 'room_full' ? '房间已满（最多 6 人）'
      : msg.reason === 'match_started' ? '比赛已开始，无法中途加入'
      : '房主未开放大厅，无法加入';
    leaveLobbyToMenu();
    showOnlineEntryStatus(why, true);
  } else if (msg.t === 'lobby') {
    state.teamSize = clampInt(msg.teamSize, 1, 3, 2);
    if (typeof msg.fieldSizeKey === 'string' && FIELD_PRESETS[msg.fieldSizeKey] && msg.fieldSizeKey !== state.fieldSizeKey) setFieldSize(msg.fieldSizeKey);
    if (typeof msg.fieldTheme === 'string' && FIELD_THEMES[msg.fieldTheme] && msg.fieldTheme !== state.fieldTheme) setFieldTheme(msg.fieldTheme);
    net.lobbyPlayers = sanitizeLobbyPlayers(msg.players).slice(0, Math.min(MAX_LOBBY_PLAYERS, state.teamSize * 2));
    if (msg.aiConfig && typeof msg.aiConfig === 'object') {
      for (const team of ['blue', 'red']) {
        stopCustomAIWorker(aiConfig[team]);
        const safe = sanitizeAiConfig(msg.aiConfig[team], aiConfig[team]);
        aiConfig[team].preset = safe.preset;
        aiConfig[team].iq = safe.iq;
        aiConfig[team].aggression = safe.aggression;
        aiConfig[team].boostFreq = safe.boostFreq;
        aiConfig[team].defense = safe.defense;
        aiConfig[team].useCode = safe.useCode;
        aiConfig[team].compiledFn = null;
        aiConfig[team].lastError = '';
      }
    }
    renderLobbyUI();
  } else if (msg.t === 'start') {
    state.teamSize = clampInt(msg.teamSize, 1, 3, 2);
    if (typeof msg.fieldSizeKey === 'string' && FIELD_PRESETS[msg.fieldSizeKey] && msg.fieldSizeKey !== state.fieldSizeKey) setFieldSize(msg.fieldSizeKey);
    if (typeof msg.fieldTheme === 'string' && FIELD_THEMES[msg.fieldTheme] && msg.fieldTheme !== state.fieldTheme) setFieldTheme(msg.fieldTheme);
    if (Array.isArray(msg.players)) net.lobbyPlayers = sanitizeLobbyPlayers(msg.players).slice(0, Math.min(MAX_LOBBY_PLAYERS, state.teamSize * 2));
    startGuestMatch();
  } else if (msg.t === 'emote') {
    if (EMOTE_LIST.includes(msg.emoji) && (typeof msg.id === 'string' || typeof msg.id === 'number')) hooks.triggerEmote(msg.id, msg.emoji, false);
  } else if (msg.t === 'feed') {
    hooks.addFeed(String(msg.msg == null ? '' : msg.msg).slice(0, 240));
  } else if (msg.t === 'goal') {
    if (msg.team === 'blue' || msg.team === 'red') hooks.showGoalBanner(msg.team, msg.gi || { total: 0, subtotal: 0, base: 0, kills: 0, killPts: 0, alive: 0, timePts: 0, giant: false, multiplier: 1 });
  } else if (msg.t === 'end') {
    state.scoreBlue = clampInt(msg.sb, 0, 999, state.scoreBlue);
    state.scoreRed = clampInt(msg.sr, 0, 999, state.scoreRed);
    if (msg.stats && typeof msg.stats === 'object') {
      state.stats = {
        goals: clampInt(msg.stats.goals, 0, 9999, 0),
        crushes: clampInt(msg.stats.crushes, 0, 9999, 0),
        poops: clampInt(msg.stats.poops, 0, 9999, 0)
      };
    }
    hooks.endMatch();
  } else if (msg.t === 'state') {
    applyGuestSnapshot(msg);
  } else if (msg.t === 'netpause') {
    net.hostNetPaused = !!msg.on;
    net.hostPauseReason = msg.on ? String(msg.reason || '正在等待玩家网络恢复…').slice(0, 120) : '';
    updateGuestPauseState(performance.now());
  } else if (msg.t === 'netresume') {
    net.hostNetPaused = false;
    net.hostPauseReason = '';
    updateGuestPauseState(performance.now());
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
  state.suddenDeath = false;
  state.shrinkInset = 0;
  state.suddenDeathEndTimer = 0;
  if (state.GOAL_HALF_H !== state.baseGoalHalfH) { state.GOAL_HALF_H = state.baseGoalHalfH; buildStadium(); }
  updateShrinkVisuals();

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
  resetNetHealth();

  state.gameState = 'playing';
  hooks.addFeed(`🌐 联机开战！你是${myTeamLabel}！`);
}

export function applyGuestSnapshot(stRaw) {
  const st = sanitizeSnapshot(stRaw);
  if (!st) return;
  const nowState = performance.now();
  // 无序 DataChannel 可能乱序投递旧快照：严格丢弃已应用过的序号，避免旧 np=1 把刚恢复的局面回滚回暂停
  if (st.sq <= (net.lastAppliedSeq ?? -1)) return;
  net.lastAppliedSeq = st.sq;
  if (state.gameState === 'menu' && st.gs === 'playing') startGuestMatch();
  net.lastStateAt = nowState;
  if (typeof st.np !== 'undefined') {
    net.hostNetPaused = !!st.np;
    net.hostPauseReason = st.np ? (st.npr || '正在等待玩家网络恢复…') : '';
  }
  // 暂停/断流等待期间房主降到 20Hz 快照，每 4 帧才 ack 会超过 NET_STALL_MS 导致恢复活锁；暂停时每帧都回 ack
  const ackEvery = (st.np || net.localStallPause || net.hostNetPaused) ? 1 : NET_ACK_EVERY;
  if (typeof st.sq === 'number' && (net.lastAckSentSeq < 0 || st.sq - net.lastAckSentSeq >= ackEvery)) {
    net.lastAckSentSeq = st.sq;
    sendToHost({ t: 'ack', sq: st.sq });
  }
  const wasGoalPause = state.gameState === 'goal_pause';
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
    // 限速全场重建，防止异常快照逐包触发重建造成卡顿
    if (nowState - (net.lastStadiumRebuildAt || 0) >= 500) {
      state.GOAL_HALF_H = st.gh;
      net.lastStadiumRebuildAt = nowState;
      buildStadium();
    }
  }

  ball.x = st.ball[0]; ball.z = st.ball[1];
  ball.vx = st.ball[2]; ball.vz = st.ball[3];
  ball.r = st.ball[4];
  ball.y = st.ball.length > 5 ? st.ball[5] : ball.r;
  ball.vy = st.ball.length > 6 ? st.ball[6] : 0;
  ball.wx = st.ball.length > 7 ? st.ball[7] : 0;
  ball.wy = st.ball.length > 8 ? st.ball[8] : 0;
  ball.wz = st.ball.length > 9 ? st.ball[9] : 0;
  ball.powerFlash = st.ball.length > 10 ? Math.max(0, st.ball[10] || 0) : 0;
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
    extraBall.powerFlash = st.eb.length > 10 ? Math.max(0, st.eb[10] || 0) : 0;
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
    const myTurnSign = s.turnSign;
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
    if (mine) {
      // 自己的蛇保留本地转向意图与预测；如果房主已收到同一转向目标，则跟随房主锁定的 turnSign，
      // 保证主客画弧方向一致。
      s.steerTarget = resetNow ? s.headingIdx : mySteerTarget;
      const hostSteer = (typeof sn.st === 'number') ? fineIndexFromCardinal(sn.st) : null;
      if (resetNow) {
        s.turnSign = 0;
        s.lastTurnSign = 1;
      } else if (hostSteer === s.steerTarget) {
        s.turnSign = (sn.ts === 1 || sn.ts === -1) ? sn.ts : 0;
      } else {
        s.turnSign = myTurnSign;
      }
      s.hostTurnDir = (typeof sn.st === 'number') ? sn.st : null;
    } else {
      s.steerTarget = s.headingIdx;
      s.turnSign = 0;
    }
    s.lastPathHeading = s.headingIdx;
    s.visualAngle = s.headingAngle;
    s.boosting = !!sn.b;
    s.bodyLength = sn.l;
    s.currentSpeed = sn.sp;
    s.invulnTimer = sn.iv;
    s.severGhostTimer = sn.sg || 0;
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

  while (state.foods.length > st.foods.length) { disposeFoodMesh(state.foods.pop().mesh); }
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

  while (state.poops.length > st.poops.length) { disposePoopMesh(state.poops.pop().mesh); }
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

  while (state.powerups.length > st.powerups.length) { disposePowerupMesh(state.powerups.pop().mesh); }
  for (let i = 0; i < st.powerups.length; i++) {
    const [px, pz, pid] = st.powerups[i];
    if (!state.powerups[i] || state.powerups[i].spec.id !== pid) {
      if (state.powerups[i]) disposePowerupMesh(state.powerups[i].mesh);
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
    if (blk.mesh) disposeBlockMesh(blk.mesh);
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
  updateGuestPauseState(performance.now());
}

