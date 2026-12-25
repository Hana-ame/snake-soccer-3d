// ==================== 手机适配：触摸即真实全屏横屏（Fullscreen API + 方向锁）+ 设备标记 ====================
// 不用 CSS 旋转假横屏。真实横屏只能靠浏览器原生的「全屏 + 锁定横屏」：
// 1. 在 <html> 上标记 .phone / .touch-ui / .portrait / .landscape / .ew-lt760 / .ew-lt620 / .ew-lt600，供 styles/main.css 选横/竖屏排版
// 2. 自动全屏横屏：浏览器要求全屏必须由用户手势触发——
//    - 页面加载先静默试一次 requestFullscreen({ navigationUI: 'hide' })（多数环境会拒绝，静默忽略）
//    - 之后每次点击 / 按键（click / keydown）都重试（未全屏才试，≥400ms 间隔，不吞点击），进了全屏立刻 screen.orientation.lock('landscape')
//    - 全屏期间（或已安装 PWA 的 fullscreen 显示模式）不再重试；退出全屏后下一次点击会再次进入
// 3. 没有全屏 API 的环境（如 iPhone Safari）：保持普通竖屏排版（html.phone.portrait），无法强制横屏
import { isTouchDevice } from './scene.js';

const root = document.documentElement;

const MAX_FS_ATTEMPTS = 40;   // 防止某些环境（内嵌 webview 等永久拒绝全屏）无限重试
const FS_RETRY_GAP = 400;     // ms，两次全屏尝试的最小间隔

let fsAttempts = 0;
let fsLastTry = 0;
let orientationLocked = false;
let fsPending = false;

function isPhoneDevice() {
  if (!isTouchDevice) return false;
  const sw = (window.screen && window.screen.width) || window.innerWidth;
  const sh = (window.screen && window.screen.height) || window.innerHeight;
  return Math.min(sw, sh) <= 600;
}

function isPhysicalPortrait() {
  if (window.matchMedia) return window.matchMedia('(orientation: portrait)').matches;
  return window.innerHeight > window.innerWidth;
}

function isStandalone() {
  return !!(window.matchMedia && (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  )) || window.navigator.standalone === true;
}

// 已以全屏显示模式运行（安装版 PWA，manifest display: fullscreen）→ 无需再请求全屏
function isFullscreenDisplay() {
  return !!(window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches);
}

function refresh() {
  const phone = isPhoneDevice();
  const portrait = isPhysicalPortrait();

  root.classList.toggle('phone', phone);
  root.classList.toggle('touch-ui', !!isTouchDevice);
  root.classList.toggle('portrait', portrait);
  root.classList.toggle('landscape', !portrait);

  // 宽度断点（JS 类，配合 html.phone 规则；比 CSS @media 更直观地按 innerWidth 判断）
  const ew = window.innerWidth;
  root.classList.toggle('ew-lt760', phone && ew < 760);
  root.classList.toggle('ew-lt620', phone && ew < 620);
  root.classList.toggle('ew-lt600', phone && ew < 600);
}

// 请求全屏（兼容标准 + webkit 前缀）；成功返回 true
async function requestFs() {
  if (document.fullscreenElement) return true;
  try {
    if (root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' });
      return !!document.fullscreenElement;
    }
    const wk = root.webkitRequestFullscreen || root.webkitRequestFullScreen;
    if (wk) { wk.call(root); return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  } catch (_) { /* 没有用户手势 / 被策略拒绝 / 不支持：静默失败，等下一次点击再试 */ }
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

// 锁定横屏（需已全屏；不支持的环境静默失败）
async function lockLandscape() {
  if (orientationLocked) return true;
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
      orientationLocked = true;
      return true;
    }
  } catch (_) { /* 无法锁横屏：保持当前方向 */ }
  return false;
}

// 触摸/点击即真实全屏横屏：每次点击 / 按键都试一次（只在 click 之后调，不在 pointerdown/touchstart 里调，避免吞掉这次点击）
async function autoFullscreen() {
  if (!isPhoneDevice()) return;
  if (isFullscreenDisplay() || document.fullscreenElement || fsPending) return;
  const now = Date.now();
  if (fsAttempts >= MAX_FS_ATTEMPTS) return;
  if (now - fsLastTry < FS_RETRY_GAP) return;
  fsAttempts++;
  fsLastTry = now;
  fsPending = true;
  try {
    const ok = await requestFs();
    if (ok) await lockLandscape(); // 全屏后立即锁横屏（部分浏览器要求必须在全屏之后才能 lock）
  } finally {
    fsPending = false;
  }
}

export function initMobile() {
  refresh();
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', () => setTimeout(refresh, 120));
  if (screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener('change', refresh);
  }
  document.addEventListener('fullscreenchange', () => {
    refresh();
    if (document.fullscreenElement) {
      lockLandscape(); // 全屏后补一次方向锁（只允许全屏后 lock 的浏览器也能锁上）
    } else {
      // 退出全屏：方向锁随之失效，下一次点击可再次进入全屏横屏
      orientationLocked = false;
      fsLastTry = 0;
    }
  });

  window.addEventListener('click', () => { autoFullscreen(); }, { capture: true });
  window.addEventListener('keydown', () => { autoFullscreen(); }, { capture: true });

  // 页面加载就先静默试一次
  autoFullscreen();

  // 已安装的 PWA（manifest display: fullscreen + orientation: landscape）：启动时直接尝试锁横屏
  if (isStandalone() && screen.orientation && screen.orientation.lock) {
    try { screen.orientation.lock('landscape').then(() => { orientationLocked = true; }).catch(() => {}); } catch (_) {}
  }
}