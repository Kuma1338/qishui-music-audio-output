// 测试用的「假汽水音乐」：模拟设备列表、setSinkId、服务中心和播放引擎（不碰真实硬件）。
// 必须在 soda-audio-output.js 之前加载 mocks 部分，之后再调用 FakeApp.boot()。
(() => {
  /* ── 设备 / 输出 mock ── */
  window.__devs = [
    { kind: 'audiooutput', deviceId: 'default', label: 'Default - 内建扬声器 (Built-in)', groupId: 'g1' },
    { kind: 'audiooutput', deviceId: 'spk', label: '内建扬声器 (Built-in)', groupId: 'g1' },
    { kind: 'audiooutput', deviceId: 'bt', label: '蓝牙音箱 (Bluetooth)', groupId: 'g2' },
    { kind: 'audiooutput', deviceId: 'hdmi', label: '外接显示器 (HDMI)', groupId: 'g3' },
  ];
  const et = new EventTarget();
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { enumerateDevices: async () => window.__devs.map(d => ({ ...d })), addEventListener: (t, f) => et.addEventListener(t, f) },
  });
  window.__setDevs = d => { window.__devs = d; et.dispatchEvent(new Event('devicechange')); };
  window.__dev = (id, label) => ({ kind: 'audiooutput', deviceId: id, label, groupId: id });
  const sinks = new WeakMap();
  const check = id => { if (id && typeof id === 'string' && !window.__devs.some(d => d.deviceId === id)) throw new DOMException('not found', 'NotFoundError'); };
  for (const proto of [AudioContext.prototype, HTMLMediaElement.prototype]) {
    Object.defineProperty(proto, 'sinkId', { configurable: true, get() { return sinks.get(this) ?? ''; } });
    proto.setSinkId = async function (id) { check(id); sinks.set(this, id); };
  }
  HTMLMediaElement.prototype.play = async function () {};

  /* ── 网络：测试里不访问外网（检查更新用 __fetchImpl 模拟；自动检查视为刚查过） ── */
  if (!localStorage.getItem('sodaPlus.update.v1')) localStorage.setItem('sodaPlus.update.v1', JSON.stringify({ checkedAt: Date.now() }));
  window.__fetchCalls = [];
  window.fetch = async (url, opts) => {
    window.__fetchCalls.push({ url: String(url), opts });
    if (window.__fetchImpl) return window.__fetchImpl(url, opts);
    throw new TypeError('offline (test)');
  };

  /* ── 记录总音量节点的自动化调度 ── */
  window.__param = [];
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) {
    const orig = AudioParam.prototype[m];
    AudioParam.prototype[m] = function (v, t) { window.__param.push([m, Math.round(v * 10000) / 10000]); return orig.call(this, v, t); };
  }

  /* ── 模拟 AirPlay 助手（替换 WebSocket） ── */
  class FakeWS {
    constructor(url) {
      this.url = url; this.readyState = 0; this.sent = []; this.binaryType = 'blob';
      FakeWS.all.push(this);
      setTimeout(() => {
        if (FakeWS.mode === 'down') { this.readyState = 3; this.onerror && this.onerror({}); this.onclose && this.onclose({}); return; }
        this.readyState = 1; this.onopen && this.onopen({});
      }, 10);
    }
    send(d) {
      if (this.readyState !== 1) throw new Error('not open');
      this.sent.push(d);
      if (typeof d !== 'string') return;
      const m = JSON.parse(d);
      const r = obj => setTimeout(() => this.readyState === 1 && this.onmessage && this.onmessage({ data: JSON.stringify(obj) }), 5);
      if (m.type === 'hello') r({ type: 'hello', version: 1 });
      if (m.type === 'list') r({ type: 'devices', devices: FakeWS.devices });
      if (m.type === 'connect') { r({ type: 'state', state: 'connecting' }); setTimeout(() => r(FakeWS.connectResult), 60); }
      if (m.type === 'volume') FakeWS.volumes.push(m.value);
      if (m.type === 'stop') r({ type: 'state', state: 'idle' });
    }
    close() { this.readyState = 3; this.onclose && this.onclose({}); }
    get binaries() { return this.sent.filter(d => typeof d !== 'string'); }
    get messages() { return this.sent.filter(d => typeof d === 'string').map(d => JSON.parse(d)); }
  }
  FakeWS.all = [];
  FakeWS.volumes = [];
  FakeWS.mode = 'down';
  FakeWS.connectResult = { type: 'state', state: 'streaming' };
  FakeWS.devices = [{ id: 'ap1', name: '客厅音箱', model: 'HomePod mini', address: '192.0.2.8' }];
  window.FakeWS = FakeWS;
  window.WebSocket = FakeWS;

  /* ── 假的服务中心 + 播放引擎（结构与汽水音乐一致） ── */
  window.FakeApp = {
    /** 构造一首歌（结构与汽水音乐的 playable 一致） */
    song(id, name, artist, seconds, chorusMs) {
      return { id, name, media_type: 'track', duration: seconds * 1000, artists: artist ? [{ id: 'a-' + artist, name: artist }] : [],
        album: { name: name + '（专辑）' }, chorus: { start: chorusMs, duration: 0 },
        cover_url: { uri: 'cover/' + id, urls: ['https://example.invalid/img/'], template_prefix: 'tplv-test' } };
    },
    /** 切到另一首歌（和汽水音乐一样先调用引擎的 setMedia） */
    play(id, name, artist, seconds, chorusMs) {
      const st = this.state.value;
      const song = this.song(id, name, artist, seconds, chorusMs);
      if (this.engine && this.engine.setMedia) this.engine.setMedia(song);
      st.mediaId = id;
      st.mediaDetail = { playable: song };
      st.durationSeconds = seconds;
      st.progressSeconds = 0;
    },
    boot() {
      class FakeInit {
        constructor() { this.pwr = {}; this.protocols = {}; }
        getServiceWhenReady(id) { (this.pwr[id] ||= Promise.withResolvers()); return this.pwr[id].promise; }
        getServiceProtocol(id) { const p = this.protocols[id]; if (!p) throw new Error('no ' + id); return p; }
      }
      globalThis.createServiceInitializer = () => new FakeInit();      // 汽水音乐：赋值全局工厂
      const init = createServiceInitializer();                          // 汽水音乐：调用它
      class FakeMedia extends EventTarget {
        constructor() { super(); this.paused = true; this.readyState = 4; this.playbackRate = 1; this.defaultPlaybackRate = 1; this.preservesPitch = true; }
        play() { this.paused = false; this.dispatchEvent(new Event('playing')); return Promise.resolve(); }
        pause() { this.paused = true; }
        get currentTime() { return window.FakeApp.state.value.progressSeconds; }
      }
      const makeEvent = () => { const ls = []; return { on: f => ls.push(f), emit: v => ls.forEach(f => f(v)) }; };
      const ctx = new AudioContext();
      const src = ctx.createConstantSource();
      const gain = ctx.createGain();
      src.connect(gain);
      gain.connect(ctx.destination);   // 应被改连到总音量节点
      src.start();
      const engine = {
        player: new FakeMedia(), isPlaying: false, playingChangedEvent: makeEvent(), currentPlayable: null,
        suspend() { this.isPlaying = false; this.playingChangedEvent.emit(false); this.player.pause(); },
        resume() { this.isPlaying = true; this.playingChangedEvent.emit(true); this.player.play(); },
        setMedia(p) { this.currentPlayable = p; },
        initPlayer() { this.player = new FakeMedia(); return this.player; }, // 汽水音乐每首歌可能换一个 <video>
      };
      const state = { value: { isPlaying: false, isMuted: false, volume: 0.5, progressSeconds: 0, durationSeconds: 100, mediaId: 't0',
        mediaDetail: { playable: window.FakeApp.song('t0', '示例歌曲', '示例歌手', 100, 0) } } };
      engine.playingChangedEvent.on(v => { state.value.isPlaying = v; });
      const service = { state, engine, suspend() { engine.suspend(); }, resume() { engine.resume(); } };
      const calls = { suspend: 0, resume: 0, setVolume: [], seek: [], toasts: [], urls: [] };
      init.protocols.player = {
        service,
        async suspend() { calls.suspend++; service.suspend(); },
        async resume() { calls.resume++; service.resume(); },
        async setVolume(v) { calls.setVolume.push(v); state.value.volume = v; },
        async seekSeconds(s) { calls.seek.push(s); state.value.progressSeconds = s; },
      };
      init.protocols.renderer = { async showToast(o) { calls.toasts.push(o.message); } };
      init.protocols.utils = { async openUrl(u) { calls.urls.push(u); } };
      setTimeout(() => { init.getServiceWhenReady('player'); init.pwr.player.resolve(service); }, 30);
      Object.assign(window.FakeApp, { init, ctx, gain, src, engine, state, calls, P: init.protocols.player });
      return window.FakeApp;
    },
  };
})();
