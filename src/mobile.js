// ==================== 手机适配：自动横屏（CSS 旋转伪横屏 + 尽快自动全屏）+ 设备标记 ====================
// 1. 在 <html> 上标记 .phone / .landscape / .rotate90 / .ew-lt760 / .ew-lt620 / .ew-lt600，供 styles/main.css 做手机端排版
// 2. 自动横屏：
//    - 手机竖握打开 → <html> 加 .rotate90，整页用 CSS rotate(90deg) 顺时针转成横屏布局（不依赖系统「自动旋转」开关，无引导层、无按钮）
//    - 自动全屏：浏览器要求全屏必须由用户手势触发，所以页面加载先静默试一次，之后每一次点击/按键（click / keydown）都再试，
//      成功进入全屏（document.fullscreenElement）或已是全屏显示（PWA fullscreen）就停；不必点任何专门的按钮
//      进入全屏后再 screen.orientation.lock('landscape') 切原生横屏（Android Chrome 可用；iOS 无此 API → 保持 CSS 伪横屏）
//    - 退出全屏后，下一次点击会再次自动全屏
// 3. 逻辑视口（渲染尺寸 / 相机宽高比 / 触摸坐标）由 ./viewport.js 的 view 提供，rotate90 时 = innerHeight × innerWidth
import { isTouchDevice } from './scene.js';
import { setView } from './viewport.js';

const root = document.documentElement;

const MAX_FS_ATTEMPTS = 40;   // 防止某些环境（内嵌 webview 等永久拒绝全屏）无限重试
const FS_RETRY_GAP = 400;     // ms，两次全屏尝试的最小间隔

let lastRotate = false;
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
    window.matchMedia('(display-mode: minimal-ui)').matches
  )) || window.navigator.standalone === true;
}

// 已以全屏显示模式运行（安装版 PWA，manifest display: fullscreen）→ 无需再请求全屏
function isFullscreenDisplay() {
  return !!(window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches);
}

function refresh() {
  const phone = isPhoneDevice();
  const physicalPortrait = isPhysicalPortrait();
  // 手机竖握 → 伪横屏（rotate90）；手机横握 / 桌面 → 不旋转
  const rotate90 = phone && physicalPortrait;
  const effPortrait = physicalPortrait && !rotate90;

  root.classList.toggle('phone', phone);
  root.classList.toggle('touch-ui', !!isTouchDevice);
  root.classList.toggle('rotate90', rotate90);
  // 有效方向：rotate90 伪横屏也按横屏排版
  root.classList.toggle('portrait', effPortrait);
  root.classList.toggle('landscape', !effPortrait);

  // rotate90 时 body 的逻辑尺寸（px，跟着 innerHeight/innerWidth 动态变，避免 100vh 被地址栏裁掉）
  if (rotate90) {
    root.style.setProperty('--rl-w', `${window.innerHeight}px`);
    root.style.setProperty('--rl-h', `${window.innerWidth}px`);
  } else {
    root.style.removeProperty('--rl-w');
    root.style.removeProperty('--rl-h');
  }

  setView(rotate90);

  // 有效宽度断点（rotate90 时用逻辑宽度 = innerHeight，不能用 CSS @media，因为物理宽只有 ~390）
  const ew = rotate90 ? window.innerHeight : window.innerWidth;
  root.classList.toggle('ew-lt760', phone && ew < 760);
  root.classList.toggle('ew-lt620', phone && ew < 620);
  root.classList.toggle('ew-lt600', phone && ew < 600);

  if (rotate90 !== lastRotate) {
    lastRotate = rotate90;
    // 逻辑视口变了：通知 ui.js 的 resize 监听重算 camera.aspect / renderer.setSize
    window.dispatchEvent(new Event('resize'));
  }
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

// 锁定横屏（需已全屏；iOS Safari / 不支持的环境静默失败）
async function lockLandscape() {
  if (orientationLocked) return true;
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
      orientationLocked = true;
      return true;
    }
  } catch (_) { /* 保持 CSS rotate90 伪横屏兜底 */ }
  return false;
}

// 尽快自动全屏：每次点击 / 按键都试一次（不吞点击——只在 click 之后调，不在 pointerdown/touchstart 里调），
// 已经是全屏 / 全屏显示模式 / 非手机 直接跳过；正在全屏过渡中也跳过。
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
      // 退出全屏：方向锁随之失效，下一次点击可再次自动全屏
      orientationLocked = false;
      fsLastTry = 0;
    }
  });

  // 任何一次点击 / 按键都尝试自动全屏：最早能成功的时刻就是用户第一次点击（浏览器安全策略要求用户手势）
  window.addEventListener('click', () => { autoFullscreen(); }, { capture: true });
  window.addEventListener('keydown', () => { autoFullscreen(); }, { capture: true });

  // 页面加载就先静默试一次（多数浏览器会以「需要用户手势」拒绝；已授权 / 独立窗口等环境能进就直接进）
  autoFullscreen();

  // 已安装的 PWA（manifest display: fullscreen + orientation: landscape）：启动时直接尝试锁横屏
  if (isStandalone() && screen.orientation && screen.orientation.lock) {
    try { screen.orientation.lock('landscape').then(() => { orientationLocked = true; }).catch(() => {}); } catch (_) {}
  }
}