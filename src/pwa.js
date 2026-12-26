// ==================== PWA：Service Worker 注册 + 「安装到手机」入口 ====================
// 负责三件事：
//   1. 注册 sw.js，让网页可离线打开、满足浏览器 PWA 安装条件
//   2. 监听 beforeinstallprompt，点击按钮时弹出系统原生「安装应用」确认框
//   3. 没有原生弹窗的环境（iOS Safari、微信内置浏览器、部分安卓/桌面浏览器）给出手动安装指引

const isTauri = typeof window !== 'undefined' &&
  ('__TAURI_INTERNALS__' in window || '__TAURI__' in window || location.protocol === 'tauri:');
const isCapacitorNative = typeof window !== 'undefined' && !!(
  (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
  (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() !== 'web') ||
  location.protocol === 'capacitor:'
);
const isNativeShell = isTauri || isCapacitorNative;

let installAccepted = false;

function isStandaloneMode() {
  return (window.matchMedia && (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches
  )) || window.navigator.standalone === true;
}

function isSecureOrigin() {
  return location.protocol === 'https:' ||
    location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

function getDeferredPrompt() {
  return window.__pwaInstallPrompt || null;
}

function detectPlatform() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const inApp = /MicroMessenger/i.test(ua) ? 'wechat'
    : /QQ\//i.test(ua) ? 'qq'
    : /Weibo/i.test(ua) ? 'weibo'
    : /DingTalk/i.test(ua) ? 'dingtalk'
    : /AlipayClient/i.test(ua) ? 'alipay'
    : '';
  const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger|QQ\//i.test(ua);
  return { ua, isIOS, isAndroid, inApp, isSafari };
}

function getInstallState() {
  if (installAccepted || isStandaloneMode()) return { mode: 'installed' };
  if (getDeferredPrompt()) return { mode: 'prompt' };
  const platform = detectPlatform();
  if (platform.inApp) return { mode: 'guide', guide: 'inapp', platform };
  if (platform.isIOS) return { mode: 'guide', guide: platform.isSafari ? 'ios' : 'ios-other', platform };
  if (!isSecureOrigin()) return { mode: 'guide', guide: 'insecure', platform };
  if (platform.isAndroid) return { mode: 'guide', guide: 'android', platform };
  return { mode: 'guide', guide: 'desktop', platform };
}

function refreshInstallUI() {
  const titleEl = document.getElementById('install-row-title');
  const descEl = document.getElementById('install-row-desc');
  const btn = document.getElementById('btn-install-app');
  if (!titleEl || !descEl || !btn) return;

  const s = getInstallState();
  if (s.mode === 'installed') {
    titleEl.textContent = '✅ 已安装到本机';
    descEl.textContent = '当前正以独立 App 方式运行，可从主屏幕图标直接启动';
    btn.textContent = '✅ 已安装';
    btn.disabled = true;
    btn.className = 'shrink-0 px-3.5 py-2 rounded-xl text-xs font-black bg-white/10 text-slate-400 cursor-default';
    return;
  }

  titleEl.textContent = '📲 安装到手机';
  if (s.mode === 'prompt') {
    descEl.textContent = '添加到主屏幕，像 App 一样全屏启动，离线也能打开';
    btn.textContent = '📲 立即安装';
    btn.disabled = false;
    btn.className = 'shrink-0 px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 shadow transition';
    return;
  }

  descEl.textContent = s.guide === 'desktop'
    ? '添加到手机主屏幕或电脑桌面，全屏运行更像原生 App'
    : '添加到主屏幕，像 App 一样全屏启动，离线也能打开';
  btn.textContent = '📲 安装到手机';
  btn.disabled = false;
  btn.className = 'shrink-0 px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 shadow transition';
}

const NOTES = {
  offline: '安装后从主屏幕图标启动即为全屏 App 模式，并支持离线打开（联机对战仍需联网）。'
};

function buildGuide(state) {
  const platform = state.platform || detectPlatform();
  const stepList = items => `<ol class="list-decimal pl-5 space-y-1.5">${items.map(i => `<li>${i}</li>`).join('')}</ol>`;
  const bulletList = items => `<ul class="list-disc pl-5 space-y-1.5">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
  const note = text => `<p class="text-[11px] text-slate-400 bg-white/5 border border-white/10 rounded-xl px-3 py-2">${text}</p>`;

  switch (state.guide) {
    case 'inapp': {
      const appNames = { wechat: '微信', qq: 'QQ', weibo: '微博', dingtalk: '钉钉', alipay: '支付宝' };
      const appName = appNames[platform.inApp] || '当前 App';
      return {
        title: '请先在浏览器中打开',
        html: `
          <p>当前是在 ${appName} 内置浏览器中访问，无法直接安装到主屏幕。</p>
          ${stepList([
            '点击右上角「···」菜单',
            '选择「在浏览器中打开」（iPhone 用 Safari，安卓用 Chrome 或系统浏览器）',
            '在浏览器中打开本页面后，再点「安装到手机」，按提示添加即可'
          ])}
          ${note(NOTES.offline)}`
      };
    }
    case 'ios':
      return {
        title: '添加到 iPhone / iPad 主屏幕',
        html: `
          <p>iPhone / iPad 请使用 Safari 自带功能添加：</p>
          ${stepList([
            '点击 Safari 底部（iPad 在右上角）的「分享」按钮：方框带向上箭头',
            '在菜单中向上滑动，点击「添加到主屏幕」',
            '确认名称后点右上角「添加」，主屏幕就会出现「蛇球大战3D」图标'
          ])}
          ${note(NOTES.offline)}`
      };
    case 'ios-other':
      return {
        title: '请改用 Safari 打开',
        html: `
          <p>当前 iOS 浏览器不支持把网页安装到主屏幕。</p>
          ${stepList([
            '点击右上角菜单，选择「在 Safari 中打开」（或复制网址后粘贴到 Safari）',
            '在 Safari 中点击「分享」按钮',
            '选择「添加到主屏幕」→「添加」'
          ])}
          ${note(NOTES.offline)}`
      };
    case 'android':
      return {
        title: '添加到安卓主屏幕',
        html: `
          <p>请通过浏览器菜单手动添加到主屏幕：</p>
          ${stepList([
            '点击浏览器右上角菜单「⋮」',
            '选择「安装应用」或「添加到主屏幕」',
            '确认后桌面就会出现「蛇球大战3D」图标'
          ])}
          ${note('如果菜单里暂时没有该选项，请等页面完全加载后刷新一次再试。' + NOTES.offline)}`
      };
    case 'insecure':
      return {
        title: '请通过 HTTPS 地址访问',
        html: `
          <p>当前页面不是通过 HTTPS 访问，浏览器不允许安装 PWA 应用到主屏幕。</p>
          ${stepList([
            '请使用 GitHub Pages 等 https:// 网址打开本游戏',
            '打开后再点「安装到手机」即可一键安装'
          ])}`
      };
    case 'desktop':
    default:
      return {
        title: '安装到电脑桌面 / 手机主屏幕',
        html: `
          <p>当前浏览器没有弹出自动安装确认框，可以手动安装：</p>
          ${bulletList([
            '<b>电脑 Chrome / Edge</b>：点击地址栏右侧的「安装」图标，或在浏览器菜单中选择「安装 蛇球大战 3D」/「将此站点作为应用安装」',
            '<b>手机</b>：用手机 Chrome 或 Safari 打开本页面，点「安装到手机」后按提示添加到主屏幕'
          ])}
          ${note(NOTES.offline)}`
      };
  }
}

function openGuideModal(state) {
  const overlay = document.getElementById('install-overlay');
  if (!overlay) return;
  const content = buildGuide(state || getInstallState());
  document.getElementById('install-modal-title').textContent = '📲 ' + content.title;
  document.getElementById('install-modal-body').innerHTML = content.html;
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');
}

function closeGuideModal() {
  const overlay = document.getElementById('install-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.classList.remove('flex');
}

async function onInstallClick() {
  const s = getInstallState();
  if (s.mode === 'installed') return;

  if (s.mode === 'prompt') {
    const promptEvent = getDeferredPrompt();
    // beforeinstallprompt 事件只能被 prompt() 消费一次
    window.__pwaInstallPrompt = null;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === 'accepted') {
        installAccepted = true;
        refreshInstallUI();
        return;
      }
      // 用户点了「取消」：不强行弹指引，刷新按钮状态即可再次点击查看手动安装方法
      refreshInstallUI();
    } catch (_) {
      // 原生弹窗不可用时，回退到手动安装指引
      refreshInstallUI();
      openGuideModal(getInstallState());
    }
    return;
  }

  openGuideModal(s);
}

function setupInstallUI() {
  const row = document.getElementById('install-row');
  if (!row) return;

  const btn = document.getElementById('btn-install-app');
  if (btn) btn.addEventListener('click', onInstallClick);

  const closeBtn = document.getElementById('btn-install-close');
  if (closeBtn) closeBtn.addEventListener('click', closeGuideModal);
  const gotItBtn = document.getElementById('btn-install-gotit');
  if (gotItBtn) gotItBtn.addEventListener('click', closeGuideModal);
  const overlay = document.getElementById('install-overlay');
  if (overlay) {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) closeGuideModal();
    });
  }
  window.addEventListener('keydown', e => {
    if (e.code === 'Escape' && overlay && !overlay.classList.contains('hidden')) closeGuideModal();
  });

  window.addEventListener('pwa:install-available', refreshInstallUI);
  window.addEventListener('appinstalled', () => {
    installAccepted = true;
    window.__pwaInstallPrompt = null;
    refreshInstallUI();
  });
  if (window.matchMedia) {
    try {
      window.matchMedia('(display-mode: standalone)').addEventListener('change', refreshInstallUI);
      window.matchMedia('(display-mode: fullscreen)').addEventListener('change', refreshInstallUI);
    } catch (_) {}
  }

  refreshInstallUI();
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (!isSecureOrigin()) return;

  // 不等待 window.load：尽早并行安装 Service Worker，缩短首访可安装/可离线的等待时间
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || window.__swAutoReloaded) return;
    window.__swAutoReloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then(reg => {
    // 页面重新可见时主动检查 sw.js 更新，部署新版本后不用反复等浏览器自己轮询
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
    // 激活完成后通知 Service Worker 在后台预热 CDN 脚本缓存，保证首次访问后断网也能打开
    return navigator.serviceWorker.ready;
  }).then(reg => {
    const notify = worker => { if (worker) worker.postMessage({ type: 'WARM_CDN' }); };
    const watch = worker => {
      if (!worker) return;
      if (worker.state === 'activated') notify(worker);
      else worker.addEventListener('statechange', () => { if (worker.state === 'activated') notify(worker); });
    };
    if (reg.active) watch(reg.active);
    else watch(reg.installing || reg.waiting);
  }).catch(err => {
    console.warn('[PWA] Service Worker 注册失败：', err);
  });
}

export function initPWA() {
  // Tauri 桌面版与 Capacitor Android 原生壳已经是独立 App，不需要 PWA 安装入口与 Service Worker
  if (isNativeShell) {
    const row = document.getElementById('install-row');
    if (row) row.classList.add('hidden');
    return;
  }
  setupInstallUI();
  registerServiceWorker();
}