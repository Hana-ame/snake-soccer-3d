// ==================== 手机适配：自动横屏（CSS 旋转伪横屏 + 首触切原生横屏）与设备标记 ====================
// 1. 在 <html> 上标记 .phone / .landscape / .rotate90 / .ew-lt760 / .ew-lt620 / .ew-lt600，供 styles/main.css 做手机端排版
// 2. 自动横屏：
//    - 手机竖握打开 → <html> 加 .rotate90，整页用 CSS rotate(90deg) 顺时针转成横屏布局（不依赖系统「自动旋转」开关，无引导层、无按钮）
//    - 首次触摸/点击 → 静默尝试 requestFullscreen + screen.orientation.lock('landscape') 切到原生横屏（Android Chrome 可用）
//      成功后系统视口变横屏 → 浏览器自己取消 rotate90，回到普通横屏布局；退出全屏 / 系统没锁成功 → rotate90 兜底，画面仍是横屏
//    - iOS Safari（iPhone 无 Fullscreen API）→ 一直保持 CSS 伪横屏，用户把手机横过来后自然转正
// 3. 逻辑视口（渲染尺寸 / 相机宽高比 / 触摸坐标）由 ./viewport.js 的 view 提供，rotate90 时 = innerHeight × innerWidth
import { isTouchDevice } from './scene.js';
import { setView } from './viewport.js';

const root = document.documentElement;

let lastRotate = false;
let lockAttempted = false;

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
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches
  )) || window.navigator.standalone === true;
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

// 请求全屏并锁定横屏（必须在用户手势回调里调用）；失败静默返回 false
async function tryNativeLandscape() {
  let locked = false;
  try {
    if (!document.fullscreenElement && root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch (_) { /* 浏览器不支持 / 未授权全屏：继续尝试方向锁定 */ }
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
      locked = true;
    }
  } catch (_) { /* 没全屏 / iOS Safari 不支持：保持 CSS rotate90 伪横屏 */ }
  return locked;
}

export function initMobile() {
  refresh();
  window.addEventListener('resize', refresh);
  window.addEventListener('orientationchange', () => setTimeout(refresh, 120));
  if (screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener('change', refresh);
  }
  document.addEventListener('fullscreenchange', refresh);

  // 首次触摸 / 点击：静默切原生横屏（全屏 + 锁定 landscape），只尝试一次
  const autoNative = () => {
    if (lockAttempted) return;
    lockAttempted = true;
    // 只有「手机 + 当前还在伪横屏（物理竖握）」才需要切原生；物理已横握无需任何操作
    if (isPhoneDevice() && isPhysicalPortrait() && screen.orientation && screen.orientation.lock) {
      tryNativeLandscape();
    }
  };
  window.addEventListener('pointerdown', autoNative, { capture: true, once: true });
  window.addEventListener('touchstart', autoNative, { capture: true, once: true, passive: true });

  // 已安装的 PWA（manifest 已写 orientation: landscape）：启动时直接尝试锁横屏
  if (isStandalone() && screen.orientation && screen.orientation.lock) {
    try { screen.orientation.lock('landscape').catch(() => {}); } catch (_) {}
  }
}