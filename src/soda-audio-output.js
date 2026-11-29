/*!
 * 汽水增强 · qishui-music-audio-output v2.2.0
 * https://github.com/Kuma1338/qishui-music-audio-output
 *
 * 给汽水音乐 Mac 版加上更人性化的功能：
 *   · 音频输出选择：只切换汽水音乐自己的输出设备，不影响系统和其它 App；AirPlay（需要 AirPlay 组件）
 *   · 定时关闭：15～90 分钟 / 播完当前歌曲 / 自定义，结束前渐弱；音乐闹钟
 *   · 跳到副歌、播放速度、A-B 循环
 *   · 10 段均衡器、夜间模式、音量平衡（自动测量每首歌的响度）
 *   · 听歌统计、听歌报告
 *   · 暂停 / 继续时淡入淡出，输出设备断开时自动暂停，按输出设备记住音量和均衡器，← / → 快退 / 快进
 * 每项都可以在汽水音乐「设置 → 汽水增强」里单独开关。
 *
 * 由 patcher.js 注入到热更新包 main.asar/main.html 的 <head> 最前面，先于汽水音乐自己的代码运行。
 * 非官方项目，与汽水音乐 / 北京抖音科技有限公司无关。MIT License。
 */
(() => {
  'use strict';
  if (window.__sodaPlus) return;

  const VERSION = '2.2.0';
  const TAG = '[汽水增强]';
  const REPO_URL = 'https://github.com/Kuma1338/qishui-music-audio-output';
  const recentWarnings = []; // 最近的警告（诊断信息里显示）
  const warn = (...a) => {
    console.warn(TAG, ...a);
    try {
      const d = new Date();
      recentWarnings.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${a.map(x => (x && x.message ? x.message : String(x))).join(' ')}`.slice(0, 200));
      if (recentWarnings.length > 20) recentWarnings.shift();
    } catch { /* ignore */ }
  };

  /* ═══════════════════════ 基础：事件 / 存储 / 设置 ═══════════════════════ */
  const bus = new EventTarget();
  const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
  const on = (type, fn) => bus.addEventListener(type, e => fn(e.detail));

  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  }

  const SETTINGS_KEY = 'sodaPlus.settings.v1';
  const DEFAULTS = {
    fade: true,             // 暂停 / 继续淡入淡出
    autoPause: true,        // 输出设备断开时自动暂停
    perDeviceVolume: true,  // 按输出设备记住音量
    keySeek: true,          // ← / → 快退 / 快进
    timerFade: true,        // 定时关闭结束前渐弱
    timerFinishSong: false, // 定时到点后播完当前歌曲再停
    timerCustom: 120,       // 自定义定时（分钟）
    showTimerButton: true,
    showOutputButton: true,
    chorusMarker: true,     // 进度条副歌标记 + J 键跳到副歌
    chorusAutoplay: false,  // 每首歌从副歌开始播放
    eqEnabled: false,       // 均衡器
    eqPreset: 'flat',
    eqCustom: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    nightMode: false,       // 夜间模式（压缩动态范围）
    loudnessNorm: false,    // 音量平衡（按每首歌测得的响度对齐音量）
    eqPerDevice: false,     // 每个输出设备分别记住均衡器
    stats: true,            // 记录听歌统计
    showSpeedButton: true,  // 播放栏「播放速度与循环」按钮
    speedKeepPitch: true,   // 变速时保持音调
    playToolKeys: true,     // L：A-B 循环，[ / ]：调速
    airplayDeviceVolume: true, // AirPlay：用设备自己的音量（推流保持满幅）
    airplayRemember: false, // AirPlay：记住上次的设备，下次按播放时自动连接
    airplayLyricSync: true, // AirPlay：歌词延后，和听到的声音对齐
    alarmOn: false,         // 音乐闹钟
    alarmTime: '07:30',
    alarmDays: [1, 2, 3, 4, 5], // 0 = 周日；空数组 = 只响一次
    alarmFade: 60,          // 渐强秒数
    updateCheck: true,      // 检查新版本（每天最多一次，只访问 GitHub）
  };
  const settings = { ...DEFAULTS, ...readJSON(SETTINGS_KEY, {}) };
  if (!Array.isArray(settings.alarmDays)) settings.alarmDays = DEFAULTS.alarmDays.slice();
  if (!/^\d{2}:\d{2}$/.test(String(settings.alarmTime))) settings.alarmTime = DEFAULTS.alarmTime;
  function setSetting(key, value) {
    settings[key] = value;
    writeJSON(SETTINGS_KEY, settings);
    emit('settings', key);
  }

  /* ═══════════════════════ 接入汽水音乐的内部服务 ═══════════════════════
   * 汽水音乐启动时会执行 globalThis.createServiceInitializer = () => new ServiceInitializer(...)，
   * 随后调用它创建「服务中心」。这里先在全局对象上放一个访问器，把这个工厂包一层，
   * 拿到服务中心实例，之后就能像汽水音乐自己一样调用 player / queue / renderer 等服务。
   * 拿不到时（汽水音乐改版），依赖服务的功能会自动停用，不影响正常播放。 */
  let initializer = null;
  let resolveInit;
  const initReady = new Promise(r => { resolveInit = r; });
  try {
    let factory;
    Object.defineProperty(globalThis, 'createServiceInitializer', {
      configurable: true,
      get() { return factory; },
      set(fn) {
        factory = typeof fn !== 'function' ? fn : function (...args) {
          const inst = fn.apply(this, args);
          if (!initializer && inst && typeof inst.getServiceProtocol === 'function') { initializer = inst; resolveInit(inst); }
          return inst;
        };
      },
    });
  } catch (e) { warn('无法接入汽水音乐的服务', e); }

  // 播放服务在本窗口注册；它就绪时，跨进程的服务通道也已经建立好了
  let servicesReady = false;
  const playerReady = initReady
    .then(init => init.getServiceWhenReady('player'))
    .then(() => { servicesReady = true; emit('ready'); return true; }, e => { warn('播放服务不可用', e); return false; });

  function svc(id) {
    if (!servicesReady) return null;
    try { return initializer.getServiceProtocol(id); } catch { return null; }
  }
  async function service(id) { return (await playerReady) ? svc(id) : null; }
  function playerState() {
    const p = svc('player');
    return (p && p.service && p.service.state && p.service.state.value) || null;
  }
  async function pausePlayback() {
    const p = await service('player');
    if (p) await p.suspend();
  }

  /* ═══════════════════════ 音频图：接管 AudioContext ═══════════════════════
   * 汽水音乐的所有播放都经过同一个 AudioContext：<video> → MediaElementSource → 音效 → 音量 → destination。
   * 这里把「连到 destination」改为连到我们自己的一条链：
   *   入口 →（响度计）→ 音量平衡 → 前级（防破音）→ 10 段均衡器 →（夜间模式：压缩 + 补偿）→ 汇合点 → 总音量 → 本机输出 → destination
   *   · 输出设备：AudioContext.setSinkId()
   *   · 淡入淡出 / 定时渐弱：总音量节点（不改汽水音乐自己的音量）
   *   · AirPlay：从总音量之后取音频（淡入淡出、定时渐弱同样生效），推流时本机输出静音
   *   · 汽水音乐自己的音量节点（连到 destination 的那个 GainNode）：记下它实际用的增益，
   *     响度计据此换算出歌曲本身的响度；AirPlay 用设备音量时，推流保持满幅、音量交给设备 */
  const NativeAudioContext = window.AudioContext;
  const canRoute = typeof NativeAudioContext === 'function' && 'setSinkId' in NativeAudioContext.prototype;
  const contexts = new Set();
  const masters = new WeakMap();       // AudioContext → 总音量 GainNode
  const graphs = new WeakMap();        // AudioContext → 整条链 { entry, level, input, filters, comp, makeup, post, master, local, tap, meter, night }
  const masterOfDest = new WeakMap();  // AudioDestinationNode → 链的入口
  const appGains = new Set();          // 汽水音乐自己的音量节点信息 { node, ctx, requested, setReal, getReal }
  const appGainOf = new WeakMap();
  const capturedMedia = new WeakSet(); // 已接入 WebAudio 的媒体元素
  const looseMedia = new Set();        // 其它媒体元素（如 MV）的 WeakRef，单独 setSinkId
  const looseSeen = new WeakSet();
  const nativeConnect = AudioNode.prototype.connect;
  const nativeDisconnect = AudioNode.prototype.disconnect;

  // 10 段均衡器（ISO 倍频程），预设数值参考常见播放器的通用预设
  const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const EQ_PRESETS = [
    { id: 'flat', name: '平直', g: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { id: 'pop', name: '流行', g: [-1.5, -1, 0, 2, 4, 4, 2, 0, -1, -1.5] },
    { id: 'rock', name: '摇滚', g: [5, 4, 3, 1.5, -0.5, -1, 0.5, 2.5, 3.5, 4.5] },
    { id: 'classical', name: '古典', g: [4.5, 4, 3, 2.5, -1.5, -1.5, 0, 2, 3, 3.5] },
    { id: 'jazz', name: '爵士', g: [4, 3, 1.5, 2, -1.5, -1.5, 0, 1.5, 3, 3.5] },
    { id: 'electronic', name: '电子', g: [4, 3.5, 1, 0, -2, 2, 1, 1, 4, 5] },
    { id: 'dance', name: '舞曲', g: [3.5, 6.5, 5, 0, 2, 3.5, 5, 4.5, 3.5, 0] },
    { id: 'hiphop', name: '嘻哈', g: [5, 4.5, 1.5, 3, -1, -1, 1.5, -0.5, 2, 3] },
    { id: 'rnb', name: 'R&B', g: [2.5, 7, 5.5, 1.5, -2.5, -1.5, 2.5, 3, 3, 4] },
    { id: 'acoustic', name: '原声', g: [5, 5, 4, 1, 2, 2, 3.5, 4, 3.5, 2] },
    { id: 'vocal', name: '人声', g: [-1.5, -3, -3, 1.5, 3.5, 3.5, 3, 1.5, 0, -1.5] },
    { id: 'bass', name: '低音增强', g: [5.5, 4.5, 3.5, 2.5, 1.5, 0, 0, 0, 0, 0] },
    { id: 'treble', name: '高音增强', g: [0, 0, 0, 0, 0, 1.5, 2.5, 3.5, 4, 5.5] },
    { id: 'spoken', name: '播客 / 有声书', g: [-3.5, -0.5, 0, 0.5, 3.5, 5, 5, 4.5, 2.5, 0] },
  ];
  const dbToGain = db => Math.pow(10, db / 20);

  if (typeof NativeAudioContext === 'function') {
    class PatchedAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        try {
          buildGraph(this);
          track(this);
        } catch (e) { warn(e); }
      }
    }
    Object.defineProperty(PatchedAudioContext, 'name', { value: 'AudioContext' });
    window.AudioContext = PatchedAudioContext;

    // 连到 destination 的节点改为连到我们的链；连过来的 GainNode 就是汽水音乐自己的音量节点
    AudioNode.prototype.connect = function (dest, ...rest) {
      const entry = dest ? masterOfDest.get(dest) : undefined;
      if (entry && entry !== this) { try { noteAppGain(this, dest.context); } catch (e) { warn(e); } }
      return nativeConnect.call(this, entry && entry !== this ? entry : dest, ...rest);
    };
    AudioNode.prototype.disconnect = function (...args) {
      const master = args[0] && typeof args[0] === 'object' ? masterOfDest.get(args[0]) : undefined;
      if (master && master !== this) args[0] = master;
      return nativeDisconnect.apply(this, args);
    };

    // 接入 WebAudio 的媒体元素不需要（也不应该）再单独 setSinkId
    const baseProto = typeof BaseAudioContext === 'function' ? BaseAudioContext.prototype : null;
    const owner = baseProto && baseProto.createMediaElementSource ? baseProto : NativeAudioContext.prototype;
    const nativeCreateMES = owner.createMediaElementSource;
    if (nativeCreateMES) {
      owner.createMediaElementSource = function (el) {
        try { capturedMedia.add(el); } catch { /* ignore */ }
        return nativeCreateMES.call(this, el);
      };
    }
  }

  // 兜底：没走 WebAudio 的 <video>/<audio> 在播放前也路由到同一设备
  const nativePlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    try {
      if (canRoute && !capturedMedia.has(this)) {
        if (!looseSeen.has(this)) { looseSeen.add(this); looseMedia.add(new WeakRef(this)); }
        if ((this.sinkId || '') !== appliedSink) this.setSinkId(appliedSink).catch(() => {});
      }
    } catch { /* ignore */ }
    return nativePlay.apply(this, args);
  };

  function buildGraph(ctx) {
    const link = (a, b) => nativeConnect.call(a, b);
    const entry = ctx.createGain();  // 入口：汽水音乐的声音都汇到这里（响度计从这里取）
    const level = ctx.createGain();  // 音量平衡
    const input = ctx.createGain();
    const filters = EQ_FREQS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.41;
      b.gain.value = 0;
      return b;
    });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -26;
    comp.knee.value = 20;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.3;
    const makeup = ctx.createGain();
    makeup.gain.value = dbToGain(6);
    const post = ctx.createGain();
    const master = ctx.createGain();
    const local = ctx.createGain(); // 本机输出（推流到 AirPlay 时静音）
    link(entry, level);
    link(level, input);
    let prev = input;
    for (const f of filters) { link(prev, f); prev = f; }
    link(comp, makeup);
    link(makeup, post);
    link(post, master);
    link(master, local);
    link(local, ctx.destination);
    graphs.set(ctx, { entry, level, input, filters, comp, makeup, post, master, local, tap: null, meter: null, night: null, appGain: 1 });
    masters.set(ctx, master);
    masterOfDest.set(ctx.destination, entry);
    applyNight(ctx);
    applyEq(ctx, true);
    applyLevel(ctx, 0);
  }

  /* 汽水音乐自己的音量节点：它调音量的方式是直接写 gain.value。
   * 在这个节点的 gain 上放一个访问器：读到的永远是汽水音乐设的值；实际生效的值由我们决定
   * （平时相同；AirPlay 用设备音量时推流保持满幅，音量改由设备调节）。 */
  const AP_VALUE = typeof AudioParam === 'function' ? Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value') : null;
  function noteAppGain(node, ctx) {
    if (!ctx || appGainOf.has(node) || typeof GainNode !== 'function' || !(node instanceof GainNode) || !AP_VALUE || !AP_VALUE.set) return;
    const param = node.gain;
    const info = { node, ctx, requested: AP_VALUE.get.call(param), real: null };
    info.setReal = v => {
      if (info.real !== v) { info.real = v; try { AP_VALUE.set.call(param, v); } catch { /* ignore */ } }
      const g = graphs.get(ctx);
      if (g) { g.appGain = v; if (g.meter) g.meter.port.postMessage({ gain: v }); }
    };
    Object.defineProperty(param, 'value', {
      configurable: true,
      enumerable: true,
      get() { return info.requested; },
      set(v) { info.requested = Number(v); applyAppGain(info); },
    });
    appGainOf.set(node, info);
    appGains.add(info);
    applyAppGain(info);
  }
  function applyAppGain(info) {
    const v = Math.max(0, Number(info.requested) || 0);
    const devVol = airplayDeviceVolumeOn();
    info.setReal(devVol ? airplaySoftGain(v) : v);
    if (devVol) airplayVolumeChanged(v);
  }
  const appVolume = () => { for (const i of appGains) return Math.max(0, Number(i.requested) || 0); return null; };

  /** 当前生效的 10 段增益（dB） */
  function eqGains() {
    if (!settings.eqEnabled) return EQ_FREQS.map(() => 0);
    if (settings.eqPreset === 'custom') return EQ_FREQS.map((_, i) => clampDb(Number((settings.eqCustom || [])[i]) || 0));
    return (EQ_PRESETS.find(p => p.id === settings.eqPreset) || EQ_PRESETS[0]).g;
  }
  const clampDb = v => Math.max(-12, Math.min(12, Math.round(v * 2) / 2));
  // 整条均衡器曲线的真实峰值（相邻频段的提升会叠加，只看单个频段不够）
  const RESP_FREQS = new Float32Array(Array.from({ length: 96 }, (_, i) => 20 * Math.pow(1000, i / 95)));
  const peakCache = new Map();
  function eqPeakDb(ctx, gains) {
    if (!gains.some(v => v > 0)) return 0;
    const key = gains.join(',');
    if (peakCache.has(key)) return peakCache.get(key);
    const total = new Float32Array(RESP_FREQS.length);
    const mag = new Float32Array(RESP_FREQS.length);
    const phase = new Float32Array(RESP_FREQS.length);
    EQ_FREQS.forEach((f, i) => {
      if (!gains[i]) return;
      const b = ctx.createBiquadFilter(); // 临时节点，只用来算频率响应
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.41;
      b.gain.value = gains[i];
      b.getFrequencyResponse(RESP_FREQS, mag, phase);
      for (let k = 0; k < mag.length; k++) total[k] += 20 * Math.log10(mag[k]);
    });
    const peak = Math.max(0, ...total);
    if (peakCache.size > 64) peakCache.clear();
    peakCache.set(key, peak);
    return peak;
  }
  function applyEq(ctx, immediate = false) {
    const g = graphs.get(ctx);
    if (!g) return;
    const gains = eqGains();
    const pre = -eqPeakDb(ctx, gains); // 自动前级：曲线最高提升多少就先降多少，避免破音
    const t = ctx.currentTime;
    const set = (param, v) => {
      try { if (immediate) param.value = v; else param.setTargetAtTime(v, t, 0.03); } catch { param.value = v; }
    };
    set(g.input.gain, dbToGain(pre));
    g.filters.forEach((f, i) => set(f.gain, gains[i]));
  }
  /** 夜间模式：在均衡器后面接入压缩器 + 补偿增益，让小声更清楚、大声不刺耳 */
  function applyNight(ctx) {
    const g = graphs.get(ctx);
    if (!g) return;
    const want = !!settings.nightMode;
    if (g.night === want) return;
    const last = g.filters[g.filters.length - 1];
    try { nativeDisconnect.call(last); } catch { /* ignore */ }
    nativeConnect.call(last, want ? g.comp : g.post);
    g.night = want;
  }
  function applyAudioSettings() {
    for (const ctx of contexts) { applyEq(ctx); applyNight(ctx); }
  }

  function track(ctx) {
    contexts.add(ctx);
    ctx.addEventListener('statechange', () => { if (ctx.state === 'closed') contexts.delete(ctx); });
    // 设备出错（如蓝牙断开）时 Chromium 会在 AudioContext 上派发 error
    ctx.addEventListener('error', () => scheduleRefresh(50));
    if (canRoute) scheduleApply();
    if (loud.loading) ensureMeter(ctx); // 播放服务就绪后创建的 AudioContext 也接上响度计
  }

  // 自己记录每次调度，按音频时钟算出当前电平。
  // 不能读 gain.value：同一个渲染周期（约 3ms）里连续调度时，它还是旧值。
  const ramps = new WeakMap(); // AudioContext → { from, to, t0, t1, curve }
  function levelAt(ctx, t) {
    const r = ramps.get(ctx);
    if (!r) return 1;
    if (t >= r.t1) return r.to;
    if (t <= r.t0) return r.from;
    const k = (t - r.t0) / (r.t1 - r.t0);
    if (r.curve === 'exp') {
      const a = Math.max(r.from, 0.0001), b = Math.max(r.to, 0.0001);
      return a * Math.pow(b / a, k);
    }
    return r.from + (r.to - r.from) * k;
  }
  /** 调整总音量：seconds 为渐变时长，curve 为 'linear' 或 'exp'（听感更自然的指数曲线） */
  function setMaster(value, seconds = 0, curve = 'linear') {
    for (const ctx of contexts) {
      const g = masters.get(ctx);
      if (!g || ctx.state === 'closed') continue;
      const p = g.gain, t = ctx.currentTime;
      const from = levelAt(ctx, t);
      ramps.set(ctx, { from, to: value, t0: t, t1: t + Math.max(0, seconds), curve });
      try {
        p.cancelScheduledValues(t);
        if (seconds <= 0) { p.setValueAtTime(value, t); continue; }
        if (curve === 'exp') {
          p.setValueAtTime(Math.max(from, 0.0001), t);
          p.exponentialRampToValueAtTime(Math.max(value, 0.0001), t + seconds);
          if (value === 0) p.setValueAtTime(0, t + seconds);
        } else {
          p.setValueAtTime(from, t);
          p.linearRampToValueAtTime(value, t + seconds);
        }
      } catch { try { p.value = value; } catch { /* ignore */ } }
    }
  }
  const audioRunning = () => [...contexts].some(c => c.state === 'running');

  /* ═══════════════════════ 功能：音频输出 ═══════════════════════ */
  const OUTPUT_KEY = 'sodaAudioOutput.v1';       // 沿用 1.x 的存储键
  const VOLUME_KEY = 'sodaPlus.deviceVolumes.v1';
  let devices = [];            // [{ id, label, name, transport, kind }]
  let systemDefault = null;    // 系统默认输出
  let pref = readJSON(OUTPUT_KEY, null);
  if (!pref || typeof pref.id !== 'string') pref = null;
  let appliedSink = '';        // 当前实际生效的 sinkId（'' = 系统默认）
  let prefAvailable = true;
  let lastEffective = null;    // 上一次真正在出声的设备
  let autoPausedAt = 0;
  let devicesReady = null;
  let applyChain = Promise.resolve();
  const deviceVolumes = readJSON(VOLUME_KEY, {});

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
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch (e) { warn(e); return; }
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
  const sinkOf = target => (typeof target.sinkId === 'string' ? target.sinkId : '');

  function scheduleApply() {
    applyChain = applyChain.then(applyNow, applyNow);
    return applyChain;
  }

  async function applyNow() {
    if (!devicesReady) devicesReady = refreshDevices();
    await devicesReady;
    const dev = findPrefDevice();
    if (dev && pref && dev.id !== pref.id) { pref = { id: dev.id, label: dev.label, name: dev.name }; writeJSON(OUTPUT_KEY, pref); }
    const target = dev ? dev.id : '';
    const wasAvailable = prefAvailable;
    prefAvailable = !pref || !!dev;

    let failed = false;
    if (canRoute) {
      for (const ctx of [...contexts]) {
        if (ctx.state === 'closed') { contexts.delete(ctx); continue; }
        if (sinkOf(ctx) === target) continue;
        try {
          await ctx.setSinkId(target);
        } catch (e) {
          failed = true;
          warn(`切换到「${dev ? dev.name : '系统默认'}」失败，回到系统默认输出`, e);
          try { await ctx.setSinkId(''); } catch { /* ignore */ }
        }
      }
      for (const ref of [...looseMedia]) {
        const el = ref.deref();
        if (!el) { looseMedia.delete(ref); continue; }
        if (sinkOf(el) !== target) el.setSinkId(target).catch(() => {});
      }
    }
    appliedSink = failed ? '' : target;

    const recentlyAutoPaused = Date.now() - autoPausedAt < 4000;
    if (pref && wasAvailable && !prefAvailable && !recentlyAutoPaused) {
      toast(`「${pref.name}」未连接，暂时使用系统输出${systemDefault ? `（${systemDefault.name}）` : ''}`);
    } else if (pref && !wasAvailable && prefAvailable) {
      toast(`已切回「${pref.name}」`);
    }

    // 实际出声的设备变了：按设备记忆 / 恢复音量、均衡器
    const eff = dev || systemDefault;
    if (eff && (!lastEffective || lastEffective.label !== eff.label)) lastEffective = eff;
    checkOutputChange();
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

  // 设备变化：先立刻检查「正在出声的设备是不是断开了」，再按常规刷新
  async function onDeviceChange() {
    if (airplay.active) { scheduleRefresh(); return; } // 正在推流到 AirPlay，本机设备变化不影响
    const prev = lastEffective;
    if (settings.autoPause && prev && prev.kind !== 'builtin') {
      let list = null;
      try { list = await navigator.mediaDevices.enumerateDevices(); } catch { /* ignore */ }
      const gone = list && !list.some(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.label === prev.label);
      const st = playerState();
      if (gone && st && st.isPlaying) {
        autoPausedAt = Date.now();
        setMaster(0);                         // 先静音，免得从电脑扬声器漏出声音
        try { await pausePlayback(); } catch (e) { warn(e); }
        setTimeout(() => { const s = playerState(); if (!s || !s.isPlaying) setMaster(1); }, 700);
        toast(`「${prev.name}」已断开，已暂停播放`);
      }
    }
    scheduleRefresh();
  }
  try { navigator.mediaDevices.addEventListener('devicechange', onDeviceChange); } catch { /* ignore */ }
  devicesReady = refreshDevices();
  scheduleApply();

  function selectOutput(dev) {
    pref = dev ? { id: dev.id, label: dev.label, name: dev.name } : null;
    writeJSON(OUTPUT_KEY, pref);
    return scheduleApply();
  }

  /* ── 按输出设备记住音量、均衡器（AirPlay 设备也算一个输出） ── */
  const EQDEV_KEY = 'sodaPlus.deviceEq.v1';
  const deviceEq = readJSON(EQDEV_KEY, {});
  let lastOutputKey = null;
  /** 当前真正在出声的输出：{ key, name }（本机设备用系统里的名称，AirPlay 设备用 airplay:<id>） */
  function currentOutput() {
    if (airplay.active) return { key: `airplay:${airplay.active.id}`, name: airplay.active.name };
    return lastEffective ? { key: lastEffective.label, name: lastEffective.name } : null;
  }
  const eqSnapshot = () => ({ eqEnabled: !!settings.eqEnabled, eqPreset: settings.eqPreset, eqCustom: (settings.eqCustom || []).slice(0, 10) });
  const sameEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function checkOutputChange() {
    const cur = currentOutput();
    if (!cur || cur.key === lastOutputKey) return;
    const prevKey = lastOutputKey;
    lastOutputKey = cur.key;
    if (prevKey) onOutputChange(prevKey, cur);
  }
  function restoreDeviceEq(saved) {
    setQuiet({ eqEnabled: !!saved.eqEnabled, eqPreset: saved.eqPreset || 'flat', eqCustom: Array.isArray(saved.eqCustom) ? saved.eqCustom.slice(0, 10) : DEFAULTS.eqCustom.slice() }, true);
    applyAudioSettings();
    emit('settings', 'eqDevice');
  }
  function onOutputChange(prevKey, next) {
    const parts = [];
    const st = playerState();
    if (settings.perDeviceVolume && st && typeof st.volume === 'number') {
      if (!st.isMuted) deviceVolumes[prevKey] = st.volume;
      writeJSON(VOLUME_KEY, deviceVolumes);
      const saved = deviceVolumes[next.key];
      if (typeof saved === 'number' && Math.abs(saved - st.volume) > 0.005) {
        service('player').then(p => p && p.setVolume(saved));
        parts.push(`音量 ${Math.round(saved * 100)}%`);
      }
    }
    if (settings.eqPerDevice) {
      deviceEq[prevKey] = eqSnapshot();
      const saved = deviceEq[next.key];
      if (saved && !sameEq(saved, eqSnapshot())) {
        restoreDeviceEq(saved);
        parts.push(`均衡器 ${eqLabel(true)}`);
      }
      writeJSON(EQDEV_KEY, deviceEq);
    }
    if (parts.length) toast(`已切换到「${next.name}」· ${parts.join(' · ')}`);
  }
  // 持续记录当前输出上的音量（用户调音量后不切设备直接退出也能记住）
  setInterval(() => {
    const cur = currentOutput();
    if (!settings.perDeviceVolume || !cur) return;
    const st = playerState();
    if (!st || st.isMuted || typeof st.volume !== 'number') return;
    if (deviceVolumes[cur.key] !== st.volume) {
      deviceVolumes[cur.key] = st.volume;
      writeJSON(VOLUME_KEY, deviceVolumes);
    }
  }, 2000);
  // 启动时：如果汽水音乐恢复的是别的设备上的音量 / 均衡器，换成当前设备记住的
  playerReady.then(async ok => {
    if (!ok) return;
    await devicesReady;
    await applyChain;
    const st = playerState();
    const cur = currentOutput();
    const saved = cur && deviceVolumes[cur.key];
    if (settings.perDeviceVolume && st && typeof saved === 'number' && Math.abs(saved - st.volume) > 0.005) {
      const p = svc('player');
      if (p) p.setVolume(saved);
    }
    const eq = cur && deviceEq[cur.key];
    if (settings.eqPerDevice && eq && !sameEq(eq, eqSnapshot())) restoreDeviceEq(eq);
  });

  /* ═══════════════════════ 功能：暂停 / 继续淡入淡出 ═══════════════════════
   * 在播放引擎这一层处理，鼠标、空格、媒体键、控制中心、桌面歌词等所有暂停入口都会经过这里。
   * 暂停时：汽水音乐自己的状态和界面立即更新，只把真正的 pause() 推迟到渐弱结束。 */
  const FADE_OUT_S = 0.22;
  const FADE_IN_S = 0.35;
  playerReady.then(ok => {
    const eng = ok && svc('player') && svc('player').service && svc('player').service.engine;
    if (!eng || typeof eng.suspend !== 'function' || typeof eng.resume !== 'function') return;
    const origSuspend = eng.suspend;
    const origResume = eng.resume;
    let pendingPause = 0;

    eng.suspend = function (...args) {
      const el = this.player;
      alarm.ramping = false; // 闹钟渐强途中被暂停：从当前音量正常淡出，继续播放时恢复
      if (!settings.fade || !el || el.paused || !audioRunning()) return origSuspend.apply(this, args);
      el.pause = function () { /* 推迟到渐弱结束 */ };
      try { origSuspend.apply(this, args); } finally { delete el.pause; }
      setMaster(0, FADE_OUT_S);
      // 按音频时钟等渐弱真正结束再暂停（音频时钟不一定和真实时间同步），最多等 1.5 秒
      const ctx = [...contexts].find(c => c.state === 'running');
      const endAt = ctx ? ctx.currentTime + FADE_OUT_S : 0;
      const startedAt = performance.now();
      const finish = () => {
        pendingPause = 0;
        if (!this.isPlaying) {
          el.pause(); // 占位方法已删除，这里调用的是原生 pause
          setMaster(1);
        }
      };
      const wait = () => {
        if (!ctx || ctx.currentTime >= endAt || performance.now() - startedAt > 1500) finish();
        else pendingPause = setTimeout(wait, 25);
      };
      clearTimeout(pendingPause);
      pendingPause = setTimeout(wait, FADE_OUT_S * 1000);
    };

    eng.resume = function (...args) {
      const el = this.player;
      const wasSilent = !el || el.paused;
      if (pendingPause) { clearTimeout(pendingPause); pendingPause = 0; }
      if (airplay.resume && !airplay.active) beginAirplayResume(); // 记住的 AirPlay 设备：先静音本机，再去连接
      if (alarm.ramping) return origResume.apply(this, args);      // 音乐闹钟自己控制渐强
      const result = origResume.apply(this, args);
      if (!settings.fade || timer.silencing) setMaster(1); // 保险：总音量一定复原（比如自动暂停后立刻继续）
      else {
        if (!wasSilent) setMaster(1, 0.12);         // 渐弱途中又继续：直接拉回
        else if (el) {
          setMaster(0);
          let done = false;
          const up = () => { if (!done) { done = true; setMaster(1, FADE_IN_S); } };
          if (!el.paused && el.readyState >= 3) up();
          else { el.addEventListener('playing', up, { once: true }); setTimeout(up, 1500); }
        }
      }
      return result;
    };
  });

  /* ═══════════════════════ 功能：定时关闭 ═══════════════════════ */
  const TIMER_FADE_S = 30;
  const timer = {
    mode: null,        // null | 'time' | 'track'
    endAt: 0,          // 'time' 模式的结束时间
    minutes: 0,
    fading: false,     // 正在渐弱
    silencing: false,  // 正在由定时关闭暂停
    tickId: 0,
  };

  function startTimer(minutes) {
    timer.mode = 'time';
    timer.minutes = minutes;
    timer.endAt = Date.now() + minutes * 60000;
    resetTimerFade();
    ensureTimerTick();
    toast(`将在 ${minutes} 分钟后（${clock(timer.endAt)}）停止播放`);
    renderAll();
  }
  function startTrackTimer() {
    timer.mode = 'track';
    timer.endAt = 0;
    resetTimerFade();
    ensureTimerTick();
    toast('将在当前歌曲播完后停止播放');
    renderAll();
  }
  function cancelTimer(quiet = false) {
    if (!timer.mode) return;
    timer.mode = null;
    clearInterval(timer.tickId);
    timer.tickId = 0;
    if (timer.fading) { timer.fading = false; setMaster(1, 0.6); }
    if (!quiet) toast('已关闭定时');
    renderAll();
  }
  function resetTimerFade() {
    if (timer.fading) { timer.fading = false; setMaster(1, 0.3); }
  }
  function ensureTimerTick() {
    if (!timer.tickId) timer.tickId = setInterval(timerTick, 250);
  }

  async function stopByTimer() {
    timer.silencing = true;
    timer.mode = null;
    clearInterval(timer.tickId);
    timer.tickId = 0;
    try {
      const st = playerState();
      if (st && st.isPlaying) await pausePlayback();
      toast('定时关闭：已暂停播放');
    } finally {
      setTimeout(() => {
        timer.silencing = false;
        timer.fading = false;
        const s = playerState();
        if (!s || !s.isPlaying) setMaster(1);
      }, 800);
      renderAll();
    }
  }

  let lastRenderSecond = -1;
  function timerTick() {
    if (!timer.mode) return;
    const st = playerState();
    const playing = !!(st && st.isPlaying);
    if (timer.mode === 'time') {
      const remainMs = timer.endAt - Date.now();
      if (remainMs <= 0) {
        if (settings.timerFinishSong && playing && st.durationSeconds - st.progressSeconds > 2) {
          timer.mode = 'track';         // 到点了，但等这首歌播完
          resetTimerFade();
          renderAll();
          return;
        }
        stopByTimer();
        return;
      }
      // 结束前渐弱（暂停时不渐弱；继续播放后重新开始渐弱）
      if (settings.timerFade && !settings.timerFinishSong && remainMs <= TIMER_FADE_S * 1000) {
        if (playing && !timer.fading) { timer.fading = true; setMaster(0, remainMs / 1000, 'exp'); }
        if (!playing && timer.fading) { timer.fading = false; setMaster(1); }
      }
    } else if (timer.mode === 'track') {
      if (playing && st.durationSeconds > 0 && st.durationSeconds - st.progressSeconds <= 0.6) stopByTimer();
    }
    const sec = Math.floor(Date.now() / 1000);
    if (sec !== lastRenderSecond) { lastRenderSecond = sec; renderTimerButton(); if (timerMenu.open) timerMenu.refresh(); }
  }
  // 手动暂停 / 继续时，让渐弱重新计算
  on('ready', () => {
    const eng = svc('player') && svc('player').service && svc('player').service.engine;
    if (eng && eng.playingChangedEvent && typeof eng.playingChangedEvent.on === 'function') {
      eng.playingChangedEvent.on(playing => {
        if (timer.fading && !timer.silencing) { timer.fading = false; if (!playing) setTimeout(() => { if (!timer.silencing) setMaster(1); }, 300); }
      });
    }
  });

  function timerSummary() {
    if (timer.mode === 'time') {
      const min = Math.max(1, Math.ceil((timer.endAt - Date.now()) / 60000));
      return { short: String(min), text: `还剩 ${min} 分钟`, sub: `${clock(timer.endAt)} 停止播放${settings.timerFinishSong ? '（会播完当前歌曲）' : ''}` };
    }
    if (timer.mode === 'track') return { short: '曲', text: '播完当前歌曲后停止', sub: '' };
    return null;
  }
  function clock(ts) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /* ═══════════════════════ 功能：音乐闹钟 ═══════════════════════
   * 到点后从当前播放列表继续播放，用总音量从静音逐渐变响（不改汽水音乐自己的音量）。
   * 需要汽水音乐开着、电脑没有睡眠；睡眠中错过了闹钟，醒来超过 10 分钟就不再补响。 */
  const ALARM_FIRED_KEY = 'sodaPlus.alarmFired.v1';
  const ALARM_LATE_MS = 10 * 60000;
  const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
  const alarm = { ramping: false, last: readJSON(ALARM_FIRED_KEY, ''), checkId: 0 };
  const alarmHM = () => String(settings.alarmTime).split(':').map(Number);
  const alarmStamp = d => `${dayKey(d)} ${clock(d)}`;
  function alarmDaysLabel(days = settings.alarmDays) {
    const s = [...new Set(days)].sort((a, b) => a - b);
    if (!s.length) return '只响一次';
    if (s.length === 7) return '每天';
    if (s.join() === '1,2,3,4,5') return '工作日';
    if (s.join() === '0,6') return '周末';
    return `每周${[...s.filter(d => d), ...s.filter(d => !d)].map(d => WEEKDAY[d]).join('、')}`;
  }
  /** 下一次响铃的时间（没开启时为 null） */
  function nextAlarm(from = new Date()) {
    if (!settings.alarmOn) return null;
    const [h, m] = alarmHM();
    const days = settings.alarmDays || [];
    for (let i = 0; i < 8; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m, 0, 0);
      if (d <= from || d.getTime() < (settings.alarmSetAt || 0)) continue;
      if (!days.length || days.includes(d.getDay())) return d;
    }
    return null;
  }
  /** 应该响但还没响的那一次（最近 10 分钟内） */
  function dueAlarm(now = new Date()) {
    if (!settings.alarmOn) return null;
    const [h, m] = alarmHM();
    const days = settings.alarmDays || [];
    for (let i = 0; i <= 1; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, h, m, 0, 0);
      if (d > now || now - d > ALARM_LATE_MS || d.getTime() < (settings.alarmSetAt || 0)) continue;
      if (days.length && !days.includes(d.getDay())) continue;
      if (alarmStamp(d) === alarm.last) continue;
      return d;
    }
    return null;
  }
  function alarmSummary() {
    const n = nextAlarm();
    if (!n) return null;
    const today = new Date();
    const diff = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    const when = diff === 0 ? '今天' : diff === 1 ? '明天' : `周${WEEKDAY[n.getDay()]}`;
    return { time: clock(n), when, text: `${when} ${clock(n)}`, days: alarmDaysLabel() };
  }
  function setAlarm(patch) {
    Object.assign(settings, patch, { alarmSetAt: Date.now() });
    writeJSON(SETTINGS_KEY, settings);
    emit('settings', 'alarm');
  }
  async function fireAlarm(d) {
    alarm.last = alarmStamp(d);
    writeJSON(ALARM_FIRED_KEY, alarm.last);
    if (!(settings.alarmDays || []).length) setAlarm({ alarmOn: false }); // 只响一次
    const p = await service('player');
    if (!p) return;
    const st = playerState();
    if (st && st.isPlaying) { toast('音乐闹钟：正在播放，不打断'); return; }
    cancelTimer(true);
    alarm.ramping = true;
    setMaster(0);
    try { await p.resume(); } catch (e) { warn(e); }
    const fade = Math.min(600, Math.max(5, Number(settings.alarmFade) || 60));
    let started = false;
    const up = () => {
      if (started || !alarm.ramping) return;
      started = true;
      setMaster(1, fade, 'exp');
      setTimeout(() => { alarm.ramping = false; }, fade * 1000 + 500);
    };
    const el = mediaEl();
    if (el && !el.paused && el.readyState >= 3) up();
    else { if (el) el.addEventListener('playing', up, { once: true }); setTimeout(up, 4000); }
    toast(`音乐闹钟 ${settings.alarmTime}：开始播放，${fade >= 60 ? `${Math.round(fade / 60)} 分钟` : `${fade} 秒`}内逐渐变响${st && st.isMuted ? '（注意：汽水音乐现在是静音）' : ''}`);
    setTimeout(() => {
      const s = playerState();
      if (s && s.isPlaying) return;
      alarm.ramping = false;
      setMaster(1);
      toast('音乐闹钟：没能开始播放（播放列表是空的？）');
    }, 6000);
    renderAll();
  }
  function alarmCheck() {
    const d = dueAlarm();
    if (d) fireAlarm(d).catch(e => warn('闹钟出错', e));
  }
  function ensureAlarmCheck() {
    if (settings.alarmOn && !alarm.checkId) alarm.checkId = setInterval(alarmCheck, 5000);
    if (!settings.alarmOn && alarm.checkId) { clearInterval(alarm.checkId); alarm.checkId = 0; }
  }
  playerReady.then(ok => { if (ok) { ensureAlarmCheck(); alarmCheck(); } });
  // 电脑从睡眠中醒来时立即检查一次
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') alarmCheck(); });

  /* ═══════════════════════ 播放状态监听（副歌、听歌统计用） ═══════════════════════ */
  const watch = { mediaId: null };
  setInterval(() => {
    const st = playerState();
    if (!st) return;
    if (st.mediaId !== watch.mediaId) {
      const prev = watch.mediaId;
      watch.mediaId = st.mediaId;
      emit('track', { prev, cur: st.mediaId });
    }
    emit('tick', st);
  }, 500);
  const playableOf = st => (st && st.mediaDetail && st.mediaDetail.playable) || null;

  /* ═══════════════════════ 功能：跳到副歌 ═══════════════════════
   * 汽水音乐的歌曲数据里带副歌开始时间（chorus.start，毫秒），它自己只在进度条上画了个 2px 的小点。
   * 这里换成看得见、能点击的标记，并支持 J 键跳转、可选「每首歌从副歌开始播放」。 */
  const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function currentChorus() {
    const st = playerState();
    const pl = playableOf(st);
    const c = pl && pl.id === st.mediaId ? pl.chorus : null;
    const sec = c && c.start > 1500 ? c.start / 1000 : 0;
    return sec && st.durationSeconds > sec + 2 ? { sec, dur: st.durationSeconds } : null;
  }
  function jumpToChorus() {
    const c = currentChorus();
    const p = svc('player');
    if (!c || !p) { toast('这首歌没有副歌信息'); return false; }
    p.seekSeconds(c.sec);
    return true;
  }
  function ensureChorusMarker() {
    const prog = document.querySelector('.bottom-player .progress');
    const c = settings.chorusMarker ? currentChorus() : null;
    let m = ui.chorus;
    if (!prog || !c) { if (m && m.isConnected) m.remove(); return; }
    if (!m) {
      m = ui.chorus = document.createElement('div');
      m.id = 'sao-chorus';
      m.setAttribute('role', 'button');
      m.innerHTML = '<i></i>';
      const stop = e => e.stopPropagation(); // 别让进度条把这次点击当成拖动
      m.addEventListener('pointerdown', stop);
      m.addEventListener('mousedown', stop);
      m.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); hideTip(); jumpToChorus(); });
      m.addEventListener('pointerenter', () => { const cc = currentChorus(); if (cc) showTip(m, `副歌 ${fmtTime(cc.sec)} · 点击跳转（J）`); });
      m.addEventListener('pointerleave', hideTip);
    }
    const left = `${+(c.sec / c.dur * 100).toFixed(3)}%`; // 和 Chrome 规范化后的写法一致，避免每次都重写样式
    if (m.style.left !== left) m.style.left = left;
    m.setAttribute('aria-label', `跳到副歌 ${fmtTime(c.sec)}`);
    if (m.parentElement !== prog) prog.appendChild(m);
  }
  on('tick', ensureChorusMarker);
  // 每首歌从副歌开始播放：新歌刚开始播放时跳到副歌（15 秒内拿不到副歌信息就放弃）
  let chorusAutoFor = null, chorusAutoUntil = 0;
  on('track', ({ cur }) => { chorusAutoFor = settings.chorusAutoplay ? cur : null; chorusAutoUntil = Date.now() + 15000; });
  on('tick', st => {
    if (!chorusAutoFor || chorusAutoFor !== st.mediaId) return;
    if (Date.now() > chorusAutoUntil) { chorusAutoFor = null; return; }
    const c = currentChorus();
    if (!c || !st.isPlaying) return;
    chorusAutoFor = null;
    if (st.progressSeconds < Math.min(8, c.sec - 1)) svc('player').seekSeconds(c.sec);
  });

  /* ═══════════════════════ 功能：播放速度 / A-B 循环 ═══════════════════════
   * 速度直接设在汽水音乐当前的 <video> 上（它每首歌可能换一个元素，所以切歌时重新设置）；
   * 只在这次打开汽水音乐期间有效，重启后回到 1×。A-B 循环在 B 点跳回 A 点，切歌时自动结束。 */
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const pt = { rate: 1, a: null, b: null, loopId: 0, mediaId: null };
  const fmtRate = r => `${+r.toFixed(2)}×`;
  function engineOf() { const p = svc('player'); return (p && p.service && p.service.engine) || null; }
  function mediaEl() { const e = engineOf(); return (e && e.player) || null; }
  function applyRate(el = mediaEl()) {
    if (!el) return;
    try {
      if ('preservesPitch' in el) el.preservesPitch = !!settings.speedKeepPitch;
      el.defaultPlaybackRate = pt.rate;
      if (el.playbackRate !== pt.rate) el.playbackRate = pt.rate;
    } catch { /* ignore */ }
  }
  function setSpeed(r, quiet = false) {
    r = Math.min(2, Math.max(0.5, Math.round(r * 100) / 100));
    pt.rate = r;
    applyRate();
    if (!quiet) toast(r === 1 ? '播放速度已恢复正常' : `播放速度 ${fmtRate(r)}`);
    renderAll();
  }
  function stepSpeed(dir) {
    const i = SPEEDS.findIndex(s => s >= pt.rate - 0.001);
    const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? SPEEDS.length - 1 : i) + dir))];
    if (next !== pt.rate) setSpeed(next);
  }
  /** 当前播放位置（秒）：优先读 <video> 的精确时间，和汽水音乐的进度对不上时（比如试听片段）用它的进度 */
  function nowSec() {
    const st = playerState();
    const el = mediaEl();
    const p = st ? Number(st.progressSeconds) || 0 : 0;
    if (el && Number.isFinite(el.currentTime) && Math.abs(el.currentTime - p) < 3) return el.currentTime;
    return p;
  }
  function setLoopPoint() {
    const st = playerState();
    if (!st || !(st.durationSeconds > 0)) return;
    const t = nowSec();
    if (pt.a == null || pt.b != null) { clearLoop(true); pt.a = t; pt.mediaId = st.mediaId; toast(`A 点 ${fmtTime(t)}，再设置一次 B 点开始循环`); }
    else if (t - pt.a < 1) { toast('B 点要比 A 点晚至少 1 秒'); return; }
    else { pt.b = t; ensureLoop(); toast(`开始循环 ${fmtTime(pt.a)} – ${fmtTime(pt.b)}`); }
    renderAll();
    ensureAbMarker();
  }
  function clearLoop(quiet = false) {
    const had = pt.a != null;
    pt.a = pt.b = null;
    clearInterval(pt.loopId);
    pt.loopId = 0;
    if (had && !quiet) toast('已结束 A-B 循环');
    renderAll();
    ensureAbMarker();
  }
  function ensureLoop() {
    if (pt.loopId) return;
    pt.loopId = setInterval(() => {
      if (pt.a == null || pt.b == null) return;
      const st = playerState();
      if (!st || !st.isPlaying) return;
      const t = nowSec();
      if (t > pt.b + 2) { clearLoop(); return; }         // 手动拖到 B 点之后：结束循环
      if (t >= pt.b - 0.03) { const p = svc('player'); if (p) p.seekSeconds(pt.a); }
    }, 50);
  }
  on('track', ({ cur }) => { if (pt.a != null && pt.mediaId !== cur) clearLoop(true); applyRate(); });
  // 汽水音乐换播放元素（切歌、预加载的下一首）时把速度带过去
  playerReady.then(ok => {
    const eng = ok && engineOf();
    if (!eng || typeof eng.initPlayer !== 'function') return;
    const orig = eng.initPlayer;
    eng.initPlayer = function (...args) {
      const r = orig.apply(this, args);
      try { applyRate(this.player); } catch { /* ignore */ }
      return r;
    };
  });
  function ensureAbMarker() {
    const prog = document.querySelector('.bottom-player .progress');
    const st = playerState();
    const dur = st && st.durationSeconds;
    let m = ui.ab;
    if (!prog || pt.a == null || !(dur > 0)) { if (m && m.isConnected) m.remove(); return; }
    if (!m) {
      m = ui.ab = document.createElement('div');
      m.id = 'sao-ab';
      m.setAttribute('aria-hidden', 'true');
    }
    const a = pt.a / dur * 100;
    const w = pt.b == null ? 0 : Math.max(0, (pt.b - pt.a) / dur * 100);
    const left = `${+a.toFixed(3)}%`, width = `${+w.toFixed(3)}%`;
    if (m.style.left !== left) m.style.left = left;
    if (m.style.width !== width) m.style.width = width;
    m.classList.toggle('sao-ab-open', pt.b == null);
    if (m.parentElement !== prog) prog.appendChild(m);
  }
  on('tick', ensureAbMarker);

  /* ═══════════════════════ 功能：键盘（← / → 快退快进，J 跳到副歌） ═══════════════════════ */
  playerReady.then(ok => {
    if (!ok) return;
    // 在汽水音乐自己的快捷键之后注册，尊重它已经处理过的按键
    window.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const isArrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      const isJ = e.key === 'j' || e.key === 'J';
      const isL = e.key === 'l' || e.key === 'L';
      const isSpeed = e.key === '[' || e.key === ']';
      if (!(isArrow && settings.keySeek) && !(isJ && settings.chorusMarker) && !((isL || isSpeed) && settings.playToolKeys)) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (t && t.closest && t.closest('.shortcut-editor')) return; // 正在录制快捷键
      if (popovers.some(p => p.open) || document.querySelector('.sao-dialog-mask, #sao-stats')) return;
      const st = playerState();
      const p = svc('player');
      if (!st || !p || !(st.durationSeconds > 0)) return;
      e.preventDefault();
      if (isJ) { jumpToChorus(); return; }
      if (isL) { setLoopPoint(); return; }
      if (isSpeed) { stepSpeed(e.key === ']' ? 1 : -1); return; }
      const step = e.shiftKey ? 30 : 10;
      const to = Math.min(Math.max(0, st.progressSeconds + (e.key === 'ArrowRight' ? step : -step)), Math.max(0, st.durationSeconds - 1));
      p.seekSeconds(to);
    });
  });

  /* ═══════════════════════ 功能：AirPlay（需要安装 AirPlay 组件） ═══════════════════════
   * 本机的 AirPlay 助手（airplay/soda_airplay.py，基于 pyatv）在 ws://127.0.0.1:17611 上提供服务：
   * 这里用 AudioWorklet 从总音量之后采集声音，重采样到 44.1 kHz / 16 位 / 立体声，实时发给助手推流。
   * 推流时本机输出静音；助手没装或没运行时，输出菜单里只显示一行安装提示。 */
  const AIRPLAY_URL = 'ws://127.0.0.1:17611/ws';
  const AP_LAST_KEY = 'sodaPlus.airplayLast.v1';
  const AP_MIN_DB = -30;       // AirPlay 音量 0～100% 对应 -30～0 dB
  const airplay = { ws: null, state: 'off', devices: [], scanning: false, error: '', active: null, lastTry: 0, latency: 1.8, resume: null, volTimer: 0 };
  const safeJSON = t => { try { return JSON.parse(t); } catch { return null; } };
  function airplayEnsure() {
    if (airplay.ws && airplay.ws.readyState <= 1) return;
    if (Date.now() - airplay.lastTry < 3000) return;
    airplay.lastTry = Date.now();
    let ws;
    try { ws = new WebSocket(AIRPLAY_URL); } catch { airplay.state = 'unavailable'; return; }
    ws.binaryType = 'arraybuffer';
    airplay.ws = ws;
    if (airplay.state !== 'ready') airplay.state = 'connecting';
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello' }));
    ws.onmessage = e => onAirplayMessage(typeof e.data === 'string' ? safeJSON(e.data) : null);
    ws.onclose = () => {
      if (airplay.ws !== ws) return;
      airplay.ws = null;
      airplay.state = 'unavailable';
      airplay.scanning = false;
      if (airplay.active) airplayFailed('AirPlay 助手已断开');
      renderAll();
    };
    ws.onerror = () => {};
  }
  function airplaySend(obj) {
    if (airplay.ws && airplay.ws.readyState === 1) { airplay.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }
  function onAirplayMessage(m) {
    if (!m) return;
    if (m.type === 'hello') { airplay.state = 'ready'; airplay.helperVersion = m.version; airplay.pyatv = m.pyatv || ''; airplayList(false); }
    else if (m.type === 'devices') { airplay.devices = Array.isArray(m.devices) ? m.devices : []; airplay.scanning = false; airplay.error = m.error || ''; tryResumeAirplay(); }
    else if (m.type === 'latency' && Number(m.value) > 0) airplay.latency = Math.min(5, Number(m.value));
    else if (m.type === 'state' && airplay.active) {
      if (m.state === 'connecting') airplay.active.state = 'connecting';
      else if (m.state === 'streaming' && airplay.active.state !== 'streaming') {
        airplay.active.state = 'streaming';
        if (Number(m.latency) > 0) airplay.latency = Math.min(5, Number(m.latency));
        setTap(true);
        toast(`已连接 AirPlay：${airplay.active.name}（声音约有 ${Math.round(airplay.latency)} 秒延迟）`);
        syncLyrics();
      } else if (m.state === 'error') airplayFailed(m.message || '连接失败');
      else if (m.state === 'idle') airplayFailed('设备已断开');
    }
    renderAll();
  }
  function airplayList(refresh) {
    if (airplaySend({ type: 'list', refresh: !!refresh })) { airplay.scanning = true; renderAll(); }
  }
  function currentMeta() {
    const pl = playableOf(playerState());
    return pl ? { title: String(pl.name || ''), artist: (pl.artists || []).map(a => a && a.name).filter(Boolean).join(' / '), album: String((pl.album && pl.album.name) || '') } : {};
  }

  /* ── AirPlay 用设备音量：推流保持满幅（16 位精度不浪费），汽水音乐的音量改由设备调节 ── */
  const airplayDeviceVolumeOn = () => !!(settings.airplayDeviceVolume && airplay.active && airplay.active.devVol);
  /** 汽水音乐的音量（线性增益）→ AirPlay 音量百分比；低于 -30 dB 的部分由推流里的增益补足 */
  function volumeToPct(v) {
    if (!(v > 0)) return 0;
    const db = 20 * Math.log10(v);
    if (db <= AP_MIN_DB) return 0.5;
    return Math.min(100, Math.round((db - AP_MIN_DB) / -AP_MIN_DB * 1000) / 10);
  }
  function airplaySoftGain(v) {
    if (!(v > 0)) return 0;
    const floor = dbToGain(AP_MIN_DB);
    return v < floor ? v / floor : 1;
  }
  function airplayVolumeChanged(v) {
    clearTimeout(airplay.volTimer);
    airplay.volTimer = setTimeout(() => { if (airplayDeviceVolumeOn()) airplaySend({ type: 'volume', value: volumeToPct(v) }); }, 60);
  }
  const reapplyAppGains = () => { for (const info of appGains) applyAppGain(info); };

  async function startAirPlay(dev, auto = false) {
    if (airplay.active && airplay.active.id === dev.id) return;
    if (airplay.active) stopAirPlay(true);
    if (!(await ensureTap())) { toast('无法采集音频，AirPlay 暂时不可用'); return; }
    const devVol = !!(settings.airplayDeviceVolume && appGains.size);
    const v = appVolume();
    airplay.active = { id: dev.id, name: dev.name, state: 'connecting', devVol, auto };
    const msg = { type: 'connect', id: dev.id, meta: currentMeta() };
    if (devVol && v != null) msg.volume = volumeToPct(v);
    if (!airplaySend(msg)) { airplay.active = null; toast('AirPlay 助手没有运行'); if (auto) setLocalMute(false); return; }
    if (!auto) writeJSON(AP_LAST_KEY, { id: dev.id, name: dev.name });
    setLocalMute(true);
    reapplyAppGains();
    checkOutputChange();
    renderAll();
  }
  function endAirPlay() {
    setTap(false);
    airplay.active = null;
    setLocalMute(false);
    reapplyAppGains();
    checkOutputChange();
    syncLyrics();
  }
  function stopAirPlay(quiet = false) {
    if (!airplay.active) return;
    airplaySend({ type: 'stop' });
    endAirPlay();
    if (!quiet) toast('已停止 AirPlay，改回本机输出');
    renderAll();
  }
  function airplayFailed(msg) {
    if (!airplay.active) return;
    endAirPlay();
    toast(`AirPlay：${msg}，已改回本机输出`);
  }

  /* ── 记住上次的 AirPlay 设备：下次按播放时才连接（避免一打开汽水音乐就在别的房间出声） ── */
  if (settings.airplayRemember) {
    const last = readJSON(AP_LAST_KEY, null);
    if (last && last.id) airplay.resume = { id: String(last.id), name: String(last.name || ''), until: 0, listed: false };
  }
  function beginAirplayResume() {
    const r = airplay.resume;
    if (!r || r.until) return;
    r.until = Date.now() + 8000;
    setLocalMute(true);
    airplayEnsure();
    tryResumeAirplay();
  }
  function tryResumeAirplay() {
    const r = airplay.resume;
    if (!r || !r.until || airplay.active) return;
    if (airplay.state === 'ready') {
      const dev = airplay.devices.find(d => d.id === r.id) || airplay.devices.find(d => r.name && d.name === r.name);
      if (dev) { airplay.resume = null; startAirPlay(dev, true); return; }
      if (!r.listed && !airplay.scanning) { r.listed = true; airplayList(true); }
    } else airplayEnsure();
    if (Date.now() > r.until) {
      airplay.resume = null;
      setLocalMute(false);
      toast(`没有找到上次的 AirPlay 设备「${r.name}」，已改用本机输出`);
    }
  }
  on('tick', st => {
    if (!airplay.resume) return;
    if (airplay.resume.until) tryResumeAirplay();
    else if (st.isPlaying) beginAirplayResume(); // 不是通过播放按钮开始播放的（比如汽水音乐自己续播）
  });

  /* ── AirPlay 时歌词延后，和听到的声音对齐 ──
   * 汽水音乐的歌词组件（LyricsView）有一个「进度偏移」属性（试听片段用它对齐歌词）。
   * 推流时在它原来的值上再减去 AirPlay 的延迟；停止后恢复。点击歌词跳转时把这段延迟补回来。 */
  const lyricSync = { states: new WeakMap(), live: new Set(), clickAt: 0, shift: 0 };
  function lyricsViews() {
    const out = [];
    try {
      const app = document.querySelector('#app') && document.querySelector('#app').__vue_app__;
      const root = app && app._container && app._container._vnode;
      if (!root) return out;
      const seen = new Set();
      const walk = (vn, depth) => {
        if (!vn || typeof vn !== 'object' || depth > 800 || seen.has(vn)) return;
        seen.add(vn);
        const c = vn.component;
        if (c) {
          if (c.type && c.type.__name === 'LyricsView' && !c.isUnmounted) out.push(c);
          walk(c.subTree, depth + 1);
        }
        if (Array.isArray(vn.children)) for (const ch of vn.children) walk(ch, depth + 1);
        if (vn.suspense && vn.suspense.activeBranch) walk(vn.suspense.activeBranch, depth + 1);
      };
      walk(root, 0);
    } catch { /* ignore */ }
    return out;
  }
  function syncLyrics() {
    const shift = settings.airplayLyricSync && airplay.active && airplay.active.state === 'streaming' ? Math.round(airplay.latency * 10) / 10 : 0;
    if (!shift && !lyricSync.live.size) { lyricSync.shift = 0; return; }
    const views = lyricsViews();
    for (const inst of views) {
      const props = inst.props;
      if (!props || !('progressOffsetSeconds' in props)) continue;
      const cur = Number(props.progressOffsetSeconds) || 0;
      let st = lyricSync.states.get(inst);
      if (!st) { st = { base: cur, set: null }; lyricSync.states.set(inst, st); }
      if (st.set === null || Math.abs(cur - st.set) > 1e-6) st.base = cur; // 汽水音乐自己改了（换歌、试听片段）
      const target = Math.round((st.base - shift) * 1000) / 1000;
      if (Math.abs(cur - target) > 1e-6) { try { props.progressOffsetSeconds = target; } catch { /* ignore */ } }
      st.set = target;
      if (shift) lyricSync.live.add(inst); else lyricSync.live.delete(inst);
    }
    if (!shift) lyricSync.live.clear();
    lyricSync.shift = shift;
  }
  on('tick', syncLyrics);
  document.addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('.lyrics-view [data-paragraph-index]')) lyricSync.clickAt = performance.now();
  }, true);
  // 点击歌词跳转：汽水音乐按「歌词时间 - 偏移」跳转，这里把我们加上的延迟减回去
  on('ready', () => {
    const p = svc('player');
    if (!p || typeof p.seekSeconds !== 'function' || p.__saoSeek) return;
    const orig = p.seekSeconds;
    p.seekSeconds = function (sec, ...rest) {
      // 只调整紧跟在歌词点击之后的那一次跳转（汽水音乐在点击事件里同步调用）
      if (lyricSync.shift && performance.now() - lyricSync.clickAt < 150 && typeof sec === 'number') { lyricSync.clickAt = 0; sec = Math.max(0, sec - lyricSync.shift); }
      return orig.call(this, sec, ...rest);
    };
    p.__saoSeek = true;
  });

  // 采集节点：线性插值把本 AudioContext 的采样率换成 44.1 kHz，每 100 毫秒发一块 16 位立体声 PCM
  const TAP_SRC = `
class SaoTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.step = sampleRate / 44100; this.pos = 0; this.pl = 0; this.pr = 0;
    this.frames = 4410; this.buf = new Int16Array(this.frames * 2); this.n = 0;
    this.port.onmessage = e => { if (e.data && typeof e.data.on === 'boolean') { this.on = e.data.on; this.n = 0; this.pos = 0; } };
  }
  process(inputs) {
    if (!this.on) return true;
    const ch = inputs[0] || [];
    const L = ch[0], R = ch[1] || ch[0];
    const len = L ? L.length : 128;
    let pos = this.pos;
    for (;;) {
      const i = Math.floor(pos);
      if (i + 1 >= len) break;
      let l = 0, r = 0;
      if (L) {
        const f = pos - i;
        const la = i < 0 ? this.pl : L[i], ra = i < 0 ? this.pr : R[i];
        l = la + (L[i + 1] - la) * f;
        r = ra + (R[i + 1] - ra) * f;
      }
      this.buf[this.n++] = Math.max(-32768, Math.min(32767, Math.round(l * 32767)));
      this.buf[this.n++] = Math.max(-32768, Math.min(32767, Math.round(r * 32767)));
      if (this.n >= this.buf.length) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(this.frames * 2); this.n = 0;
      }
      pos += this.step;
    }
    this.pos = pos - len;
    if (L) { this.pl = L[len - 1]; this.pr = R[len - 1]; }
    return true;
  }
}
registerProcessor('sao-airplay-tap', SaoTap);`;
  let tapUrl = null;
  async function ensureTap() {
    const ctx = [...contexts].find(c => graphs.get(c) && c.state !== 'closed');
    if (!ctx) return false;
    const g = graphs.get(ctx);
    if (g.tap) return true;
    try {
      if (!tapUrl) tapUrl = URL.createObjectURL(new Blob([TAP_SRC], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(tapUrl);
      const tap = new AudioWorkletNode(ctx, 'sao-airplay-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      const sink = ctx.createGain(); // 让采集节点保持在渲染图里，但不出声
      sink.gain.value = 0;
      nativeConnect.call(g.master, tap);
      nativeConnect.call(tap, sink);
      nativeConnect.call(sink, ctx.destination);
      tap.port.onmessage = e => {
        const ws = airplay.ws;
        if (ws && ws.readyState === 1 && airplay.active && airplay.active.state === 'streaming') ws.send(e.data);
      };
      g.tap = tap;
      return true;
    } catch (e) { warn('AirPlay 采集初始化失败', e); return false; }
  }
  function setTap(on) {
    for (const ctx of contexts) { const g = graphs.get(ctx); if (g && g.tap) g.tap.port.postMessage({ on }); }
  }
  function setLocalMute(on) {
    for (const ctx of contexts) {
      const g = graphs.get(ctx);
      if (!g || !g.local) continue;
      const p = g.local.gain, t = ctx.currentTime;
      try { p.cancelScheduledValues(t); p.setValueAtTime(on ? 1 : 0, t); p.linearRampToValueAtTime(on ? 0 : 1, t + 0.08); } catch { p.value = on ? 0 : 1; }
    }
  }

  /* ═══════════════════════ 功能：听歌统计 ═══════════════════════
   * 存储：独立的 IndexedDB 库 sodaPlusStats（不占汽水音乐 localStorage 的配额，也不碰它自己的数据库）。
   *   tracks：每首歌的累计（歌名、歌手、专辑、封面、时长、播放次数、收听毫秒、首次 / 最近）
   *   days：每天的汇总（收听毫秒、播放次数、24 小时分布、当天每首歌的 [毫秒, 次数]）
   *   loudness：音量平衡测得的每首歌的响度（见下面「音量平衡」）
   * 计时：按播放进度的增量累加（变速播放时按真实时间折算），暂停、拖动、睡眠唤醒都不会误计；
   *   一首歌听够一半（最多 4 分钟）算一次播放。
   * 写入：内存里先攒着，每 30 秒、切歌、窗口隐藏 / 关闭时批量写入。
   * 上限：按天数据保留 3 年，歌曲最多 20000 首（超出删最久没听的），每天自动清理一次。 */
  const STATS_DB = 'sodaPlusStats';
  const STATS_KEEP_DAYS = 365 * 3;
  const STATS_MAX_TRACKS = 20000;
  let statsDbPromise = null;
  function statsDb() {
    if (!statsDbPromise) {
      statsDbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(STATS_DB, 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('days')) db.createObjectStore('days', { keyPath: 'day' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
          if (!db.objectStoreNames.contains('loudness')) db.createObjectStore('loudness', { keyPath: 'id' }); // v2：音量平衡
        };
        req.onblocked = () => warn('听歌统计数据库正在被旧版本占用，重启汽水音乐后恢复');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }).catch(e => { statsDbPromise = null; throw e; });
    }
    return statsDbPromise;
  }
  const idbDone = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
  const idbAll = (store, range) => new Promise((res, rej) => { const r = store.getAll(range); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); });
  const pad2 = n => String(n).padStart(2, '0');
  const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  function trackMeta(pl) {
    const c = pl.cover_url || (pl.album && pl.album.url_cover);
    let cover = '';
    try { if (c && c.uri && c.urls && c.urls[0]) cover = `${c.urls[0]}${c.uri}~${c.template_prefix || 'tplv-b829550vbb'}-crop-center:120:120.jpg`; } catch { /* ignore */ }
    return {
      name: String(pl.name || ''),
      artists: (pl.artists || []).map(a => String(a && a.name || '')).filter(Boolean).slice(0, 6),
      album: String((pl.album && pl.album.name) || ''),
      cover,
      duration: Math.round(Number(pl.duration) || 0),
      type: String(pl.media_type || ''),
    };
  }

  const rec = { id: null, ms: 0, counted: false, last: 0 };
  let pend = { tracks: new Map(), days: new Map(), meta: new Map() };
  function pendDay(now) {
    const k = dayKey(now);
    let d = pend.days.get(k);
    if (!d) { d = { ms: 0, plays: 0, hours: new Array(24).fill(0), tracks: {} }; pend.days.set(k, d); }
    return d;
  }
  function pendTrack(id) {
    let t = pend.tracks.get(id);
    if (!t) { t = { ms: 0, plays: 0 }; pend.tracks.set(id, t); }
    return t;
  }
  on('tick', st => {
    if (!settings.stats) return;
    const pl = playableOf(st);
    const id = st.mediaId || (pl && pl.id);
    if (!id) return;
    if (id !== rec.id) { rec.id = id; rec.ms = 0; rec.counted = false; rec.last = st.progressSeconds || 0; }
    if (pl && pl.id === id && pl.name && !pend.meta.has(id)) pend.meta.set(id, trackMeta(pl));
    const p = st.progressSeconds || 0;
    const d = p - rec.last;
    rec.last = p;
    const rate = pt.rate > 0 ? pt.rate : 1;
    if (!st.isPlaying || !(d > 0) || d > 2.5 * rate) return; // 暂停、拖动进度、睡眠唤醒都不计
    const ms = d * 1000 / rate;                              // 收听时长按真实时间算
    const now = new Date();
    const day = pendDay(now);
    const t = pendTrack(id);
    t.ms += ms;
    day.ms += ms;
    day.hours[now.getHours()] += ms;
    (day.tracks[id] || (day.tracks[id] = [0, 0]))[0] += ms;
    rec.ms += d * 1000;                                      // 播放次数按歌曲进度算
    const dur = st.durationSeconds || 0;
    const need = dur > 30 ? Math.min(dur / 2, 240) : Math.max(1, dur * 0.9 || 30);
    if (!rec.counted && rec.ms / 1000 >= need) {
      rec.counted = true;
      t.plays += 1;
      day.plays += 1;
      day.tracks[id][1] += 1;
    }
  });

  let flushing = Promise.resolve();
  function flushStats() {
    flushing = flushing.then(flushNow, flushNow);
    return flushing;
  }
  async function flushNow() {
    if (!pend.tracks.size && !pend.days.size && !pend.meta.size) return;
    const batch = pend;
    pend = { tracks: new Map(), days: new Map(), meta: new Map() };
    const db = await statsDb();
    const tx = db.transaction(['tracks', 'days'], 'readwrite');
    const ts = tx.objectStore('tracks');
    const ds = tx.objectStore('days');
    const now = Date.now();
    const ids = new Set([...batch.tracks.keys(), ...batch.meta.keys()]);
    for (const id of ids) {
      const req = ts.get(id);
      req.onsuccess = () => {
        const cur = req.result || { id, plays: 0, ms: 0, first: now, last: now };
        const m = batch.meta.get(id);
        if (m) Object.assign(cur, m);
        const inc = batch.tracks.get(id);
        if (inc) { cur.plays += inc.plays; cur.ms = Math.round(cur.ms + inc.ms); cur.last = now; }
        ts.put(cur);
      };
    }
    for (const [day, inc] of batch.days) {
      const req = ds.get(day);
      req.onsuccess = () => {
        const cur = req.result || { day, ms: 0, plays: 0, hours: new Array(24).fill(0), tracks: {} };
        cur.ms = Math.round(cur.ms + inc.ms);
        cur.plays += inc.plays;
        inc.hours.forEach((v, h) => { cur.hours[h] = Math.round(cur.hours[h] + v); });
        for (const [id, [ms, plays]] of Object.entries(inc.tracks)) {
          const t = cur.tracks[id] || [0, 0];
          cur.tracks[id] = [Math.round(t[0] + ms), t[1] + plays];
        }
        ds.put(cur);
      };
    }
    await idbDone(tx);
    pruneStats().catch(() => {});
  }
  setInterval(() => { if (settings.stats) flushStats().catch(e => warn('统计写入失败', e)); }, 30000);
  on('track', () => { if (settings.stats) flushStats().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushStats().catch(() => {}); });
  window.addEventListener('pagehide', () => { flushStats().catch(() => {}); });

  async function pruneStats() {
    const db = await statsDb();
    const today = dayKey(new Date());
    const meta = await new Promise(res => { const r = db.transaction('meta').objectStore('meta').get('pruned'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    if (meta && meta.v === today) return;
    const cutoff = dayKey(new Date(Date.now() - STATS_KEEP_DAYS * 86400000));
    const tx = db.transaction(['days', 'tracks', 'meta', 'loudness'], 'readwrite');
    tx.objectStore('days').delete(IDBKeyRange.upperBound(cutoff, true));
    const ts = tx.objectStore('tracks');
    const all = await idbAll(ts);
    if (all.length > STATS_MAX_TRACKS) {
      all.sort((a, b) => (a.last || 0) - (b.last || 0));
      for (const t of all.slice(0, all.length - STATS_MAX_TRACKS)) ts.delete(t.id);
    }
    const ls = tx.objectStore('loudness');
    const louds = await idbAll(ls);
    if (louds.length > STATS_MAX_TRACKS) {
      louds.sort((a, b) => (a.t || 0) - (b.t || 0));
      for (const r of louds.slice(0, louds.length - STATS_MAX_TRACKS)) { ls.delete(r.id); loud.map.delete(r.id); }
    }
    tx.objectStore('meta').put({ k: 'pruned', v: today });
    await idbDone(tx);
  }

  /** 时间范围 → 起止日期（含两端）。today / 7d / 30d / year / all，听歌报告另用 month / lastMonth / lastYear */
  function rangeBounds(range, now = new Date()) {
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
    const today = dayKey(now);
    switch (range) {
      case 'today': return { from: today, to: today };
      case '7d': return { from: dayKey(new Date(y, m, d - 6)), to: today };
      case '30d': return { from: dayKey(new Date(y, m, d - 29)), to: today };
      case 'year': return { from: `${y}-01-01`, to: today };
      case 'month': return { from: dayKey(new Date(y, m, 1)), to: today };
      case 'lastMonth': return { from: dayKey(new Date(y, m - 1, 1)), to: dayKey(new Date(y, m, 0)) };
      case 'lastYear': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
      default: return { from: null, to: null };
    }
  }
  const dateOf = key => new Date(`${key}T00:00:00`);
  /** 读取一个时间范围的统计 */
  async function loadStats(range) {
    await flushStats().catch(() => {});
    const db = await statsDb();
    const tx = db.transaction(['tracks', 'days']);
    const [tracks, allDays] = await Promise.all([idbAll(tx.objectStore('tracks')), idbAll(tx.objectStore('days'))]);
    const now = new Date();
    const { from, to } = rangeBounds(range, now);
    const days = allDays.filter(d => (!from || d.day >= from) && (!to || d.day <= to)).sort((a, b) => (a.day < b.day ? -1 : 1));
    const meta = new Map(tracks.map(t => [t.id, t]));
    const per = new Map();
    const hours = new Array(24).fill(0);
    const heat = Array.from({ length: 7 }, () => new Array(24).fill(0)); // [周一…周日][0…23 点]
    const weekdays = new Array(7).fill(0);
    let ms = 0, plays = 0, daysListened = 0, topDay = null;
    for (const d of days) {
      ms += d.ms; plays += d.plays;
      const w = (dateOf(d.day).getDay() + 6) % 7;
      d.hours.forEach((v, h) => { hours[h] += v; heat[w][h] += v; });
      weekdays[w] += d.ms;
      if (d.ms >= 60000) daysListened++;
      if (!topDay || d.ms > topDay.ms) topDay = { day: d.day, ms: d.ms };
      for (const [id, [tms, tplays]] of Object.entries(d.tracks || {})) {
        const cur = per.get(id) || { id, ms: 0, plays: 0 };
        cur.ms += tms; cur.plays += tplays;
        per.set(id, cur);
      }
    }
    // 最长连续听歌天数（每天至少 1 分钟）
    let streak = 0, run = 0, prev = null;
    for (const d of days) {
      if (d.ms < 60000) continue;
      const t = dateOf(d.day).getTime();
      run = prev != null && Math.round((t - prev) / 86400000) === 1 ? run + 1 : 1;
      prev = t;
      if (run > streak) streak = run;
    }
    const songs = [...per.values()].map(t => ({ ...t, ...pickMeta(meta.get(t.id)) }));
    const artistMap = new Map();
    for (const s of songs) {
      for (const a of (s.artists.length ? s.artists : ['未知歌手'])) {
        const cur = artistMap.get(a) || { name: a, ms: 0, plays: 0, songs: 0 };
        cur.ms += s.ms / Math.max(1, s.artists.length); cur.plays += s.plays; cur.songs += 1;
        artistMap.set(a, cur);
      }
    }
    const byRank = (a, b) => b.plays - a.plays || b.ms - a.ms;
    // 柱状图的时间轴
    let series;
    if (range === 'today') series = hours.map((v, h) => ({ label: `${h} 点`, short: String(h), value: v }));
    else if (range === '7d' || range === '30d') {
      const n = range === '7d' ? 7 : 30;
      const map = new Map(days.map(d => [d.day, d.ms]));
      series = [];
      for (let i = n - 1; i >= 0; i--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        series.push({ label: `${dt.getMonth() + 1}月${dt.getDate()}日`, short: `${dt.getMonth() + 1}/${dt.getDate()}`, value: map.get(dayKey(dt)) || 0 });
      }
    } else {
      const months = new Map();
      for (const d of days) { const m = d.day.slice(0, 7); months.set(m, (months.get(m) || 0) + d.ms); }
      let start = from ? dateOf(from) : (days.length ? new Date(`${days[0].day.slice(0, 7)}-01T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1));
      start = new Date(start.getFullYear(), start.getMonth(), 1);
      const endD = to ? dateOf(to) : now;
      const end = new Date(endD.getFullYear(), endD.getMonth(), 1);
      if (range === 'all') { const lim = new Date(end.getFullYear(), end.getMonth() - 35, 1); if (start < lim) start = lim; }
      series = [];
      for (let dt = new Date(start); dt <= end; dt = new Date(dt.getFullYear(), dt.getMonth() + 1, 1)) {
        const k = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
        series.push({ label: `${dt.getFullYear()}年${dt.getMonth() + 1}月`, short: `${dt.getMonth() + 1}月`, value: months.get(k) || 0 });
      }
    }
    const peakHour = hours.some(v => v > 0) ? hours.indexOf(Math.max(...hours)) : null;
    const peakWeekday = weekdays.some(v => v > 0) ? weekdays.indexOf(Math.max(...weekdays)) : null;
    return {
      range, from, to, ms, plays,
      songCount: songs.length,
      artistCount: [...artistMap.keys()].filter(a => a !== '未知歌手').length,
      series, hours, heat, weekdays, daysListened, streak, topDay, peakHour, peakWeekday,
      topSongs: songs.sort(byRank).slice(0, 10),
      topArtists: [...artistMap.values()].sort(byRank).slice(0, 10),
      since: allDays.length ? allDays.reduce((m, d) => (d.day < m ? d.day : m), allDays[0].day) : null,
      bytes: JSON.stringify(tracks).length + JSON.stringify(allDays).length,
    };
  }
  function pickMeta(t) {
    return { name: (t && t.name) || '未知歌曲', artists: (t && t.artists) || [], album: (t && t.album) || '', cover: (t && t.cover) || '' };
  }
  async function exportStats() {
    await flushStats().catch(() => {});
    const db = await statsDb();
    const tx = db.transaction(['tracks', 'days']);
    const [tracks, days] = await Promise.all([idbAll(tx.objectStore('tracks')), idbAll(tx.objectStore('days'))]);
    return { app: '汽水增强', kind: 'listening-stats', version: 1, exportedAt: new Date().toISOString(), tracks, days };
  }
  async function importStats(data) {
    if (!data || data.kind !== 'listening-stats' || !Array.isArray(data.tracks) || !Array.isArray(data.days)) throw new Error('不是汽水增强导出的听歌统计文件');
    const db = await statsDb();
    const tx = db.transaction(['tracks', 'days'], 'readwrite');
    tx.objectStore('tracks').clear();
    tx.objectStore('days').clear();
    for (const t of data.tracks) if (t && t.id) tx.objectStore('tracks').put(t);
    for (const d of data.days) if (d && /^\d{4}-\d{2}-\d{2}$/.test(d.day)) tx.objectStore('days').put(d);
    await idbDone(tx);
  }
  async function clearStats() {
    pend = { tracks: new Map(), days: new Map(), meta: new Map() };
    const db = await statsDb();
    const tx = db.transaction(['tracks', 'days'], 'readwrite');
    tx.objectStore('tracks').clear();
    tx.objectStore('days').clear();
    await idbDone(tx);
  }

  /* ═══════════════════════ 功能：音量平衡 ═══════════════════════
   * 汽水音乐的歌曲数据里没有响度信息，所以自己测：在链路入口接一个 AudioWorklet 响度计
   * （ITU-R BS.1770：K 加权 + 400 毫秒块 + 绝对 / 相对门限，直方图累计，内存占用固定），
   * 按汽水音乐当时实际用的音量换算回歌曲本身的响度，按歌曲 id 存进 IndexedDB（最多 20000 首）。
   * 开启后，再播到测过的歌时把它对齐到 -14 LUFS（提升最多 6 dB，且峰值不超过 -1 dBFS）；
   * 没测过的歌先按你曲库的平均响度处理，播到 20 秒时如果差得很多会平滑地修正一次。 */
  const LOUD_TARGET = -14;
  const LOUD_MAX_BOOST = 6;
  const LOUD_MAX_CUT = -15;
  const LOUD_CEIL = -1;
  const LOUD_MIN_SEC = 30;
  const loud = { map: new Map(), loading: null, session: 0, sessions: new Map(), id: null, gainDb: 0, known: false, adjusted: false, live: null, median: null, medianAt: -1 };
  const LOUD_SRC = `
class SaoLoudness extends AudioWorkletProcessor {
  constructor() {
    super();
    const fs = sampleRate;
    let K = Math.tan(Math.PI * 1681.974450955533 / fs), Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    this.p = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    K = Math.tan(Math.PI * 38.13547087602444 / fs); Q = 0.5003270373238773;
    a0 = 1 + K / Q + K * K;
    this.r = [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    this.z = [new Float64Array(4), new Float64Array(4)];
    this.hop = Math.max(1, Math.round(fs / 10));
    this.cnt = new Float64Array(760); this.en = new Float64Array(760);
    this.gain = 1; this.session = 0;
    this.clear();
    this.port.onmessage = e => {
      const d = e.data || {};
      if (typeof d.gain === 'number') this.gain = d.gain;
      if (d.reset) { this.post(true); this.clear(); this.session = d.session; }
      if (d.report) this.post(false);
    };
  }
  clear() { this.cnt.fill(0); this.en.fill(0); this.peak = 0; this.n = 0; this.acc = 0; this.subs = [0, 0, 0, 0]; this.si = 0; this.filled = 0; this.hops = 0; this.z[0].fill(0); this.z[1].fill(0); }
  result() {
    let c = 0, e = 0;
    for (let i = 0; i < 760; i++) { c += this.cnt[i]; e += this.en[i]; }
    if (!c) return { lufs: null, blocks: 0 };
    const gate = -0.691 + 10 * Math.log10(e / c) - 10;
    const start = Math.max(0, Math.ceil((gate + 70) * 10));
    c = 0; e = 0;
    for (let i = start; i < 760; i++) { c += this.cnt[i]; e += this.en[i]; }
    return c ? { lufs: -0.691 + 10 * Math.log10(e / c), blocks: c } : { lufs: null, blocks: 0 };
  }
  post(final) { const r = this.result(); this.port.postMessage({ session: this.session, final, lufs: r.lufs, sec: r.blocks / 10, peak: this.peak }); }
  process(inputs) {
    const ch = inputs[0];
    if (!ch || !ch.length || !ch[0]) return true;
    const g = this.gain, live = g > 0.0005, inv = live ? 1 / g : 0;
    const nch = Math.min(2, ch.length), len = ch[0].length, p = this.p, r = this.r;
    for (let i = 0; i < len; i++) {
      let s = 0;
      for (let c = 0; c < nch; c++) {
        const x = ch[c][i] * inv;
        const ax = x < 0 ? -x : x;
        if (ax > this.peak) this.peak = ax;
        const z = this.z[c];
        const y1 = p[0] * x + z[0]; z[0] = p[1] * x - p[3] * y1 + z[1]; z[1] = p[2] * x - p[4] * y1;
        const y2 = r[0] * y1 + z[2]; z[2] = r[1] * y1 - r[3] * y2 + z[3]; z[3] = r[2] * y1 - r[4] * y2;
        s += y2 * y2;
      }
      this.acc += nch === 1 ? s * 2 : s;
      if (++this.n >= this.hop) {
        this.subs[this.si] = live ? this.acc / this.n : 0; this.si = (this.si + 1) & 3;
        this.n = 0; this.acc = 0;
        if (++this.filled >= 4) {
          const b = (this.subs[0] + this.subs[1] + this.subs[2] + this.subs[3]) / 4;
          if (b > 0) {
            const l = -0.691 + 10 * Math.log10(b);
            if (l > -70) { const k = Math.min(759, Math.floor((l + 70) * 10)); this.cnt[k]++; this.en[k] += b; }
          }
        }
        if (++this.hops % 10 === 0) this.post(false);
      }
    }
    return true;
  }
}
registerProcessor('sao-loudness', SaoLoudness);`;
  let loudUrl = null;
  async function ensureMeter(ctx) {
    const g = graphs.get(ctx);
    if (!g || g.meter || g.meterPending || ctx.state === 'closed' || !ctx.audioWorklet) return;
    g.meterPending = true;
    try {
      if (!loudUrl) loudUrl = URL.createObjectURL(new Blob([LOUD_SRC], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(loudUrl);
      const meter = new AudioWorkletNode(ctx, 'sao-loudness', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      const sink = ctx.createGain(); // 让响度计留在渲染图里，但不出声
      sink.gain.value = 0;
      nativeConnect.call(g.entry, meter);
      nativeConnect.call(meter, sink);
      nativeConnect.call(sink, ctx.destination);
      meter.port.onmessage = e => onMeter(e.data);
      meter.port.postMessage({ gain: g.appGain, reset: true, session: loud.session });
      g.meter = meter;
    } catch (e) { warn('响度计初始化失败', e); }
    g.meterPending = false;
  }
  function loudReady() {
    if (!loud.loading) {
      loud.loading = statsDb()
        .then(db => idbAll(db.transaction('loudness').objectStore('loudness')))
        .then(all => { for (const r of all) if (r && r.id && !loud.map.has(r.id)) loud.map.set(r.id, r); })
        .catch(e => { warn('读取响度数据失败', e); });
    }
    return loud.loading;
  }
  /** 曲库的中位响度（没测过的歌先按它处理） */
  function medianLoudness() {
    if (loud.medianAt === loud.map.size) return loud.median;
    const vals = [...loud.map.values()].map(r => r.l).filter(v => Number.isFinite(v)).sort((a, b) => a - b);
    loud.median = vals.length >= 5 ? vals[vals.length >> 1] : null;
    loud.medianAt = loud.map.size;
    return loud.median;
  }
  /** 一首歌需要的增益（dB）：rec 为 { l: LUFS, p: 峰值 dBFS }；没有时按曲库中位数，且不提升 */
  function loudGainFor(rec) {
    if (!rec) {
      const med = medianLoudness();
      return Math.max(-12, Math.min(0, LOUD_TARGET - (med == null ? -9 : med)));
    }
    let gdb = LOUD_TARGET - rec.l;
    gdb = Math.min(gdb, LOUD_MAX_BOOST, LOUD_CEIL - (Number.isFinite(rec.p) ? rec.p : -6));
    return Math.max(LOUD_MAX_CUT, Math.round(gdb * 10) / 10);
  }
  function applyLevel(ctx, seconds) {
    const g = graphs.get(ctx);
    if (!g || !g.level) return;
    const v = settings.loudnessNorm ? dbToGain(loud.gainDb) : 1;
    const p = g.level.gain, t = ctx.currentTime;
    try {
      p.cancelScheduledValues(t);
      if (seconds > 0) { p.setValueAtTime(p.value, t); p.setTargetAtTime(v, t, seconds / 3); }
      else p.setValueAtTime(v, t);
    } catch { p.value = v; }
  }
  function setLevel(db, seconds) {
    loud.gainDb = db;
    for (const ctx of contexts) applyLevel(ctx, seconds);
  }
  /** 换歌：结束上一首的测量，开始测这一首，并立即用这一首的增益 */
  function loudSwitch(id, durSec) {
    if (!id || id === loud.id) return;
    loud.id = id;
    loud.session++;
    loud.sessions.set(loud.session, { id, dur: Number(durSec) || 0, saved: 0 });
    for (const k of loud.sessions.keys()) if (k < loud.session - 4) loud.sessions.delete(k); // 响度计不可用时也不会越积越多
    loud.adjusted = false;
    loud.live = null;
    for (const ctx of contexts) { const g = graphs.get(ctx); if (g && g.meter) g.meter.port.postMessage({ reset: true, session: loud.session }); }
    const rec = loud.map.get(id);
    loud.known = !!rec;
    setLevel(loudGainFor(rec), 0);
  }
  function onMeter(m) {
    if (!m) return;
    const s = loud.sessions.get(m.session);
    if (!s) return;
    if (m.final) loud.sessions.delete(m.session);
    if (m.lufs == null) return;
    const peakDb = m.peak > 0 ? 20 * Math.log10(m.peak) : -60;
    if (s.id === loud.id) loud.live = { lufs: m.lufs, sec: m.sec, peak: peakDb };
    // 第一次播放：测到 20 秒时，如果和预估差得很多，平滑地修正一次
    if (s.id === loud.id && !loud.known && !loud.adjusted && m.sec >= 20) {
      loud.adjusted = true;
      const est = loudGainFor({ l: m.lufs, p: peakDb });
      if (Math.abs(est - loud.gainDb) > 3) setLevel(est, settings.loudnessNorm ? 6 : 0);
    }
    const need = s.dur > 0 ? Math.min(LOUD_MIN_SEC, s.dur * 0.6) : LOUD_MIN_SEC;
    if (m.sec < need) return;
    if (!m.final && m.sec - s.saved < 30) return; // 播放途中每 30 秒存一次，切歌时存最终结果
    s.saved = m.sec;
    const old = loud.map.get(s.id);
    if (old && old.s > m.sec + 5) return; // 已有更完整的测量
    const rec = { id: s.id, l: Math.round(m.lufs * 10) / 10, p: Math.round(peakDb * 10) / 10, s: Math.round(m.sec), t: Date.now() };
    loud.map.set(s.id, rec);
    statsDb().then(db => { const tx = db.transaction('loudness', 'readwrite'); tx.objectStore('loudness').put(rec); return idbDone(tx); }).catch(e => warn('保存响度失败', e));
  }
  // 换歌信号：汽水音乐的 setMedia（同步、比进度轮询早）；轮询到的歌曲变化作为兜底
  playerReady.then(async ok => {
    if (!ok) return;
    await loudReady();
    for (const ctx of contexts) ensureMeter(ctx);
    const eng = engineOf();
    if (eng && typeof eng.setMedia === 'function') {
      const orig = eng.setMedia;
      eng.setMedia = function (playable, ...rest) {
        try { if (playable && playable.id) loudSwitch(String(playable.id), (Number(playable.duration) || 0) / 1000); } catch (e) { warn(e); }
        return orig.call(this, playable, ...rest);
      };
    }
    const st = playerState();
    if (st && st.mediaId) loudSwitch(String(st.mediaId), st.durationSeconds);
  });
  on('track', ({ cur }) => { if (cur && loud.loading) { const st = playerState(); loudSwitch(String(cur), st && st.durationSeconds); } });
  function loudInfo() {
    const rec = loud.id ? loud.map.get(loud.id) : null;
    const live = loud.live;
    return { measured: loud.map.size, id: loud.id, stored: rec || null, live, gainDb: loud.gainDb, applied: !!settings.loudnessNorm };
  }

  /* ═══════════════════════ 界面 ═══════════════════════ */
  const ICON = {
    route: '<path d="M9.2 12.4H3.6a1.8 1.8 0 0 1-1.8-1.8V4.6a1.8 1.8 0 0 1 1.8-1.8h10a1.8 1.8 0 0 1 1.8 1.8v1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M5 15.9h4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="11.4" y="7.4" width="7" height="10.4" rx="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="14.9" cy="14.05" r="1.75" stroke="currentColor" stroke-width="1.4"/><circle cx="14.9" cy="10.3" r=".85" fill="currentColor"/>',
    timer: '<path d="M16.6 12.3A7 7 0 0 1 7.7 3.4a7 7 0 1 0 8.9 8.9z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12.6 3.1h3.2l-3.2 3.6h3.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
    system: '<path d="M4.2 12.6V5.2A1.7 1.7 0 0 1 5.9 3.5h8.2a1.7 1.7 0 0 1 1.7 1.7v7.4" stroke="currentColor" stroke-width="1.6"/><path d="M2.2 14.4h15.6a.4.4 0 0 1 .4.4 1.7 1.7 0 0 1-1.7 1.7H3.5a1.7 1.7 0 0 1-1.7-1.7.4.4 0 0 1 .4-.4z" fill="currentColor"/>',
    builtin: '<path d="M3.2 7.4h2.5l3.55-3.05a.65.65 0 0 1 1.07.5v10.3a.65.65 0 0 1-1.07.5L5.7 12.6H3.2a1 1 0 0 1-1-1V8.4a1 1 0 0 1 1-1z" fill="currentColor"/><path d="M13.1 7.3a3.6 3.6 0 0 1 0 5.4M15.4 5.1a6.7 6.7 0 0 1 0 9.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    speaker: '<rect x="4.6" y="2.6" width="10.8" height="14.8" rx="2.2" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="11.7" r="2.6" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="6.1" r="1" fill="currentColor"/>',
    headphones: '<path d="M3.6 13.2v-2.7a6.4 6.4 0 0 1 12.8 0v2.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="2.7" y="11" width="4.1" height="6.3" rx="1.5" fill="currentColor"/><rect x="13.2" y="11" width="4.1" height="6.3" rx="1.5" fill="currentColor"/>',
    display: '<rect x="2.6" y="3.4" width="14.8" height="10.2" rx="1.8" stroke="currentColor" stroke-width="1.6"/><path d="M7 17h6M10 13.8V17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    airplay: '<rect x="5.8" y="7.4" width="8.4" height="10.4" rx="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="10" cy="13.7" r="1.7" stroke="currentColor" stroke-width="1.4"/><path d="M7.4 4.9a3.8 3.8 0 0 1 5.2 0M5.4 2.9a6.6 6.6 0 0 1 9.2 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    virtual: '<path d="M3 10h1.2M6.2 7.2v5.6M9.1 4.4v11.2M12 6.8v6.4M14.9 8.4v3.2M17 10h0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    speed: '<path d="M3.4 14.6a7.2 7.2 0 1 1 13.2 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M10 13.2l3.4-4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="13.4" r="1.5" fill="currentColor"/><path d="M5.6 9.2l.9.5M10 5.6v1M14.4 9.2l-.9.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
    check: '<circle cx="8" cy="8" r="8" fill="#fff" fill-opacity=".72"/><path d="M4.7 8.3l2.2 2.3 4.4-4.9" stroke="#1f1f1f" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    box: '<circle cx="8" cy="8" r="7.2" stroke="#fff" stroke-opacity=".45" stroke-width="1.4"/>',
  };
  const KIND_ICON = { builtin: 'builtin', headphones: 'headphones', bluetooth: 'speaker', usb: 'speaker', other: 'speaker', display: 'display', airplay: 'airplay', virtual: 'virtual' };
  const svg = (name, size = 20) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size === 16 ? 16 : 20} ${size === 16 ? 16 : 20}" fill="none" aria-hidden="true">${ICON[name] || ICON.speaker}</svg>`;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CSS = `
.sao-menu{position:fixed;z-index:9999;width:288px;max-height:min(84vh,680px);overflow:auto;padding:8px 0;border-radius:8px;
  background:rgb(37,37,37);box-shadow:0 12px 24px #0000001a,0 0 0 .5px #ffffff14 inset;-webkit-backdrop-filter:blur(64px);backdrop-filter:blur(64px);
  color:#ffffffd9;font-size:14px;font-weight:500;user-select:none;-webkit-user-select:none;transform-origin:right bottom;
  transition:opacity .2s cubic-bezier(.34,1.56,.64,1),scale .2s cubic-bezier(.34,1.56,.64,1)}
.sao-menu.sao-hidden{opacity:0;scale:.85;pointer-events:none;transition:opacity .15s cubic-bezier(.4,0,.2,1),scale .15s cubic-bezier(.4,0,.2,1)}
.sao-head{padding:6px 16px 8px;font-size:13px;color:#ffffff80}
.sao-sep{height:1px;margin:6px 16px;background:#ffffff14}
.sao-item{display:flex;align-items:center;gap:12px;padding:6px 16px;cursor:pointer;outline:none}
.sao-item:hover,.sao-item:focus-visible,.sao-row:hover,.sao-row:focus-visible{background:#ffffff1a}
.sao-icon{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#ffffff14;color:#ffffffb3}
.sao-item.sao-on .sao-icon{background:#ffffffd9;color:#121212}
.sao-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.sao-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sao-sub{font-size:12px;font-weight:400;color:#ffffff80;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sao-check{flex:none;width:16px;height:16px;opacity:0}
.sao-on>.sao-check{opacity:1}
.sao-item.sao-off .sao-name,.sao-item.sao-off .sao-icon{opacity:.45}
.sao-row{display:flex;align-items:center;gap:10px;min-height:40px;padding:0 16px;cursor:pointer;outline:none}
.sao-row.sao-info{cursor:default;background:none!important;padding-top:4px;padding-bottom:4px}
.sao-row .sao-text{padding:6px 0}
.sao-row .sao-box{flex:none;width:16px;height:16px}
.sao-custom{gap:8px}
.sao-custom .sao-name{flex:1}
.sao-mini,.sao-go{flex:none;height:24px;border:0;border-radius:6px;font:inherit;font-size:13px;cursor:pointer}
.sao-mini{width:24px;background:#ffffff14;color:#ffffffd9}
.sao-mini:hover{background:#ffffff26}
.sao-go{padding:0 10px;background:#ffffffd9;color:#121212;font-weight:600}
.sao-go:hover{background:#fff}
.sao-val{min-width:54px;text-align:center;font-variant-numeric:tabular-nums}
.sao-chips{display:flex;align-items:center;gap:6px;padding:6px 16px 8px}
.sao-chip{flex:1;height:30px;min-width:0;border:0;border-radius:15px;background:#ffffff14;color:#ffffffd9;font:inherit;font-size:13px;font-variant-numeric:tabular-nums;cursor:pointer}
.sao-chip:hover,.sao-chip:focus-visible{background:#ffffff26;outline:none}
.sao-chip.sao-on{background:#ffffffd9;color:#121212}
.sao-unit{flex:none;margin-left:2px;font-size:12px;font-weight:400;color:#ffffff80}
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
.sao-btn{position:relative}
.sao-switch{position:relative;flex:none;width:50px;height:30px;border-radius:15px;background:#ffffff33;cursor:pointer;transition:background .2s;outline:none}
.sao-switch>.node{position:absolute;top:2px;left:2px;width:26px;height:26px;border-radius:50%;background:#fff;transition:left .2s}
.sao-switch.switch-on{background:rgb(0,203,100)}
.sao-switch.switch-on>.node{left:22px}
.sao-switch:focus-visible{box-shadow:0 0 0 3px #ffffff40}
#sao-chorus{position:absolute;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;z-index:3;cursor:pointer;display:grid;place-items:center}
#sao-chorus>i{width:8px;height:8px;border-radius:50%;background:#fff;box-shadow:0 0 0 2px rgba(0,0,0,.35);transition:transform .15s}
#sao-chorus:hover>i{transform:scale(1.4)}
.sao-dialog-mask{position:fixed;inset:0;z-index:9500;background:#00000080;display:grid;place-items:center}
.sao-dialog{position:relative;width:min(640px,calc(100vw - 48px));max-height:calc(100vh - 64px);overflow:auto;padding:24px;box-sizing:border-box;border-radius:12px;
  background:#292929f2;box-shadow:0 12px 24px #0000001a;-webkit-backdrop-filter:blur(32px);backdrop-filter:blur(32px);color:#ffffffd9;font-size:14px;user-select:none;-webkit-user-select:none}
.sao-dialog-head{display:flex;align-items:center;gap:12px;margin-bottom:18px}
.sao-dialog-title{flex:1;font-size:20px;font-weight:500}
.sao-dialog-msg{color:#ffffffb3;line-height:21px}
.sao-x{flex:none;width:30px;height:30px;border:0;border-radius:8px;background:none;color:#ffffff80;cursor:pointer;display:grid;place-items:center}
.sao-x:hover,.sao-x:focus-visible{background:#ffffff1a;color:#ffffffe6;outline:none}
.sao-dialog-foot{display:flex;gap:16px;margin-top:24px}
.sao-btn2{flex:1;height:42px;border:0;border-radius:8px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;background:#ffffff1a;color:#ffffffd9}
.sao-btn2:hover,.sao-btn2:focus-visible{background:#ffffff26;outline:none}
.sao-btn2.sao-primary{background:#ffffffd9;color:#121212}
.sao-btn2.sao-primary:hover{background:#fff}
.sao-btn2.sao-danger{background:#e65240;color:#fff}
.sao-eq-presets{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px}
.sao-eq-presets .sao-chip{flex:none;padding:0 12px;height:28px}
.sao-eq-bands{display:flex;justify-content:space-between;gap:2px;padding:6px 8px;border-radius:10px;background:#ffffff0a;transition:opacity .2s}
.sao-eq.sao-disabled .sao-eq-bands{opacity:.45}
.sao-band{flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;padding:8px 0}
.sao-band-val{font-size:12px;color:#ffffffb3;font-variant-numeric:tabular-nums;min-height:16px}
.sao-band-track{position:relative;width:28px;height:160px;cursor:ns-resize;outline:none;touch-action:none}
.sao-band-track::before{content:"";position:absolute;left:12px;top:0;bottom:0;width:4px;border-radius:2px;background:#ffffff1f}
.sao-band-zero{position:absolute;left:5px;right:5px;top:50%;height:1px;background:#ffffff40}
.sao-band-fill{position:absolute;left:12px;width:4px;border-radius:2px;background:#3987e5}
.sao-band-thumb{position:absolute;left:7px;width:14px;height:14px;margin-top:-7px;border-radius:50%;background:#fff;box-shadow:0 1px 4px #00000066}
.sao-band-track:focus-visible .sao-band-thumb{box-shadow:0 0 0 3px #3987e580}
.sao-band-freq{font-size:12px;color:#ffffff80}
.sao-opt-row{display:flex;align-items:center;gap:12px;margin-top:18px}
.sao-opt-row .sao-text{flex:1}
#sao-stats{position:fixed;z-index:9000;overflow:auto;padding:28px 32px 32px;box-sizing:border-box;background:#1f1e23;color:#ffffffd9;font-size:14px;
  box-shadow:-8px 0 24px #00000040}
#sao-stats:focus{outline:none}
#sao-stats.sao-loading .sao-st-body{opacity:.55;transition:opacity .2s}
.sao-st-head{display:flex;align-items:center;gap:12px}
.sao-st-title{flex:1;font-size:24px;font-weight:600;color:#fff}
.sao-tabs{display:flex;gap:4px;width:fit-content;margin:16px 0 20px;padding:3px;border-radius:10px;background:#ffffff0d}
.sao-tab{border:0;background:none;color:#ffffff99;font:inherit;font-size:13px;font-weight:500;padding:6px 14px;border-radius:8px;cursor:pointer}
.sao-tab:hover{color:#fff}
.sao-tab.sao-on{background:#ffffff1f;color:#fff}
.sao-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.sao-tile{padding:14px 16px;border-radius:12px;background:#ffffff0a}
.sao-tile-label{font-size:12px;color:#ffffff80}
.sao-tile-value{margin-top:6px;font-size:24px;font-weight:600;color:#fff}
.sao-card{margin-top:16px;padding:16px;border-radius:12px;background:#ffffff0a}
.sao-card-head{display:flex;align-items:center;margin-bottom:14px}
.sao-card-title{flex:1;font-size:14px;font-weight:500}
.sao-link{border:0;background:none;color:#ffffff80;font:inherit;font-size:12px;cursor:pointer;padding:3px 8px;border-radius:6px}
.sao-link:hover,.sao-link:focus-visible{color:#fff;background:#ffffff14;outline:none}
.sao-chart{position:relative;height:150px;margin-top:8px}
.sao-grid{position:absolute;left:44px;right:0;height:1px;background:#ffffff14}
.sao-tick{position:absolute;left:0;width:38px;text-align:right;font-size:11px;line-height:12px;color:#ffffff66;transform:translateY(-50%);font-variant-numeric:tabular-nums}
.sao-cols{position:absolute;left:44px;right:0;top:0;bottom:0;display:flex;align-items:flex-end;gap:2px}
.sao-col{position:relative;flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;outline:none}
.sao-colbar{width:100%;max-width:24px;border-radius:4px 4px 0 0;background:#3987e5}
.sao-col:hover .sao-colbar,.sao-col:focus-visible .sao-colbar{background:#5598e7}
.sao-peak{position:absolute;bottom:calc(var(--h) + 4px);font-size:11px;color:#ffffffb3;white-space:nowrap;pointer-events:none}
.sao-xlabels{display:flex;gap:2px;margin:6px 0 0 44px;font-size:11px;color:#ffffff66}
.sao-xlabels span{flex:1;min-width:0;text-align:center;white-space:nowrap}
.sao-table{width:100%;border-collapse:collapse;font-size:13px}
.sao-table th,.sao-table td{padding:6px 8px;border-bottom:1px solid #ffffff0f;text-align:left;font-weight:400}
.sao-table th{color:#ffffff80}
.sao-table th:last-child,.sao-table td:last-child{text-align:right;font-variant-numeric:tabular-nums}
.sao-two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.sao-rank{display:flex;align-items:center;gap:10px;padding:8px;border-radius:8px;cursor:pointer;outline:none}
.sao-rank:hover,.sao-rank:focus-visible{background:#ffffff0d}
.sao-rank-no{flex:none;width:20px;text-align:center;font-size:13px;color:#ffffff66;font-variant-numeric:tabular-nums}
.sao-rank-cover{flex:none;width:36px;height:36px;border-radius:4px;object-fit:cover;background:#ffffff14}
.sao-rank-cover.sao-artist{border-radius:50%;display:grid;place-items:center;font-size:14px;color:#ffffffb3}
.sao-rank-main{flex:1;min-width:0}
.sao-rank-title,.sao-rank-sub{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sao-rank-sub{font-size:12px;color:#ffffff80}
.sao-meter{height:4px;margin-top:6px;border-radius:2px;background:#ffffff0f}
.sao-meter>i{display:block;height:100%;border-radius:2px;background:#3987e5}
.sao-rank-fig{flex:none;min-width:64px;text-align:right;font-size:12px;color:#ffffff80;font-variant-numeric:tabular-nums}
.sao-rank-fig b{display:block;font-size:13px;font-weight:600;color:#ffffffd9}
.sao-empty{padding:48px 0;text-align:center;color:#ffffff80;line-height:22px}
.sao-st-foot{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:20px;font-size:12px;color:#ffffff66}
.sao-st-foot .sao-grow{flex:1;min-width:200px}
.sao-btn svg{width:20px;height:20px}
.sao-badge{position:absolute;right:-4px;bottom:-4px;min-width:16px;height:15px;padding:0 4px;box-sizing:border-box;border-radius:8px;
  background:#121212;color:#fff;font-size:10px;font-weight:700;line-height:15px;text-align:center;pointer-events:none;font-variant-numeric:tabular-nums;
  box-shadow:0 0 0 1.5px rgba(255,255,255,.85)}
#sao-ab{position:absolute;top:50%;height:6px;margin-top:-3px;z-index:2;pointer-events:none;border-radius:3px;background:#ffffff40;
  box-shadow:inset 2px 0 0 #fff,inset -2px 0 0 #fff}
#sao-ab.sao-ab-open{width:2px!important;height:12px;margin:-6px 0 0 -1px;background:#fff;box-shadow:none}
.sao-ab-row{display:flex;gap:8px;padding:4px 16px 8px}
.sao-ab-row .sao-chip{height:32px;border-radius:8px}
.sao-heat{display:grid;grid-template-columns:34px repeat(24,minmax(0,1fr));gap:2px;align-items:center}
.sao-heat-y{font-size:11px;color:#ffffff80;text-align:left}
.sao-hc{height:18px;border-radius:3px;background:#ffffff0a;outline:none}
.sao-hc:hover,.sao-hc:focus-visible{box-shadow:0 0 0 2px #1f1e23,0 0 0 3px #ffffffb3}
.sao-heat-x{font-size:11px;color:#ffffff66;text-align:left;white-space:nowrap;overflow:visible}
.sao-legend{display:flex;align-items:center;gap:6px;margin-top:12px;font-size:12px;color:#ffffff80}
.sao-legend i{width:14px;height:14px;border-radius:3px}
.sao-legend .sao-grow{flex:1}
.sao-scroll{overflow-x:auto}
.sao-scroll .sao-table td,.sao-scroll .sao-table th{padding:4px 6px;white-space:nowrap}
.sao-report-img{display:block;width:100%;border-radius:12px;margin-top:16px;background:#ffffff0a;aspect-ratio:3/4;object-fit:contain}
.sao-tabs.sao-inline{margin:0}
.sao-st-actions{display:flex;align-items:center;gap:8px}
.sao-ghost{height:30px;padding:0 14px;border:0;border-radius:15px;background:#ffffff14;color:#ffffffd9;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.sao-ghost:hover,.sao-ghost:focus-visible{background:#ffffff26;outline:none}
.sao-field{display:flex;align-items:center;gap:12px;margin-top:18px}
.sao-field>.sao-label{flex:none;width:72px;color:#ffffffb3}
.sao-field .sao-chips{flex:1;padding:0;flex-wrap:wrap}
.sao-field .sao-chip{flex:none;min-width:40px;padding:0 10px}
.sao-time{height:36px;padding:0 12px;border:0;border-radius:8px;background:#ffffff14;color:#fff;font:inherit;font-size:20px;font-weight:600;font-variant-numeric:tabular-nums;color-scheme:dark;outline:none}
.sao-time:focus-visible{box-shadow:0 0 0 2px #3987e5}
.sao-note{margin-top:18px;font-size:12px;line-height:19px;color:#ffffff80}
.sao-eq-dev{margin-top:12px;font-size:12px;color:#ffffff80}
.sao-diag{margin:0;padding:12px 14px;max-height:52vh;overflow:auto;border-radius:8px;background:#00000040;color:#ffffffcc;font:12px/1.7 ui-monospace,Menlo,monospace;white-space:pre-wrap;user-select:text;-webkit-user-select:text}
.sao-loud{margin-top:6px;font-size:12px;color:#ffffff80;font-variant-numeric:tabular-nums}
`;

  const ui = { outBtn: null, timerBtn: null, speedBtn: null, tip: null, tipTimer: 0, toast: null, toastTimer: 0, chorus: null, ab: null, sideItem: null };

  function injectStyle() {
    if (document.getElementById('sao-style')) return;
    const st = document.createElement('style');
    st.id = 'sao-style';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function ownToast(text) {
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
  /** 优先用汽水音乐自己的提示框，拿不到时用自绘的 */
  function toast(message) {
    const r = svc('renderer');
    if (r && typeof r.showToast === 'function') {
      Promise.resolve().then(() => r.showToast({ message })).catch(() => ownToast(message));
    } else ownToast(message);
  }

  const scopeAttrs = el => (el ? [...el.attributes].filter(a => a.name.startsWith('data-v-')).map(a => a.name) : []);
  function applyScope(el, names) { for (const n of names) el.setAttribute(n, ''); return el; }

  /* ── 播放栏按钮 ── */
  function buildBarButton({ id, icon, label, tipText, popover }) {
    const b = document.createElement('div');
    b.className = 'button sao-btn';
    b.id = id;
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-label', label);
    b.innerHTML = svg(icon);
    b.addEventListener('click', e => { e.stopPropagation(); hideTip(); popover.open ? popover.hide() : popover.show(b); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); popover.open ? popover.hide() : popover.show(b, true); }
    });
    b.addEventListener('pointerenter', () => { clearTimeout(ui.tipTimer); ui.tipTimer = setTimeout(() => showTip(b, tipText()), 350); });
    b.addEventListener('pointerleave', hideTip);
    return b;
  }

  function findHost() {
    return document.querySelector('.bottom-player .controls.actions-right')
      || document.querySelector('.bottom-player .actions-right');
  }
  const wantOutputBtn = () => canRoute && settings.showOutputButton;
  const wantTimerBtn = () => settings.showTimerButton;
  const wantSpeedBtn = () => settings.showSpeedButton;
  const inBar = b => !!(b && b.isConnected && b.parentElement && b.parentElement.classList.contains('actions-right'));

  function ensureBarButtons() {
    const ok = (want, b) => (want ? inBar(b) : !(b && b.isConnected));
    if (ok(wantOutputBtn(), ui.outBtn) && ok(wantTimerBtn(), ui.timerBtn) && ok(wantSpeedBtn(), ui.speedBtn)) return;
    const host = findHost();
    if (!host) return;
    const ours = [ui.outBtn, ui.timerBtn, ui.speedBtn];
    const buttons = [...host.children].filter(el => !ours.includes(el) && el.classList.contains('button'));
    // 音量按钮：带 .referer（音量弹层的定位锚点）的那个；找不到就放在最后一个按钮前
    const volume = buttons.find(el => el.querySelector(':scope > .referer')) || buttons[buttons.length - 1] || null;
    const scope = scopeAttrs(volume);
    const make = (key, opts) => {
      if (!ui[key]) {
        if (!ui.outBtn && !ui.timerBtn && !ui.speedBtn) console.info(TAG, '按钮已加入播放栏');
        ui[key] = buildBarButton(opts);
        applyScope(ui[key], scope);
        applyScope(ui[key].firstElementChild, scope);
      }
      return ui[key];
    };
    // 从右往左：音频输出、定时、播放速度，都放在音量按钮左边
    const specs = [
      ['outBtn', wantOutputBtn(), outputMenu, { id: 'sao-button', icon: 'route', label: '音频输出', tipText: outputTipText, popover: outputMenu }],
      ['timerBtn', wantTimerBtn(), timerMenu, { id: 'sao-timer-button', icon: 'timer', label: '定时关闭与闹钟', tipText: timerTipText, popover: timerMenu }],
      ['speedBtn', wantSpeedBtn(), speedMenu, { id: 'sao-speed-button', icon: 'speed', label: '播放速度与循环', tipText: speedTipText, popover: speedMenu }],
    ];
    let anchor = volume;
    for (const [key, want, menu, opts] of specs) {
      if (want) {
        const b = make(key, opts);
        if (b.parentElement !== host || b.nextElementSibling !== anchor) host.insertBefore(b, anchor);
        anchor = b;
      } else if (ui[key]) { menu.hide(); ui[key].remove(); }
    }
    renderButtons();
  }
  function renderButtons() {
    renderOutputButton();
    renderTimerButton();
    renderSpeedButton();
  }

  function renderOutputButton() {
    if (!ui.outBtn) return;
    ui.outBtn.classList.toggle('active', !!pref || !!airplay.active || outputMenu.open);
    ui.outBtn.setAttribute('aria-label', outputTipText());
    ui.outBtn.setAttribute('aria-expanded', String(outputMenu.open));
  }
  function setBadge(b, text) {
    let badge = b.querySelector('.sao-badge');
    if (text) {
      if (!badge) { badge = document.createElement('span'); badge.className = 'sao-badge'; b.appendChild(badge); }
      if (badge.textContent !== text) badge.textContent = text;
    } else if (badge) badge.remove();
  }
  function renderTimerButton() {
    const b = ui.timerBtn;
    if (!b) return;
    const sum = timerSummary();
    b.classList.toggle('active', !!sum || timerMenu.open);
    b.setAttribute('aria-label', timerTipText());
    b.setAttribute('aria-expanded', String(timerMenu.open));
    setBadge(b, sum ? sum.short : '');
  }
  function renderSpeedButton() {
    const b = ui.speedBtn;
    if (!b) return;
    const looping = pt.a != null;
    b.classList.toggle('active', pt.rate !== 1 || looping || speedMenu.open);
    b.setAttribute('aria-label', speedTipText());
    b.setAttribute('aria-expanded', String(speedMenu.open));
    setBadge(b, pt.rate !== 1 ? String(+pt.rate.toFixed(2)) : looping ? (pt.b != null ? 'AB' : 'A') : '');
  }
  function speedTipText() {
    const parts = [`播放速度 ${fmtRate(pt.rate)}`];
    if (pt.a != null) parts.push(pt.b != null ? `循环 ${fmtTime(pt.a)} – ${fmtTime(pt.b)}` : `A 点 ${fmtTime(pt.a)}`);
    return parts.join(' · ');
  }
  function outputTipText() {
    if (airplay.active) return `音频输出：${airplay.active.name}（AirPlay${airplay.active.state === 'streaming' ? '' : '，正在连接'}）`;
    if (!pref) return systemDefault ? `音频输出：跟随系统（${systemDefault.name}）` : '音频输出';
    return `音频输出：${pref.name}${prefAvailable ? '' : '（未连接）'}`;
  }
  function timerTipText() {
    const sum = timerSummary();
    const al = alarmSummary();
    const t = sum ? `定时关闭：${sum.text}${sum.sub ? `（${sum.sub}）` : ''}` : '定时关闭';
    return al ? `${t} · 闹钟 ${al.text}` : t;
  }

  /* ── 提示气泡 ── */
  function showTip(anchor, text) {
    if (popovers.some(p => p.open) || !anchor.isConnected) return;
    if (!ui.tip) {
      ui.tip = document.createElement('div');
      ui.tip.className = 'sao-tip sao-hidden';
      document.body.appendChild(ui.tip);
    }
    ui.tip.textContent = text;
    const r = anchor.getBoundingClientRect();
    const w = ui.tip.offsetWidth;
    ui.tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
    ui.tip.style.top = `${r.top - ui.tip.offsetHeight - 16}px`;
    void ui.tip.offsetWidth;
    ui.tip.classList.remove('sao-hidden');
  }
  function hideTip() {
    clearTimeout(ui.tipTimer);
    if (ui.tip) ui.tip.classList.add('sao-hidden');
  }

  /* ── 弹出菜单 ── */
  const popovers = [];
  function createPopover({ id, label, render, onClick, onButton }) {
    const pop = { open: false, anchor: null, el: null };
    pop.show = (anchor, focusFirst = false) => {
      for (const p of popovers) if (p !== pop) p.hide();
      if (!pop.el) {
        pop.el = document.createElement('div');
        pop.el.className = 'sao-menu sao-hidden';
        pop.el.id = id;
        pop.el.setAttribute('role', 'menu');
        pop.el.setAttribute('aria-label', label);
        pop.el.addEventListener('pointerdown', e => e.stopPropagation());
        pop.el.addEventListener('click', e => {
          e.stopPropagation();
          const btn = e.target.closest('button[data-act]');
          if (btn) { onButton && onButton(btn.dataset.act); return; }
          const row = e.target.closest('[data-key]');
          if (row) onClick(row.dataset.key);
        });
        pop.el.addEventListener('keydown', e => menuKeys(pop, e));
        document.body.appendChild(pop.el);
      }
      pop.anchor = anchor;
      pop.open = true;
      pop.paint();
      void pop.el.offsetWidth;
      pop.el.classList.remove('sao-hidden');
      if (focusFirst) (pop.el.querySelector('.sao-on[data-key]') || pop.el.querySelector('[data-key]'))?.focus();
      renderButtons();
    };
    pop.hide = () => {
      if (!pop.open) return;
      pop.open = false;
      pop.el && pop.el.classList.add('sao-hidden');
      renderButtons();
    };
    pop.paint = () => {
      const focusedKey = pop.el.contains(document.activeElement) ? document.activeElement.dataset?.key : undefined;
      pop.el.innerHTML = render();
      if (focusedKey !== undefined) [...pop.el.querySelectorAll('[data-key]')].find(el => el.dataset.key === focusedKey)?.focus();
      const a = pop.anchor;
      if (!a) return;
      const r = a.getBoundingClientRect();
      const w = pop.el.offsetWidth, h = pop.el.offsetHeight;
      const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 8));
      pop.el.style.left = `${left}px`;
      pop.el.style.top = `${Math.max(8, r.top - h - 12)}px`;
      pop.el.style.transformOrigin = `${Math.round(r.left + r.width / 2 - left)}px bottom`;
    };
    pop.refresh = () => { if (pop.open) pop.paint(); };
    popovers.push(pop);
    return pop;
  }
  function menuKeys(pop, e) {
    e.stopPropagation(); // 别让空格、方向键等触发汽水音乐的快捷键
    const items = [...pop.el.querySelectorAll('[data-key]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); pop.hide(); pop.anchor && pop.anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if ((e.key === 'Enter' || e.key === ' ') && i >= 0 && !e.target.closest('button')) { e.preventDefault(); items[i].click(); }
  }
  document.addEventListener('pointerdown', e => {
    for (const p of popovers) if (p.open && !p.el.contains(e.target) && !(p.anchor && p.anchor.contains(e.target))) p.hide();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const p of popovers) p.hide(); }, true);
  window.addEventListener('blur', () => { for (const p of popovers) p.hide(); });
  window.addEventListener('resize', () => { for (const p of popovers) p.hide(); hideTip(); });

  function itemHTML({ key, icon, name, sub, on, off }) {
    return `<div class="sao-item${on ? ' sao-on' : ''}${off ? ' sao-off' : ''}" role="menuitemradio" tabindex="-1" aria-checked="${!!on}" data-key="${esc(key)}">
      <span class="sao-icon">${svg(icon)}</span>
      <span class="sao-text"><span class="sao-name">${esc(name)}</span>${sub ? `<span class="sao-sub">${esc(sub)}</span>` : ''}</span>
      <svg class="sao-check" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${ICON.check}</svg>
    </div>`;
  }
  function rowHTML({ key, name, sub, on, info, role = 'menuitemradio' }) {
    const attrs = info ? 'class="sao-row sao-info sao-on"' : `class="sao-row${on ? ' sao-on' : ''}" role="${role}" tabindex="-1" aria-checked="${!!on}" data-key="${esc(key)}"`;
    return `<div ${attrs}>
      <span class="sao-text"><span class="sao-name">${esc(name)}</span>${sub ? `<span class="sao-sub">${esc(sub)}</span>` : ''}</span>
      <svg class="sao-check" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${ICON.check}</svg>
    </div>`;
  }
  function toggleHTML(key, name) {
    const v = !!settings[key];
    return `<div class="sao-row" role="menuitemcheckbox" tabindex="-1" aria-checked="${v}" data-key="opt:${key}">
      <svg class="sao-box" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">${v ? ICON.check : ICON.box}</svg>
      <span class="sao-text"><span class="sao-name">${esc(name)}</span></span>
    </div>`;
  }

  /* ── 音频输出菜单 ── */
  const outputMenu = createPopover({
    id: 'sao-output-menu',
    label: '音频输出',
    render() {
      const prefDev = findPrefDevice();
      const ap = airplay.active;
      const rows = [itemHTML({
        key: '', icon: 'system', name: '跟随系统',
        sub: systemDefault ? `当前：${systemDefault.name}` : '使用系统声音设置中的输出设备',
        on: !pref && !ap,
      }), '<div class="sao-sep"></div>'];
      for (const d of devices) {
        const isDefault = systemDefault && d.label === systemDefault.label;
        const sub = [d.transport, isDefault ? '系统默认' : ''].filter(Boolean).join(' · ');
        rows.push(itemHTML({ key: d.id, icon: KIND_ICON[d.kind] || 'speaker', name: d.name, sub, on: !ap && !!pref && prefDev === d }));
      }
      if (pref && !prefDev) rows.push(itemHTML({ key: '__missing__', icon: 'speaker', name: pref.name, sub: '未连接 · 连上后自动切回', on: !ap, off: true }));
      if (airplay.state === 'ready') {
        rows.push('<div class="sao-sep"></div><div class="sao-head">AirPlay</div>');
        for (const d of airplay.devices) {
          const on = !!ap && ap.id === d.id;
          const sub = on ? (ap.state === 'streaming' ? '正在播放 · 约 2 秒延迟' : '正在连接…') : d.model;
          rows.push(itemHTML({ key: `ap:${d.id}`, icon: 'airplay', name: d.name, sub, on }));
        }
        if (airplay.scanning && !airplay.devices.length) rows.push(rowHTML({ name: '正在搜索 AirPlay 设备…', info: true }).replace(' sao-on', ''));
        else if (!airplay.devices.length) rows.push(rowHTML({ key: '__ap_refresh__', name: airplay.error ? `搜索失败：${airplay.error}` : '没有找到 AirPlay 设备', sub: '点一下重新搜索' }));
      } else if (airplay.state === 'unavailable') {
        rows.push('<div class="sao-sep"></div>', rowHTML({ key: '__ap_help__', name: 'AirPlay 设备', sub: '需要先安装 AirPlay 组件（点一下查看说明）' }));
      }
      rows.push('<div class="sao-sep"></div>', rowHTML({ key: '__eq__', name: '均衡器', sub: eqLabel() }));
      return `<div class="sao-head">音频输出</div>${rows.join('')}<div class="sao-foot">只切换汽水音乐的输出，不影响其它 App</div>`;
    },
    onClick(key) {
      if (key === '__missing__') return;
      if (key === '__eq__') { outputMenu.hide(); openEqDialog(); return; }
      if (key === '__ap_refresh__') { airplayList(true); return; }
      if (key === '__ap_help__') {
        outputMenu.hide();
        const u = svc('utils');
        const url = `${REPO_URL}#airplay`;
        if (u && typeof u.openUrl === 'function') u.openUrl(url); else window.open(url);
        return;
      }
      if (key.startsWith('ap:')) {
        const dev = airplay.devices.find(d => `ap:${d.id}` === key);
        if (dev) startAirPlay(dev).then(() => setTimeout(() => outputMenu.hide(), 300));
        return;
      }
      const dev = key ? devices.find(d => d.id === key) : null;
      if (key && !dev) return;
      if (airplay.active) stopAirPlay(true);
      writeJSON(AP_LAST_KEY, null); // 主动选了本机设备：不再自动连回 AirPlay
      airplay.resume = null;
      selectOutput(dev).then(() => setTimeout(() => outputMenu.hide(), 120));
    },
  });
  // 打开时顺便刷新设备列表
  const origOutputShow = outputMenu.show;
  outputMenu.show = (...a) => {
    origOutputShow(...a);
    scheduleRefresh(0);
    airplayEnsure();
    if (airplay.state === 'ready') airplayList(false);
  };

  /* ── 定时关闭菜单 ── */
  let customMinutes = Math.min(600, Math.max(5, Number(settings.timerCustom) || 120));
  const timerMenu = createPopover({
    id: 'sao-timer-menu',
    label: '定时关闭',
    render() {
      const sum = timerSummary();
      const rows = ['<div class="sao-head">定时关闭</div>'];
      if (sum) {
        rows.push(rowHTML({ name: sum.text, sub: sum.sub, info: true }));
        rows.push(rowHTML({ key: 'cancel', name: '关闭定时' }));
        rows.push('<div class="sao-sep"></div>');
      } else rows.push(rowHTML({ key: 'off', name: '不开启', on: true }));
      const chips = [15, 30, 45, 60, 90].map(m => {
        const on = timer.mode === 'time' && timer.minutes === m;
        return `<button type="button" class="sao-chip${on ? ' sao-on' : ''}" data-act="m${m}" aria-pressed="${on}">${m}</button>`;
      }).join('');
      rows.push(`<div class="sao-chips" role="group" aria-label="预设时长">${chips}<span class="sao-unit">分钟</span></div>`);
      rows.push(rowHTML({ key: 'track', name: '播完当前歌曲' }));
      rows.push(`<div class="sao-row sao-custom" role="menuitem" tabindex="-1" data-key="custom">
        <span class="sao-name">自定义</span>
        <button type="button" class="sao-mini" data-act="dec" aria-label="减少 5 分钟">−</button>
        <span class="sao-val">${customMinutes} 分钟</span>
        <button type="button" class="sao-mini" data-act="inc" aria-label="增加 5 分钟">+</button>
        <button type="button" class="sao-go" data-act="go">开始</button>
      </div>`);
      rows.push('<div class="sao-sep"></div>');
      rows.push(toggleHTML('timerFinishSong', '到时间后播完当前歌曲再停'));
      rows.push(toggleHTML('timerFade', '结束前 30 秒渐弱'));
      const al = alarmSummary();
      rows.push('<div class="sao-sep"></div>');
      rows.push(rowHTML({ key: 'alarm', name: '音乐闹钟', sub: al ? `${al.text} · ${al.days}` : '未开启 · 到点自动播放并逐渐变响', role: 'menuitem' }));
      return rows.join('');
    },
    onClick(key) {
      if (key === 'alarm') { timerMenu.hide(); openAlarmDialog(); return; }
      if (key === 'cancel' || key === 'off') { cancelTimer(key === 'off'); timerMenu.hide(); return; }
      if (key === 'track') { startTrackTimer(); timerMenu.hide(); return; }
      if (key === 'custom') { startTimer(customMinutes); timerMenu.hide(); return; }
      if (key.startsWith('opt:')) { const k = key.slice(4); setSetting(k, !settings[k]); timerMenu.refresh(); }
    },
    onButton(act) {
      if (act === 'dec' || act === 'inc') {
        customMinutes = Math.min(600, Math.max(5, customMinutes + (act === 'inc' ? 5 : -5)));
        setSetting('timerCustom', customMinutes);
        timerMenu.refresh();
      } else if (act === 'go') { startTimer(customMinutes); timerMenu.hide(); }
      else if (/^m\d+$/.test(act)) { startTimer(Number(act.slice(1))); timerMenu.hide(); }
    },
  });

  /* ── 播放速度与循环菜单 ── */
  const speedMenu = createPopover({
    id: 'sao-speed-menu',
    label: '播放速度与循环',
    render() {
      const chips = SPEEDS.map(r => {
        const on = Math.abs(pt.rate - r) < 0.001;
        return `<button type="button" class="sao-chip${on ? ' sao-on' : ''}" data-act="r${r}" aria-pressed="${on}" aria-label="${fmtRate(r)}">${+r.toFixed(2)}</button>`;
      }).join('');
      const rows = ['<div class="sao-head">播放速度</div>', `<div class="sao-chips" role="group" aria-label="播放速度">${chips}<span class="sao-unit">倍</span></div>`];
      rows.push(toggleHTML('speedKeepPitch', '变速时保持音调'));
      rows.push('<div class="sao-sep"></div><div class="sao-head">A-B 循环</div>');
      const now = fmtTime(nowSec());
      if (pt.a == null) rows.push(rowHTML({ key: 'setA', name: '设置起点 A', sub: `当前位置 ${now}`, role: 'menuitem' }));
      else if (pt.b == null) {
        rows.push(rowHTML({ name: `A 点 ${fmtTime(pt.a)}`, sub: '再设置终点 B 就开始循环', info: true }).replace(' sao-on', ''));
        rows.push(rowHTML({ key: 'setB', name: '设置终点 B', sub: `当前位置 ${now}`, role: 'menuitem' }));
        rows.push(rowHTML({ key: 'clear', name: '取消', role: 'menuitem' }));
      } else {
        rows.push(rowHTML({ name: `正在循环 ${fmtTime(pt.a)} – ${fmtTime(pt.b)}`, sub: `每遍 ${Math.round(pt.b - pt.a)} 秒，切歌时自动结束`, info: true }).replace(' sao-on', ''));
        rows.push(rowHTML({ key: 'clear', name: '结束循环', role: 'menuitem' }));
      }
      return `${rows.join('')}<div class="sao-foot">${settings.playToolKeys ? '快捷键：L 设置 A / B 点，[ / ] 调慢 / 调快' : '速度只在这次打开汽水音乐期间有效'}</div>`;
    },
    onClick(key) {
      if (key === 'setA' || key === 'setB') { setLoopPoint(); speedMenu.refresh(); return; }
      if (key === 'clear') { clearLoop(); speedMenu.refresh(); return; }
      if (key.startsWith('opt:')) { const k = key.slice(4); setSetting(k, !settings[k]); applyRate(); speedMenu.refresh(); }
    },
    onButton(act) {
      if (/^r[\d.]+$/.test(act)) { setSpeed(Number(act.slice(1)), true); speedMenu.refresh(); }
    },
  });

  function renderAll() {
    renderButtons();
    outputMenu.refresh();
    timerMenu.refresh();
    speedMenu.refresh();
  }

  /* ── 通用：开关、对话框、确认框 ── */
  const SVGNS = 'http://www.w3.org/2000/svg';
  const CLOSE_SVG = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  function makeSwitch(get, set, label, scope) {
    const sw = document.createElement('div');
    const node = document.createElement('div');
    sw.className = scope && scope.length ? 'switch' : 'switch sao-switch';
    node.className = 'node';
    if (scope) { applyScope(sw, scope); applyScope(node, scope); }
    sw.appendChild(node);
    sw.setAttribute('role', 'switch');
    sw.setAttribute('tabindex', '0');
    if (label) sw.setAttribute('aria-label', label);
    const paint = () => {
      const v = !!get();
      sw.classList.toggle('switch-on', v);
      node.classList.toggle('node-on', v);
      sw.setAttribute('aria-checked', String(v));
    };
    const toggle = e => { e.stopPropagation(); set(!get()); paint(); };
    sw.addEventListener('click', toggle);
    sw.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } });
    paint();
    return { el: sw, paint };
  }

  function openDialog({ id, title, width, headerExtra, onClose }) {
    document.getElementById(id)?.remove();
    const mask = document.createElement('div');
    mask.className = 'sao-dialog-mask';
    mask.id = id;
    const dlg = document.createElement('div');
    dlg.className = 'sao-dialog';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-label', title);
    if (width) dlg.style.width = `min(${width}px, calc(100vw - 48px))`;
    const head = document.createElement('div');
    head.className = 'sao-dialog-head';
    const t = document.createElement('div');
    t.className = 'sao-dialog-title';
    t.textContent = title;
    head.appendChild(t);
    if (headerExtra) head.appendChild(headerExtra);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'sao-x';
    x.setAttribute('aria-label', '关闭');
    x.innerHTML = CLOSE_SVG;
    head.appendChild(x);
    const body = document.createElement('div');
    dlg.append(head, body);
    mask.appendChild(dlg);
    document.body.appendChild(mask);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      mask.remove();
      document.removeEventListener('keydown', onEsc, true);
      onClose && onClose();
    };
    const onEsc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onEsc, true);
    mask.addEventListener('keydown', e => e.stopPropagation()); // 别让空格等触发汽水音乐的快捷键
    x.addEventListener('click', close);
    mask.addEventListener('pointerdown', e => { if (e.target === mask) close(); });
    setTimeout(() => x.focus(), 0);
    return { mask, dlg, body, close };
  }

  function confirmDialog({ title, message, ok = '确定', danger = false }) {
    return new Promise(resolve => {
      let result = false;
      const d = openDialog({ id: 'sao-confirm', title, width: 420, onClose: () => resolve(result) });
      d.body.innerHTML = `<div class="sao-dialog-msg"></div><div class="sao-dialog-foot"><button type="button" class="sao-btn2" data-act="no">取消</button><button type="button" class="sao-btn2 ${danger ? 'sao-danger' : 'sao-primary'}" data-act="yes"></button></div>`;
      d.body.querySelector('.sao-dialog-msg').textContent = message;
      d.body.querySelector('[data-act="yes"]').textContent = ok;
      d.body.addEventListener('click', e => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'yes') { result = true; d.close(); } else if (act === 'no') d.close();
      });
    });
  }

  /* ── 均衡器面板 ── */
  const EQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
  function eqLabel(short = false) {
    const p = EQ_PRESETS.find(x => x.id === settings.eqPreset);
    const name = !settings.eqEnabled ? '关闭' : p ? p.name : '自定义';
    if (short) return name;
    return [name, settings.nightMode ? '夜间模式' : '', settings.loudnessNorm ? '音量平衡' : ''].filter(Boolean).join(' · ');
  }
  function loudText() {
    const i = loudInfo();
    if (!settings.loudnessNorm) return i.measured ? `已测过 ${i.measured} 首歌的响度` : '';
    const g = `${i.gainDb > 0 ? '+' : ''}${i.gainDb.toFixed(1)} dB`;
    if (i.stored && loud.known) return `当前歌曲 ${i.stored.l} LUFS → 调整 ${g}`;
    if (!loud.known && i.live && i.live.sec >= 5) return `当前歌曲第一次播放，正在测量（${i.live.lufs.toFixed(1)} LUFS）· 本次调整 ${g}，下次播放起完全对齐`;
    return `当前歌曲还没测过，先按曲库平均处理 · 调整 ${g}`;
  }
  function setQuiet(obj, persist) { Object.assign(settings, obj); if (persist) writeJSON(SETTINGS_KEY, settings); }
  function openEqDialog() {
    const enable = makeSwitch(() => settings.eqEnabled, v => { setSetting('eqEnabled', v); paint(); }, '开启均衡器');
    const d = openDialog({ id: 'sao-eq', title: '均衡器', width: 640, headerExtra: enable.el });
    d.dlg.classList.add('sao-eq');
    d.body.innerHTML = `<div class="sao-eq-presets" role="group" aria-label="预设"></div>
      <div class="sao-eq-bands"></div>
      <div class="sao-opt-row" data-row="night"><div class="sao-text"><span class="sao-name">夜间模式</span><span class="sao-sub">压缩音量起伏：小声更清楚、大声不刺耳，适合夜里或嘈杂的环境</span></div></div>
      <div class="sao-opt-row" data-row="loud"><div class="sao-text"><span class="sao-name">音量平衡</span><span class="sao-sub">自动测量每首歌的响度，切歌时音量保持一致（第一次播放的歌从下次起完全对齐）</span><span class="sao-loud"></span></div></div>
      <div class="sao-opt-row" data-row="dev"><div class="sao-text"><span class="sao-name">每个输出设备分别设置</span><span class="sao-sub">耳机、音箱、AirPlay 设备各自记住自己的均衡器，切换设备时自动换过去</span><span class="sao-eq-dev"></span></div></div>
      <div class="sao-dialog-foot"><button type="button" class="sao-btn2" data-act="flat">恢复平直</button><button type="button" class="sao-btn2 sao-primary" data-act="done">完成</button></div>`;
    const row = k => d.body.querySelector(`[data-row="${k}"]`);
    row('night').appendChild(makeSwitch(() => settings.nightMode, v => setSetting('nightMode', v), '夜间模式').el);
    row('loud').appendChild(makeSwitch(() => settings.loudnessNorm, v => { setSetting('loudnessNorm', v); paint(); }, '音量平衡').el);
    row('dev').appendChild(makeSwitch(() => settings.eqPerDevice, v => { setSetting('eqPerDevice', v); paint(); }, '每个输出设备分别设置').el);
    const loudTimer = setInterval(() => { if (!d.mask.isConnected) { clearInterval(loudTimer); return; } d.body.querySelector('.sao-loud').textContent = loudText(); }, 1000);
    const presetsEl = d.body.querySelector('.sao-eq-presets');
    const bandsEl = d.body.querySelector('.sao-eq-bands');
    const shownGains = () => (settings.eqPreset === 'custom'
      ? EQ_FREQS.map((_, i) => clampDb(Number((settings.eqCustom || [])[i]) || 0))
      : (EQ_PRESETS.find(p => p.id === settings.eqPreset) || EQ_PRESETS[0]).g.slice());
    const bands = EQ_FREQS.map((f, i) => {
      const b = document.createElement('div');
      b.className = 'sao-band';
      b.innerHTML = `<span class="sao-band-val"></span><div class="sao-band-track" tabindex="0" role="slider" aria-valuemin="-12" aria-valuemax="12" aria-label="${EQ_LABELS[i]} Hz"><i class="sao-band-zero"></i><i class="sao-band-fill"></i><i class="sao-band-thumb"></i></div><span class="sao-band-freq">${EQ_LABELS[i]}</span>`;
      bandsEl.appendChild(b);
      const track = b.querySelector('.sao-band-track');
      const setBand = (v, persist) => {
        const g = shownGains();
        g[i] = clampDb(v);
        setQuiet({ eqCustom: g, eqPreset: 'custom', eqEnabled: true }, persist);
        applyAudioSettings();
        paint();
        if (persist) emit('settings', 'eqCustom');
      };
      const fromY = y => { const r = track.getBoundingClientRect(); return 12 - ((y - r.top) / r.height) * 24; };
      track.addEventListener('pointerdown', e => { e.preventDefault(); track.focus(); track.setPointerCapture(e.pointerId); setBand(fromY(e.clientY), false); });
      track.addEventListener('pointermove', e => { if (track.hasPointerCapture(e.pointerId)) setBand(fromY(e.clientY), false); });
      track.addEventListener('pointerup', e => { if (track.hasPointerCapture(e.pointerId)) { track.releasePointerCapture(e.pointerId); setBand(fromY(e.clientY), true); } });
      track.addEventListener('keydown', e => {
        const step = { ArrowUp: 0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowLeft: -0.5, PageUp: 3, PageDown: -3 }[e.key];
        if (step === undefined) return;
        e.preventDefault();
        setBand(shownGains()[i] + step, true);
      });
      return b;
    });
    function paint() {
      d.dlg.classList.toggle('sao-disabled', !settings.eqEnabled);
      enable.paint();
      d.body.querySelector('.sao-loud').textContent = loudText();
      const cur = currentOutput();
      d.body.querySelector('.sao-eq-dev').textContent = settings.eqPerDevice && cur ? `现在调的是「${cur.name}」的均衡器` : '';
      const chips = [...EQ_PRESETS, ...(settings.eqPreset === 'custom' ? [{ id: 'custom', name: '自定义' }] : [])];
      presetsEl.innerHTML = chips.map(p => {
        const on = settings.eqEnabled && settings.eqPreset === p.id;
        return `<button type="button" class="sao-chip${on ? ' sao-on' : ''}" data-preset="${p.id}" aria-pressed="${on}">${esc(p.name)}</button>`;
      }).join('');
      const g = shownGains();
      bands.forEach((b, i) => {
        const v = g[i];
        const y = (1 - (v + 12) / 24) * 100;
        b.querySelector('.sao-band-val').textContent = `${v > 0 ? '+' : ''}${v}`;
        const fill = b.querySelector('.sao-band-fill');
        fill.style.top = `${Math.min(y, 50)}%`;
        fill.style.height = `${Math.abs(50 - y)}%`;
        b.querySelector('.sao-band-thumb').style.top = `${y}%`;
        const tr = b.querySelector('.sao-band-track');
        tr.setAttribute('aria-valuenow', String(v));
        tr.setAttribute('aria-valuetext', `${v} 分贝`);
      });
    }
    d.body.addEventListener('click', e => {
      const preset = e.target.closest('[data-preset]')?.dataset.preset;
      if (preset) { setQuiet({ eqPreset: preset, eqEnabled: true }, true); emit('settings', 'eqPreset'); paint(); return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'flat') { setQuiet({ eqPreset: 'flat' }, true); emit('settings', 'eqPreset'); paint(); }
      else if (act === 'done') d.close();
    });
    paint();
  }

  /* ── 听歌统计面板 ── */
  const STATS_RANGES = [['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['year', '今年'], ['all', '全部']];
  let statsRange = '7d';
  let statsTable = false;
  let statsData = null;
  function fmtDuration(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return `${min} 分钟`;
    const h = Math.floor(min / 60), m = min % 60;
    return h >= 100 || !m ? `${h} 小时` : `${h} 小时 ${m} 分`;
  }
  const niceCeil = x => { const p = Math.pow(10, Math.floor(Math.log10(x))); const f = x / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
  function columnChart(series, unit, every) {
    const div = unit === 'h' ? 3600000 : 60000;
    const fmt = v => (unit === 'h' ? `${Math.round(v * 10) / 10} 小时` : `${Math.round(v)} 分钟`);
    const vals = series.map(x => x.value / div);
    const max = Math.max(0, ...vals);
    const top = niceCeil(max > 0 ? max : 1);
    const peak = vals.indexOf(max);
    const grid = [0, 0.5, 1].map(k => `<div class="sao-grid" style="bottom:${k * 100}%"></div><span class="sao-tick" style="bottom:${k * 100}%;transform:translateY(50%)">${Math.round(top * k * 10) / 10}</span>`).join('');
    const cols = series.map((x, i) => {
      const h = vals[i] / top * 100;
      return `<div class="sao-col" tabindex="0" data-tip="${esc(`${fmt(vals[i])} · ${x.label}`)}" aria-label="${esc(`${x.label}：${fmt(vals[i])}`)}">${h > 0 ? `<div class="sao-colbar" style="height:${h.toFixed(2)}%"></div>` : ''}${i === peak && max > 0 ? `<span class="sao-peak" style="--h:${h.toFixed(2)}%">${esc(fmt(vals[i]))}</span>` : ''}</div>`;
    }).join('');
    const xl = series.map((x, i) => `<span>${i % every === 0 || i === series.length - 1 ? esc(x.short) : ''}</span>`).join('');
    return `<div class="sao-chart" role="img" aria-label="柱状图">${grid}<div class="sao-cols">${cols}</div></div><div class="sao-xlabels" aria-hidden="true">${xl}</div>`;
  }
  function tableView(series, unit, head) {
    const div = unit === 'h' ? 3600000 : 60000;
    const rows = series.map(x => `<tr><td>${esc(x.label)}</td><td>${unit === 'h' ? Math.round(x.value / div * 10) / 10 : Math.round(x.value / div)}</td></tr>`).join('');
    return `<table class="sao-table"><thead><tr><th>${esc(head)}</th><th>${unit === 'h' ? '小时' : '分钟'}</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  // 热力图用单一色相的顺序色阶（深 → 浅 = 少 → 多，最少的一档贴近背景色）
  const HEAT_STEPS = ['#184f95', '#256abf', '#3987e5', '#6da7ec', '#b7d3f6']; // 已用配色校验器检查：单色相、明度单调、相邻差距足够、最暗一档对背景 ≥ 2:1
  const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const fmtMin = v => `${Math.round(v / 60000)} 分钟`;
  function heatBin(v, max) { return v > 0 && max > 0 ? Math.min(HEAT_STEPS.length - 1, Math.floor((v / max) * HEAT_STEPS.length - 1e-9)) : -1; }
  function heatmapHTML(heat) {
    const max = Math.max(0, ...heat.map(r => Math.max(...r)));
    let cells = '';
    heat.forEach((row, w) => {
      cells += `<span class="sao-heat-y">${WEEK_LABELS[w]}</span>`;
      row.forEach((v, h) => {
        const b = heatBin(v, max);
        const label = `${WEEK_LABELS[w]} ${h} 点 · ${v > 0 ? fmtMin(v) : '没有收听'}`;
        cells += `<i class="sao-hc" tabindex="0" data-tip="${esc(label)}" aria-label="${esc(label)}"${b >= 0 ? ` style="background:${HEAT_STEPS[b]}"` : ''}></i>`;
      });
    });
    const xl = '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span class="sao-heat-x">${h % 3 === 0 ? h : ''}</span>`).join('');
    const legend = `<div class="sao-legend"><span>少</span>${HEAT_STEPS.map(c => `<i style="background:${c}"></i>`).join('')}<span>多</span><span class="sao-grow"></span><span>${max > 0 ? `颜色最亮的格子约 ${fmtMin(max)}` : ''}</span></div>`;
    return `<div class="sao-heat" role="img" aria-label="每周各时段的收听时长，可切换为表格查看">${cells}${xl}</div>${legend}`;
  }
  function heatTable(heat) {
    const head = `<tr><th>星期</th>${Array.from({ length: 24 }, (_, h) => `<th>${h} 点</th>`).join('')}</tr>`;
    const rows = heat.map((r, w) => `<tr><td>${WEEK_LABELS[w]}</td>${r.map(v => `<td>${Math.round(v / 60000)}</td>`).join('')}</tr>`).join('');
    return `<div class="sao-scroll"><table class="sao-table"><thead>${head}</thead><tbody>${rows}</tbody></table></div><div class="sao-legend"><span>单位：分钟</span></div>`;
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function renderStats(panel) {
    const data = statsData;
    const tabs = STATS_RANGES.map(([k, n]) => `<button type="button" role="tab" class="sao-tab${k === statsRange ? ' sao-on' : ''}" aria-selected="${k === statsRange}" data-range="${k}">${n}</button>`).join('');
    let body;
    if (!data) body = '<div class="sao-empty">正在读取…</div>';
    else if (!data.ms && !data.plays) {
      body = `<div class="sao-empty">${data.since ? '这段时间还没有听歌记录。' : '还没有听歌记录。'}<br>播放音乐后，这里会显示你的收听时长、最常听的歌曲和歌手。</div>`;
    } else {
      const unit = data.range === 'year' || data.range === 'all' ? 'h' : 'm';
      const chartTitle = data.range === 'today' ? '今天各时段收听（分钟）' : unit === 'h' ? '每月收听（小时）' : '每天收听（分钟）';
      const every = data.series.length > 24 ? 5 : data.series.length > 12 ? 3 : 1;
      const head = data.range === 'today' ? '时段' : unit === 'h' ? '月份' : '日期';
      const main = statsTable ? tableView(data.series, unit, head) : columnChart(data.series, unit, data.range === 'today' ? 3 : every);
      const hoursCard = data.range === 'today' ? '' : `<div class="sao-card"><div class="sao-card-head"><div class="sao-card-title">每周的听歌时段</div></div>${statsTable ? heatTable(data.heat) : heatmapHTML(data.heat)}</div>`;
      const maxSong = Math.max(1, ...data.topSongs.map(x => x.plays || 0));
      const maxArtist = Math.max(1, ...data.topArtists.map(x => x.plays || 0));
      const songs = data.topSongs.map((x, i) => `<div class="sao-rank" role="button" tabindex="0" data-q="${esc(`${x.name} ${x.artists[0] || ''}`.trim())}" title="在汽水音乐里搜索">
          <span class="sao-rank-no">${i + 1}</span>${x.cover ? `<img class="sao-rank-cover" src="${esc(x.cover)}" alt="" loading="lazy">` : '<span class="sao-rank-cover"></span>'}
          <div class="sao-rank-main"><div class="sao-rank-title">${esc(x.name)}</div><div class="sao-rank-sub">${esc(x.artists.join(' / ') || '未知歌手')}</div><div class="sao-meter"><i style="width:${(x.plays / maxSong * 100).toFixed(1)}%"></i></div></div>
          <div class="sao-rank-fig"><b>${x.plays} 次</b>${esc(fmtDuration(x.ms))}</div></div>`).join('') || '<div class="sao-empty">暂无</div>';
      const artists = data.topArtists.map((x, i) => `<div class="sao-rank" role="button" tabindex="0" data-q="${esc(x.name)}" title="在汽水音乐里搜索">
          <span class="sao-rank-no">${i + 1}</span><span class="sao-rank-cover sao-artist" aria-hidden="true">${esc(x.name.slice(0, 1))}</span>
          <div class="sao-rank-main"><div class="sao-rank-title">${esc(x.name)}</div><div class="sao-rank-sub">${x.songs} 首歌</div><div class="sao-meter"><i style="width:${(x.plays / maxArtist * 100).toFixed(1)}%"></i></div></div>
          <div class="sao-rank-fig"><b>${x.plays} 次</b>${esc(fmtDuration(x.ms))}</div></div>`).join('') || '<div class="sao-empty">暂无</div>';
      body = `<div class="sao-tiles">
          <div class="sao-tile"><div class="sao-tile-label">收听时长</div><div class="sao-tile-value">${esc(fmtDuration(data.ms))}</div></div>
          <div class="sao-tile"><div class="sao-tile-label">播放次数</div><div class="sao-tile-value">${data.plays} 次</div></div>
          <div class="sao-tile"><div class="sao-tile-label">听过的歌</div><div class="sao-tile-value">${data.songCount} 首</div></div>
          <div class="sao-tile"><div class="sao-tile-label">歌手</div><div class="sao-tile-value">${data.artistCount} 位</div></div>
        </div>
        <div class="sao-card"><div class="sao-card-head"><div class="sao-card-title">${chartTitle}</div><button type="button" class="sao-link" data-act="table">${statsTable ? '图表' : '表格'}</button></div>${main}</div>
        ${hoursCard}
        <div class="sao-two">
          <div class="sao-card"><div class="sao-card-head"><div class="sao-card-title">最常听的歌曲</div></div>${songs}</div>
          <div class="sao-card"><div class="sao-card-head"><div class="sao-card-title">最常听的歌手</div></div>${artists}</div>
        </div>`;
    }
    const since = data && data.since ? `从 ${data.since} 开始记录 · ` : '';
    const size = data ? `约 ${Math.max(1, Math.round(data.bytes / 1024))} KB` : '';
    panel.innerHTML = `<div class="sao-st-head"><div class="sao-st-title">听歌统计</div><div class="sao-st-actions"><button type="button" class="sao-ghost" data-act="report">听歌报告</button><button type="button" class="sao-x" data-act="close" aria-label="关闭">${CLOSE_SVG}</button></div></div>
      <div class="sao-tabs" role="tablist" aria-label="时间范围">${tabs}</div>
      <div class="sao-st-body">${body}</div>
      <div class="sao-st-foot"><span class="sao-grow">数据只保存在这台电脑上，不会上传；汽水音乐「清除缓存」和热更新都不会影响它。${since}${size}</span>
        <button type="button" class="sao-link" data-act="export">导出</button><button type="button" class="sao-link" data-act="import">导入</button><button type="button" class="sao-link" data-act="clear">清除统计</button></div>`;
  }
  function placeStats(panel) {
    const side = document.querySelector('.sidebar');
    const bar = document.querySelector('.bottom-player');
    const left = side ? Math.max(0, Math.round(side.getBoundingClientRect().right)) : 0;
    const bottom = bar ? Math.max(0, Math.round(innerHeight - bar.getBoundingClientRect().top)) : 0;
    Object.assign(panel.style, { left: `${left}px`, top: '0px', right: '0px', bottom: `${bottom}px` });
  }
  async function refreshStats(panel) {
    panel.classList.add('sao-loading');
    try { statsData = await loadStats(statsRange); } catch (e) { warn('读取听歌统计失败', e); }
    panel.classList.remove('sao-loading');
    if (panel.isConnected) renderStats(panel);
  }
  function closeStats() {
    const panel = document.getElementById('sao-stats');
    if (panel) { panel.remove(); hideTip(); }
  }
  function openStats() {
    for (const p of popovers) p.hide();
    let panel = document.getElementById('sao-stats');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'sao-stats';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', '听歌统计');
      panel.tabIndex = -1;
      panel.addEventListener('keydown', e => { if (e.key === 'Escape') closeStats(); e.stopPropagation(); });
      panel.addEventListener('pointerdown', e => e.stopPropagation());
      panel.addEventListener('click', onStatsClick);
      panel.addEventListener('keyup', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.sao-rank')) e.target.click(); });
      const tipFor = e => {
        const col = e.target.closest && e.target.closest('.sao-col, .sao-hc');
        if (col) showTip(col.classList.contains('sao-hc') ? col : (col.querySelector('.sao-colbar') || col), col.dataset.tip);
      };
      panel.addEventListener('pointerover', tipFor);
      panel.addEventListener('focusin', tipFor);
      panel.addEventListener('pointerout', e => { if (e.target.closest && e.target.closest('.sao-col, .sao-hc')) hideTip(); });
      panel.addEventListener('focusout', hideTip);
      document.body.appendChild(panel);
      statsData = null;
      renderStats(panel);
    }
    placeStats(panel);
    panel.focus();
    refreshStats(panel);
  }
  async function onStatsClick(e) {
    const panel = e.currentTarget;
    const range = e.target.closest('[data-range]')?.dataset.range;
    if (range) { statsRange = range; renderStats(panel); refreshStats(panel); return; }
    const row = e.target.closest('.sao-rank');
    if (row && row.dataset.q) {
      closeStats();
      location.hash = `#/search/all?query=${encodeURIComponent(row.dataset.q)}`;
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeStats();
    else if (act === 'report') openReport();
    else if (act === 'table') { statsTable = !statsTable; renderStats(panel); }
    else if (act === 'export') {
      const data = await exportStats();
      downloadBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `汽水增强-听歌统计-${dayKey(new Date())}.json`);
      toast('已导出听歌统计');
    } else if (act === 'import') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          const data = JSON.parse(await file.text());
          if (!(await confirmDialog({ title: '导入听歌统计', message: '导入会用文件里的数据覆盖当前的统计，确定继续吗？', ok: '导入' }))) return;
          await importStats(data);
          toast('已导入听歌统计');
          refreshStats(panel);
        } catch (err) { toast(`导入失败：${err.message || err}`); }
      });
      input.click();
    } else if (act === 'clear') {
      if (!(await confirmDialog({ title: '清除听歌统计', message: '清除后无法恢复（可以先「导出」备份）。确定清除全部听歌统计吗？', ok: '清除', danger: true }))) return;
      await clearStats();
      toast('已清除听歌统计');
      refreshStats(panel);
    }
  }
  window.addEventListener('resize', () => { const p = document.getElementById('sao-stats'); if (p) placeStats(p); });
  // 汽水音乐切换页面时关闭统计面板
  window.addEventListener('hashchange', () => closeStats());

  /* ── 听歌报告：把一段时间的统计画成一张图 ── */
  const REPORT_PERIODS = [['month', '本月'], ['lastMonth', '上个月'], ['year', '今年'], ['lastYear', '去年']];
  function periodLabel(p, now = new Date()) {
    const y = now.getFullYear(), m = now.getMonth();
    if (p === 'month') return `${y} 年 ${m + 1} 月`;
    if (p === 'lastMonth') { const d = new Date(y, m - 1, 1); return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`; }
    if (p === 'year') return `${y} 年`;
    return `${y - 1} 年`;
  }
  function hourName(h) {
    const part = h < 6 ? '凌晨' : h < 9 ? '早上' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : '晚上';
    return `${part} ${h > 12 ? h - 12 : h} 点`;
  }
  function fmtLong(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return `${min} 分钟`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
  }
  const REPORT_FONT = '"PingFang SC", "MiSans", -apple-system, "Helvetica Neue", sans-serif';
  function fitText(c, text, max) {
    if (c.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && c.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    return `${t}…`;
  }
  function drawReport(data, label) {
    const W = 1080, H = 1440, P = 84;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const bg = c.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#24283a');
    bg.addColorStop(1, '#16151a');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    const glow = c.createRadialGradient(W - 120, 140, 0, W - 120, 140, 620);
    glow.addColorStop(0, 'rgba(57,135,229,0.38)');
    glow.addColorStop(1, 'rgba(57,135,229,0)');
    c.fillStyle = glow;
    c.fillRect(0, 0, W, H);
    const font = (size, weight = 400) => { c.font = `${weight} ${size}px ${REPORT_FONT}`; };
    const text = (t, x, y, size, color, weight, align = 'left') => { font(size, weight); c.fillStyle = color; c.textAlign = align; c.fillText(t, x, y); };
    const rrect = (x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
    const fmtN = n => Number(n).toLocaleString('zh-CN');

    text('汽水音乐 · 我的听歌报告', P, 128, 30, 'rgba(255,255,255,0.62)', 500);
    text(label, P, 206, 60, '#ffffff', 700);
    text('一共听了', P, 316, 30, 'rgba(255,255,255,0.62)', 500);
    text(fmtLong(data.ms), P, 416, 92, '#ffffff', 700);
    text(`播放 ${fmtN(data.plays)} 次 · ${fmtN(data.songCount)} 首歌 · ${fmtN(data.artistCount)} 位歌手`, P, 480, 32, 'rgba(255,255,255,0.82)', 500);

    const tiles = [
      ['听歌天数', `${data.daysListened} 天`],
      ['最长连续', `${data.streak} 天`],
      ['最常听歌', data.peakHour == null ? '—' : hourName(data.peakHour)],
    ];
    const tw = (W - P * 2 - 32) / 3;
    tiles.forEach(([k, v], i) => {
      const x = P + i * (tw + 16), y = 540;
      rrect(x, y, tw, 150, 22);
      c.fillStyle = 'rgba(255,255,255,0.07)';
      c.fill();
      text(k, x + 28, y + 52, 26, 'rgba(255,255,255,0.6)', 500);
      font(44, 700);
      text(fitText(c, v, tw - 56), x + 28, y + 116, 44, '#ffffff', 700);
    });

    text('最常听的歌曲', P, 786, 30, 'rgba(255,255,255,0.62)', 500);
    const songs = data.topSongs.slice(0, 5);
    if (!songs.length) text('暂无', P, 850, 34, 'rgba(255,255,255,0.5)', 500);
    songs.forEach((s, i) => {
      const y = 852 + i * 70;
      text(String(i + 1), P, y, 36, '#5598e7', 700);
      font(36, 600);
      const fig = `${s.plays} 次`;
      const figW = (font(28, 500), c.measureText(fig).width);
      font(36, 600);
      const title = fitText(c, s.name, W - P * 2 - 70 - figW - 220);
      text(title, P + 60, y, 36, '#ffffff', 600);
      const tW = (font(36, 600), c.measureText(title).width);
      font(26, 400);
      const artist = fitText(c, (s.artists || []).join(' / '), W - P * 2 - 90 - tW - figW - 40);
      if (artist && artist !== '…') text(artist, P + 60 + tW + 20, y, 26, 'rgba(255,255,255,0.55)', 400);
      text(fig, W - P, y, 28, 'rgba(255,255,255,0.75)', 500, 'right');
    });

    text('最常听的歌手', P, 1240, 30, 'rgba(255,255,255,0.62)', 500);
    const artists = data.topArtists.filter(a => a.name !== '未知歌手').slice(0, 3).map(a => a.name);
    font(38, 600);
    text(fitText(c, artists.length ? artists.join(' · ') : '暂无', W - P * 2), P, 1300, 38, '#ffffff', 600);

    if (data.topDay && data.topDay.ms > 0) {
      const d = dateOf(data.topDay.day);
      text(`听歌最多的一天：${d.getMonth() + 1} 月 ${d.getDate()} 日，${fmtLong(data.topDay.ms)}`, P, 1360, 26, 'rgba(255,255,255,0.7)', 500);
    }
    text('汽水增强 · 数据只保存在本机', P, 1404, 22, 'rgba(255,255,255,0.4)', 400);
    text(`生成于 ${dayKey(new Date())}`, W - P, 1404, 22, 'rgba(255,255,255,0.4)', 400, 'right');
    return cv;
  }
  function openReport(period = 'month') {
    const d = openDialog({ id: 'sao-report', title: '听歌报告', width: 520 });
    let cur = period, canvas = null, seq = 0;
    d.body.innerHTML = `<div class="sao-tabs sao-inline" role="tablist" aria-label="时间范围"></div><div class="sao-report-body"></div>
      <div class="sao-dialog-foot"><button type="button" class="sao-btn2" data-act="copy">复制图片</button><button type="button" class="sao-btn2 sao-primary" data-act="save">保存图片</button></div>`;
    const tabs = d.body.querySelector('.sao-tabs'), body = d.body.querySelector('.sao-report-body');
    const btns = [...d.body.querySelectorAll('.sao-dialog-foot button')];
    const render = async () => {
      const my = ++seq;
      tabs.innerHTML = REPORT_PERIODS.map(([k, n]) => `<button type="button" role="tab" class="sao-tab${k === cur ? ' sao-on' : ''}" aria-selected="${k === cur}" data-period="${k}">${n}</button>`).join('');
      body.innerHTML = '<div class="sao-empty">正在生成…</div>';
      let data = null;
      try { data = await loadStats(cur); } catch (e) { warn('生成听歌报告失败', e); }
      if (my !== seq || !d.mask.isConnected) return;
      canvas = data && data.ms > 0 ? drawReport(data, periodLabel(cur)) : null;
      btns.forEach(b => { b.disabled = !canvas; b.style.opacity = canvas ? '' : '.4'; });
      if (!canvas) { body.innerHTML = `<div class="sao-empty">${periodLabel(cur)}还没有听歌记录。</div>`; return; }
      const img = document.createElement('img');
      img.className = 'sao-report-img';
      img.alt = `${periodLabel(cur)}的听歌报告`;
      img.src = canvas.toDataURL('image/png');
      body.replaceChildren(img);
    };
    const blob = () => new Promise(res => canvas.toBlob(res, 'image/png'));
    d.body.addEventListener('click', async e => {
      const p = e.target.closest('[data-period]')?.dataset.period;
      if (p) { cur = p; render(); return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!canvas) return;
      if (act === 'save') {
        downloadBlob(await blob(), `汽水增强-听歌报告-${periodLabel(cur).replace(/\s/g, '')}.png`);
        toast('已保存听歌报告');
      } else if (act === 'copy') {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': await blob() })]);
          toast('已复制听歌报告图片');
        } catch { toast('复制失败，可以改用「保存图片」'); }
      }
    });
    render();
    return d;
  }

  /* ── 音乐闹钟设置 ── */
  function openAlarmDialog() {
    const sw = makeSwitch(() => settings.alarmOn, v => { setAlarm({ alarmOn: v }); paint(); }, '开启音乐闹钟');
    const d = openDialog({ id: 'sao-alarm', title: '音乐闹钟', width: 500, headerExtra: sw.el });
    const chip = (attr, v, n) => `<button type="button" class="sao-chip" ${attr}="${v}" aria-pressed="false">${n}</button>`;
    d.body.innerHTML = `
      <div class="sao-field"><span class="sao-label">时间</span><input type="time" class="sao-time" step="60" aria-label="闹钟时间"></div>
      <div class="sao-field"><span class="sao-label">重复</span><div class="sao-chips" role="group" aria-label="星期">${[1, 2, 3, 4, 5, 6, 0].map(n => chip('data-day', n, WEEKDAY[n])).join('')}</div></div>
      <div class="sao-field"><span class="sao-label"></span><div class="sao-chips" role="group" aria-label="快速选择">${[['all', '每天'], ['work', '工作日'], ['weekend', '周末'], ['once', '只响一次']].map(([k, n]) => chip('data-quick', k, n)).join('')}</div></div>
      <div class="sao-field"><span class="sao-label">渐强</span><div class="sao-chips" role="group" aria-label="渐强时长">${[[30, '30 秒'], [60, '1 分钟'], [180, '3 分钟'], [300, '5 分钟']].map(([v, n]) => chip('data-fade', v, n)).join('')}</div></div>
      <div class="sao-note"></div>
      <div class="sao-dialog-foot"><button type="button" class="sao-btn2 sao-primary" data-act="done">完成</button></div>`;
    const time = d.body.querySelector('.sao-time');
    time.value = settings.alarmTime;
    time.setAttribute('value', settings.alarmTime);
    time.addEventListener('change', () => { if (/^\d{2}:\d{2}$/.test(time.value)) { time.setAttribute('value', time.value); setAlarm({ alarmTime: time.value, alarmOn: true }); paint(); } });
    const QUICK = { all: [0, 1, 2, 3, 4, 5, 6], work: [1, 2, 3, 4, 5], weekend: [0, 6], once: [] };
    function paint() {
      sw.paint();
      const days = settings.alarmDays || [];
      d.body.querySelectorAll('[data-day]').forEach(b => { const on = days.includes(Number(b.dataset.day)); b.classList.toggle('sao-on', on); b.setAttribute('aria-pressed', String(on)); });
      d.body.querySelectorAll('[data-quick]').forEach(b => { const on = [...QUICK[b.dataset.quick]].sort().join() === [...days].sort().join(); b.classList.toggle('sao-on', on); b.setAttribute('aria-pressed', String(on)); });
      d.body.querySelectorAll('[data-fade]').forEach(b => { const on = Number(b.dataset.fade) === Number(settings.alarmFade); b.classList.toggle('sao-on', on); b.setAttribute('aria-pressed', String(on)); });
      const al = alarmSummary();
      const fade = Number(settings.alarmFade) >= 60 ? `${Math.round(settings.alarmFade / 60)} 分钟` : `${settings.alarmFade} 秒`;
      d.body.querySelector('.sao-note').textContent = al
        ? `下次响铃：${al.text}（${al.days}）。到点会从当前播放列表继续播放，在 ${fade}内从静音逐渐变响。需要汽水音乐开着、电脑没有进入睡眠。`
        : '闹钟未开启。开启后，到点会从当前播放列表继续播放并逐渐变响（需要汽水音乐开着、电脑没有进入睡眠）。';
    }
    d.body.addEventListener('click', e => {
      const day = e.target.closest('[data-day]')?.dataset.day;
      if (day != null) {
        const n = Number(day), cur = new Set(settings.alarmDays || []);
        if (cur.has(n)) cur.delete(n); else cur.add(n);
        setAlarm({ alarmDays: [...cur].sort((a, b) => a - b), alarmOn: true });
        paint();
        return;
      }
      const q = e.target.closest('[data-quick]')?.dataset.quick;
      if (q) { setAlarm({ alarmDays: QUICK[q].slice(), alarmOn: true }); paint(); return; }
      const f = e.target.closest('[data-fade]')?.dataset.fade;
      if (f) { setAlarm({ alarmFade: Number(f) }); paint(); return; }
      if (e.target.closest('[data-act="done"]')) d.close();
    });
    paint();
    return d;
  }

  /* ── 诊断信息 ── */
  function diagnosticsText() {
    const ua = navigator.userAgent;
    const appV = (/SodaMusic\/([\d.]+)/.exec(ua) || [])[1] || '未知';
    const elV = ((/Electron\/([\w.]+)/.exec(ua) || [])[1] || '未知').replace(/-.*$/, '');
    const tick = b => (b ? '✓' : '✗');
    const eng = engineOf();
    const ctxs = [...contexts];
    const li = loudInfo();
    const al = alarmSummary();
    const ts = timerSummary();
    const lines = [
      `汽水增强 v${VERSION}`,
      `汽水音乐 ${appV} · Electron ${elV} · ${navigator.language}`,
      '',
      `播放服务：${servicesReady ? '已接入' : '未接入'}（player ${tick(svc('player'))} · renderer ${tick(svc('renderer'))} · utils ${tick(svc('utils'))}）`,
      `播放引擎：${eng ? `淡入淡出 ${tick(typeof eng.suspend === 'function')} · 换歌信号 ${tick(typeof eng.setMedia === 'function')} · 换播放元素 ${tick(typeof eng.initPlayer === 'function')}` : '未接入'}`,
      `音频：${ctxs.length ? ctxs.map(c => `${c.state} · ${c.sampleRate} Hz`).join('；') : '还没有 AudioContext'} · 音量节点 ${tick(appGains.size)} · 响度计 ${tick(ctxs.some(c => graphs.get(c) && graphs.get(c).meter))}`,
      `输出：切换${canRoute ? '可用' : '不可用'} · 当前 ${airplay.active ? `${airplay.active.name}（AirPlay）` : pref ? pref.name : `跟随系统${systemDefault ? `（${systemDefault.name}）` : ''}`} · 本机设备 ${devices.length} 个`,
      `界面：播放栏按钮 ${[ui.speedBtn, ui.timerBtn, ui.outBtn].filter(inBar).length} 个 · 设置页 ${document.getElementById('sao-settings') ? '✓' : '（未打开）'} · 侧边栏入口 ${tick(ui.sideItem && ui.sideItem.isConnected)} · 进度条 ${tick(document.querySelector('.bottom-player .progress'))} · 歌词组件 ${lyricsViews().length ? '✓' : '—'}`,
      '',
      `均衡器：${eqLabel()}${settings.eqPerDevice ? ' · 按设备分别设置' : ''}`,
      `音量平衡：${settings.loudnessNorm ? '开' : '关'} · 已测 ${li.measured} 首 · 当前调整 ${li.gainDb.toFixed(1)} dB`,
      `AirPlay 助手：${{ ready: '运行中', connecting: '连接中', unavailable: '没有运行', off: '未检查' }[airplay.state] || airplay.state}${airplay.pyatv ? `（pyatv ${airplay.pyatv}）` : ''}${airplay.active ? ` · 正在推流（${airplay.active.state}，延迟约 ${airplay.latency.toFixed(1)} 秒）` : ''}`,
      `播放速度：${fmtRate(pt.rate)}${pt.a != null ? ` · A-B 循环 ${fmtTime(pt.a)}–${pt.b != null ? fmtTime(pt.b) : '?'}` : ''}`,
      `定时关闭：${ts ? ts.text : '未开启'} · 音乐闹钟：${al ? `${al.text}（${al.days}）` : '未开启'}`,
      `听歌统计：${settings.stats ? '开' : '关'} · 检查更新：${settings.updateCheck ? '开' : '关'}${update.checkedAt ? `（上次 ${new Date(update.checkedAt).toLocaleString('zh-CN')}${update.latest ? `，最新 v${update.latest}` : ''}${update.error ? `，${update.error}` : ''}）` : ''}`,
    ];
    if (recentWarnings.length) lines.push('', '最近的警告：', ...recentWarnings.slice(-8).map(w => `  ${w}`));
    return lines.join('\n');
  }
  function openDiagnostics() {
    const d = openDialog({ id: 'sao-diag', title: '诊断信息', width: 640 });
    d.body.innerHTML = `<pre class="sao-diag"></pre><div class="sao-note">反馈问题时可以把这些信息贴到 GitHub issue 里。不包含账号信息，但包含输出设备的名称。</div>
      <div class="sao-dialog-foot"><button type="button" class="sao-btn2" data-act="refresh">刷新</button><button type="button" class="sao-btn2 sao-primary" data-act="copy">复制</button></div>`;
    const pre = d.body.querySelector('.sao-diag');
    const paint = () => { pre.textContent = diagnosticsText(); };
    d.body.addEventListener('click', async e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'refresh') paint();
      else if (act === 'copy') {
        try { await navigator.clipboard.writeText(pre.textContent); toast('已复制诊断信息'); }
        catch {
          const r = document.createRange(); r.selectNodeContents(pre);
          const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
          toast(document.execCommand('copy') ? '已复制诊断信息' : '复制失败，请手动选中复制');
        }
      }
    });
    paint();
    return d;
  }

  /* ── 新版本提醒：每天最多查一次 GitHub 上的最新版本，不自动安装 ──
   * 先读仓库里的 version.json（raw.githubusercontent.com，不受 GitHub 接口每小时 60 次的限流），
   * 读不到再查发布接口。不带凭据、不带来源页面。 */
  const UPDATE_KEY = 'sodaPlus.update.v1';
  const update = readJSON(UPDATE_KEY, null) || {};
  const REPO_SLUG = REPO_URL.replace('https://github.com/', '');
  function cmpVer(a, b) {
    const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = (pa[i] || 0) - (pb[i] || 0); if (x) return x; }
    return 0;
  }
  const hasUpdate = () => !!(update.latest && cmpVer(update.latest, VERSION) > 0);
  const UPDATE_SOURCES = [
    { url: `https://raw.githubusercontent.com/${REPO_SLUG}/main/version.json`, parse: j => ({ latest: j.version, url: j.url }) },
    { url: `https://api.github.com/repos/${REPO_SLUG}/releases/latest`, parse: j => ({ latest: String(j.tag_name || '').replace(/^v/i, ''), url: j.html_url }) },
  ];
  const releaseUrl = u => (/^https:\/\/github\.com\//.test(String(u || '')) ? String(u) : `${REPO_URL}/releases/latest`);
  async function checkUpdate(force = false) {
    if (!force && !settings.updateCheck) return update;
    if (!force && update.checkedAt && Date.now() - update.checkedAt < 86400000) return update;
    let error = '';
    for (const src of UPDATE_SOURCES) {
      const ctl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => ctl && ctl.abort(), 10000);
      try {
        const r = await fetch(src.url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const info = src.parse(await r.json());
        const latest = String((info && info.latest) || '');
        if (!/^\d+(\.\d+){1,3}$/.test(latest)) throw new Error('版本号格式不对');
        Object.assign(update, { latest, url: releaseUrl(info.url), error: '' });
        error = '';
        break;
      } catch (e) {
        error = e && e.name === 'AbortError' ? '超时' : String((e && e.message) || e).slice(0, 80);
      } finally { clearTimeout(timer); }
    }
    update.checkedAt = Date.now();
    if (error) update.error = error;
    writeJSON(UPDATE_KEY, update);
    if (hasUpdate() && update.notified !== update.latest) {
      update.notified = update.latest;
      writeJSON(UPDATE_KEY, update);
      toast(`汽水增强有新版本 v${update.latest}，可以在「设置 → 汽水增强」里查看`);
    }
    refreshSettingsSection();
    return update;
  }
  playerReady.then(ok => { if (ok) setTimeout(() => checkUpdate().catch(() => {}), 20000); });

  /* ── 侧边栏「我的音乐」里的「听歌统计」入口 ── */
  function ensureSidebarItem() {
    const menu = document.querySelector('.sidebar .menu.my');
    if (!settings.stats) { if (ui.sideItem && ui.sideItem.isConnected) ui.sideItem.remove(); return; }
    if (!menu || (ui.sideItem && ui.sideItem.parentElement === menu)) return;
    const ref = [...menu.children].filter(el => el.classList.contains('item')).pop();
    if (!ref) return;
    if (!ui.sideItem) {
      const it = document.createElement('div');
      it.className = 'item';
      it.id = 'sao-stats-entry';
      it.setAttribute('role', 'button');
      it.setAttribute('tabindex', '0');
      applyScope(it, scopeAttrs(ref));
      const refIcon = ref.querySelector('svg');
      const refLabel = ref.querySelector('.label');
      const icon = document.createElementNS(SVGNS, 'svg');
      icon.setAttribute('class', (refIcon && refIcon.getAttribute('class')) || 'icon');
      applyScope(icon, scopeAttrs(refIcon));
      icon.setAttribute('viewBox', '0 0 16 16');
      icon.setAttribute('fill', 'none');
      icon.innerHTML = '<path d="M2.5 13.5h11M4.5 11V8.5M8 11V3.5M11.5 11V6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>';
      const label = document.createElement('div');
      label.className = 'label';
      applyScope(label, scopeAttrs(refLabel));
      label.textContent = '听歌统计';
      it.append(icon, label);
      it.addEventListener('click', e => { e.stopPropagation(); openStats(); });
      it.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStats(); } });
      ui.sideItem = it;
    }
    menu.appendChild(ui.sideItem);
  }

  /* ── 设置页：「汽水增强」 ── */
  const T = (key, title, tip) => ({ type: 'toggle', key, title, tip });
  const L = (title, tip, value, open) => ({ type: 'link', title, tip, value, open });
  const SETTING_GROUPS = [
    [
      T('fade', '暂停 / 继续时淡入淡出', '暂停时声音渐弱，继续播放时渐强，不再戛然而止'),
      T('autoPause', '输出设备断开时自动暂停', '耳机、蓝牙音箱等断开时自动暂停，避免突然从电脑扬声器外放'),
      T('perDeviceVolume', '按输出设备记住音量', '切换到耳机、音箱、AirPlay 设备时，自动恢复该设备上次使用的音量'),
      T('keySeek', '方向键快退 / 快进', '← / → 后退或快进 10 秒，同时按住 ⇧ 为 30 秒'),
    ],
    [
      T('chorusMarker', '副歌标记', '在进度条上标出副歌位置，点击标记或按 J 跳到副歌'),
      T('chorusAutoplay', '每首歌从副歌开始播放', '适合快速试听新歌；关掉后从头播放'),
    ],
    [
      L('均衡器', '10 段均衡器，内置流行、摇滚、人声、低音增强等预设', () => eqLabel(true), () => openEqDialog()),
      T('nightMode', '夜间模式', '压缩音量起伏：小声更清楚、大声不刺耳，适合夜里或嘈杂的环境'),
      T('loudnessNorm', '音量平衡', '自动测量每首歌的响度，切歌时音量保持一致；第一次播放的歌从下次起完全对齐'),
      T('eqPerDevice', '每个输出设备分别设置均衡器', '耳机、音箱、AirPlay 设备各自记住自己的均衡器，切换时自动换过去'),
    ],
    [
      T('showSpeedButton', '在播放栏显示「播放速度与循环」按钮', '0.5～2 倍速播放、A-B 段落循环（练歌、学乐器、听播客）'),
      T('speedKeepPitch', '变速时保持音调', '关掉后加速会变尖、减速会变低沉'),
      T('playToolKeys', 'A-B 循环与变速快捷键', 'L 设置 A / B 点（第三次按结束循环），[ / ] 调慢 / 调快'),
    ],
    [
      T('airplayDeviceVolume', 'AirPlay 用设备音量', '推流保持满幅，调音量时改的是 AirPlay 设备自己的音量，小音量时音质更好'),
      T('airplayRemember', '记住上次的 AirPlay 设备', '重新打开汽水音乐后，第一次按播放时自动连回上次的 AirPlay 设备'),
      T('airplayLyricSync', 'AirPlay 时歌词对齐声音', 'AirPlay 有约 2 秒延迟，推流时让歌词也晚一点，和听到的声音同步'),
    ],
    [
      T('stats', '记录听歌统计', '只保存在这台电脑上，不会上传；侧边栏「我的音乐」里查看'),
      L('查看听歌统计', '', () => '', () => openStats()),
      L('听歌报告', '本月、上个月、今年、去年的听歌总结，可以保存成图片', () => '', () => openReport()),
    ],
    [
      T('timerFade', '定时关闭结束前渐弱', '定时关闭的最后 30 秒逐渐调低音量，安静地停下'),
      L('音乐闹钟', '到点自动播放并逐渐变响', () => { const a = alarmSummary(); return a ? `${a.text} · ${a.days}` : '关闭'; }, () => openAlarmDialog()),
      T('showTimerButton', '在播放栏显示「定时关闭」按钮'),
      T('showOutputButton', '在播放栏显示「音频输出」按钮', '隐藏后仍按上次的选择输出'),
    ],
  ];

  function ensureSettingsSection() {
    const menu = document.querySelector('.setting .menu');
    if (!menu || menu.querySelector(':scope > #sao-settings')) return;
    const sectionRef = menu.querySelector(':scope > .menu-item');
    const cardRef = sectionRef && sectionRef.querySelector(':scope > .card');
    const rowRef = menu.querySelector('.card > .setting-menu-item');
    if (!sectionRef || !cardRef || !rowRef) return;
    const leftRef = rowRef.querySelector(':scope > .left') || rowRef;
    const rightRef = rowRef.querySelector(':scope > .right') || rowRef;
    const S = {
      section: scopeAttrs(sectionRef),
      sectionTitle: scopeAttrs(sectionRef.querySelector(':scope > .title')),
      card: scopeAttrs(cardRef),
      row: scopeAttrs(rowRef),
      left: scopeAttrs(leftRef),
      right: scopeAttrs(rightRef),
      title: scopeAttrs(leftRef.querySelector(':scope > .title')),
      tip: scopeAttrs(menu.querySelector('.setting-menu-item .tip')),
      sw: scopeAttrs(menu.querySelector('.switch > .node')),
      sub: scopeAttrs(menu.querySelector('.setting-menu-item .sub-title')),
      chevron: scopeAttrs(menu.querySelector('.setting-menu-item .chevron-right')),
    };
    if (!S.tip.length) S.tip = S.title;
    if (!S.sub.length) S.sub = S.title;
    const el = (tag, cls, scope, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      applyScope(n, scope);
      if (text != null) n.textContent = text;
      return n;
    };
    const row = (title, tip) => {
      const r = el('div', 'setting-menu-item', S.row);
      const left = el('div', 'left', S.left);
      left.appendChild(el('span', 'title', S.title, title));
      if (tip) left.appendChild(el('span', 'tip', S.tip, tip));
      const right = el('div', 'right', S.right);
      r.append(left, right);
      return { r, right };
    };
    const chevron = () => {
      const c = document.createElementNS(SVGNS, 'svg');
      c.setAttribute('class', 'chevron-right');
      applyScope(c, S.chevron);
      c.setAttribute('width', '18');
      c.setAttribute('height', '18');
      c.setAttribute('viewBox', '0 0 20 20');
      c.setAttribute('fill', 'none');
      c.innerHTML = '<path d="M7.5 4.5 13 10l-5.5 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
      return c;
    };

    const section = el('div', 'menu-item', S.section);
    section.id = 'sao-settings';
    section.appendChild(el('span', 'title', S.sectionTitle, '汽水增强'));
    for (const group of SETTING_GROUPS) {
      const card = el('div', 'card', S.card);
      for (const item of group) {
        const { r, right } = row(item.title, item.tip);
        if (item.type === 'toggle') {
          right.appendChild(makeSwitch(() => settings[item.key], v => setSetting(item.key, v), item.title, S.sw.length ? S.sw : null).el);
        } else {
          const v = item.value();
          if (v) right.appendChild(el('span', 'sub-title', S.sub, v));
          right.appendChild(chevron());
          r.style.cursor = 'pointer';
          r.setAttribute('role', 'button');
          r.setAttribute('tabindex', '0');
          r.addEventListener('click', item.open);
          r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); item.open(); } });
        }
        card.appendChild(r);
      }
      section.appendChild(card);
    }

    const about = el('div', 'card', S.card);
    const addLink = (card, title, tip, value, open) => {
      const { r, right } = row(title, tip);
      if (value) right.appendChild(el('span', 'sub-title', S.sub, value));
      right.appendChild(chevron());
      r.style.cursor = 'pointer';
      r.setAttribute('role', 'button');
      r.setAttribute('tabindex', '0');
      r.addEventListener('click', open);
      r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      card.appendChild(r);
    };
    const { r: upRow, right: upRight } = row('检查新版本', '每天最多访问一次 GitHub，有新版本时提醒，不会自动安装');
    upRight.appendChild(makeSwitch(() => settings.updateCheck, v => setSetting('updateCheck', v), '检查新版本', S.sw.length ? S.sw : null).el);
    about.appendChild(upRow);
    addLink(about, '诊断信息', '查看各项功能是否正常接入；反馈问题时可以复制给作者', '', () => openDiagnostics());
    const openUrl = url => { const u = svc('utils'); if (u && typeof u.openUrl === 'function') u.openUrl(url); else window.open(url); };
    addLink(about, '汽水增强', hasUpdate() ? `有新版本 v${update.latest}，点击查看` : '非官方开源项目，与汽水音乐无关',
      hasUpdate() ? `v${VERSION} → v${update.latest}` : `v${VERSION}`, () => openUrl(hasUpdate() ? update.url || `${REPO_URL}/releases` : REPO_URL));
    section.appendChild(about);
    menu.appendChild(section);

    // 左侧导航（汽水音乐的导航在挂载时就生成了，这里补一项）
    const nav = document.querySelector('.setting .nav');
    const navRef = nav && nav.querySelector('.nav-item');
    setTimeout(() => {
      if (!nav || !navRef || [...nav.children].some(n => n.textContent.trim() === '汽水增强')) return;
      const item = el('div', 'nav-item', scopeAttrs(navRef), '汽水增强');
      item.id = 'sao-settings-nav';
      item.addEventListener('click', () => {
        for (const n of nav.children) n.classList.toggle('active', n === item);
        document.getElementById('sao-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      nav.appendChild(item);
    }, 0);
  }
  /** 设置变了：重建设置页这一节，让开关和「均衡器」后面的说明保持最新 */
  function refreshSettingsSection() {
    const sec = document.getElementById('sao-settings');
    if (!sec) return;
    const scroller = sec.closest('.menu');
    const top = scroller ? scroller.scrollTop : 0;
    sec.remove();
    ensureSettingsSection();
    if (scroller) scroller.scrollTop = top;
  }

  // 设置变化时同步界面
  on('settings', key => {
    if (key === 'showTimerButton' || key === 'showOutputButton' || key === 'showSpeedButton') ensureBarButtons();
    if (key === 'loudnessNorm') for (const ctx of contexts) applyLevel(ctx, 0.5);
    if (settings.eqPerDevice && /^eq/.test(key) && lastOutputKey) { deviceEq[lastOutputKey] = eqSnapshot(); writeJSON(EQDEV_KEY, deviceEq); }
    if (key === 'alarm') ensureAlarmCheck();
    if (key === 'speedKeepPitch') applyRate();
    if (key === 'airplayDeviceVolume' && airplay.active) {
      airplay.active.devVol = !!(settings.airplayDeviceVolume && appGains.size);
      reapplyAppGains();
      const v = appVolume();
      airplaySend({ type: 'volume', value: airplay.active.devVol && v != null ? volumeToPct(v) : 100 });
    }
    if (key === 'airplayRemember' && !settings.airplayRemember) airplay.resume = null;
    if (key === 'airplayLyricSync') syncLyrics();
    if (key === 'updateCheck' && settings.updateCheck) checkUpdate().catch(() => {});
    if (key === 'perDeviceVolume' && settings.perDeviceVolume && lastEffective) {
      const st = playerState();
      if (st && typeof st.volume === 'number') { deviceVolumes[lastEffective.label] = st.volume; writeJSON(VOLUME_KEY, deviceVolumes); }
    }
    if (/^eq|^nightMode$/.test(key)) applyAudioSettings();
    renderAll();
    if (key === 'chorusMarker') ensureChorusMarker();
    if (key === 'stats') { ensureSidebarItem(); if (!settings.stats) { pend = { tracks: new Map(), days: new Map(), meta: new Map() }; closeStats(); } }
    outputMenu.refresh();
    refreshSettingsSection();
  });

  // Vue 重新渲染时把按钮、设置项放回去（回调按微任务批量合并，不依赖 rAF，窗口隐藏时也能恢复）
  const mo = new MutationObserver(() => { ensureBarButtons(); ensureSettingsSection(); ensureSidebarItem(); ensureChorusMarker(); });
  function boot() {
    injectStyle();
    mo.observe(document.body, { childList: true, subtree: true });
    ensureBarButtons();
    ensureSettingsSection();
    ensureSidebarItem();
  }
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot, { once: true });
  console.info(TAG, `v${VERSION} 已启用`);
  playerReady.then(ok => console.info(TAG, ok ? '已接入汽水音乐的播放服务' : '未能接入播放服务，定时关闭等功能不可用'));

  /* ═══════════════════════ 调试入口（DevTools 控制台） ═══════════════════════ */
  const api = {
    version: VERSION,
    settings,
    state: () => ({
      servicesReady,
      output: {
        pref, prefAvailable, appliedSink,
        systemDefault: systemDefault && systemDefault.name,
        effective: lastEffective && lastEffective.name,
        devices: devices.map(d => ({ name: d.name, kind: d.kind, transport: d.transport })),
        contexts: [...contexts].map(c => ({ state: c.state, sinkId: sinkOf(c) })),
      },
      timer: { mode: timer.mode, endAt: timer.endAt, fading: timer.fading, summary: timerSummary() },
      player: (() => { const s = playerState(); return s && { isPlaying: s.isPlaying, volume: s.volume, progress: s.progressSeconds, duration: s.durationSeconds }; })(),
      master: [...contexts].map(c => masters.get(c) && masters.get(c).gain.value),
    }),
    select: nameOrNull => selectOutput(nameOrNull == null ? null : devices.find(d => d.name === nameOrNull || d.id === nameOrNull) || null),
    refresh: () => scheduleRefresh(0),
    timer: { start: startTimer, startSeconds: s => startTimer(s / 60), afterTrack: startTrackTimer, cancel: () => cancelTimer(true) },
    setSetting,
    chorus: { current: currentChorus, jump: jumpToChorus },
    airplay: { state: () => ({ helper: airplay.state, devices: airplay.devices, active: airplay.active, latency: airplay.latency, resume: airplay.resume }), start: id => { const d = airplay.devices.find(x => x.id === id); return d ? startAirPlay(d) : null; }, stop: () => stopAirPlay(true), volumeToPct },
    eq: { open: openEqDialog, gains: eqGains, graph: ctx => graphs.get(ctx), label: eqLabel, peakDb: (ctx, g) => eqPeakDb(ctx, g || eqGains()) },
    stats: { flush: flushStats, load: loadStats, open: openStats, close: closeStats, export: exportStats, import: importStats, clear: clearStats, report: openReport, draw: drawReport },
    loudness: { info: loudInfo, map: () => loud.map, switch: loudSwitch, gainFor: loudGainFor, ensureMeter, ready: loudReady },
    play: { speed: setSpeed, step: stepSpeed, rate: () => pt.rate, loop: setLoopPoint, clearLoop, state: () => ({ rate: pt.rate, a: pt.a, b: pt.b }) },
    alarm: { next: nextAlarm, due: dueAlarm, check: alarmCheck, set: setAlarm, open: openAlarmDialog, summary: alarmSummary, state: () => ({ ramping: alarm.ramping, last: alarm.last }) },
    output: { current: currentOutput, deviceEq: () => deviceEq, deviceVolumes: () => deviceVolumes },
    lyrics: { views: lyricsViews, sync: syncLyrics, state: () => ({ shift: lyricSync.shift }) },
    diag: { text: diagnosticsText, open: openDiagnostics },
    update: { check: checkUpdate, state: () => ({ ...update, hasUpdate: hasUpdate() }) },
    debug: { svc, contexts: () => [...contexts], master: ctx => masters.get(ctx), setMaster, appGains: () => [...appGains].map(i => ({ requested: i.requested, real: i.real })), warnings: () => recentWarnings.slice() },
  };
  window.__sodaPlus = api;
  window.__sodaAudioOutput = api; // 兼容 1.x
})();
