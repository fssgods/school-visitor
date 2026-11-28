'use strict';
/**
 * 校內部署啟動器 — 一條指令同時啟動網頁伺服器與 Cloudflare 隧道
 *
 *   npm run start:all
 *
 * 特性：
 *   • 自動以 HTTPS 啟動（手機/iPad 相機掃碼必需）
 *   • 偵測到 cloudflared.exe 與已設定的隧道時，自動一併啟動
 *   • 未設定隧道時，明確告訴你下一步該做什麼（不會靜默失敗）
 *   • 任一子程序結束會一併收掉另一個，避免殘留
 *   • 每日自動備份資料庫
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LOG_DIR = path.join(ROOT, 'logs');
const CLOUDFLARED = path.join(ROOT, 'cloudflared.exe');
const TUNNEL_NAME = process.env.TUNNEL_NAME || 'school-visitor';

fs.mkdirSync(LOG_DIR, { recursive: true });

const dispW = (s) => [...s].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
const pad = (s, w) => s + ' '.repeat(Math.max(0, w - dispW(s)));

function banner() {
  console.log('\n  ╭──────────────────────────────────────────────────╮');
  console.log(`  │  ${pad('學校訪客登記系統 · 校內部署啟動', 48)}│`);
  console.log('  ╰──────────────────────────────────────────────────╯');
}

/* ---------- 1. 啟動網頁伺服器（HTTPS） ---------- */
const env = { ...process.env, HTTPS: '1' };
if (!env.PORT) env.PORT = '8000';

const logFile = path.join(LOG_DIR, 'server.log');
const serverLog = fs.createWriteStream(logFile, { flags: 'a' });

console.log(`\n  [1/2] 啟動網頁伺服器（HTTPS）…`);
const server = spawn(process.execPath, [path.join(__dirname, 'start.js')], {
  cwd: ROOT,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe(process.stdout);
server.stdout.pipe(serverLog);
server.stderr.pipe(process.stderr);
server.stderr.pipe(serverLog);

let tunnel = null;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n  正在停止…');
  if (tunnel && !tunnel.killed) {
    try { tunnel.kill(); } catch { /* ignore */ }
  }
  if (server && !server.killed) {
    try { server.kill(); } catch { /* ignore */ }
  }
  setTimeout(() => process.exit(code), 800);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

server.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`\n  ✗ 網頁伺服器已結束（代碼 ${code}）`);
    console.error(`    請查看日誌：${logFile}`);
    shutdown(code || 1);
  }
});

/* ---------- 2. 啟動 Cloudflare 隧道 ---------- */
setTimeout(() => {
  console.log('\n  [2/2] 檢查 Cloudflare 隧道…');

  if (!fs.existsSync(CLOUDFLARED)) {
    console.log('');
    console.log('  ⚠ 未找到 cloudflared.exe，校外訪客暫時無法連線。');
    console.log('    （校內透過區域網路仍可正常使用）');
    console.log('');
    console.log('    要開通校外存取：');
    console.log('      1. 下載 cloudflared-windows-amd64.exe');
    console.log('         https://github.com/cloudflare/cloudflared/releases/latest');
    console.log(`      2. 改名為 cloudflared.exe，放到：${ROOT}`);
    console.log('      3. 執行 npm run tunnel:setup（建立固定網址）');
    console.log('      4. 重新執行 npm run start:all');
    console.log('');
    return;
  }

  console.log(`  • 啟動隧道：${TUNNEL_NAME}`);
  const tunnelLogFile = path.join(LOG_DIR, 'tunnel.log');
  const tunnelLog = fs.createWriteStream(tunnelLogFile, { flags: 'a' });

  tunnel = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', 'run', TUNNEL_NAME], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  tunnel.stdout.pipe(process.stdout);
  tunnel.stdout.pipe(tunnelLog);
  tunnel.stderr.pipe(process.stderr);
  tunnel.stderr.pipe(tunnelLog);

  tunnel.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`\n  ⚠ 隧道已結束（代碼 ${code}）`);
      console.error(`    請查看日誌：${tunnelLogFile}`);
      if (code !== 0) {
        console.error('    常見原因：尚未執行 cloudflared tunnel login / tunnel create');
        console.error('    請執行 npm run tunnel:setup 完成一次性設定；');
        console.error('    或臨時用 npm run tunnel 建立免設定臨時網址。');
      }
    }
  });
}, 9000);

/* ---------- 3. 每日備份 ---------- */
function backupNow() {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'backup.js')], {
    cwd: ROOT, encoding: 'utf8',
  });
  if (r.status === 0) {
    const m = String(r.stdout).match(/備份完成：(.+\.db)/);
    console.log(`\n  • 已自動備份資料庫${m ? '：' + path.basename(m[1].trim()) : ''}`);
    pruneBackups();
  } else {
    console.error('\n  ⚠ 自動備份失敗：' + String(r.stderr || '').trim().split(/\r?\n/).pop());
  }
}

/** 只保留最近 30 份備份，避免佔滿硬碟 */
function pruneBackups() {
  const dir = path.join(ROOT, 'backups');
  try {
    const files = fs.readdirSync(dir)
      .filter((f) => /^school-visitor-.*\.db$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(30)) {
      fs.unlinkSync(path.join(dir, f));
      console.log(`    （已清理舊備份：${f}）`);
    }
  } catch { /* 忽略 */ }
}

setTimeout(backupNow, 20000);
setInterval(backupNow, 24 * 3600_000);
