'use strict';
/**
 * 重設資料庫（保留設定與員工帳戶，或全部清除）
 *   node scripts/reset-db.js --all     全部重新建立（連同員工帳戶）
 *   node scripts/reset-db.js           只清空到訪紀錄
 */
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.join(__dirname, '..');
const env = {};
if (fs.existsSync(path.join(ROOT, '.env'))) {
  for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
}
const DB = path.resolve(ROOT, env.DB_PATH || './data/school-visitor.db');
const all = process.argv.includes('--all');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(
  all ? `確定要刪除整個資料庫（${path.basename(DB)}）並重新建立？輸入 YES 確認：` : `確定要清空所有到訪紀錄？輸入 YES 確認：`,
  (ans) => {
    rl.close();
    if (ans.trim().toUpperCase() !== 'YES') {
      console.log('已取消。');
      return;
    }
    const { db } = require(path.join(ROOT, 'server', 'db.js'));
    if (all) {
      db.exec(`
        DELETE FROM gate_pass_logs; DELETE FROM audit_logs; DELETE FROM visits;
        DELETE FROM visitors; DELETE FROM staff; DELETE FROM roles;
        DELETE FROM system_settings WHERE key <> 'jwt_secret';
      `);
      db.close();
      for (const f of [DB, DB + '-wal', DB + '-shm']) {
        try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
      }
      console.log('✓ 資料庫已重設。下次啟動會重新建立示範帳戶。');
    } else {
      db.exec('DELETE FROM gate_pass_logs; DELETE FROM visits; DELETE FROM audit_logs;');
      console.log('✓ 到訪紀錄已清空（員工帳戶及設定保留）。');
    }
    process.exit(0);
  }
);
