'use strict';
/**
 * Cloudflare Tunnel 設定與啟動工具
 *
 *   node scripts/tunnel.js setup     一次性設定：登入 + 建立隧道 + 綁定網域
 *   node scripts/tunnel.js run       啟動隧道（用於 start-all 內部呼叫）
 *   node scripts/tunnel.js quick     臨時網址（免登入，網址每次不同）
 *   node scripts/tunnel.js status    檢查狀態
 *   node scripts/tunnel.js url       印出目前設定的固定網址
 *
 * 前置條件：
 *   1. 把 cloudflared.exe 放到專案根目錄
 *   2. 有一個 Cloudflare 帳號，且網域已加入 Cloudflare（免費方案即可）
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CF = path.join(ROOT, 'cloudflared.exe');
const HOME = os.homedir();
const CF_DIR = path.join(HOME, '.cloudflared');
const CF_CERT = path.join(CF_DIR, 'cert.pem');
const TUNNEL_JSON = path.join(ROOT, '.tunnel.json'); // 記錄隧道 ID 與網址

const cmd = (process.argv[2] || '').toLowerCase();
const PORT = process.env.PORT || '8000';

function needCf() {
  if (fs.existsSync(CF)) return true;
  console.error('\n  ✗ 找不到 cloudflared.exe');
  console.error(`    請下載後放到：${CF}`);
  console.error('    https://github.com/cloudflare/cloudflared/releases/latest');
  console.error('    選 cloudflared-windows-amd64.exe，下載後改名為 cloudflared.exe\n');
  return false;
}

function run(args, opts = {}) {
  return spawnSync(CF, args, { cwd: ROOT, stdio: 'inherit', ...opts });
}

function readTunnelInfo() {
  try { return JSON.parse(fs.readFileSync(TUNNEL_JSON, 'utf8')); } catch { return null; }
}

/* ---------------- setup ---------------- */
function setup() {
  if (!needCf()) process.exit(1);

  console.log('\n  ══════════════════════════════════════════════════');
  console.log('  Cloudflare Tunnel 一次性設定');
  console.log('  ══════════════════════════════════════════════════');

  const existing = readTunnelInfo();

  /* 步驟 1：登入 */
  if (!fs.existsSync(CF_CERT)) {
    console.log('\n  [1/3] 登入 Cloudflare');
    console.log('  ─────────────────────────────────────────────────');
    console.log('  接下來會開啟瀏覽器，請：');
    console.log('    1. 用你的 Cloudflare 帳號登入');
    console.log('    2. 選擇要使用的網域（例如 school.edu.hk）');
    console.log('    3. 點「Authorize」授權');
    console.log('');
    console.log('  如果瀏覽器沒自動開啟，請手動複製終端機顯示的網址。');
    console.log('');

    const r = run(['tunnel', 'login']);
    if (r.status !== 0) {
      console.error('\n  ✗ 登入失敗或已取消。請確認網路可連到 cloudflare.com');
      console.error('    若學校防火牆阻擋，請聯絡 IT 放行 cloudflare.com 與 *.argotunnel.com\n');
      process.exit(1);
    }
    if (!fs.existsSync(CF_CERT)) {
      console.error('\n  ✗ 找不到憑證，登入似乎未完成。');
      console.error('    請確認瀏覽器已按下 Authorize。\n');
      process.exit(1);
    }
    console.log('  ✓ 登入完成');
  } else {
    console.log('\n  [1/3] 登入 Cloudflare — ✓ 已完成（略過）');
  }

  /* 讀取網域清單 */
  let zone = detectZone();
  if (!zone) {
    console.log('\n  請輸入你在 Cloudflare 已加入的網域');
    console.log('  （例如 school.edu.hk，不含 www 或 https://）');
    const ans = askSync('\n  網域：');
    if (!ans || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(ans)) {
      console.error('\n  ✗ 網域格式不正確。');
      console.error('    請確認該網域已在 Cloudflare 帳號中（Nameserver 已指向 Cloudflare）。');
      console.error('    也可以設定環境變數 TUNNEL_ZONE 後重跑：');
      console.error('      set TUNNEL_ZONE=school.edu.hk && npm run tunnel:setup\n');
      process.exit(1);
    }
    zone = [ans.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')];
  }
  console.log(`  • 使用網域：${zone.join(', ')}`);

  /* 步驟 2：建立隧道 */
  let tunnelId = existing?.id || '';
  const tunnelName = existing?.name || 'school-visitor';

  if (!tunnelId) {
    console.log(`\n  [2/3] 建立隧道 "${tunnelName}"`);
    const r = spawnSync(CF, ['tunnel', 'create', tunnelName], { cwd: ROOT, encoding: 'utf8' });
    const out = String(r.stdout || '') + String(r.stderr || '');
    const m = out.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (!m) {
      // 可能已存在；列出隧道找
      const ls = spawnSync(CF, ['tunnel', 'list'], { cwd: ROOT, encoding: 'utf8' });
      const found = String(ls.stdout || '').match(new RegExp(`([0-9a-f-]{36})\\s+${tunnelName}`, 'i'));
      if (found) {
        tunnelId = found[1];
        console.log(`  • 隧道已存在，沿用 ID：${tunnelId}`);
      } else {
        console.error('\n  ✗ 建立隧道失敗。輸出如下：');
        console.error(out.trim() || '(無輸出)');
        process.exit(1);
      }
    } else {
      tunnelId = m[0];
      console.log(`  ✓ 隧道已建立，ID：${tunnelId}`);
    }
  } else {
    console.log(`\n  [2/3] 建立隧道 — ✓ 已完成（ID：${tunnelId}）`);
  }

  /* 步驟 3：綁定網域 */
  console.log('\n  [3/3] 綁定訪問網域');
  console.log('  ─────────────────────────────────────────────────');
  const host = process.env.TUNNEL_HOST || 'visitor.' + zone[0];
  console.log(`  將建立 DNS 紀錄：${host}  →  ${tunnelId}`);
  console.log(`  若想用其他名稱，請設定環境變數 TUNNEL_HOST 後重跑，`);
  console.log(`  例如：set TUNNEL_HOST=visitor.myschool.edu.hk`);
  console.log('');

  const routeRes = spawnSync(CF, ['tunnel', 'route', 'dns', tunnelId, host], {
    cwd: ROOT, encoding: 'utf8',
  });
  const routeOut = String(routeRes.stdout || '') + String(routeRes.stderr || '');
  if (routeRes.status !== 0) {
    console.error('  ✗ 綁定失敗：');
    console.error(routeOut.trim());
    console.error('\n  常見原因：該 DNS 紀錄已存在。');
    console.error('  請到 Cloudflare 後台 DNS 頁刪除該筆 CNAME 後重試。\n');
    process.exit(1);
  }

  const url = `https://${host}`;
  fs.writeFileSync(TUNNEL_JSON, JSON.stringify({ id: tunnelId, name: tunnelName, host, url }, null, 2));

  /* 寫入 .env 與系統設定提示 */
  console.log('\n  ══════════════════════════════════════════════════');
  console.log('  ✓ 設定完成');
  console.log('  ══════════════════════════════════════════════════');
  console.log(`\n  固定網址：${url}`);
  console.log(`  隧道 ID ：${tunnelId}`);
  console.log(`  記錄檔  ：${TUNNEL_JSON}`);
  console.log('\n  下一步（兩件事）：');
  console.log(`    1. 把 ${url} 填入系統設定`);
  console.log('       登入後台 → 系統設定 → 對外網址 → 貼上 → 儲存');
  console.log('       （這會讓校門二維碼正確指向校外可連的網址）');
  console.log('');
  console.log('    2. 啟動系統');
  console.log('       npm run start:all');
  console.log('');
  console.log('  之後要開機自動啟動：');
  console.log('       npm run autostart\n');
}

/** 解析已授權的網域
 *  cloudflared 的 cert.pem 是「API token + 憑證」組合，無法可靠地逆向出網域清單，
 *  因此改為：優先讀環境變數 → 嘗試從 cert.pem 撈取 → 最後請使用者輸入。
 */
function detectZone() {
  const fromEnv = String(process.env.TUNNEL_ZONE || '').trim();
  if (fromEnv) return [fromEnv];

  // 嘗試從 cert.pem 撈網域（部分版本會包含）
  try {
    const cert = fs.readFileSync(CF_CERT, 'utf8');
    const b64 = cert.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const text = Buffer.from(b64, 'base64').toString('latin1');
    const re = /[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+/gi;
    const zones = new Set();
    let m;
    while ((m = re.exec(text))) {
      const d = m[0].toLowerCase();
      if (/\.(com|net|org|hk|edu|io|dev|app|co|info|biz|school|tw|cn|uk|au|ca|us)$/.test(d)) {
        if (!/cloudflare|argotunnel|trycloudflare|coreweave|windows|local|google|amazon/i.test(d)) zones.add(d);
      }
    }
    if (zones.size) return [...zones];
  } catch { /* 忽略，走手動輸入 */ }

  return null;
}

/** 互動詢問網域（同步，用 /dev/tty 讀取） */
function askSync(question) {
  process.stdout.write(question);
  const buf = Buffer.alloc(512);
  try {
    const fd = fs.openSync(process.platform === 'win32' ? 'CONIN$' : '/dev/tty', 'rs');
    const n = fs.readSync(fd, buf, 0, buf.length, null);
    fs.closeSync(fd);
    return buf.slice(0, n).toString('utf8').trim();
  } catch {
    return '';
  }
}

/* ---------------- quick ---------------- */
function quick() {
  if (!needCf()) process.exit(1);
  console.log('\n  啟動臨時隧道（免登入）…');
  console.log('  ⚠ 網址每次啟動都會改變，僅適合臨時測試。');
  console.log(`  • 轉發到：http://localhost:${PORT}\n`);
  const p = spawn(CF, ['tunnel', '--url', `http://localhost:${PORT}`, '--no-autoupdate'], {
    cwd: ROOT, stdio: 'inherit',
  });
  p.on('exit', (c) => process.exit(c || 0));
}

/* ---------------- run ---------------- */
function runTunnel() {
  if (!needCf()) process.exit(1);
  const info = readTunnelInfo();
  if (!info) {
    console.error('\n  ✗ 尚未設定隧道。請先執行：npm run tunnel:setup\n');
    process.exit(1);
  }
  console.log(`\n  啟動隧道：${info.name}（${info.url}）\n`);
  const p = spawn(CF, ['tunnel', '--no-autoupdate', 'run', info.name], {
    cwd: ROOT, stdio: 'inherit',
  });
  p.on('exit', (c) => process.exit(c || 0));
}

/* ---------------- status ---------------- */
function status() {
  const info = readTunnelInfo();
  console.log('\n  Cloudflare Tunnel 狀態');
  console.log('  ─────────────────────────────────────────────────');
  console.log(`  cloudflared.exe  ${fs.existsSync(CF) ? '✓ 存在' : '✗ 不存在'}`);
  console.log(`  登入憑證         ${fs.existsSync(CF_CERT) ? '✓ 已登入' : '✗ 未登入'}`);
  if (info) {
    console.log(`  隧道名稱         ${info.name}`);
    console.log(`  隧道 ID          ${info.id}`);
    console.log(`  固定網址         ${info.url}`);
  } else {
    console.log('  隧道設定         ✗ 尚未設定（執行 npm run tunnel:setup）');
  }
  console.log('  ─────────────────────────────────────────────────\n');
  if (fs.existsSync(CF) && fs.existsSync(CF_CERT)) {
    const r = spawnSync(CF, ['tunnel', 'list'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status === 0 && String(r.stdout).trim()) {
      console.log('  已建立的隧道：');
      console.log(String(r.stdout).split(/\r?\n/).map((l) => '    ' + l).join('\n'));
      console.log('');
    }
  }
}

/* ---------------- url ---------------- */
function url() {
  const info = readTunnelInfo();
  console.log(info ? info.url : '');
}

/* ---------------- 主流程 ---------------- */
if (cmd === 'setup') setup();
else if (cmd === 'quick') quick();
else if (cmd === 'run') runTunnel();
else if (cmd === 'status') status();
else if (cmd === 'url') url();
else {
  console.log('\n  用法：');
  console.log('    node scripts/tunnel.js setup     一次性設定（登入 + 建立隧道 + 綁定網域）');
  console.log('    node scripts/tunnel.js run       啟動隧道');
  console.log('    node scripts/tunnel.js quick     臨時網址（免登入，網址會變）');
  console.log('    node scripts/tunnel.js status    檢查狀態');
  console.log('    node scripts/tunnel.js url       印出固定網址\n');
}
