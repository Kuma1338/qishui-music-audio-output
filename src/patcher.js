#!/usr/bin/env node
/*
 * 汽水增强 — 补丁程序（零依赖）
 *
 * 汽水音乐的网页代码来自热更新包：
 *   ~/Library/Application Support/SodaMusic/Packages/<版本>/main.asar
 * 本程序往 main.asar 里追加 soda-audio-output.js，并在 main.html 的 <head> 最前面引用它。
 * App 本体（/Applications/汽水音乐.app）完全不动。
 *
 * 用法：
 *   patcher.js patch [--wait]   给所有热更新包打补丁（已打过则更新脚本）
 *   patcher.js unpatch          移除补丁
 *   patcher.js status           查看状态
 *
 * 可以用任意 Node ≥ 16 运行，也可以用汽水音乐自带的 Electron：
 *   ELECTRON_RUN_AS_NODE=1 "/Applications/汽水音乐.app/Contents/MacOS/汽水音乐" patcher.js status
 */
'use strict';
process.noAsar = true; // 在 Electron 里运行时，把 .asar 当普通文件读写

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PACKAGES_DIR = process.env.SAO_PACKAGES_DIR
  || path.join(os.homedir(), 'Library/Application Support/SodaMusic/Packages');
const SELF_DIR = __dirname;
const FEATURE_SRC = path.join(SELF_DIR, 'soda-audio-output.js');
const BACKUP_DIR = path.join(SELF_DIR, 'backup');
const INJECT_NAME = 'soda-audio-output.js';
const TAG = `<script data-sao src="./${INJECT_NAME}"></script>`;
const TAG_RE = /[ \t]*<script data-sao src="\.\/soda-audio-output\.js"><\/script>\r?\n?/g;

const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const log = (...a) => console.log(stamp(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ───────────── asar 读写（Chromium Pickle 头 + JSON 目录 + 数据区） ─────────────
function readAsar(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 16 || buf.readUInt32LE(0) !== 4) throw new Error('不是有效的 asar 文件');
  const headerSize = buf.readUInt32LE(4);
  const strLen = buf.readInt32LE(12);
  if (16 + strLen > 8 + headerSize || 8 + headerSize > buf.length) throw new Error('asar 头损坏');
  const header = JSON.parse(buf.subarray(16, 16 + strLen).toString('utf8'));
  const data = buf.subarray(8 + headerSize);
  let end = 0;
  (function walk(files) {
    for (const v of Object.values(files)) {
      if (v.files) walk(v.files);
      else if (!v.unpacked && v.offset !== undefined) end = Math.max(end, Number(v.offset) + v.size);
    }
  })(header.files);
  if (end > data.length) throw new Error(`asar 数据不完整（${data.length}/${end}），可能还在下载`);
  return { header, data };
}

function integrity(buf) {
  const blockSize = 4 * 1024 * 1024;
  const blocks = [];
  for (let i = 0; i < buf.length; i += blockSize) {
    blocks.push(crypto.createHash('sha256').update(buf.subarray(i, i + blockSize)).digest('hex'));
  }
  if (!blocks.length) blocks.push(crypto.createHash('sha256').update(buf).digest('hex'));
  return { algorithm: 'SHA256', hash: crypto.createHash('sha256').update(buf).digest('hex'), blockSize, blocks };
}

function buildAsar(header, data, appended) {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const padded = (json.length + 3) & ~3;
  const headerPickle = Buffer.alloc(8 + padded);
  headerPickle.writeUInt32LE(4 + padded, 0);
  headerPickle.writeInt32LE(json.length, 4);
  json.copy(headerPickle, 8);
  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);
  return Buffer.concat([sizePickle, headerPickle, data, ...appended]);
}

function readEntry(data, entry) {
  const off = Number(entry.offset);
  return data.subarray(off, off + entry.size);
}

/** 返回新的 asar Buffer；mode = 'patch' | 'unpatch'。无需改动时返回 null。 */
function transform(file, mode, featureCode) {
  const { header, data } = readAsar(file);
  const files = header.files;
  const html = files['main.html'];
  if (!html || html.unpacked) throw new Error('main.asar 里没有 main.html');
  const appended = [];
  let cursor = data.length;
  const put = (buf, base = {}) => {
    const entry = { ...base, size: buf.length, offset: String(cursor), integrity: integrity(buf) };
    delete entry.unpacked;
    cursor += buf.length;
    appended.push(buf);
    return entry;
  };

  const htmlText = readEntry(data, html).toString('utf8');
  const hasTag = htmlText.includes(`src="./${INJECT_NAME}"`);
  let changed = false;

  if (mode === 'patch') {
    const code = Buffer.from(featureCode, 'utf8');
    const cur = files[INJECT_NAME];
    if (!cur || !readEntry(data, cur).equals(code)) { files[INJECT_NAME] = put(code); changed = true; }
    if (!hasTag) {
      const next = htmlText.replace(/<head(\s[^>]*)?>/i, m => `${m}\n    ${TAG}`);
      if (next === htmlText) throw new Error('main.html 里找不到 <head>');
      files['main.html'] = put(Buffer.from(next, 'utf8'), html);
      changed = true;
    }
  } else {
    if (files[INJECT_NAME]) { delete files[INJECT_NAME]; changed = true; }
    if (hasTag) {
      files['main.html'] = put(Buffer.from(htmlText.replace(TAG_RE, ''), 'utf8'), html);
      changed = true;
    }
  }
  return changed ? buildAsar(header, data, appended) : null;
}

function writeAtomic(file, buf) {
  const tmp = `${file}.sao-tmp-${process.pid}`;
  const st = fs.statSync(file);
  const fd = fs.openSync(tmp, 'w', st.mode & 0o777);
  try { fs.writeSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

// ───────────── App 本体版本 ─────────────
// 汽水音乐只在热更新包版本「高于」App 本体时才使用热更新包；否则补丁不会生效
function appVersion() {
  const { execFileSync } = require('child_process');
  const candidates = [process.env.SAO_APP_PATH, '/Applications/汽水音乐.app', path.join(os.homedir(), 'Applications/汽水音乐.app')].filter(Boolean);
  for (const app of candidates) {
    try {
      return execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
    } catch { /* 下一个 */ }
  }
  return null;
}
function cmpVersion(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
function shellNote(latest) {
  const shell = appVersion();
  if (!shell || !latest || cmpVersion(latest, shell) > 0) return null;
  return `汽水音乐本体已经是 ${shell}（不低于热更新包 ${latest}），它会直接使用本体里的代码，补丁暂时不生效；等它下载到下一个更新的热更新包，补丁服务会自动打上`;
}

// ───────────── 热更新包 ─────────────
function listPackages() {
  if (!fs.existsSync(PACKAGES_DIR)) return { latest: null, versions: [] };
  let latest = null;
  try { latest = JSON.parse(fs.readFileSync(path.join(PACKAGES_DIR, 'config.json'), 'utf8')).latestVersion || null; } catch { /* ignore */ }
  const versions = fs.readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(PACKAGES_DIR, d.name, 'main.asar')))
    .map(d => d.name);
  return { latest, versions };
}

function isPatched(file) {
  try { return !!readAsar(file).header.files[INJECT_NAME]; } catch { return null; }
}

async function waitStable(file, quietMs) {
  // 等文件至少 quietMs 没有变化（热更新包可能还在解压）
  for (let i = 0; i < 60; i++) {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    if (age >= quietMs) return;
    await sleep(Math.min(quietMs - age + 200, 5000));
  }
}

async function patchAll({ wait }) {
  const code = fs.readFileSync(FEATURE_SRC, 'utf8');
  const { latest, versions } = listPackages();
  if (!versions.length) {
    log('还没有热更新包：汽水音乐联网启动一次后会自动下载，届时会自动打补丁。');
    return 0;
  }
  const note = shellNote(latest);
  if (note) log(`提示：${note}`);
  let failures = 0;
  for (const v of versions) {
    const file = path.join(PACKAGES_DIR, v, 'main.asar');
    for (let attempt = 1; ; attempt++) {
      try {
        if (wait) await waitStable(file, 8000);
        const before = isPatched(file);
        if (before === false) {
          // 首次打补丁前备份原始文件
          const bak = path.join(BACKUP_DIR, v, 'main.asar');
          if (!fs.existsSync(bak)) { fs.mkdirSync(path.dirname(bak), { recursive: true }); fs.copyFileSync(file, bak); }
        }
        const out = transform(file, 'patch', code);
        if (!out) { log(`${v}: 已是最新补丁${v === latest ? '（当前使用的版本）' : ''}`); break; }
        writeAtomic(file, out);
        // 回读校验
        const { header, data } = readAsar(file);
        if (!readEntry(data, header.files[INJECT_NAME]).equals(Buffer.from(code, 'utf8'))) throw new Error('回读校验失败');
        log(`${v}: ${before ? '已更新补丁' : '已打补丁'}${v === latest ? '（当前使用的版本）' : ''}，重启汽水音乐后生效`);
        break;
      } catch (e) {
        if (wait && attempt < 6) { log(`${v}: ${e.message}，稍后重试 (${attempt})`); await sleep(10000); continue; }
        log(`${v}: 打补丁失败：${e.message}`);
        failures++;
        break;
      }
    }
  }
  // 清理已被汽水音乐删除的旧版本的备份
  if (fs.existsSync(BACKUP_DIR)) {
    for (const d of fs.readdirSync(BACKUP_DIR)) {
      if (!versions.includes(d)) fs.rmSync(path.join(BACKUP_DIR, d), { recursive: true, force: true });
    }
  }
  return failures ? 1 : 0;
}

function unpatchAll() {
  const { versions } = listPackages();
  for (const v of versions) {
    const file = path.join(PACKAGES_DIR, v, 'main.asar');
    try {
      const out = transform(file, 'unpatch');
      if (out) { writeAtomic(file, out); log(`${v}: 已移除补丁`); } else log(`${v}: 没有补丁`);
    } catch (e) { log(`${v}: 移除失败：${e.message}`); }
  }
  return 0;
}

function status() {
  const { latest, versions } = listPackages();
  console.log(`热更新包目录：${PACKAGES_DIR}`);
  console.log(`汽水音乐本体：${appVersion() || '（没找到）'}`);
  console.log(`当前使用版本：${latest || '（无，使用 App 内置代码，暂不支持）'}`);
  const note = shellNote(latest);
  if (note) console.log(`⚠ ${note}`);
  for (const v of versions) {
    const p = isPatched(path.join(PACKAGES_DIR, v, 'main.asar'));
    console.log(`  ${v}${v === latest ? ' *' : ''}: ${p === null ? '无法读取' : p ? '已打补丁' : '未打补丁'}`);
  }
  return 0;
}

module.exports = { readAsar, transform, cmpVersion };

if (require.main === module) (async () => {
  const cmd = process.argv[2] || 'status';
  const wait = process.argv.includes('--wait');
  let rc = 2;
  if (cmd === 'patch') rc = await patchAll({ wait });
  else if (cmd === 'unpatch') rc = unpatchAll();
  else if (cmd === 'status') rc = status();
  else console.error('用法：patcher.js patch [--wait] | unpatch | status');
  process.exit(rc);
})().catch(e => { log('出错：', e && e.stack || e); process.exit(1); });
