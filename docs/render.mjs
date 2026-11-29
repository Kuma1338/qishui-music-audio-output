// 用无头 Chrome 按真实时间渲染 README 用到的图片：
//   docs/preview.html 的各个模式 → docs/preview-*.png（2 倍分辨率）
//   docs/brand/brand.html 的各个模式 → docs/brand/*.png（标志、横幅、社交预览、界面展示）
// 用法：node docs/render.mjs [preview|brand]   （可用 CHROME=/path/to/chrome 指定浏览器；需要 Node 22+）
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ONLY = process.argv[2] || '';
// [页面, 模式, 宽, 高, 输出文件, { scale = 2, transparent = false, quality }]
// 输出文件以 .webp 结尾时直接让 Chrome 编码成 WebP（README 里的大图，体积约为 PNG 的十分之一）
const SHOTS = [
  ['preview.html', 'output', 760, 760, 'preview-output.png'],
  ['preview.html', 'timer', 760, 720, 'preview-timer.png'],
  ['preview.html', 'speed', 760, 560, 'preview-speed.png'],
  ['preview.html', 'alarm', 760, 560, 'preview-alarm.png'],
  ['preview.html', 'settings', 760, 2380, 'preview-settings.png'],
  ['preview.html', 'eq', 760, 860, 'preview-eq.png'],
  ['preview.html', 'stats', 980, 1480, 'preview-stats.png'],
  ['preview.html', 'report', 1080, 1440, 'preview-report.png'],     // 直接用页面画出的报告图片
  // 品牌图片要用到上面的预览图，所以放在后面
  ['brand/brand.html', 'logo', 512, 512, 'brand/logo.png', { scale: 1, transparent: true }],
  ['brand/brand.html', 'banner', 1280, 360, 'brand/banner.webp', { transparent: true, quality: 92 }],
  ['brand/brand.html', 'social', 1280, 640, 'brand/social-preview.png', { scale: 1 }],   // GitHub 的社交预览只收 PNG / JPG
  ['brand/brand.html', 'showcase', 1600, 1000, 'brand/showcase.webp', { scale: 1.5, quality: 90, transparent: true }],
].filter(([page]) => !ONLY || (ONLY === 'brand') === page.startsWith('brand/'));

const profile = mkdtempSync(join(tmpdir(), 'sao-render-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb',
  '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch { /* ignore */ } try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ } };

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('Chrome 没有启动')), 30000);
});
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1;
const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } };
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const [page, mode, width, height, out, opts = {}] of SHOTS) {
  const { scale = 2, transparent = false, quality = 92 } = opts;
  const format = out.endsWith('.webp') ? 'webp' : 'png';
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }, sessionId);
  if (transparent) await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }, sessionId);
  await send('Page.navigate', { url: `${pathToFileURL(join(HERE, page)).href}#${mode}` }, sessionId);
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const r = await send('Runtime.evaluate', { expression: '!!window.__previewReady', returnByValue: true }, sessionId).catch(() => null);
    if (r && r.result.value) break;
  }
  await sleep(300);
  const img = await send('Runtime.evaluate', { expression: 'window.__previewImage || ""', returnByValue: true }, sessionId);
  const own = img && img.result && img.result.value;
  const data = own ? own.replace(/^data:image\/png;base64,/, '') : (await send('Page.captureScreenshot', { format, ...(format === 'webp' ? { quality } : {}) }, sessionId)).data;
  writeFileSync(join(HERE, out), Buffer.from(data, 'base64'));
  console.log(`docs/${out}`);
  await send('Target.closeTarget', { targetId });
}
ws.close();
cleanup();
process.exit(0);
