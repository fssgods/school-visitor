'use strict';
/**
 * 上傳到 GitHub 輔助腳本
 *   node scripts/push-github.js https://github.com/使用者/repo.git
 *
 * 做的事：
 *   1. 檢查倉庫狀態、確認無敏感檔案
 *   2. 設定（或更新）origin remote
 *   3. 執行 git push -u origin main
 *
 * 推送時 Git Credential Manager 會自動彈出瀏覽器登入視窗。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const url = process.argv[2];

function git(args, opts = {}) {
  return spawnSync('git', args, {
    cwd: ROOT, encoding: 'utf8', shell: false, ...opts,
  });
}

function say(msg) { console.log('  ' + msg); }
function ok(msg) { console.log('  ✓ ' + msg); }
function bad(msg) { console.log('  ✗ ' + msg); }

console.log('\n  上傳到 GitHub\n  ' + '─'.repeat(50) + '\n');

/* ---------- 參數檢查 ---------- */
if (!url) {
  console.log('  用法：node scripts/push-github.js <倉庫網址>');
  console.log('');
  console.log('  範例：');
  console.log('    node scripts/push-github.js https://github.com/kinsonkong2025/school-visitor.git');
  console.log('');
  console.log('  倉庫網址在 https://github.com/new 建立後取得。\n');
  process.exit(1);
}

if (!/^https:\/\/github\.com\/[^/]+\/[^/]+?(\.git)?$/.test(url)) {
  bad('網址格式不正確');
  console.log('');
  console.log('  應為：https://github.com/使用者名稱/倉庫名稱.git');
  console.log('  你輸入：' + url + '\n');
  process.exit(1);
}

/* ---------- 1. 倉庫檢查 ---------- */
const isRepo = git(['rev-parse', '--git-dir']).status === 0;
if (!isRepo) {
  bad('這不是 git 倉庫，請先在此目錄執行 git init');
  process.exit(1);
}
ok('git 倉庫正常');

const branch = (git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout || '').trim();
if (branch !== 'main') {
  bad(`目前分支是 ${branch}，需為 main`);
  console.log('    執行：git branch -M main');
  process.exit(1);
}
ok('目前分支：main');

const dirty = git(['status', '--porcelain']).stdout.trim();
if (dirty) {
  bad('有未提交的變更，請先 commit');
  console.log('');
  for (const line of dirty.split('\n').slice(0, 10)) console.log('    ' + line);
  console.log('\n    執行：git add -A && git commit -m "更新說明"\n');
  process.exit(1);
}
ok('工作區乾淨（所有變更已提交）');

/* ---------- 2. 敏感檔案檢查 ---------- */
const tracked = (git(['ls-tree', '-r', '--name-only', 'HEAD']).stdout || '').split('\n').filter(Boolean);
const dangerous = tracked.filter((f) =>
  /(^|\/)\.env$/.test(f) ||
  /(^|\/)(key|cert)\.pem$/.test(f) ||
  /^data\//.test(f) ||
  /\.db(-wal|-shm)?$/.test(f)
);
if (dangerous.length) {
  bad('發現不應上傳的敏感檔案：');
  for (const f of dangerous) console.log('    ⚠ ' + f);
  console.log('\n    請從 git 移除：');
  console.log('      git rm --cached ' + dangerous.join(' '));
  console.log('    再提交一次。\n');
  process.exit(1);
}
ok(`已確認 ${tracked.length} 個檔案無敏感資料`);

const size = (git(['count-objects', '-vH']).stdout || '').match(/size-pack:\s*([\d.]+ \w+)/);
say(`倉庫大小：約 ${size ? size[1] : '小於 1 MB'}`);

/* ---------- 3. 設定 remote ---------- */
const repoUrl = url.replace(/\.git$/, '') + '.git';
const cur = (git(['remote', 'get-url', 'origin']).stdout || '').trim();

if (cur === repoUrl) {
  ok('origin 已設定為目標倉庫');
} else if (cur) {
  const r = git(['remote', 'set-url', 'origin', repoUrl]);
  if (r.status !== 0) { bad('更新 origin 失敗：' + r.stderr); process.exit(1); }
  ok(`origin 已更新：${cur} → ${repoUrl}`);
} else {
  const r = git(['remote', 'add', 'origin', repoUrl]);
  if (r.status !== 0) { bad('新增 origin 失敗：' + r.stderr); process.exit(1); }
  ok('origin 已設定：' + repoUrl);
}

/* ---------- 4. 推送 ---------- */
console.log('\n  ' + '─'.repeat(50));
console.log('  正在推送…（瀏覽器可能會彈出 GitHub 登入視窗，請授權）\n');

const push = git(['push', '-u', 'origin', 'main'], { stdio: 'inherit', encoding: undefined });

if (push.status === 0) {
  console.log('\n  ' + '─'.repeat(50));
  ok('推送成功！');
  console.log('');
  console.log('  你的倉庫：');
  console.log('    ' + repoUrl.replace(/\.git$/, ''));
  console.log('');
  console.log('  下一步：部署到 Render 取得公開網址');
  console.log('    1. 開啟 https://dashboard.render.com/blueprints');
  console.log('    2. New Blueprint Instance → 選此倉庫 → Apply');
  console.log('    3. 完成後得到 https://school-visitor-xxxx.onrender.com');
  console.log('');
  console.log('  詳細步驟見 GITHUB-SETUP.md 第三節。\n');
} else {
  console.log('\n  ' + '─'.repeat(50));
  bad('推送失敗');
  console.log('');
  console.log('  常見原因與解法：');
  console.log('');
  console.log('  【1】遠端有本地沒有的 commit（建立倉庫時勾了 README）');
  console.log('       → git push -u origin main --force');
  console.log('');
  console.log('  【2】未登入 GitHub');
  console.log('       → 清除舊憑證後重試：');
  console.log('         git credential-manager erase');
  console.log('         （輸入 protocol=https / host=github.com）');
  console.log('');
  console.log('  【3】倉庫不存在');
  console.log('       → 先到 https://github.com/new 建立');
  console.log('');
  console.log('  把上面的錯誤訊息貼給我看，我幫你判斷。\n');
  process.exit(1);
}
