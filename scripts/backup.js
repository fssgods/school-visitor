'use strict';
/**
 * 資料庫備份（只備份 SQLite 主檔，使用 sqlite 線上備份 API，確保一致性）
 *   node scripts/backup.js            備份到 backups/
 *   node scripts/backup.js <目標路徑>
 */
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const env = {};
if (fs.existsSync(path.join(ROOT, '.env'))) {
  for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
}
const src = path.resolve(ROOT, env.DB_PATH || './data/school-visitor.db');
if (!fs.existsSync(src)) {
  console.error('✗ 找不到資料庫：' + src);
  process.exit(1);
}

// 用本地時間命名，學校人員看檔名就能對應日期
const pad2 = (n) => String(n).padStart(2, '0');
const d0 = new Date();
const stamp = `${d0.getFullYear()}-${pad2(d0.getMonth() + 1)}-${pad2(d0.getDate())}_${pad2(d0.getHours())}${pad2(d0.getMinutes())}${pad2(d0.getSeconds())}`;
let dest;
if (process.argv[2]) {
  dest = path.resolve(process.argv[2]);
} else {
  const dir = path.join(ROOT, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  dest = path.join(dir, `school-visitor-${stamp}.db`);
}

const db = new Database(src, { readonly: true });
db.backup(dest).then(() => {
  db.close();
  const size = fs.statSync(dest).size;
  console.log(`✓ 備份完成：${dest}`);
  console.log(`  大小：${(size / 1024).toFixed(1)} KB`);
}).catch((e) => {
  db.close();
  console.error('✗ 備份失敗：' + e.message);
  process.exit(1);
});
