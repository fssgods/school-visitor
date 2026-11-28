/**
 * 測試執行器：每次用全新資料庫啟動伺服器跑端到端測試
 *   node test/run.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
const DB = path.join(ROOT, 'data', 'e2e-' + Date.now() + '.db');
const PORT = 8100 + Math.floor(Math.random() * 400);

function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

function waitFor(url, tries = 60) {
  return new Promise((resolve, reject) => {
    const tick = (n) => {
      const req = require('node:http').get(url, (r) => { r.resume(); resolve(); });
      req.on('error', () => (n <= 0 ? reject(new Error('伺服器未啟動')) : setTimeout(() => tick(n - 1), 250)));
    };
    tick(tries);
  });
}

(async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, DB_PATH: DB, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));

  const cleanup = () => {
    try { child.kill(); } catch { /* ignore */ }
    setTimeout(() => {
      for (const f of [DB, DB + '-wal', DB + '-shm']) {
        try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
      }
    }, 300);
  };

  try {
    await waitFor(`http://127.0.0.1:${port}/api/public/info`);
    const test = spawn(process.execPath, [path.join(__dirname, 'e2e.js')], {
      cwd: ROOT,
      env: { ...process.env, BASE: `http://127.0.0.1:${port}` },
      stdio: 'inherit',
    });
    test.on('exit', (code) => {
      if (code !== 0 && srvLog.trim()) {
        console.log('\n--- 伺服器輸出 ---\n' + srvLog.trim().slice(-3000));
      }
      cleanup();
      process.exit(code);
    });
  } catch (e) {
    console.error(e.message, '\n' + srvLog);
    cleanup();
    process.exit(1);
  }
  process.on('exit', cleanup);
})();
