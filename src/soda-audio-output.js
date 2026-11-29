/*!
 * 汽水音乐 · 音频输出选择 (soda-audio-output)
 *
 * 在播放栏音量按钮旁加一个「音频输出」按钮，像 Apple Music 的输出菜单一样
 * 只切换汽水音乐自己的输出设备，不改系统默认输出。
 *
 * 原理：汽水音乐的所有播放都经过同一个 WebAudio AudioContext
 * (<video> → MediaElementSource → 音效 → Gain → destination)，
 * 这里在页面脚本运行前接管 AudioContext 构造函数，再用 Chromium 的
 * AudioContext.setSinkId() 把它路由到指定 CoreAudio 设备。
 *
 * 本文件由 patcher.js 注入到 main.asar/main.html 的 <head> 最前面。
 *
 * 非官方项目，与汽水音乐 / 北京抖音科技有限公司无关。MIT License。
 */
(() => {
  'use strict';
  if (window.__sodaAudioOutput) return;

  const VERSION = '1.0.0';
  const STORE_KEY = 'sodaAudioOutput.v1';
  const TAG = '[音频输出]';
  const NativeAudioContext = window.AudioContext;
  if (typeof NativeAudioContext !== 'function' || !('setSinkId' in NativeAudioContext.prototype)) {
    console.warn(TAG, '当前环境不支持 AudioContext.setSinkId，功能未启用');
    return;
  }

  // ───────────────────────── 状态 ─────────────────────────
  const contexts = new Set();          // 存活的 AudioContext
  const capturedMedia = new WeakSet(); // 已接入 WebAudio 的媒体元素（它们的声音走 AudioContext）
  const looseMedia = new Set();        // 其它媒体元素的 WeakRef（如视频），单独 setSinkId
  const looseSeen = new WeakSet();
  let devices = [];                    // [{ id, label, name, transport, kind }]
  let systemDefault = null;            // 系统默认输出 { name, ... }
  let pref = loadPref();               // null = 跟随系统；否则 { id, label, name }
  let appliedSink = '';                // 当前实际生效的 sinkId（'' = 系统默认）
  let prefAvailable = true;            // 选中的设备当前是否在线
  let devicesReady = null;             // 首次枚举的 promise
  let applyChain = Promise.resolve();

  function loadPref() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return v && typeof v.id === 'string' ? v : null;
    } catch { return null; }
  }
  function savePref() {
    try {
      if (pref) localStorage.setItem(STORE_KEY, JSON.stringify(pref));
      else localStorage.removeItem(STORE_KEY);
    } catch { /* ignore */ }
  }

  // ───────────────────── 接管 AudioContext ─────────────────────
  class PatchedAudioContext extends NativeAudioContext {
    constructor(...args) {
      super(...args);
      try { track(this); } catch (e) { console.warn(TAG, e); }
    }
  }
  Object.defineProperty(PatchedAudioContext, 'name', { value: 'AudioContext' });
  window.AudioContext = PatchedAudioContext;

  function track(ctx) {
    contexts.add(ctx);
    ctx.addEventListener('statechange', () => { if (ctx.state === 'closed') contexts.delete(ctx); });
    // 设备出错（如蓝牙断开）时 Chromium 会在 AudioContext 上派发 error
    ctx.addEventListener('error', () => scheduleRefresh(50));
    scheduleApply();
  }

  // 接入 WebAudio 的媒体元素不能/不需要再单独 setSinkId
  const baseProto = typeof BaseAudioContext === 'function' ? BaseAudioContext.prototype : null;
  const owner = baseProto && baseProto.createMediaElementSource ? baseProto : NativeAudioContext.prototype;
  const nativeCreateMES = owner.createMediaElementSource;
  if (nativeCreateMES) {
    owner.createMediaElementSource = function (el) {
      try { capturedMedia.add(el); } catch { /* ignore */ }
      return nativeCreateMES.call(this, el);
    };
  }
  // 兜底：没走 WebAudio 的 <video>/<audio>（比如 MV）在播放前也路由到同一设备
  const nativePlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    try {
      if (!capturedMedia.has(this)) {
        if (!looseSeen.has(this)) { looseSeen.add(this); looseMedia.add(new WeakRef(this)); }
        if ((this.sinkId || '') !== appliedSink) this.setSinkId(appliedSink).catch(() => {});
      }
    } catch { /* ignore */ }
    return nativePlay.apply(this, args);
  };

  // ───────────────────── 设备枚举与路由 ─────────────────────
  const TRANSPORT = {
    'built-in': { kind: 'builtin', text: '内建' },
    bluetooth: { kind: 'bluetooth', text: '蓝牙' },
    'bluetooth le': { kind: 'bluetooth', text: '蓝牙' },
    hdmi: { kind: 'display', text: 'HDMI' },
    displayport: { kind: 'display', text: 'DisplayPort' },
    airplay: { kind: 'airplay', text: 'AirPlay' },
    usb: { kind: 'usb', text: 'USB' },
    thunderbolt: { kind: 'usb', text: '雷雳' },
    pci: { kind: 'usb', text: 'PCI' },
    firewire: { kind: 'usb', text: '火线' },
    avb: { kind: 'usb', text: 'AVB' },
    virtual: { kind: 'virtual', text: '虚拟设备' },
    aggregate: { kind: 'virtual', text: '聚集设备' },
  };
  const HEADPHONE_RE = /耳机|headphone|headset|airpods|earbud|buds|beats|bose qc|wh-1000/i;

  function parseLabel(label) {
    const m = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(label || '');
    const name = m ? m[1] : (label || '未命名设备');
    const transport = m ? m[2] : '';
    const t = TRANSPORT[transport.toLowerCase()] || { kind: 'other', text: transport };
    let kind = t.kind;
    if (HEADPHONE_RE.test(name) && kind !== 'display') kind = 'headphones';
    return { label: label || '', name, transport: t.text, kind };
  }

  async function refreshDevices() {
    let list;
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch (e) { console.warn(TAG, e); return; }
    const outs = list.filter(d => d.kind === 'audiooutput');
    const def = outs.find(d => d.deviceId === 'default');
    systemDefault = def ? parseLabel(def.label.replace(/^\s*(Default|默认)\s*[-–—]\s*/i, '')) : null;
    const order = { builtin: 0, headphones: 1, bluetooth: 2, usb: 3, airplay: 4, display: 5, other: 6, virtual: 7 };
    devices = outs
      .filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, i, ...parseLabel(d.label) }))
      .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || a.i - b.i);
  }

  function findPrefDevice() {
    if (!pref) return null;
    return devices.find(d => d.id === pref.id)
      || devices.find(d => d.label && d.label === pref.label)
      || devices.find(d => d.name === pref.name)
      || null;
  }

  function sinkOf(target) {
    const s = target.sinkId;
    return typeof s === 'string' ? s : '';
  }

  function scheduleApply() {
    applyChain = applyChain.then(applyNow, applyNow);
    return applyChain;
  }

  async function applyNow() {
    if (!devicesReady) devicesReady = refreshDevices();
    await devicesReady;
    const dev = findPrefDevice();
    if (dev && pref && dev.id !== pref.id) { pref = { id: dev.id, label: dev.label, name: dev.name }; savePref(); }
    const target = dev ? dev.id : '';
    const wasAvailable = prefAvailable;
    prefAvailable = !pref || !!dev;

    let failed = false;
    for (const ctx of [...contexts]) {
      if (ctx.state === 'closed') { contexts.delete(ctx); continue; }
      if (sinkOf(ctx) === target) continue;
      try {
        await ctx.setSinkId(target);
      } catch (e) {
        failed = true;
        console.warn(TAG, `切换到「${dev ? dev.name : '系统默认'}」失败，回到系统默认输出`, e);
        try { await ctx.setSinkId(''); } catch { /* ignore */ }
      }
    }
    for (const ref of [...looseMedia]) {
      const el = ref.deref();
      if (!el) { looseMedia.delete(ref); continue; }
      if (sinkOf(el) !== target) el.setSinkId(target).catch(() => {});
    }
    appliedSink = failed ? '' : target;

    if (pref && wasAvailable && !prefAvailable) {
      toast(`「${pref.name}」未连接，暂时使用系统输出${systemDefault ? `（${systemDefault.name}）` : ''}`);
    } else if (pref && !wasAvailable && prefAvailable) {
      toast(`已切回「${pref.name}」`);
    }
    renderAll();
  }

  let refreshTimer = 0;
  function scheduleRefresh(delay = 250) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      devicesReady = refreshDevices();
      scheduleApply();
    }, delay);
  }
  try { navigator.mediaDevices.addEventListener('devicechange', () => scheduleRefresh()); } catch { /* ignore */ }
  devicesReady = refreshDevices();
  scheduleApply();

  function select(dev) {
    pref = dev ? { id: dev.id, label: dev.label, name: dev.name } : null;
    savePref();
    return scheduleApply();
  }

  // ───────────────────────── 界面 ─────────────────────────
  const ICON = {
    route: '<path d="M9.2 12.4H3.6a1.8 1.8 0 0 1-1.8-1.8V4.6a1.8 1.8 0 0 1 1.8-1.8h10a1.8 1.8 0 0 1 1.8 1.8v1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M5 15.9h4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="11.4" y="7.4" width="7" height="10.4" rx="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="14.9" cy="14.05" r="1.75" stroke="currentColor" stroke-width="1.4"/><circle cx="14.9" cy="10.3" r=".85" fill="currentColor"/>',
    system: '<path d="M4.2 12.6V5.2A1.7 1.7 0 0 1 5.9 3.5h8.2a1.7 1.7 0 0 1 1.7 1.7v7.4" stroke="currentColor" stroke-width="1.6"/><path d="M2.2 14.4h15.6a.4.4 0 0 1 .4.4 1.7 1.7 0 0 1-1.7 1.7H3.5a1.7 1.7 0 0 1-1.7-1.7.4.4 0 0 1 .4-.4z" fill="currentColor"/>',
    builtin: '<path d="M3.2 7.4h2.5l3.55-3.05a.65.65 0 0 1 1.07.5v10.3a.65.65 0 0 1-1.07.5L5.7 12.6H3.2a1 1 0 0 1-1-1V8.4a1 1 0 0 1 1-1z" fill="currentColor"/><path d="M13.1 7.3a3.6 3.6 0 0 1 0 5.4M15.4 5.1a6.7 6.7 0 0 1 0 9.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    bluetooth: '<rect x="4.6" y="2.6" width="10.8" height="14.8" rx="2.2" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="11.7" r="2.6" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="6.1" r="1" fill="currentColor"/>',
    usb: '<rect x="4.6" y="2.6" width="10.8" height="14.8" rx="2.2" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="11.7" r="2.6" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="6.1" r="1" fill="currentColor"/>',
    other: '<rect x="4.6" y="2.6" width="10.8" height="14.8" rx="2.2" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="11.7" r="2.6" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="6.1" r="1" fill="currentColor"/>',
    headphones: '<path d="M3.6 13.2v-2.7a6.4 6.4 0 0 1 12.8 0v2.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="2.7" y="11" width="4.1" height="6.3" rx="1.5" fill="currentColor"/><rect x="13.2" y="11" width="4.1" height="6.3" rx="1.5" fill="currentColor"/>',
    display: '<rect x="2.6" y="3.4" width="14.8" height="10.2" rx="1.8" stroke="currentColor" stroke-width="1.6"/><path d="M7 17h6M10 13.8V17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    airplay: '<rect x="5.8" y="7.4" width="8.4" height="10.4" rx="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="13.7" r="1.7" stroke="currentColor" stroke-width="1.4"/><path d="M7.4 4.9a3.8 3.8 0 0 1 5.2 0M5.4 2.9a6.6 6.6 0 0 1 9.2 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    virtual: '<path d="M3 10h1.2M6.2 7.2v5.6M9.1 4.4v11.2M12 6.8v6.4M14.9 8.4v3.2M17 10h0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    check: '<circle cx="8" cy="8" r="8" fill="#fff" fill-opacity=".72"/><path d="M4.7 8.3l2.2 2.3 4.4-4.9" stroke="#1f1f1f" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  const svg = (name, size = 20, vb = 20) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${vb} ${vb}" fill="none" aria-hidden="true">${ICON[name] || ICON.other}</svg>`;

  const CSS = `
.sao-menu{position:fixed;z-index:9999;width:288px;max-height:min(70vh,520px);overflow:auto;padding:8px 0;border-radius:8px;
  background:rgb(37,37,37);box-shadow:0 12px 24px #0000001a,0 0 0 .5px #ffffff14 inset;-webkit-backdrop-filter:blur(64px);backdrop-filter:blur(64px);
  color:#ffffffd9;font-size:14px;font-weight:500;user-select:none;-webkit-user-select:none;transform-origin:right bottom;
  transition:opacity .2s cubic-bezier(.34,1.56,.64,1),scale .2s cubic-bezier(.34,1.56,.64,1)}
.sao-menu.sao-hidden{opacity:0;scale:.85;pointer-events:none;transition:opacity .15s cubic-bezier(.4,0,.2,1),scale .15s cubic-bezier(.4,0,.2,1)}
.sao-head{padding:6px 16px 8px;font-size:13px;color:#ffffff80}
.sao-sep{height:1px;margin:6px 16px;background:#ffffff14}
.sao-item{display:flex;align-items:center;gap:12px;padding:8px 16px;cursor:pointer;outline:none}
.sao-item:hover,.sao-item:focus-visible{background:#ffffff1a}
.sao-icon{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#ffffff14;color:#ffffffb3}
.sao-item.sao-on .sao-icon{background:#ffffffd9;color:#121212}
.sao-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.sao-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sao-sub{font-size:12px;font-weight:400;color:#ffffff80;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sao-check{flex:none;width:16px;height:16px;opacity:0}
.sao-item.sao-on .sao-check{opacity:1}
.sao-item.sao-off .sao-name,.sao-item.sao-off .sao-icon{opacity:.45}
.sao-foot{padding:8px 16px 4px;font-size:12px;font-weight:400;line-height:1.5;color:#ffffff59}
.sao-tip{position:fixed;z-index:10000;pointer-events:none;padding:6px 16px;border-radius:4px;font-size:13px;font-weight:500;white-space:nowrap;
  color:#000;background:#ffffffe6;box-shadow:0 8px 24px #0000001a;-webkit-backdrop-filter:blur(50px);backdrop-filter:blur(50px);
  transform-origin:center bottom;transition:opacity .2s cubic-bezier(.34,1.56,.64,1),scale .2s cubic-bezier(.34,1.56,.64,1)}
.sao-tip::after{content:"";position:absolute;left:calc(50% - 6px);bottom:-6px;border:6px solid transparent;border-bottom:0;border-top-color:#ffffffe6}
.sao-tip.sao-hidden{opacity:0;scale:.85}
.sao-toast{position:fixed;z-index:10001;left:50%;bottom:112px;translate:-50% 0;max-width:80vw;padding:10px 18px;border-radius:999px;
  background:#121212d9;color:#ffffffe6;font-size:13px;font-weight:500;box-shadow:0 12px 24px #00000033;-webkit-backdrop-filter:blur(32px);backdrop-filter:blur(32px);
  pointer-events:none;transition:opacity .25s ease,translate .25s ease}
.sao-toast.sao-hidden{opacity:0;translate:-50% 8px}
.sao-btn svg{width:20px;height:20px}
`;

  const ui = { btn: null, menu: null, tip: null, toast: null, open: false, tipTimer: 0, toastTimer: 0 };

  function injectStyle() {
    if (document.getElementById('sao-style')) return;
    const st = document.createElement('style');
    st.id = 'sao-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function currentLabel() {
    if (!pref) return systemDefault ? `跟随系统（${systemDefault.name}）` : '跟随系统';
    return prefAvailable ? pref.name : `${pref.name}（未连接）`;
  }

  function buildButton(ref) {
    const b = document.createElement('div');
    b.className = 'button sao-btn';
    b.id = 'sao-button';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-haspopup', 'menu');
    b.innerHTML = svg('route');
    // 复制相邻原生按钮的 Vue scoped 属性，直接继承原生样式（尺寸 / 悬停 / 激活态）
    if (ref) {
      for (const a of ref.attributes) {
        if (a.name.startsWith('data-v-')) {
          b.setAttribute(a.name, '');
          b.firstElementChild.setAttribute(a.name, '');
        }
      }
    }
    b.addEventListener('click', e => { e.stopPropagation(); hideTip(); ui.open ? closeMenu() : openMenu(); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); ui.open ? closeMenu() : openMenu(true); }
    });
    b.addEventListener('pointerenter', () => { clearTimeout(ui.tipTimer); ui.tipTimer = setTimeout(showTip, 350); });
    b.addEventListener('pointerleave', hideTip);
    return b;
  }

  function findHost() {
    return document.querySelector('.bottom-player .controls.actions-right')
      || document.querySelector('.bottom-player .actions-right');
  }

  function ensureButton() {
    if (ui.btn && ui.btn.isConnected && ui.btn.parentElement?.classList.contains('actions-right')) return;
    const host = findHost();
    if (!host) return;
    if (ui.btn && ui.btn.parentElement === host) return;
    // 音量按钮：带 .referer（音量弹层的定位锚点）的那个；找不到就放在最后一个按钮前
    const buttons = [...host.children].filter(el => el !== ui.btn && el.classList.contains('button'));
    const volume = buttons.find(el => el.querySelector(':scope > .referer')) || buttons[buttons.length - 1] || null;
    if (!ui.btn) { ui.btn = buildButton(volume); console.info(TAG, '按钮已加入播放栏'); }
    host.insertBefore(ui.btn, volume);
    renderButton();
  }

  function renderButton() {
    if (!ui.btn) return;
    // 和「桌面歌词」等开关一致：选了指定设备时用原生的 .active 高亮
    ui.btn.classList.toggle('active', !!pref || ui.open);
    ui.btn.setAttribute('aria-label', `音频输出：${currentLabel()}`);
    ui.btn.setAttribute('aria-expanded', String(ui.open));
  }

  function showTip() {
    if (ui.open || !ui.btn || !ui.btn.isConnected) return;
    if (!ui.tip) {
      ui.tip = document.createElement('div');
      ui.tip.className = 'sao-tip sao-hidden';
      document.body.appendChild(ui.tip);
    }
    ui.tip.textContent = pref ? `音频输出：${currentLabel()}` : '音频输出';
    const r = ui.btn.getBoundingClientRect();
    const w = ui.tip.offsetWidth;
    ui.tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    ui.tip.style.top = `${r.top - ui.tip.offsetHeight - 16}px`;
    void ui.tip.offsetWidth; // 先提交初始样式，过渡动画才会生效
    ui.tip.classList.remove('sao-hidden');
  }
  function hideTip() {
    clearTimeout(ui.tipTimer);
    if (ui.tip) ui.tip.classList.add('sao-hidden');
  }

  function itemHTML({ key, icon, name, sub, on, off }) {
    return `<div class="sao-item${on ? ' sao-on' : ''}${off ? ' sao-off' : ''}" role="menuitemradio" tabindex="-1" aria-checked="${on}" data-key="${esc(key)}">
      <span class="sao-icon">${svg(icon)}</span>
      <span class="sao-text"><span class="sao-name">${esc(name)}</span>${sub ? `<span class="sao-sub">${esc(sub)}</span>` : ''}</span>
      <svg class="sao-check" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${ICON.check}</svg>
    </div>`;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderMenu() {
    if (!ui.menu) return;
    const focusedKey = ui.menu.contains(document.activeElement) ? document.activeElement.dataset?.key : undefined;
    const prefDev = findPrefDevice();
    const rows = [];
    rows.push(itemHTML({
      key: '', icon: 'system', name: '跟随系统',
      sub: systemDefault ? `当前：${systemDefault.name}` : '使用系统声音设置中的输出设备',
      on: !pref,
    }));
    rows.push('<div class="sao-sep"></div>');
    for (const d of devices) {
      const isDefault = systemDefault && d.label === systemDefault.label;
      const sub = [d.transport, isDefault ? '系统默认' : ''].filter(Boolean).join(' · ');
      rows.push(itemHTML({ key: d.id, icon: d.kind, name: d.name, sub, on: !!pref && prefDev === d }));
    }
    if (pref && !prefDev) {
      rows.push(itemHTML({ key: '__missing__', icon: 'other', name: pref.name, sub: '未连接 · 连上后自动切回', on: true, off: true }));
    }
    ui.menu.innerHTML = `<div class="sao-head">音频输出</div>${rows.join('')}
      <div class="sao-foot">只切换汽水音乐的输出，不影响其它 App</div>`;
    if (focusedKey !== undefined) {
      [...ui.menu.querySelectorAll('.sao-item')].find(el => el.dataset.key === focusedKey)?.focus();
    }
  }

  function positionMenu() {
    if (!ui.menu || !ui.btn) return;
    const r = ui.btn.getBoundingClientRect();
    const w = ui.menu.offsetWidth, h = ui.menu.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 8));
    const top = Math.max(8, r.top - h - 12);
    ui.menu.style.left = `${left}px`;
    ui.menu.style.top = `${top}px`;
    ui.menu.style.transformOrigin = `${Math.round(r.left + r.width / 2 - left)}px bottom`;
  }

  function openMenu(focusFirst = false) {
    if (!ui.btn || !ui.btn.isConnected) return;
    if (!ui.menu) {
      ui.menu = document.createElement('div');
      ui.menu.className = 'sao-menu sao-hidden';
      ui.menu.setAttribute('role', 'menu');
      ui.menu.setAttribute('aria-label', '音频输出');
      ui.menu.addEventListener('click', onMenuClick);
      ui.menu.addEventListener('keydown', onMenuKey);
      ui.menu.addEventListener('pointerdown', e => e.stopPropagation());
      document.body.appendChild(ui.menu);
    }
    ui.open = true;
    renderMenu();
    positionMenu();
    void ui.menu.offsetWidth;
    ui.menu.classList.remove('sao-hidden');
    if (focusFirst) (ui.menu.querySelector('.sao-on') || ui.menu.querySelector('.sao-item'))?.focus();
    renderButton();
    scheduleRefresh(0); // 打开时顺便刷新一次设备列表
  }

  function closeMenu() {
    if (!ui.open) return;
    ui.open = false;
    ui.menu?.classList.add('sao-hidden');
    renderButton();
  }

  function onMenuClick(e) {
    e.stopPropagation();
    const item = e.target.closest('.sao-item');
    if (!item) return;
    const key = item.dataset.key;
    if (key === '__missing__') return;
    const dev = key ? devices.find(d => d.id === key) : null;
    if (key && !dev) return;
    select(dev).then(() => setTimeout(closeMenu, 120));
  }

  function onMenuKey(e) {
    e.stopPropagation(); // 别让空格等按键触发汽水音乐的全局快捷键
    const items = [...ui.menu.querySelectorAll('.sao-item')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); ui.btn?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); items[i].click(); }
  }

  function toast(text) {
    if (!document.body) return;
    if (!ui.toast) {
      ui.toast = document.createElement('div');
      ui.toast.className = 'sao-toast sao-hidden';
      ui.toast.setAttribute('role', 'status');
      document.body.appendChild(ui.toast);
    }
    ui.toast.textContent = text;
    void ui.toast.offsetWidth;
    ui.toast.classList.remove('sao-hidden');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => ui.toast.classList.add('sao-hidden'), 3200);
  }

  function renderAll() {
    renderButton();
    if (ui.open) { renderMenu(); positionMenu(); }
  }

  // 关闭菜单：点外面 / Esc / 窗口失焦 / 缩放
  document.addEventListener('pointerdown', e => {
    if (ui.open && !ui.menu.contains(e.target) && !ui.btn?.contains(e.target)) closeMenu();
  }, true);
  document.addEventListener('keydown', e => { if (ui.open && e.key === 'Escape') closeMenu(); }, true);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', () => { closeMenu(); hideTip(); });

  // Vue 重新渲染播放栏时把按钮放回去（回调本身已按微任务批量合并；不用 rAF，窗口隐藏时也能恢复）
  const mo = new MutationObserver(ensureButton);
  function boot() {
    injectStyle();
    mo.observe(document.body, { childList: true, subtree: true });
    ensureButton();
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot, { once: true });
  console.info(TAG, `v${VERSION} 已启用`);

  // 调试入口：在控制台里 __sodaAudioOutput.state()
  window.__sodaAudioOutput = {
    version: VERSION,
    state: () => ({
      pref, prefAvailable, appliedSink,
      systemDefault: systemDefault && systemDefault.name,
      devices: devices.map(d => ({ name: d.name, kind: d.kind, transport: d.transport })),
      contexts: [...contexts].map(c => ({ state: c.state, sinkId: sinkOf(c) })),
    }),
    select: nameOrNull => select(nameOrNull == null ? null : devices.find(d => d.name === nameOrNull || d.id === nameOrNull) || null),
    refresh: () => scheduleRefresh(0),
  };
})();
