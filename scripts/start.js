'use strict';
/**
 * 訪客登記系統 — 啟動腳本（Windows）
 *   1) 安裝依賴（如尚未安裝）
 *   2) 產生／載入 JWT 密鑰
 *   3) 啟動伺服器
 */
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');

/* ---------- 讀寫 .env ---------- */
function readEnv() {
  const out = {};
  if (fs.existsSync(ENV_FILE)) {
    for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return out;
}
function writeEnv(obj) {
  const lines = Object.entries(obj).map(([k, v]) => `${k}=${v}`);
  fs.writeFileSync(ENV_FILE, lines.join('\n') + '\n', 'utf8');
  try { fs.chmodSync(ENV_FILE, 0o600); } catch { /* Windows 忽略 */ }
}

const env = readEnv();
const firstRun = !fs.existsSync(ENV_FILE);

/* 命令列環境變數優先於 .env（方便臨時改埠 / 改資料庫） */
for (const k of ['PORT', 'HOST', 'DB_PATH', 'CERT', 'KEY', 'JWT_SECRET']) {
  if (process.env[k]) env[k] = process.env[k];
}

if (!env.JWT_SECRET) {
  env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.log('• 已產生新的 JWT 密鑰');
}
if (!env.PORT) env.PORT = '8000';
if (!env.DB_PATH) env.DB_PATH = './data/school-visitor.db';
if (!env.HOST) env.HOST = '0.0.0.0';

/* ---------- HTTPS ---------- */
const HTTPS_ON = String(process.env.HTTPS || '').toLowerCase();
if (['1', 'true', 'yes', 'on'].includes(HTTPS_ON)) env.HTTPS = '1';
const USE_HTTPS = env.HTTPS === '1';
if (USE_HTTPS) {
  if (!env.CERT) env.CERT = 'cert.pem';
  if (!env.KEY) env.KEY = 'key.pem';
  if (!fs.existsSync(path.join(ROOT, env.CERT)) || !fs.existsSync(path.join(ROOT, env.KEY))) {
    console.log('\n  ！找不到 HTTPS 憑證，正在自動產生…');
    const r = spawnSync(process.execPath, [path.join(__dirname, 'make-cert.js')], {
      cwd: ROOT, stdio: 'inherit',
    });
    if (r.status !== 0) {
      console.error('  ✗ 憑證產生失敗；請手動執行 npm run cert 或提供正式憑證。');
      process.exit(1);
    }
  }
}

writeEnv(env);

/* ---------- 依賴檢查 ---------- */
if (!fs.existsSync(path.join(ROOT, 'node_modules', 'express'))) {
  console.log('• 正在安裝依賴（首次啟動，約需 1-2 分鐘）…');
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install'], {
    cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    console.error('✗ 依賴安裝失敗，請手動執行：npm install');
    process.exit(1);
  }
}

/* ---------- 網絡資訊 ---------- */
const os = require('node:os');
function localIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

const S = USE_HTTPS ? 'https' : 'http';
const title = USE_HTTPS ? '學校訪客登記系統 · HTTPS 啟動' : '學校訪客登記系統 · 已啟動';
// 中文字元佔 2 欄，計算顯示寬度以對齊方框
const dispW = (s) => [...s].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
const pad = (s, w) => s + ' '.repeat(Math.max(0, w - dispW(s)));
console.log('\n  ╭──────────────────────────────────────────────╮');
console.log(`  │  ${pad(title, 44)}│`);
console.log('  ╰──────────────────────────────────────────────╯');
console.log(`  訪客登記（公開）  ${S}://localhost:${env.PORT}/visitor`);
console.log(`  更亭核對          ${S}://localhost:${env.PORT}/gate`);
console.log(`  後台管理          ${S}://localhost:${env.PORT}/admin`);
console.log(`  員工登入          ${S}://localhost:${env.PORT}/login`);
for (const ip of localIPs()) {
  console.log(`  ────────────────  區域網路：${S}://${ip}:${env.PORT}`);
}
console.log(`\n  資料庫檔案：${path.resolve(ROOT, env.DB_PATH)}`);
console.log(`  設定檔：${ENV_FILE}`);
if (!USE_HTTPS && localIPs().length) {
  console.log('\n  ⚠ 手機／iPad 使用相機掃碼需要 HTTPS。');
  console.log('    請執行 npm run start:https（會自動產生憑證）');
}
if (firstRun) {
  console.log('\n  ⚠ 首次啟動，請立即執行以下步驟：');
  console.log('    1. 以管理員登入：admin / Admin@123');
  console.log('    2. 到「帳戶」更改管理員密碼');
  console.log('    3. 到「員工管理」建立真正的員工帳戶');
  console.log('    4) 到「系統設定」填寫學校名稱');
  console.log('    5) 到「系統二維碼」列印告示，張貼於校門');
}
console.log('\n  按 Ctrl+C 停止\n');

/* ---------- 啟動 ---------- */
const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: { ...process.env, ...env },
  stdio: 'inherit',
});
child.on('exit', (c) => process.exit(c));
process.on('SIGINT', () => { console.log('\n  正在停止…'); child.kill('SIGINT'); });
