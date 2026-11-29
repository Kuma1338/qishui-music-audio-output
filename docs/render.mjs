// 用无头 Chrome 按真实时间渲染 docs/preview.html 的各个模式，生成 README 里的预览图（2 倍分辨率）。
// 用法：node docs/render.mjs   （可用 CHROME=/path/to/chrome 指定浏览器；需要 Node 22+）
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = [
  ['output', 760, 760],
  ['timer', 760, 720],
  ['speed', 760, 560],
  ['alarm', 760, 560],
  ['settings', 760, 2380],
  ['eq', 760, 860],
  ['stats', 980, 1480],
  ['report', 1080, 1440],   // 直接用页面画出的报告图片
];

const profile = mkdtempSync(join(tmpdir(), 'sao-render-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--mute-audio',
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

for (const [mode, width, height] of SHOTS) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${pathToFileURL(join(HERE, 'preview.html')).href}#${mode}` }, sessionId);
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const r = await send('Runtime.evaluate', { expression: '!!window.__previewReady', returnByValue: true }, sessionId).catch(() => null);
    if (r && r.result.value) break;
  }
  await sleep(300);
  const img = await send('Runtime.evaluate', { expression: 'window.__previewImage || ""', returnByValue: true }, sessionId);
  const own = img && img.result && img.result.value;
  const data = own ? own.replace(/^data:image\/png;base64,/, '') : (await send('Page.captureScreenshot', { format: 'png' }, sessionId)).data;
  writeFileSync(join(HERE, `preview-${mode}.png`), Buffer.from(data, 'base64'));
  console.log(`docs/preview-${mode}.png`);
  await send('Target.closeTarget', { targetId });
}
ws.close();
cleanup();
process.exit(0);
