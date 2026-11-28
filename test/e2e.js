/**
 * 端到端流程測試（直接呼叫 API）
 * node test/e2e.js
 */
const BASE = process.env.BASE || 'http://localhost:8000';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

async function call(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { status: r.status, data: j };
}
const login = async (u, p) => (await call('/api/auth/login', { method: 'POST', body: { username: u, password: p } })).data;

(async () => {
  console.log('\n=== 1. 登入與權限 ===');
  const admin = await login('admin', 'Admin@123');
  ok(admin.token, '管理員登入成功');
  const approver = await login('approver1', 'Staff@123');
  ok(approver.token, '審核員登入成功');
  const gate = await login('gate1', 'Staff@123');
  ok(gate.token, '更亭員工登入成功');
  const parking = await login('parking1', 'Staff@123');
  ok(parking.token, '停車安排員登入成功');
  const teacher = await login('teacher1', 'Staff@123');
  ok(teacher.token, '教職員登入成功');
  const badPw = await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'x' } });
  ok(badPw.status === 401, '錯誤密碼被拒');
  const noAuth = await call('/api/visits');
  ok(noAuth.status === 401, '未登入不能讀取到訪紀錄');
  const gateToAdmin = await call('/api/admin/staff', { token: gate.token });
  ok(gateToAdmin.status === 403, '更亭員工不能存取員工管理');
  const teacherNoApprove = await call('/api/visits/1/approve', { method: 'POST', token: teacher.token });
  ok(teacherNoApprove.status === 403, '教職員不能審核訪客');

  console.log('\n=== 2. 訪客登記 ===');
  const info = (await call('/api/public/info')).data;
  const hosts = (await call('/api/public/hosts')).data;
  ok(info.today && info.tomorrow, '公開資訊可取');
  ok(hosts.length > 0, '受訪教職員名單可取（公開）');
  ok(!('username' in hosts[0]), '公開名單不含登入資料');
  ok(!('password_hash' in hosts[0]), '公開名單不含密碼雜湊');

  const tooFar = await call('/api/public/visits', {
    method: 'POST',
    body: { name: '測試訪客', phone: '91234567', visit_date: '2026-12-20', purpose: '測試', host_id: hosts[0].id },
  });
  ok(tooFar.status === 400, '超出可登記日期被拒（只可今日／下一天）');

  const past = await call('/api/public/visits', {
    method: 'POST',
    body: { name: '測試訪客', phone: '91234567', visit_date: '2026-01-01', purpose: '測試', host_id: hosts[0].id },
  });
  ok(past.status === 400, '過往日期被拒');

  const missing = await call('/api/public/visits', { method: 'POST', body: { name: '' } });
  ok(missing.status === 400, '必填欄位缺失被拒');

  const v1 = await call('/api/public/visits', {
    method: 'POST',
    body: {
      name: '陳小明', phone: '91234567', org: '陳氏工程', visitor_type: 'vendor',
      visit_date: info.today, expect_time: '10:30', purpose: '維修冷氣',
      host_id: hosts[0].id, party_size: 2, vehicle: 1, plate_no: 'ab1234', vehicle_type: '貨車',
    },
  });
  ok(v1.status === 200 && v1.data.ref_no, `訪客登記成功（${v1.data.ref_no}）`);

  const v2 = await call('/api/public/visits', {
    method: 'POST',
    body: { name: '李美儀', phone: '98765432', visitor_type: 'parent', visit_date: info.tomorrow, expect_time: '15:00', purpose: '會見班主任', host_id: hosts[hosts.length - 1].id },
  });
  ok(v2.status === 200, `下一天登記成功（${v2.data.ref_no}）`);

  console.log('\n=== 3. 狀態限制 ===');
  const earlyIn = await call('/api/gate/verify', { method: 'POST', token: gate.token, body: { payload: 'nothing' } });
  ok(earlyIn.data.result === 'invalid', '無效二維碼被識別');

  console.log('\n=== 4. 訪客查詢（需要登記編號 + 電話）===');
  const lookBad = await call('/api/public/visits/lookup', { method: 'POST', body: { ref_no: v1.data.ref_no, phone: '0000' } });
  ok(lookBad.status === 403, '電話不符不能查詢');
  const lookOk = await call('/api/public/visits/lookup', { method: 'POST', body: { ref_no: v1.data.ref_no, phone: '91234567' } });
  ok(lookOk.data.status === 'pending', '查詢返回待審核狀態');
  ok(!lookOk.data.qr_payload, '未核准時不提供二維碼');

  console.log('\n=== 5. 初步審核 ===');
  const approve = await call(`/api/visits/${v1.data.id}/approve`, { method: 'POST', token: approver.token });
  ok(approve.data.ok && approve.data.approve_token, '審核員核准並產生 token');
  const lookAfter = await call('/api/public/visits/lookup', { method: 'POST', body: { ref_no: v1.data.ref_no, phone: '91234567' } });
  ok(!!lookAfter.data.qr_payload, '核准後訪客可取得二維碼內容');
  const doubleApprove = await call(`/api/visits/${v1.data.id}/approve`, { method: 'POST', token: approver.token });
  ok(doubleApprove.status === 400, '重複核准被拒');

  console.log('\n=== 6. 停車安排 ===');
  const pkList = await call('/api/parking?status=pending', { token: parking.token });
  ok(pkList.data.length >= 1, '停車待辦清單有資料');
  ok(pkList.data[0].plate_no === 'AB1234', '車牌自動轉大寫');
  const pkSet = await call(`/api/visits/${v1.data.id}/parking`, {
    method: 'POST', token: parking.token, body: { action: 'arrange', slot: 'P-03', note: '有蓋車位，離開前到更亭登記' },
  });
  ok(pkSet.data.ok, '停車安排成功');
  const gateDenied = await call(`/api/visits/${v1.data.id}/parking`, { method: 'POST', token: gate.token, body: { action: 'arrange' } });
  ok(gateDenied.status === 403, '更亭員工無權安排停車');

  console.log('\n=== 7. 更亭掃碼入場 ===');
  const qr = (await call(`/api/visits/${v1.data.id}/qr`, { token: gate.token })).data;
  ok(qr.dataUrl && qr.labelUrl, '二維碼圖生成成功');
  const verify = await call('/api/gate/verify', { method: 'POST', token: gate.token, body: { payload: qr.token } });
  ok(verify.data.ok && verify.data.visit.plate_no === 'AB1234', '掃碼核對通過並顯示車牌');
  ok(verify.data.visit.parking_slot === 'P-03', '更亭可見車位安排');
  const checkin = await call('/api/gate/checkin', { method: 'POST', token: gate.token, body: { id: v1.data.id, gate: '正門更亭' } });
  ok(checkin.data.visit.status === 'checked_in', '確認入場成功');

  const reScan = await call('/api/gate/verify', { method: 'POST', token: gate.token, body: { payload: qr.token } });
  ok(reScan.data.result === 'already_in', '重複掃碼提示已入場');

  console.log('\n=== 8. 標籤列印 ===');
  const label = await call(`/api/visits/${v1.data.id}/label`, { token: gate.token });
  ok(label.data.name === '陳小明' && label.data.host, '標籤資料完整');
  ok(!!label.data.qr_payload, '標籤含離場用二維碼內容');
  const printed = await call(`/api/visits/${v1.data.id}/label/printed`, { method: 'POST', token: gate.token });
  ok(printed.data.ok, '標籤列印記錄成功');

  const labelPending = await call(`/api/visits/${v2.data.id}/label`, { token: gate.token });
  ok(labelPending.status === 400, '未入場不能列印標籤');

  console.log('\n=== 9. 掃標籤離場 ===');
  const outWrong = await call('/api/gate/checkout', { method: 'POST', token: gate.token, body: { payload: 'garbage' } });
  ok(outWrong.data.result === 'invalid', '無效標籤被拒');
  const outTry = await call('/api/gate/checkout', { method: 'POST', token: gate.token, body: { payload: label.data.qr_payload } });
  ok(outTry.data.ok && outTry.data.visit.status === 'checked_out', '掃描標籤完成離場');
  const outAgain = await call('/api/gate/checkout', { method: 'POST', token: gate.token, body: { payload: label.data.qr_payload } });
  ok(outAgain.data.result === 'already_out', '重複離場被識別');

  console.log('\n=== 10. 待審核訪客不能入場 ===');
  const v3 = await call('/api/public/visits', {
    method: 'POST',
    body: { name: '黃志豪', phone: '61112222', visit_date: info.today, purpose: '送文件', host_id: hosts[0].id },
  });
  const pendList = await call(`/api/visits?id=${v3.data.id}`, { token: gate.token });
  const pendVisit = (await call('/api/visits/' + v3.data.id, { token: gate.token })).data;
  ok(pendVisit.status === 'pending', '新登記為待審核');
  const v3approve = await call(`/api/visits/${v3.data.id}/approve`, { method: 'POST', token: approver.token });
  const v3qr = (await call(`/api/visits/${v3.data.id}/qr`, { token: gate.token })).data;
  const v3out = await call('/api/gate/checkout', { method: 'POST', token: gate.token, body: { payload: v3qr.token } });
  ok(v3out.data.result === 'not_in', '未入場不能辦離場');

  console.log('\n=== 11. 訪客黑名單 ===');
  const blacklist = await call('/api/admin/visitors/' + 1, { method: 'PATCH', token: admin.token, body: { status: 'blacklist' } });
  ok(blacklist.data.ok, '設定黑名單成功');
  const blTry = await call('/api/public/visits', {
    method: 'POST',
    body: { name: '陳小明', phone: '91234567', visit_date: info.today, purpose: '再訪', host_id: hosts[0].id },
  });
  ok(blTry.status === 403, '黑名單訪客不能再登記');
  await call('/api/admin/visitors/1', { method: 'PATCH', token: admin.token, body: { status: 'active' } });

  console.log('\n=== 12. 員工與角色管理 ===');
  const uname = 't' + Date.now();
  const newStaff = await call('/api/admin/staff', {
    method: 'POST', token: admin.token,
    body: { name: '測試員工', username: uname, department: '測試組', role_id: 3 },
  });
  ok(newStaff.data.ok && !!newStaff.data.temp_password, '新增員工並取得初始密碼');
  const dup2 = await call('/api/admin/staff', { method: 'POST', token: admin.token, body: { name: 'X', username: uname, role_id: 3 } });
  ok(dup2.status === 400, '重複帳號被拒');
  const newLogin = await login(uname, newStaff.data.temp_password);
  ok(!!(newLogin && newLogin.token), '新員工可登入（temp=' + String(newStaff.data.temp_password).length + '）');
  ok(!!(newLogin && newLogin.must_change_pw === true), '新員工首次登入須更改密碼');
  const roleUpdate = await call('/api/admin/roles/4', { method: 'PUT', token: admin.token, body: { permissions: ['visitor.view', 'parking.arrange', 'special.handle', 'label.print'] } });
  ok(roleUpdate.data.ok, '角色權限更新成功');
  const adminRoleEdit = await call('/api/admin/roles/1', { method: 'PUT', token: admin.token, body: { permissions: [] } });
  ok(adminRoleEdit.status === 400, '系統管理員角色不可被降權');

  console.log('\n=== 13. 稽核與統計 ===');
  const audit = (await call('/api/admin/audit', { token: admin.token })).data;
  ok(audit.length > 10, `稽核日誌有 ${audit.length} 筆`);
  ok(audit.some((a) => a.action === 'gate.checkin'), '入場操作已記錄');
  ok(audit.some((a) => a.action === 'label.print'), '標籤列印已記錄');
  const gateAudit = await call('/api/admin/audit', { token: gate.token });
  ok(gateAudit.status === 403, '更亭員工不能看稽核日誌');
  const stats = (await call('/api/admin/stats', { token: admin.token })).data;
  ok(typeof stats.today_total === 'number', `統計可取（今日 ${stats.today_total} 筆）`);
  const today = (await call('/api/gate/today', { token: gate.token })).data;
  ok(Array.isArray(today.approved) && Array.isArray(today.inside), '更亭今日看板可取');

  console.log('\n=== 14. 頁面可達 ===');
  for (const p of ['/', '/visitor', '/gate', '/admin', '/login', '/label/1']) {
    const r = await fetch(BASE + p);
    ok(r.ok && (await r.text()).includes('<!DOCTYPE html>'), `頁面 ${p} 可載入`);
  }

  console.log(`\n────────────────────────────\n通過 ${pass}　失敗 ${fail}\n`);
  process.exit(fail ? 1 : 0);
})();
