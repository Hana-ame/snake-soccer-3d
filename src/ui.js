// ==================== HUD、菜单交互、AI 编辑器与键鼠/触屏输入 ====================
import {
  DIRS, SNAKE_BASE_SPEED, MIN_BOOST_LEN, AI_PRESETS, IQ_LABELS,
  DEFAULT_CUSTOM_AI_CODE, EMOTE_LIST,
  fineIndexFromCardinal
} from './config.js';
import { state, aiConfig, net, defaultNick, keys, inputState, touchJoy, hooks } from './state.js';
import { sfx } from './audio.js';
import { isTouchDevice, camera, renderer, setFieldSize, setFieldTheme } from './scene.js';
import { compileCustomAI, stopCustomAIWorker } from './ai.js';
import {
  sendToHost, broadcastToGuests, broadcastLobbyState, openLobbyScreen,
  hostCreateRoom, guestJoinRoom, leaveLobbyToMenu, hostSwitchPlayerTeam, destroyPeer
} from './network.js';

export function initUI() {
  const nickInput = document.getElementById('input-nickname');
  if (nickInput && !nickInput.value) nickInput.value = defaultNick;
  updateAISummaryLabel();
}

export function addFeed(text) {
  if (state.controlMode === 'online' && net.role === 'host' && net.connected) {
    broadcastToGuests({ t: 'feed', msg: text });
  }
  const feed = document.getElementById('event-feed');
  const div = document.createElement('div');
  div.className = 'feed-item glass px-3 py-1 rounded-xl text-xs font-semibold text-slate-100 shadow';
  div.textContent = text;
  feed.prepend(div);
  while (feed.children.length > 4) feed.removeChild(feed.lastChild);
  setTimeout(() => {
    div.style.opacity = '0';
    div.style.transition = 'opacity 0.3s';
    setTimeout(() => div.remove(), 320);
  }, 3400);
}


// ==================== HUD UPDATE ====================
export function updateHUD() {
  const mins = Math.floor(Math.max(0, state.timeLeft) / 60);
  const secs = Math.floor(Math.max(0, state.timeLeft) % 60);
  document.getElementById('timer-display').textContent = state.suddenDeath
    ? '🔥 金球加时'
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const myCtrl = state.controlMode === 'online' ? net.myId : 'p1';
  const p1 = state.snakes.find(s => s.controller === myCtrl);
  // 左上角状态圆点与屏外「你」指示箭头跟随本地蛇颜色（红方为红色 #f43f5e，蓝方保持蓝/琥珀）
  const localIsRed = !!p1 && p1.team === 'red';
  const hudDot = document.getElementById('p1-color-dot');
  if (hudDot) hudDot.style.background = localIsRed ? '#f43f5e' : '#38bdf8';
  const edgeSvg = document.getElementById('player-edge-svg');
  const edgeRot = document.getElementById('player-edge-rot');
  const edgeBadge = document.getElementById('player-edge-badge');
  if (edgeSvg) edgeSvg.style.fill = localIsRed ? '#f43f5e' : '#fbbf24';
  if (edgeRot) edgeRot.style.filter = localIsRed ? 'drop-shadow(0 0 10px rgba(244,63,94,0.95))' : 'drop-shadow(0 0 10px rgba(250,204,21,0.95))';
  if (edgeBadge) edgeBadge.style.background = localIsRed ? '#f43f5e' : '#fbbf24';
  if (p1) {
    document.getElementById('p1-len-label').textContent = `长度: ${p1.bodyLength.toFixed(1)} · 速度 ${(p1.currentSpeed || SNAKE_BASE_SPEED).toFixed(1)}`;
    const st = document.getElementById('p1-status-label');
    if (!p1.alive) {
      st.textContent = `复活 ${Math.ceil(p1.respawnTimer)}s`;
      st.className = 'text-rose-400';
    } else if (p1.boosting) {
      st.textContent = '🚀 加速拉屎中';
      st.className = 'text-amber-300';
    } else if (p1.bodyLength <= MIN_BOOST_LEN) {
      st.textContent = '短身不可加速';
      st.className = 'text-slate-400';
    } else {
      st.textContent = '可加速 · 力度↑';
      st.className = 'text-emerald-400';
    }
  }

  const bar = document.getElementById('powerup-bar');
  const pills = [];
  if (p1 && p1.alive) {
    if (p1.buffs.power > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-orange-300">⚡ 爆射 ${p1.buffs.power.toFixed(1)}s</span>`);
    if (p1.buffs.shield > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-sky-300">🛡️ 护盾 ${p1.buffs.shield.toFixed(1)}s</span>`);
    if (p1.buffs.magnet > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-purple-300">🧲 磁铁 ${p1.buffs.magnet.toFixed(1)}s</span>`);
  }
  if (state.giantBallTimer > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-amber-300">💣 巨型足球 ${state.giantBallTimer.toFixed(1)}s</span>`);
  if (state.freezeTeamTimer.red > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-cyan-300">❄️ 红队冰冻 ${state.freezeTeamTimer.red.toFixed(1)}s</span>`);
  if (state.freezeTeamTimer.blue > 0) pills.push(`<span class="glass px-2.5 py-0.5 rounded-full text-xs font-bold text-cyan-300">❄️ 蓝队冰冻 ${state.freezeTeamTimer.blue.toFixed(1)}s</span>`);

  const html = pills.join('');
  if (bar._lastHtml !== html) {
    bar._lastHtml = html;
    bar.innerHTML = html;
  }
}


// ==================== UI BUTTON LISTENERS ====================
document.getElementById('tab-home-local').addEventListener('click', () => {
  document.getElementById('panel-home-local').classList.remove('hidden');
  document.getElementById('panel-home-online').classList.add('hidden');
  document.getElementById('tab-home-local').className = 'py-2 rounded-xl text-xs font-black bg-sky-500 text-slate-950 shadow transition';
  document.getElementById('tab-home-online').className = 'py-2 rounded-xl text-xs font-black text-slate-300 hover:bg-white/10 transition';
  if (state.controlMode === 'online') state.controlMode = '1p';
});
document.getElementById('tab-home-online').addEventListener('click', () => {
  document.getElementById('panel-home-local').classList.add('hidden');
  document.getElementById('panel-home-online').classList.remove('hidden');
  document.getElementById('tab-home-online').className = 'py-2 rounded-xl text-xs font-black bg-emerald-500 text-slate-950 shadow transition';
  document.getElementById('tab-home-local').className = 'py-2 rounded-xl text-xs font-black text-slate-300 hover:bg-white/10 transition';
});

document.querySelectorAll('.ctrl-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.controlMode = btn.dataset.ctrl;
    document.querySelectorAll('.ctrl-btn').forEach(b => {
      const active = b.dataset.ctrl === state.controlMode;
      b.className = `ctrl-btn px-3 py-1.5 rounded-xl text-xs font-bold ${active ? 'bg-sky-500 text-white shadow' : 'bg-white/10 text-slate-300 hover:bg-white/15'}`;
    });
    document.getElementById('local-side-row').classList.toggle('hidden', state.controlMode === '2p');
  });
});

document.querySelectorAll('.local-side-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.localSide = btn.dataset.side;
    document.querySelectorAll('.local-side-btn').forEach(b => {
      const active = b.dataset.side === state.localSide;
      b.className = `local-side-btn px-4 py-1.5 rounded-xl text-xs font-bold transition ${
        active
          ? (state.localSide === 'blue' ? 'bg-sky-500 text-white shadow' : 'bg-rose-500 text-white shadow')
          : 'bg-white/10 text-slate-300 hover:bg-white/15'
      }`;
    });
  });
});

document.getElementById('btn-peer-host').addEventListener('click', hostCreateRoom);
document.getElementById('btn-peer-join').addEventListener('click', guestJoinRoom);
document.getElementById('btn-lobby-leave').addEventListener('click', leaveLobbyToMenu);
document.getElementById('btn-lobby-start').addEventListener('click', () => hooks.startMatch());
document.getElementById('btn-lobby-ai').addEventListener('click', openAIModal);

document.getElementById('btn-join-blue').addEventListener('click', () => {
  if (net.role === 'host') hostSwitchPlayerTeam('host', 'blue');
  else if (net.role === 'guest') sendToHost({ t: 'switch_team', team: 'blue' });
});
document.getElementById('btn-join-red').addEventListener('click', () => {
  if (net.role === 'host') hostSwitchPlayerTeam('host', 'red');
  else if (net.role === 'guest') sendToHost({ t: 'switch_team', team: 'red' });
});
document.getElementById('btn-lobby-ready').addEventListener('click', () => {
  if (net.role === 'guest') sendToHost({ t: 'ready' });
});

document.querySelectorAll('.lobby-size-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (net.role !== 'host') return;
    const newSize = parseInt(btn.dataset.lsize, 10);
    const maxUsed = Math.max(
      net.lobbyPlayers.filter(p => p.team === 'blue').length,
      net.lobbyPlayers.filter(p => p.team === 'red').length
    );
    if (newSize < maxUsed) return;
    state.teamSize = newSize;
    broadcastLobbyState();
  });
});

document.querySelectorAll('.fsize-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    setFieldSize(btn.dataset.fsize);
  });
});

document.querySelectorAll('.lobby-fsize-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (net.role !== 'host') return;
    setFieldSize(btn.dataset.lfsize);
    broadcastLobbyState();
  });
});

document.querySelectorAll('.ftheme-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    setFieldTheme(btn.dataset.ftheme);
  });
});

document.querySelectorAll('.lobby-ftheme-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (net.role !== 'host') return;
    setFieldTheme(btn.dataset.lftheme);
    broadcastLobbyState();
  });
});

document.getElementById('btn-skip-replay').addEventListener('click', () => hooks.skipReplay());

document.querySelectorAll('.emote-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const idx = parseInt(btn.dataset.emote, 10);
    if (EMOTE_LIST[idx]) hooks.sendLocalEmote(EMOTE_LIST[idx]);
  });
});

document.getElementById('btn-peer-copy').addEventListener('click', () => {
  if (!net.roomCode) return;
  const btn = document.getElementById('btn-peer-copy');
  const done = () => {
    btn.textContent = '✅ 已复制';
    setTimeout(() => { btn.textContent = '📋 复制房间码'; }, 1600);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(net.roomCode).then(done).catch(() => {});
  } else {
    const ta = document.createElement('textarea');
    ta.value = net.roomCode;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    done();
  }
});

document.querySelectorAll('.size-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.teamSize = parseInt(btn.dataset.size, 10);
    document.querySelectorAll('.size-btn').forEach(b => {
      const active = parseInt(b.dataset.size, 10) === state.teamSize;
      b.className = `size-btn px-3 py-1.5 rounded-xl text-xs font-bold ${active ? 'bg-emerald-500 text-white shadow' : 'bg-white/10 text-slate-300 hover:bg-white/15'}`;
    });
  });
});

document.getElementById('btn-start').addEventListener('click', () => hooks.startMatch());
document.getElementById('btn-play-again').addEventListener('click', () => {
  if (state.controlMode === 'online' && net.role === 'guest') return;
  hooks.startMatch();
});
document.getElementById('btn-restart-from-pause').addEventListener('click', () => {
  if (state.controlMode === 'online' && net.role === 'guest') return;
  hooks.startMatch();
});
document.getElementById('btn-resume').addEventListener('click', () => hooks.resumeGame());

document.getElementById('btn-pause').addEventListener('click', () => {
  if (state.controlMode === 'online' && net.role === 'guest') return;
  if (state.gameState === 'playing') hooks.pauseGame();
  else if (state.gameState === 'paused') hooks.resumeGame();
});

const backToMenu = () => {
  state.gameState = 'menu';
  state.endSequence = null;
  document.getElementById('pause-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.add('hidden');
  document.getElementById('gameover-overlay').classList.remove('flex');
  const fw = document.getElementById('final-whistle');
  if (fw) fw.classList.remove('show');
  if (state.controlMode === 'online' && net.connected) {
    openLobbyScreen();
  } else {
    document.getElementById('menu-overlay').classList.remove('hidden');
  }
};
document.getElementById('btn-back-menu').addEventListener('click', backToMenu);
document.getElementById('btn-gameover-menu').addEventListener('click', backToMenu);

// 网络波动等待过久时的“离开房间/结束联机”按钮：主动离开后房主端会把该玩家的蛇交给 AI 接管
const btnNetLeave = document.getElementById('btn-net-leave');
if (btnNetLeave) {
  btnNetLeave.addEventListener('click', () => {
    if (state.controlMode !== 'online') return;
    if (net.role === 'guest') {
      try { if (net.hostConn) net.hostConn.close(); } catch (_) {}
      net.connected = false;
      leaveLobbyToMenu();
      backToMenu();
    } else if (net.role === 'host') {
      broadcastToGuests({ t: 'feed', msg: '🔌 房主已结束联机，本局结束' });
      leaveLobbyToMenu();
      backToMenu();
    }
  });
}

document.getElementById('btn-mute').addEventListener('click', e => {
  sfx.init();
  sfx.muted = !sfx.muted;
  e.currentTarget.textContent = sfx.muted ? '🔇' : '🔊';
});

document.getElementById('btn-cam').addEventListener('click', e => {
  state.cameraMode = state.cameraMode === 'broadcast' ? 'follow' : 'broadcast';
  e.currentTarget.textContent = state.cameraMode === 'broadcast' ? '🎥 全场' : '🎥 跟随';
});

// ==================== AI CUSTOMIZATION UI ====================
export function updateAISummaryLabel() {
  const bName = aiConfig.blue.useCode ? '💻JS代码' : (AI_PRESETS[aiConfig.blue.preset] ? `${AI_PRESETS[aiConfig.blue.preset].label}(IQ${aiConfig.blue.iq})` : `自定义(IQ${aiConfig.blue.iq})`);
  const rName = aiConfig.red.useCode ? '💻JS代码' : (AI_PRESETS[aiConfig.red.preset] ? `${AI_PRESETS[aiConfig.red.preset].label}(IQ${aiConfig.red.iq})` : `自定义(IQ${aiConfig.red.iq})`);
  document.getElementById('menu-ai-summary').textContent = `蓝AI: ${bName} · 红AI: ${rName}`;
}

export function syncAIModalUI() {
  const cfg = aiConfig[state.aiEditingTeam];
  const isBlue = state.aiEditingTeam === 'blue';
  document.getElementById('ai-tab-blue').className =
    `py-2 rounded-xl text-xs font-bold transition ${isBlue ? 'bg-sky-500 text-white shadow' : 'text-slate-300 hover:bg-white/10'}`;
  document.getElementById('ai-tab-red').className =
    `py-2 rounded-xl text-xs font-bold transition ${!isBlue ? 'bg-rose-500 text-white shadow' : 'text-slate-300 hover:bg-white/10'}`;

  document.querySelectorAll('.ai-preset-btn').forEach(btn => {
    const active = btn.dataset.preset === cfg.preset;
    btn.className = `ai-preset-btn px-2.5 py-2 rounded-xl text-xs font-bold transition text-left ${
      active
        ? (isBlue ? 'bg-sky-500/30 border border-sky-400 text-white' : 'bg-rose-500/30 border border-rose-400 text-white')
        : 'bg-white/10 border border-transparent text-slate-200 hover:bg-white/20'
    }`;
  });

  document.getElementById('slider-iq').value = cfg.iq;
  document.getElementById('val-iq').textContent = IQ_LABELS[cfg.iq] || cfg.iq;
  document.getElementById('slider-aggr').value = cfg.aggression;
  document.getElementById('val-aggr').textContent = `${cfg.aggression}%`;
  document.getElementById('slider-boost').value = cfg.boostFreq;
  document.getElementById('val-boost').textContent = `${cfg.boostFreq}%`;
  document.getElementById('slider-def').value = cfg.defense;
  document.getElementById('val-def').textContent = `${cfg.defense}%`;

  // Sync Built-in vs Custom JS Code mode
  const useCode = !!cfg.useCode;
  document.getElementById('ai-builtin-panel').classList.toggle('hidden', useCode);
  document.getElementById('ai-code-panel').classList.toggle('hidden', !useCode);
  document.getElementById('ai-mode-builtin').className =
    `py-1.5 rounded-lg text-xs font-bold transition ${!useCode ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:bg-white/10'}`;
  document.getElementById('ai-mode-code').className =
    `py-1.5 rounded-lg text-xs font-bold transition ${useCode ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/10'}`;

  const ed = document.getElementById('ai-code-editor');
  if (ed.value !== cfg.code) ed.value = cfg.code;
  const stEl = document.getElementById('ai-code-status');
  if (cfg.lastError) {
    stEl.textContent = '❌ ' + cfg.lastError;
    stEl.className = 'text-[11px] font-semibold text-rose-400 truncate';
  } else if (cfg.useCode && cfg.compiledFn) {
    stEl.textContent = '✅ 代码已编译并启用';
    stEl.className = 'text-[11px] font-semibold text-emerald-400 truncate';
  } else {
    stEl.textContent = '编辑后点击「编译生效」或「保存并应用」';
    stEl.className = 'text-[11px] font-semibold text-slate-400 truncate';
  }
  updateAISummaryLabel();
}

export function openAIModal() {
  // 联机房客端的 AI 由房主权威模拟，房客不能本地改 AI/暂停状态
  if (state.controlMode === 'online' && net.role === 'guest') return;
  state.aiReturnState = state.gameState;
  if (state.gameState === 'playing') state.gameState = 'paused';
  syncAIModalUI();
  document.getElementById('ai-overlay').classList.remove('hidden');
  document.getElementById('ai-overlay').classList.add('flex');
}

export function closeAIModal() {
  document.getElementById('ai-overlay').classList.add('hidden');
  document.getElementById('ai-overlay').classList.remove('flex');
  updateAISummaryLabel();
  if (state.aiReturnState === 'playing') {
    state.gameState = 'playing';
    addFeed('🤖 AI 战术设定已实时生效!');
  } else if (state.controlMode === 'online' && net.role === 'host') {
    broadcastLobbyState();
  }
}

document.getElementById('btn-open-ai-menu').addEventListener('click', openAIModal);
document.getElementById('btn-ai-hud').addEventListener('click', openAIModal);
document.getElementById('btn-ai-close').addEventListener('click', closeAIModal);

document.getElementById('ai-tab-blue').addEventListener('click', () => { state.aiEditingTeam = 'blue'; syncAIModalUI(); });
document.getElementById('ai-tab-red').addEventListener('click', () => { state.aiEditingTeam = 'red'; syncAIModalUI(); });

document.querySelectorAll('.ai-preset-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const p = AI_PRESETS[btn.dataset.preset];
    if (!p) return;
    const cfg = aiConfig[state.aiEditingTeam];
    // 只更新预设数值字段，保留自定义代码/编译状态等字段，避免切换预设后编辑器变成 undefined
    cfg.preset = btn.dataset.preset;
    cfg.iq = p.iq;
    cfg.aggression = p.aggression;
    cfg.boostFreq = p.boostFreq;
    cfg.defense = p.defense;
    syncAIModalUI();
  });
});

document.getElementById('slider-iq').addEventListener('input', e => {
  aiConfig[state.aiEditingTeam].iq = parseInt(e.target.value, 10);
  aiConfig[state.aiEditingTeam].preset = 'custom';
  syncAIModalUI();
});
document.getElementById('slider-aggr').addEventListener('input', e => {
  aiConfig[state.aiEditingTeam].aggression = parseInt(e.target.value, 10);
  aiConfig[state.aiEditingTeam].preset = 'custom';
  syncAIModalUI();
});
document.getElementById('slider-boost').addEventListener('input', e => {
  aiConfig[state.aiEditingTeam].boostFreq = parseInt(e.target.value, 10);
  aiConfig[state.aiEditingTeam].preset = 'custom';
  syncAIModalUI();
});
document.getElementById('slider-def').addEventListener('input', e => {
  aiConfig[state.aiEditingTeam].defense = parseInt(e.target.value, 10);
  aiConfig[state.aiEditingTeam].preset = 'custom';
  syncAIModalUI();
});

document.getElementById('ai-mode-builtin').addEventListener('click', () => {
  aiConfig[state.aiEditingTeam].useCode = false;
  syncAIModalUI();
});
document.getElementById('ai-mode-code').addEventListener('click', () => {
  aiConfig[state.aiEditingTeam].useCode = true;
  if (!aiConfig[state.aiEditingTeam].compiledFn) compileCustomAI(state.aiEditingTeam);
  syncAIModalUI();
});
document.getElementById('ai-code-editor').addEventListener('input', e => {
  aiConfig[state.aiEditingTeam].code = e.target.value;
});
document.getElementById('btn-ai-code-reset').addEventListener('click', () => {
  aiConfig[state.aiEditingTeam].code = DEFAULT_CUSTOM_AI_CODE;
  compileCustomAI(state.aiEditingTeam);
  syncAIModalUI();
});
document.getElementById('btn-ai-code-compile').addEventListener('click', () => {
  aiConfig[state.aiEditingTeam].code = document.getElementById('ai-code-editor').value;
  aiConfig[state.aiEditingTeam].useCode = true;
  compileCustomAI(state.aiEditingTeam);
  syncAIModalUI();
});
document.getElementById('btn-ai-apply').addEventListener('click', () => {
  const cfg = aiConfig[state.aiEditingTeam];
  if (cfg.useCode) {
    cfg.code = document.getElementById('ai-code-editor').value;
    const res = compileCustomAI(state.aiEditingTeam);
    if (!res.ok) {
      // 编译失败时保持弹窗打开并显示错误，不关闭后吞掉报错
      syncAIModalUI();
      return;
    }
  }
  closeAIModal();
});

document.getElementById('btn-ai-copy-both').addEventListener('click', () => {
  const other = state.aiEditingTeam === 'blue' ? 'red' : 'blue';
  const src = aiConfig[state.aiEditingTeam];
  if (aiConfig[other]) stopCustomAIWorker(aiConfig[other]);
  aiConfig[other] = {
    preset: src.preset, iq: src.iq, aggression: src.aggression, boostFreq: src.boostFreq,
    defense: src.defense, useCode: src.useCode, code: src.code, compiledFn: null, lastError: ''
  };
  if (aiConfig[other].useCode) compileCustomAI(other);
  syncAIModalUI();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});


// ==================== 4-DIRECTION INPUT HANDLING ====================

// 键盘方向输入遵循成熟动作游戏的两层模型：
// 1) held-key 状态层：维护当前仍按住的方向键（按按下时间从旧到新排列，最近按下优先）。
//    移动/转向是持续输入，用状态层而不是 keydown 自动重复事件驱动；release 后回退到较早仍按住的键。
// 2) 短时 press buffer：在不可操作期间（死亡等待复活 / 暂停 / 回放）按下方向键只保留 150ms，
//    恢复可操作第一帧若没有按住的方向键则消费这次 press；过期丢弃，避免陈旧输入在很久以后突然触发。
// 多键同时按住使用 last-input priority（最后按下的键优先），与主流格斗/平台游戏一致。
const KEY_DIR_MAP = { KeyD: 0, KeyS: 1, KeyA: 2, KeyW: 3, ArrowRight: 0, ArrowDown: 1, ArrowLeft: 2, ArrowUp: 3 };
const P1_WASD_CODES = new Set(['KeyD', 'KeyS', 'KeyA', 'KeyW']);
const P2_ARROW_CODES = new Set(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']);
const DIR_INPUT_BUFFER_MS = 150;
const heldDirCodes = [];
const pendingDirPresses = []; // { code, at }：最近按下、尚未消费的方向键 press

function prunePendingDirPresses(now) {
  while (pendingDirPresses.length > 0 && now - pendingDirPresses[0].at > DIR_INPUT_BUFFER_MS) {
    pendingDirPresses.shift();
  }
}

function noteDirKeyPress(code, now) {
  if (!(code in KEY_DIR_MAP)) return;
  const i = heldDirCodes.indexOf(code);
  if (i >= 0) heldDirCodes.splice(i, 1);
  heldDirCodes.push(code);
  pendingDirPresses.push({ code, at: now });
  prunePendingDirPresses(now);
}

function noteDirKeyRelease(code) {
  const i = heldDirCodes.indexOf(code);
  if (i >= 0) heldDirCodes.splice(i, 1);
}

function isP1DirCode(code) {
  if (P1_WASD_CODES.has(code)) return true;
  return state.controlMode !== '2p' && P2_ARROW_CODES.has(code);
}

function isP2DirCode(code) {
  return P2_ARROW_CODES.has(code);
}

function getHeldDirForP1() {
  for (let i = heldDirCodes.length - 1; i >= 0; i--) {
    const code = heldDirCodes[i];
    if (isP1DirCode(code)) return KEY_DIR_MAP[code];
  }
  return null;
}

function getHeldDirForP2() {
  for (let i = heldDirCodes.length - 1; i >= 0; i--) {
    const code = heldDirCodes[i];
    if (isP2DirCode(code)) return KEY_DIR_MAP[code];
  }
  return null;
}

function getBufferedDirForP1(now) {
  prunePendingDirPresses(now);
  for (let i = pendingDirPresses.length - 1; i >= 0; i--) {
    const code = pendingDirPresses[i].code;
    if (isP1DirCode(code)) return KEY_DIR_MAP[code];
  }
  return null;
}

function getBufferedDirForP2(now) {
  prunePendingDirPresses(now);
  for (let i = pendingDirPresses.length - 1; i >= 0; i--) {
    const code = pendingDirPresses[i].code;
    if (isP2DirCode(code)) return KEY_DIR_MAP[code];
  }
  return null;
}

function consumeBufferedDirForP1() {
  for (let i = pendingDirPresses.length - 1; i >= 0; i--) {
    if (isP1DirCode(pendingDirPresses[i].code)) pendingDirPresses.splice(i, 1);
  }
}

function consumeBufferedDirForP2() {
  for (let i = pendingDirPresses.length - 1; i >= 0; i--) {
    if (isP2DirCode(pendingDirPresses[i].code)) pendingDirPresses.splice(i, 1);
  }
}

// 响应当前按键状态：按键变化（press/release）或从不可控（死亡等待复活 / 暂停 / 进球回放等）
// 切回可操作的第一帧，若当前生效方向发生变化，立即把方向交给蛇的操舵请求。
// 有按住键时以 held-key 为准；否则消费 150ms 内的短时 press buffer。
// 覆盖本地 1P/2P、联机房主与房客预测。
let trackedP1Snake = null, p1WasActionable = false, p1AppliedDir = null;
let trackedP2Snake = null, p2WasActionable = false, p2AppliedDir = null;
let trackedGuestSnake = null, guestWasActionable = false, guestAppliedDir = null;

export function syncHeldTurnOnRespawn() {
  const now = performance.now();
  prunePendingDirPresses(now);
  const activePlay = state.gameState === 'playing' && !(state.controlMode === 'online' && net.paused);
  if (state.controlMode === 'online' && net.role === 'guest') {
    const me = state.snakes.find(s => s.controller === net.myId) || null;
    if (me !== trackedGuestSnake) { trackedGuestSnake = me; guestWasActionable = false; guestAppliedDir = null; }
    const actionable = activePlay && !!(me && me.alive);
    const heldDir = actionable ? getHeldDirForP1() : null;
    const bufferedDir = actionable && heldDir === null ? getBufferedDirForP1(now) : null;
    const intentDir = heldDir !== null ? heldDir : bufferedDir;
    if (actionable && intentDir !== null && (intentDir !== guestAppliedDir || !guestWasActionable)) {
      triggerLocalTurn(intentDir);
      guestAppliedDir = intentDir;
      consumeBufferedDirForP1();
    } else if (intentDir === null) {
      guestAppliedDir = null;
    }
    if (actionable && heldDir !== null) consumeBufferedDirForP1();
    guestWasActionable = actionable;
    return;
  }
  const p1CtrlId = (state.controlMode === 'online' && net.role === 'host') ? 'host' : 'p1';
  const p1 = state.snakes.find(s => s.controller === p1CtrlId) || null;
  const p2 = state.controlMode === '2p' ? (state.snakes.find(s => s.controller === 'p2') || null) : null;
  if (p1 !== trackedP1Snake) { trackedP1Snake = p1; p1WasActionable = false; p1AppliedDir = null; }
  if (p2 !== trackedP2Snake) { trackedP2Snake = p2; p2WasActionable = false; p2AppliedDir = null; }
  const p1Actionable = activePlay && !!(p1 && p1.alive);
  const p2Actionable = activePlay && !!(p2 && p2.alive);
  const p1HeldDir = p1Actionable ? getHeldDirForP1() : null;
  const p1BufferedDir = p1Actionable && p1HeldDir === null ? getBufferedDirForP1(now) : null;
  const p1IntentDir = p1HeldDir !== null ? p1HeldDir : p1BufferedDir;
  if (p1Actionable && p1IntentDir !== null && (p1IntentDir !== p1AppliedDir || !p1WasActionable)) {
    triggerLocalTurn(p1IntentDir);
    p1AppliedDir = p1IntentDir;
    consumeBufferedDirForP1();
  } else if (p1IntentDir === null) {
    p1AppliedDir = null;
  }
  if (p1Actionable && p1HeldDir !== null) consumeBufferedDirForP1();
  const p2HeldDir = p2Actionable ? getHeldDirForP2() : null;
  const p2BufferedDir = p2Actionable && p2HeldDir === null ? getBufferedDirForP2(now) : null;
  const p2IntentDir = p2HeldDir !== null ? p2HeldDir : p2BufferedDir;
  if (p2Actionable && p2IntentDir !== null && (p2IntentDir !== p2AppliedDir || !p2WasActionable)) {
    if (p2) p2.requestTurn(p2IntentDir, true);
    p2AppliedDir = p2IntentDir;
    consumeBufferedDirForP2();
  } else if (p2IntentDir === null) {
    p2AppliedDir = null;
  }
  if (p2Actionable && p2HeldDir !== null) consumeBufferedDirForP2();
  p1WasActionable = p1Actionable;
  p2WasActionable = p2Actionable;
}

window.addEventListener('keydown', e => {
  sfx.init();
  const tgt = e.target;
  const typingInField = !!(tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable));
  const aiOverlayEl = document.getElementById('ai-overlay');
  const aiOverlayOpen = !!(aiOverlayEl && !aiOverlayEl.classList.contains('hidden'));
  if (aiOverlayOpen) {
    if (e.code === 'Escape') { e.preventDefault(); closeAIModal(); }
    return;
  }
  if (typingInField) return;
  const wasDown = !!keys[e.code];
  keys[e.code] = true;
  if (!wasDown && !e.repeat) noteDirKeyPress(e.code, performance.now());
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    if (state.gameState === 'playing') e.preventDefault();
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state.controlMode === 'online' && net.role === 'guest') return;
    if (state.gameState === 'playing') hooks.pauseGame();
    else if (state.gameState === 'paused') hooks.resumeGame();
  }

  // Space skips instant replay during goal_pause
  if (state.gameState === 'goal_pause' && state.replayActive && e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    hooks.skipReplay();
    return;
  }

  // Quick Emoji Bubble on 1/2/3/4 (Emoji Only!)
  if ((state.gameState === 'playing' || state.gameState === 'goal_pause') && !e.repeat) {
    const digitMap = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 };
    if (digitMap[e.code] !== undefined) {
      hooks.sendLocalEmote(EMOTE_LIST[digitMap[e.code]]);
    }
  }

  // Fresh keydown 立即触发断尾；方向键统一由按键状态队列（press/release）响应
  if (state.gameState === 'playing' && !e.repeat) {
    if (state.controlMode === 'online' && net.role === 'guest') {
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') triggerLocalSever();
    } else {
      const allowArrowsP1 = (state.controlMode === '1p' || (state.controlMode === 'online' && net.role === 'host'));
      if (e.code === 'ShiftLeft' || (allowArrowsP1 && e.code === 'ShiftRight')) triggerLocalSever();
      if (state.controlMode === '2p' && e.code === 'ShiftRight') {
        const p2 = state.snakes.find(s => s.controller === 'p2');
        if (p2 && p2.alive) p2.severTail();
      }
    }
  }

  syncHeldTurnOnRespawn();
  updateBoostKeys();
});

window.addEventListener('keyup', e => {
  keys[e.code] = false;
  noteDirKeyRelease(e.code);
  syncHeldTurnOnRespawn();
  updateBoostKeys();
});

// 窗口失焦 / 页面不可见时清空键盘按住状态与短时缓冲（浏览器此时不会补发 keyup，
// 不清理会导致方向键或加速键卡住；成熟游戏输入层都会在 focus loss 时 reset）。
function clearKeyboardInputState() {
  for (const code of Object.keys(keys)) keys[code] = false;
  heldDirCodes.length = 0;
  pendingDirPresses.length = 0;
  p1AppliedDir = null;
  p2AppliedDir = null;
  guestAppliedDir = null;
  updateBoostKeys();
}
window.addEventListener('blur', clearKeyboardInputState);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearKeyboardInputState();
});

function updateBoostKeys() {
  if (state.controlMode === 'online' && net.role === 'guest') {
    if (net.paused) { inputState.p1Boost = false; return; }
    // Shift 专用于断尾，不能同时触发加速/拉屎；加速只用 Space / Enter
    const b = !!(keys['Space'] || keys['Enter']);
    if (b !== inputState.p1Boost) {
      inputState.p1Boost = b;
      sendToHost({ t: 'boost', on: b });
    }
  } else if (state.controlMode === '1p' || state.controlMode === 'online') {
    inputState.p1Boost = !!(keys['Space']);
    inputState.p2Boost = false;
  } else {
    inputState.p1Boost = !!(keys['Space']);
    inputState.p2Boost = !!(keys['Enter'] || keys['Slash'] || keys['Numpad0']);
  }
}



// 四向锁定操舵（键盘 / 触屏摇杆 / 联机同步）：目标永远是四向之一（0=右,1=下,2=左,3=上）；
// 转弯过程由 Snake.update 按 TURN_RADIUS 沿真实圆弧完成，不能直接指定任意角度。
function triggerLocalTurn(nd) {
  if (nd === null || nd === undefined || state.gameState !== 'playing') return;
  if (state.controlMode === 'online' && net.paused) return;
  if (state.controlMode === 'online' && net.role === 'guest') {
    sendToHost({ t: 'turn', dir: nd });
    const me = state.snakes.find(s => s.controller === net.myId);
    if (me && me.alive) me.requestTurn(nd, true);
    return;
  }
  const myCtrlId = (state.controlMode === 'online' && net.role === 'host') ? 'host' : 'p1';
  const p1 = state.snakes.find(s => s.controller === myCtrlId);
  if (p1 && p1.alive) p1.requestTurn(nd, true);
}

function triggerLocalSever() {
  if (state.gameState !== 'playing') return;
  if (state.controlMode === 'online' && net.paused) return;
  if (state.controlMode === 'online' && net.role === 'guest') {
    sendToHost({ t: 'sever' });
    return;
  }
  const myCtrlId = (state.controlMode === 'online' && net.role === 'host') ? 'host' : 'p1';
  const p1 = state.snakes.find(s => s.controller === myCtrlId);
  if (p1 && p1.alive) p1.severTail();
}

// Show touch controls automatically on touch/mobile devices (portrait AND landscape!), plus manual HUD toggle
const touchControlsEl = document.getElementById('touch-controls');
let touchControlsVisible = isTouchDevice;
function syncTouchControlsVisibility() {
  if (!touchControlsEl) return;
  touchControlsEl.classList.toggle('hidden', !touchControlsVisible);
  const btn = document.getElementById('btn-touch-toggle');
  if (btn) btn.classList.toggle('border-sky-400/70', touchControlsVisible);
  const emoteBar = document.getElementById('emote-bar');
  if (emoteBar) {
    emoteBar.classList.toggle('bottom-16', !touchControlsVisible);
    emoteBar.classList.toggle('bottom-32', touchControlsVisible);
  }
  const desktopHint = document.getElementById('desktop-hint');
  if (desktopHint) {
    desktopHint.style.display = touchControlsVisible ? 'none' : '';
  }
}
syncTouchControlsVisibility();
const btnTouchToggle = document.getElementById('btn-touch-toggle');
if (btnTouchToggle) {
  btnTouchToggle.addEventListener('click', () => {
    touchControlsVisible = !touchControlsVisible;
    syncTouchControlsVisibility();
  });
}

// Touch Joystick：四向锁定——只取摇杆主轴方向（右/下/左/上），不输出任意角度（18% 小死区）
const joyZone = document.getElementById('joystick-zone');
const joyKnob = document.getElementById('joystick-knob');
let joyTouchId = null;

function handleJoyMove(clientX, clientY) {
  const rect = joyZone.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const maxR = rect.width / 2 - 22;
  let dx = clientX - cx;
  let dz = clientY - cy;
  const d = Math.hypot(dx, dz);

  // 摇杆同样严格四向锁定：按主轴吸附到 右/下/左/上 四向之一，摇杆帽也只沿这四条轴显示（没有任何任意角度/斜向输出）
  if (d > maxR * 0.18) {
    const dir = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 0 : 2) : (dz > 0 ? 1 : 3);
    const AX = [1, 0, -1, 0], AZ = [0, 1, 0, -1];
    const knobR = maxR * 0.72;
    joyKnob.style.transform = `translate(calc(-50% + ${AX[dir] * knobR}px), calc(-50% + ${AZ[dir] * knobR}px))`;
    if (dir !== touchJoy.dir) {
      touchJoy.dir = dir;
      touchJoy.dirIdx = fineIndexFromCardinal(dir);
      triggerLocalTurn(dir);
    }
  } else {
    joyKnob.style.transform = 'translate(-50%, -50%)';
    touchJoy.dir = null;
    touchJoy.dirIdx = null;
  }
}

joyZone.addEventListener('touchstart', e => {
  sfx.init();
  e.preventDefault();
  const t = e.changedTouches[0];
  joyTouchId = t.identifier;
  touchJoy.active = true;
  handleJoyMove(t.clientX, t.clientY);
}, { passive: false });

joyZone.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.identifier === joyTouchId) handleJoyMove(t.clientX, t.clientY);
  }
}, { passive: false });

const endJoy = e => {
  for (const t of e.changedTouches) {
    if (t.identifier === joyTouchId) {
      joyTouchId = null;
      touchJoy.active = false;
      touchJoy.dir = null;
      touchJoy.dirIdx = null;
      joyKnob.style.transform = 'translate(-50%, -50%)';
    }
  }
};
joyZone.addEventListener('touchend', endJoy);
joyZone.addEventListener('touchcancel', endJoy);

const btnTouchBoost = document.getElementById('btn-touch-boost');
btnTouchBoost.addEventListener('touchstart', e => {
  sfx.init();
  e.preventDefault();
  if (state.controlMode === 'online' && net.paused) return;
  inputState.p1Boost = true;
  if (state.controlMode === 'online' && net.role === 'guest') sendToHost({ t: 'boost', on: true });
}, { passive: false });
const endTouchBoost = () => {
  inputState.p1Boost = false;
  if (state.controlMode === 'online' && net.role === 'guest') sendToHost({ t: 'boost', on: false });
};
btnTouchBoost.addEventListener('touchend', endTouchBoost);
btnTouchBoost.addEventListener('touchcancel', endTouchBoost);

const btnTouchSever = document.getElementById('btn-touch-sever');
if (btnTouchSever) {
  btnTouchSever.addEventListener('touchstart', e => {
    sfx.init();
    e.preventDefault();
    triggerLocalSever();
  }, { passive: false });
  btnTouchSever.addEventListener('click', () => {
    sfx.init();
    triggerLocalSever();
  });
}

// Full-Screen Swipe Gesture Steering on Canvas (fluid multi-turn without lifting finger!)
const swipeCanvas = document.getElementById('canvas-container');
let swipeTouchId = null;
let swipeAnchorX = 0;
let swipeAnchorY = 0;
const SWIPE_THRESHOLD = 20;

if (swipeCanvas) {
  swipeCanvas.addEventListener('touchstart', e => {
    if (state.gameState !== 'playing') return;
    sfx.init();
    if (swipeTouchId !== null) return;
    const t = e.changedTouches[0];
    if (!t || t.identifier === joyTouchId) return;
    swipeTouchId = t.identifier;
    swipeAnchorX = t.clientX;
    swipeAnchorY = t.clientY;
  }, { passive: true });

  swipeCanvas.addEventListener('touchmove', e => {
    if (swipeTouchId === null || state.gameState !== 'playing') return;
    for (const t of e.changedTouches) {
      if (t.identifier !== swipeTouchId) continue;
      const dx = t.clientX - swipeAnchorX;
      const dy = t.clientY - swipeAnchorY;
      if (Math.hypot(dx, dy) >= SWIPE_THRESHOLD) {
        const nd = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 0 : 2) : (dy > 0 ? 1 : 3);
        triggerLocalTurn(nd);
        swipeAnchorX = t.clientX;
        swipeAnchorY = t.clientY;
      }
    }
  }, { passive: true });

  const endSwipe = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === swipeTouchId) swipeTouchId = null;
    }
  };
  swipeCanvas.addEventListener('touchend', endSwipe);
  swipeCanvas.addEventListener('touchcancel', endSwipe);
}


hooks.addFeed = addFeed;
hooks.updateHUD = updateHUD;
hooks.updateAISummaryLabel = updateAISummaryLabel;
hooks.openAIModal = openAIModal;
