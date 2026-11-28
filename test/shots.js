// 介面截圖：node test/shots.js
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.BASE || 'http://127.0.0.1:8000';
const OUT = path.join(__dirname, '..', 'shots');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // 桌面
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 });
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  const shot = async (name, full = false) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });
    console.log('  📸', name);
  };

  // 首頁
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await shot('01-home');

  // 訪客登記頁（手機尺寸）
  const m = await browser.newPage({ viewport: { width: 414, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  m.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
  await m.goto(BASE + '/visitor', { waitUntil: 'networkidle' });
  await m.screenshot({ path: path.join(OUT, '02-visitor-form.png'), fullPage: true });
  console.log('  📸 02-visitor-form');

  // 填表並提交
  await m.fill('#f_name', '陳大文');
  await m.fill('#f_phone', '98761234');
  await m.fill('#f_org', '大文工程有限公司');
  await m.selectOption('#f_type', 'vendor');
  await m.fill('#f_time', '10:30').catch(() => {});
  await m.fill('#f_expect_time', '10:30');
  await m.fill('#f_purpose', '到校維修禮堂冷氣系統');
  await m.selectOption('#f_host', { index: 1 });
  await m.click('label.chip:has(input[value="1"])');
  await m.fill('#f_plate', 'AB 1234');
  await m.waitForTimeout(200);
  await m.screenshot({ path: path.join(OUT, '03-visitor-filled.png'), fullPage: true });
  console.log('  📸 03-visitor-filled');

  await m.click('#submitBtn');
  await m.waitForSelector('#doneCard', { state: 'visible', timeout: 5000 });
  const refNo = (await m.textContent('#doneRef')).trim();
  console.log('  登記編號:', refNo);
  await m.screenshot({ path: path.join(OUT, '04-visitor-done.png'), fullPage: true });
  console.log('  📸 04-visitor-done');

  // 登入後台
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await shot('05-login');
  await page.fill('#u', 'admin');
  await page.fill('#p', 'Admin@123');
  await page.click('#btn');
  await page.waitForURL('**/admin', { timeout: 8000 });
  await page.waitForSelector('.stat', { timeout: 8000 });
  await shot('06-admin-dashboard');

  // 訪客登記列表
  await page.goto(BASE + '/admin#visits', { waitUntil: 'networkidle' });
  await page.waitForSelector('table.t', { timeout: 8000 });
  await shot('07-admin-visits');

  // 打開詳情 → 核准
  await page.click('[data-open]');
  await page.waitForSelector('#apBtn', { timeout: 5000 });
  await shot('08-visit-detail');
  await page.click('#apBtn');
  await page.waitForTimeout(900);

  // 停車安排
  await page.goto(BASE + '/admin#parking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await shot('09-parking');

  // 員工管理 / 角色權限
  await page.goto(BASE + '/admin#staff', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await shot('10-staff');
  await page.goto(BASE + '/admin#roles', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await shot('11-roles', true);
  await page.goto(BASE + '/admin#qr', { waitUntil: 'networkidle' });
  await page.waitForSelector('.signin-qr img', { timeout: 8000 });
  await shot('12-signin-qr');

  // 更亭（iPad 尺寸）
  const ipad = await browser.newPage({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  ipad.on('pageerror', (e) => errors.push('ipad pageerror: ' + e.message));
  await ipad.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await ipad.fill('#u', 'gate1');
  await ipad.fill('#p', 'Staff@123');
  await ipad.click('#btn');
  await ipad.waitForTimeout(1800);
  const ipadUrl = ipad.url();
  console.log('  更亭登入後網址:', ipadUrl);
  if (!ipadUrl.includes('/gate')) await ipad.goto(BASE + '/gate', { waitUntil: 'networkidle' });
  await ipad.waitForTimeout(900);
  await ipad.screenshot({ path: path.join(OUT, '13-gate-idle.png') });
  console.log('  📸 13-gate-idle');

  console.log('\n錯誤數:', errors.length);
  errors.slice(0, 20).forEach((e) => console.log('  !', e));

  await browser.close();
})();
