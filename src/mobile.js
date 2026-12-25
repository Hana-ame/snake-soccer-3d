// ==================== 手机适配：横屏引导 / 方向锁定 / 设备标记 ====================
// 1. 在 <html> 上标记 .phone / .portrait / .landscape，供 styles/main.css 做手机端排版与字号适配
// 2. 手机竖屏时弹出「请横屏游玩」引导层；可在点击后请求全屏并锁定横屏（screen.orientation.lock）
// 3. 游戏中若把手机由横屏转回竖屏（引导层出现），自动暂停比赛，避免盲操
import { isTouchDevice } from './scene.js';
import { state, hooks } from './state.js';

const root = document.documentElement;

let overlayEl = null;
let portraitDismissed = false;
let lastOrientation = '';

function isPhoneDevice() {
  if (!isTouchDevice) return false;
  const sw = (window.screen && window.screen.width) || window.innerWidth;
  const sh = (window.screen && window.screen.height) || window.innerHeight;
  return Math.min(sw, sh) <= 600;
}

function isPortrait() {
  if (window.matchMedia) return window.matchMedia('(orientation: portrait)').matches;
  return window.innerHeight > window.innerWidth;
}

function isStandalone() {
  return !!(window.matchMedia && (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches
  )) || window.navigator.standalone === true;
}

function refresh() {
  const phone = isPhoneDevice();
  const portrait = isPortrait();
  root.classList.toggle('phone', phone);
  root.classList.toggle('touch-ui', !!isTouchDevice);
  root.classList.toggle('portrait', portrait);
  root.classList.toggle('landscape', !portrait);

  if (overlayEl) {
    const show = phone && portrait && !portraitDismissed;
    overlayEl.classList.toggle('hidden', !show);
    overlayEl.classList.toggle('flex', show);
    // 游戏中横屏 → 竖屏：暂停比赛，等玩家转回横屏后手动继续
    if (show && lastOrientation === 'landscape' && state.gameState === 'playing' && hooks.pauseGame) {
      hooks.pauseGame();
    }
  }
  lastOrientation = portrait ? 'portrait' : 'landscape';
}

// 请求全屏并锁定横屏；成功返回 true，浏览器不支持/被拒绝返回 false
async function tryLockLandscape() {
  let locked = false;
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch (_) { /* 用户拒绝或浏览器不支持全屏：继续尝试方向锁定 */ }
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
      locked = true;
    }
  } catch (_) { /* 未全屏 / 桌面浏览器 / iOS Safari：忽略，回退到手动横屏提示 */ }
  return locked;
}

export function initMobile() {
  overlayEl = document.getElementById('rotate-overlay');
  const hintEl = document.getElementById('rotate-hint');

  refresh();
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', () => setTimeout(refresh, 120));
  if (screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener('change', refresh);
  }
  document.addEventListener('fullscreenchange', refresh);

  const btnForce = document.getElementById('btn-force-landscape');
  if (btnForce) {
    btnForce.addEventListener('click', async () => {
      const locked = await tryLockLandscape();
      if (hintEl && !locked) {
        hintEl.textContent = '未能自动旋转：请打开系统「自动旋转」开关（下拉控制中心可解锁方向），再把手机横过来';
      }
      refresh();
    });
  }

  const btnContinue = document.getElementById('btn-continue-portrait');
  if (btnContinue) {
    btnContinue.addEventListener('click', () => {
      portraitDismissed = true;
      refresh();
    });
  }

  // 已安装的 PWA / 已全屏：第一次触摸时静默尝试锁定横屏（manifest 的 orientation: landscape 之外的兜底）
  if (isStandalone()) {
    window.addEventListener('pointerdown', () => {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    }, { once: true, capture: true });
  }
}