// 更亭完整流程測試（含標籤列印頁面檢查）
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.BASE || 'http://127.0.0.1:8000';
const OUT = path.join(__dirname, '..', 'shots');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  // 1. 更亭登入
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await p.fill('#u', 'gate1');
  await p.fill('#p', 'Staff@123');
  await p.click('#btn');
  await p.waitForTimeout(1500);

  // 2. 取得已核准訪客的 token
  const loginRes = await p.evaluate(async () => {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'approver1', password: 'Staff@123' }) });
    return r.json();
  });
  const visits = await p.evaluate(async (t) => {
    const r = await fetch('/api/visits?status=approved', { headers: { Authorization: 'Bearer ' + t } });
    return r.json();
  }, loginRes.token);
  const v = visits[0];
  console.log('已核准訪客:', v.visitor_name, v.ref_no);
  const qr = await p.evaluate(async (id) => {
    const r = await fetch('/api/visits/' + id + '/qr', { headers: { Authorization: 'Bearer ' + window.localStorage.getItem('sv_token') } });
    return r.json();
  }, v.id);

  // 3. 模擬掃碼：輸入 token
  await p.fill('#manualCode', qr.token);
  await p.click('#manualGo');
  await p.waitForSelector('#doIn', { timeout: 8000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, '14-gate-verified.png') });
  console.log('  📸 14-gate-verified');

  // 4. 確認入場
  await p.click('#doIn');
  await p.waitForSelector('text=已入場', { timeout: 8000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, '15-gate-checkedin.png') });
  console.log('  📸 15-gate-checkedin');

  // 5. 開啟標籤列印頁
  const labelPage = await ctx.newPage();
  await labelPage.goto(BASE + '/label/' + v.id + '?auto=1&noprint=1', { waitUntil: 'networkidle' });
  await labelPage.waitForSelector('.label .qr img', { timeout: 8000 });
  await labelPage.waitForTimeout(600);
  await labelPage.screenshot({ path: path.join(OUT, '16-label.png'), fullPage: true });
  console.log('  📸 16-label');

  // 6. 掃標籤離場
  await p.click('#tabOut');
  await p.waitForTimeout(400);
  await p.fill('#manualCode', qr.labelPayload);
  await p.click('#manualGo');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: path.join(OUT, '17-gate-checkout.png') });
  console.log('  📸 17-gate-checkout');

  const state = await p.evaluate(async () => {
    const t = window.localStorage.getItem('sv_token');
    const r = await fetch('/api/gate/today', { headers: { Authorization: 'Bearer ' + t } });
    return r.json();
  });
  console.log('場內人數:', state.inside.length, '已離場:', state.out.length);

  console.log('\n錯誤數:', errors.length);
  errors.slice(0, 10).forEach((e) => console.log('  !', e));
  await browser.close();
})();
