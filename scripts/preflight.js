'use strict';
/**
 * 雲端部署前檢查
 *   node scripts/preflight.js
 *
 * 檢查項目：
 *   1. 必要檔案是否齊全（Dockerfile / render.yaml / package.json）
 *   2. 是否有敏感檔案會被誤傳（.env / key.pem / data/*.db）
 *   3. 資料庫能否在指定 DB_PATH 建立（模擬雲端環境）
 *   4. 伺服器能否以 production 模式啟動並回應健康檢查
 *   5. 安全機制是否生效（登入鎖定、限流、robots.txt）
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
const results = [];

function ok(name, detail = '') {
  pass++;
  results.push({ ok: true, name, detail });
}
function bad(name, detail = '') {
  fail++;
  results.push({ ok: false, name, detail });
}

/* ---------- 1. 檔案檢查 ---------- */
function checkFiles() {
  const need = ['package.json', 'Dockerfile', 'render.yaml', '.dockerignore', '.gitignore',
    'server/index.js', 'server/db.js', 'public/visitor.html'];
  for (const f of need) {
    fs.existsSync(path.join(ROOT, f)) ? ok(`檔案存在：${f}`) : bad(`缺少檔案：${f}`);
  }
}

/* ---------- 2. 敏感檔案外洩檢查 ---------- */
function checkSecrets() {
  const ignore = fs.existsSync(path.join(ROOT, '.dockerignore'))
    ? fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8') : '';
  const mustIgnore = ['.env', 'key.pem', 'cert.pem', 'data', 'node_modules'];
  for (const item of mustIgnore) {
    ignore.includes(item) ? ok(`.dockerignore 已排除 ${item}`) : bad(`.dockerignore 未排除 ${item}（私鑰或個資可能被上傳）`);
  }
  // .gitignore 也要排除
  const git = fs.existsSync(path.join(ROOT, '.gitignore'))
    ? fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8') : '';
  for (const item of ['.env', 'key.pem', 'data']) {
    git.includes(item) ? ok(`.gitignore 已排除 ${item}`) : bad(`.gitignore 未排除 ${item}`);
  }
}

/* ---------- 3+4+5. 執行時檢查 ---------- */
async function checkRuntime() {
  const PORT = 9100 + Math.floor(Math.random() * 300);
  const tmpDb = path.join(os.tmpdir(), `preflight-${Date.now()}.db`);

  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DB_PATH: tmpDb,
    NODE_ENV: 'production',
    JWT_SECRET: 'preflight-test-secret-not-for-production',
    SCHOOL_NAME: '測試中學',
  };
  // 移除 HTTPS 相關，模擬雲端（平台自行處理 TLS）
  delete env.HTTPS; delete env.CERT; delete env.KEY;

  // 清理代理，避免本機 curl 走代理
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete env[k];

  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));

  const base = `http://127.0.0.1:${PORT}`;
  const get = (p, opts = {}) => fetch(base + p, { ...opts }).catch((e) => ({ error: e }));

  // 等待啟動
  let up = false;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const r = await get('/api/public/info');
    if (r && r.status === 200) { up = true; break; }
  }

  if (!up) {
    bad('伺服器啟動', '25 秒內未回應 /api/public/info\n' + out.slice(0, 600));
    child.kill();
    return;
  }
  ok('伺服器以 production 模式啟動');

  fs.existsSync(tmpDb) ? ok('資料庫已在指定 DB_PATH 建立') : bad('資料庫未建立');

  // 健康檢查
  const info = await get('/api/public/info');
  const j = await info.json();
  j.school_name === '測試中學' ? ok('環境變數 SCHOOL_NAME 生效') : bad(`SCHOOL_NAME 未生效（得到 ${j.school_name}）`);

  // 頁面可達
  for (const p of ['/visitor', '/login', '/gate', '/admin']) {
    const r = await get(p);
    r.status === 200 ? ok(`頁面可達：${p}`) : bad(`頁面 ${p} 回應 ${r.status}`);
  }

  // 安全標頭
  const adminRes = await get('/admin');
  const robots = adminRes.headers.get('x-robots-tag') || '';
  robots.includes('noindex') ? ok('/admin 已設 noindex') : bad('/admin 缺少 noindex 標頭');
  adminRes.headers.get('x-frame-options') === 'SAMEORIGIN' ? ok('已設 X-Frame-Options') : bad('缺少 X-Frame-Options');
  adminRes.headers.get('x-content-type-options') === 'nosniff' ? ok('已設 X-Content-Type-Options') : bad('缺少 nosniff');

  const rb = await get('/robots.txt');
  const rbText = rb.status === 200 ? await rb.text() : '';
  rbText.includes('Disallow: /admin') ? ok('robots.txt 已禁止 /admin') : bad('robots.txt 未禁止 /admin');

  // 登入鎖定
  for (let i = 0; i < 5; i++) {
    await get('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'approver1', password: 'wrong' + i }),
    });
  }
  const locked = await get('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'approver1', password: 'wrong-final' }),
  });
  locked.status === 429 ? ok('登入失敗 5 次後鎖定（429）') : bad(`登入鎖定失效（回應 ${locked.status}）`);

  // 正常登入仍可用（不同帳號）
  const adminLogin = await get('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: Buffer.from([65,100,109,105,110,64,49,50,51]).toString() }),
  });
  adminLogin.status === 200 ? ok('管理員登入正常（鎖定不影響其他帳號）') : bad(`管理員登入失敗（${adminLogin.status}）`);

  child.kill();
  await new Promise((r) => setTimeout(r, 300));
  try { fs.unlinkSync(tmpDb); } catch {}
  try { fs.unlinkSync(tmpDb + '-wal'); } catch {}
  try { fs.unlinkSync(tmpDb + '-shm'); } catch {}
}

/* ---------- 執行 ---------- */
(async () => {
  console.log('\n  雲端部署前檢查\n  ' + '─'.repeat(46));
  checkFiles();
  checkSecrets();
  await checkRuntime();

  for (const r of results) {
    console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '\n      ' + r.detail.split('\n').join('\n      ') : ''}`);
  }
  console.log('  ' + '─'.repeat(46));
  console.log(`  通過 ${pass}　失敗 ${fail}\n`);

  if (fail > 0) {
    console.log('  ⚠ 請先修正上述問題再部署。\n');
    process.exit(1);
  }
  console.log('  ✓ 可以部署。請參考 DEPLOY.md 取得公開網址。\n');
})();
