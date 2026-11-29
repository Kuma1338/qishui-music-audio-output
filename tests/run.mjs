// 用无头 Chrome（DevTools 协议）按真实时间跑测试页，等每页把结果写进 #out。
// 两页共用一个浏览器配置：第二页检查第一页留下的设置 / IndexedDB（模拟重启）。
// 用法：node tests/run.mjs   （可用 CHROME=/path/to/chrome 指定浏览器；需要 Node 22+）
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGES = ['harness.html', 'harness-restore.html'];
const PAGE_TIMEOUT = 240000;

const profile = mkdtempSync(join(tmpdir(), 'sao-test-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const cleanup = () => { try { chrome.kill('SIGKILL'); } catch { /* ignore */ } try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ } };
process.on('exit', cleanup);

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('Chrome 没有启动')), 30000);
  chrome.stderr.on('data', d => {
    buf += d;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) { clearTimeout(t); resolve(m[1]); }
  });
  chrome.on('exit', c => reject(new Error(`Chrome 退出：${c}`)));
});

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let nextId = 1;
const pending = new Map();
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
  }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

let output = '';
for (const page of PAGES) {
  const url = pathToFileURL(join(HERE, page)).href;
  const { targetId } = await send('Target.createTarget', { url });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const started = Date.now();
  let text = 'pending';
  while (Date.now() - started < PAGE_TIMEOUT) {
    await sleep(500);
    try {
      const r = await send('Runtime.evaluate', { expression: "document.getElementById('out')?.textContent || 'pending'", returnByValue: true }, sessionId);
      text = r.result.value;
    } catch { /* 页面还在加载 */ }
    if (text !== 'pending') break;
  }
  if (text === 'pending') text = `ERROR ${page} 超时，测试没有跑完`;
  output += text + '\n';
  await send('Target.closeTarget', { targetId });
}
ws.close();

const lines = output.split('\n').filter(Boolean);
console.log(lines.join('\n'));
const pass = lines.filter(l => l.startsWith('PASS')).length;
const fail = lines.filter(l => /^(FAIL|ERROR)/.test(l)).length;
console.log(`—— ${pass} 通过，${fail} 失败`);
cleanup();
process.exit(pass > 0 && fail === 0 ? 0 : 1);
