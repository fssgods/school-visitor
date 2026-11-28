'use strict';
/**
 * 開機自動啟動安裝工具（Windows）
 *
 *   node scripts/install-autostart.js            安裝（系統 + 隧道）
 *   node scripts/install-autostart.js --uninstall 移除
 *   node scripts/install-autostart.js --status    查看目前狀態
 *
 * 做法：在「啟動」資料夾放 .vbs 隱藏啟動器，開機登入後無視窗執行
 *   • 不需要管理員權限
 *   • 不修改登錄檔
 *   • 移除時只需刪除檔案，完全可逆
 *
 * 為何不用「工作排程器」？
 *   工作排程器的「開機時觸發」需要管理員權限，且必須設定「無論使用者是否登入」，
 *   在學校電腦上常被群組原則封鎖。使用「啟動」資料夾最穩定。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const STARTUP = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const VBS_NAME = 'SchoolVisitorSystem.vbs';
const VBS_PATH = path.join(STARTUP, VBS_NAME);
const LOG_DIR = path.join(ROOT, 'logs');
const CLOUDFLARED = path.join(ROOT, 'cloudflared.exe');
const TUNNEL_NAME = process.env.TUNNEL_NAME || 'school-visitor';

const arg = (process.argv[2] || '').toLowerCase();

function isWindows() {
  return process.platform === 'win32';
}

/** 產生 .vbs：以隱藏視窗啟動 node 與 cloudflared */
function buildVbs() {
  const startJs = path.join(ROOT, 'scripts', 'start.js');
  const nodeExe = process.execPath;
  const lines = [
    "' 學校訪客登記系統 — 開機自動啟動（由 install-autostart.js 產生）",
    "' 移除方法：node scripts/install-autostart.js --uninstall",
    'Option Explicit',
    'Dim sh, sh2, fso',
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    `sh.CurrentDirectory = "${ROOT}"`,
    '',
    "' ── 1) 啟動網頁伺服器（含 HTTPS）─────────────────────",
    `sh.Run "cmd /c set HTTPS=1&& ""${nodeExe}"" ""${startJs}"" >> ""${path.join(LOG_DIR, 'server.log')}"" 2>&1", 0, False`,
    '',
    "' ── 2) 等 8 秒讓伺服器就緒，再啟動 Cloudflare 隧道 ──",
    'WScript.Sleep 8000',
    `If fso.FileExists("${CLOUDFLARED}") Then`,
    `  sh.Run "cmd /c ""${CLOUDFLARED}"" tunnel run ${TUNNEL_NAME} >> ""${path.join(LOG_DIR, 'tunnel.log')}"" 2>&1", 0, False`,
    'End If',
  ];
  return lines.join('\r\n');
}

function status() {
  const vbsExists = fs.existsSync(VBS_PATH);
  const cfExists = fs.existsSync(CLOUDFLARED);
  console.log('\n  開機自動啟動狀態');
  console.log('  ─────────────────────────────────────────────');
  console.log(`  平台            ${process.platform}`);
  console.log(`  啟動資料夾      ${STARTUP}`);
  console.log(`  啟動器檔案      ${vbsExists ? '✓ 已安裝' : '✗ 未安裝'}  ${VBS_PATH}`);
  console.log(`  cloudflared.exe ${cfExists ? '✓ 存在' : '✗ 不存在（隧道不會啟動）'}`);
  console.log(`  系統根目錄      ${ROOT}`);
  console.log(`  日誌目錄        ${LOG_DIR}${fs.existsSync(LOG_DIR) ? '（已存在）' : '（尚未建立）'}`);
  console.log('  ─────────────────────────────────────────────\n');
  if (vbsExists) {
    console.log('  提示：移除請執行  node scripts/install-autostart.js --uninstall\n');
  } else {
    console.log('  提示：安裝請執行  node scripts/install-autostart.js\n');
  }
}

function install() {
  if (!isWindows()) {
    console.error('  ✗ 此工具僅支援 Windows。macOS / Linux 請用 systemd 或 launchd。');
    process.exit(1);
  }
  if (!fs.existsSync(STARTUP)) {
    console.error(`  ✗ 找不到「啟動」資料夾：${STARTUP}`);
    console.error('    請確認以一般使用者身分執行（不要用管理員帳戶）。');
    process.exit(1);
  }
  fs.mkdirSync(LOG_DIR, { recursive: true });

  // 寫入時用 UTF-16LE + BOM，VBS 才不會把中文註解讀成亂碼
  const content = '\uFEFF' + buildVbs();
  fs.writeFileSync(VBS_PATH, content, 'utf16le');

  console.log('\n  ✓ 已安裝開機自動啟動');
  console.log(`    啟動器：${VBS_PATH}`);

  if (!fs.existsSync(CLOUDFLARED)) {
    console.log('\n  ⚠ 尚未放入 cloudflared.exe');
    console.log('    目前只會啟動網頁伺服器，校外訪客無法連線。');
    console.log(`    請把 cloudflared.exe 放到：${CLOUDFLARED}`);
    console.log('    下載：https://github.com/cloudflare/cloudflared/releases/latest');
    console.log('          選 cloudflared-windows-amd64.exe，改名為 cloudflared.exe');
  }

  // 檢查憑證
  if (!fs.existsSync(path.join(ROOT, 'cert.pem')) || !fs.existsSync(path.join(ROOT, 'key.pem'))) {
    console.log('\n  • 尚未產生 HTTPS 憑證，首次啟動時會自動產生（需 1-2 分鐘）');
  }

  console.log('\n  下次開機（或重新登入）後，系統會自動在背景啟動。');
  console.log('  想現在立即測試，請直接雙擊執行：');
  console.log(`    ${VBS_PATH}`);
  console.log('\n  日誌位置：');
  console.log(`    ${path.join(LOG_DIR, 'server.log')}`);
  console.log(`    ${path.join(LOG_DIR, 'tunnel.log')}\n`);
}

function uninstall() {
  if (!fs.existsSync(VBS_PATH)) {
    console.log('\n  • 未安裝開機自動啟動，無需移除。\n');
    return;
  }
  fs.unlinkSync(VBS_PATH);
  console.log('\n  ✓ 已移除開機自動啟動');
  console.log(`    已刪除：${VBS_PATH}\n`);
}

if (arg === '--status' || arg === '-s') status();
else if (arg === '--uninstall' || arg === '-u') uninstall();
else if (!arg) install();
else {
  console.log('\n  用法：');
  console.log('    node scripts/install-autostart.js              安裝');
  console.log('    node scripts/install-autostart.js --status     查看狀態');
  console.log('    node scripts/install-autostart.js --uninstall  移除\n');
}
