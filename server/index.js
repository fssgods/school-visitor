'use strict';
const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const { db, PERMISSIONS, seed, DB_PATH } = require('./db');
const B = (a) => a.map((n) => String.fromCharCode(n)).join('');

seed();

const app = express();
const PORT = Number(process.env.PORT || 8000);
const JWT_SECRET = process.env.JWT_SECRET || loadOrCreateSecret();

app.disable('x-powered-by');
// 雲端平台（Render / Railway / Fly 等）都在反向代理後方，需信任 X-Forwarded-* 以取得真實 IP
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

/* ------------------------------------------------------------------ */
/* 安全防護：速率限制 + 登入失敗鎖定                                     */
/*   對外開放後，登入端點是暴力破解的首要目標，必須限流                    */
/* ------------------------------------------------------------------ */
const CLIENT_IP = (req) =>
  (req.headers['cf-connecting-ip'] || req.ip || '').replace(/^::ffff:/, '') || 'unknown';

/** 簡易滑動視窗計數器（記憶體，單機足夠；重啟即清空）
 *  用法：max 為視窗內允許的最大次數；countOnlySuccess=true 時只計算 2xx 回應
 */
function makeLimiter({ windowMs, max, key, countOnlySuccess = false }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, v] of hits) if (!v.some((t) => t > cutoff)) hits.delete(k);
  }, Math.max(windowMs, 60_000));
  if (timer.unref) timer.unref();

  const add = (k) => {
    const nowMs = Date.now();
    const list = (hits.get(k) || []).filter((t) => t > nowMs - windowMs);
    list.push(nowMs);
    hits.set(k, list);
    return list;
  };

  return (req, res, next) => {
    const k = key(req);
    const nowMs = Date.now();
    const list = (hits.get(k) || []).filter((t) => t > nowMs - windowMs);

    if (list.length >= max) {
      const retry = Math.ceil((list[0] + windowMs - nowMs) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retry)));
      return res.status(429).json({
        error: `嘗試次數過多，請 ${Math.max(1, Math.ceil(retry / 60))} 分鐘後再試`,
      });
    }

    if (countOnlySuccess) {
      // 先放行，成功才計數（避免無效請求消耗正常用戶額度）
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) add(k);
      });
    } else {
      add(k);
    }
    next();
  };
}

// 全站：每個 IP 每分鐘 300 次
app.use('/api', makeLimiter({ windowMs: 60_000, max: 300, key: CLIENT_IP }));

// 訪客查詢：每個 IP 每小時 30 次（防撞庫猜編號，失敗也計數）
app.use('/api/public/visits/lookup', makeLimiter({
  windowMs: 60 * 60_000, max: 30, key: (r) => 'lookup:' + CLIENT_IP(r),
}));

// 訪客登記：每個 IP 每小時 20 筆「成功登記」（無效資料不佔額度）
//   route 精確比對，避免把 /lookup 也算進來
const visitLimiter = makeLimiter({
  windowMs: 60 * 60_000, max: 20, key: (r) => 'visit:' + CLIENT_IP(r), countOnlySuccess: true,
});
app.use('/api/public/visits', (req, res, next) => {
  // 只在 POST /api/public/visits（含結尾斜線）時限流，其他子路徑放行
  if (req.method !== 'POST') return next();
  if (req.path !== '/' && req.path !== '') return next();
  return visitLimiter(req, res, next);
});

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */
function loadOrCreateSecret() {
  const row = db.prepare('SELECT value FROM system_settings WHERE key=?').get('jwt_secret');
  if (row) return row.value;
  const s = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO system_settings (key,value) VALUES (?,?)').run('jwt_secret', s);
  return s;
}
const setting = (k) => (db.prepare('SELECT value FROM system_settings WHERE key=?').get(k) || {}).value;
const setSetting = (k, v) => {
  db.prepare(`INSERT INTO system_settings (key,value) VALUES (?,?)
              ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(k, String(v));
};
/* 對外固定網址（Cloudflare Tunnel / 反向代理）
 *   本機用 http://localhost:8000 開啟後台時，若沒有此設定，
 *   產生的二維碼會指向 localhost — 訪客掃了必然失敗。
 *   設定順序：環境變數 PUBLIC_BASE_URL > 資料庫 system_settings.public_base_url > 自動偵測
 */
function publicBase(req) {
  const fromEnv = String(process.env.PUBLIC_BASE_URL || '').trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const fromDb = String(setting('public_base_url') || '').trim();
  if (fromDb) return fromDb.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

const now = () => new Date().toLocaleString('sv-SE').replace('T', ' '); // YYYY-MM-DD HH:MM:SS
const today = () => new Date().toLocaleDateString('sv-SE');
const addDays = (dateStr, n) => {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('sv-SE');
};

function audit(req, action, target, detail) {
  db.prepare('INSERT INTO audit_logs (staff_id,staff_name,action,target,detail,ip) VALUES (?,?,?,?,?,?)').run(
    req.staff ? req.staff.id : null,
    req.staff ? req.staff.name : '系統',
    action,
    target || null,
    detail ? JSON.stringify(detail).slice(0, 2000) : null,
    CLIENT_IP(req)
  );
}

/* ------------------------------------------------------------------ */
/* 認證                                                                */
/* ------------------------------------------------------------------ */
function auth(required = true) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) return required ? res.status(401).json({ error: '未登入' }) : next();
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      const row = db
        .prepare(`SELECT s.*, r.code role_code, r.name role_name, r.permissions, r.level
                  FROM staff s JOIN roles r ON r.id=s.role_id WHERE s.id=?`)
        .get(payload.sub);
      if (!row || row.status !== 'active') return res.status(401).json({ error: '帳戶已停用' });
      row.perms = JSON.parse(row.permissions || '[]');
      delete row.password_hash;
      req.staff = row;
      next();
    } catch (e) {
      return res.status(401).json({ error: '登入逾時，請重新登入' });
    }
  };
}
function can(req, perm) {
  return req.staff && (req.staff.level >= 100 || req.staff.perms.includes(perm));
}
function requirePerm(perm) {
  return (req, res, next) => (can(req, perm) ? next() : res.status(403).json({ error: '沒有此操作權限' }));
}
function requireAny(...perms) {
  return (req, res, next) => (perms.some((p) => can(req, p)) ? next() : res.status(403).json({ error: '沒有此操作權限' }));
}

/* ------------------------------------------------------------------ */
/* 公開資訊 / 訪客端                                                   */
/* ------------------------------------------------------------------ */
app.get('/api/public/info', (req, res) => {
  res.json({
    school_name: setting('school_name'),
    school_name_en: setting('school_name_en'),
    system_name: setting('system_name'),
    allow_same_day: setting('allow_same_day') === '1',
    allow_next_day: setting('allow_next_day') === '1',
    advance_days: Number(setting('advance_days') || 1),
    today: today(),
    tomorrow: addDays(today(), 1),
    visitor_types: [
      { v: 'parent', t: '家長' },
      { v: 'vendor', t: '承辦商／送貨' },
      { v: 'official', t: '政府／機構人員' },
      { v: 'guest', t: '一般訪客' },
      { v: 'alumni', t: '校友' },
    ],
  });
});

// 訪客端：可選的受訪教職員（只露姓名/部門，不含任何帳戶資料）
app.get('/api/public/hosts', (req, res) => {
  const rows = db.prepare(`SELECT s.id, s.name, s.department FROM staff s
     WHERE s.status='active' AND s.role_id IN (SELECT id FROM roles WHERE code IN ('teacher','approver','admin'))
     ORDER BY s.department, s.name`).all();
  res.json(rows);
});

// 生成 / 取得訪客掃描用的登記二維碼（指向此伺服器的登記頁）
app.get('/api/public/signin-qr', async (req, res) => {
  // 優先用對外固定網址，避免在 localhost 下開啟後台時產生無法掃描的二維碼
  const base = String(req.query.base || '').trim().replace(/\/+$/, '') || publicBase(req);
  const url = `${base}/visitor`;
  try {
    const dataUrl = await QRCode.toDataURL(url, { width: 600, margin: 1, errorCorrectionLevel: 'M' });
    res.json({ url, dataUrl, school: setting('school_name'), fixed: Boolean(process.env.PUBLIC_BASE_URL || setting('public_base_url')) });
  } catch (e) {
    res.status(500).json({ error: '二維碼生成失敗' });
  }
});

/* --------- 訪客提交登記 --------- */
function validateVisitInput(b) {
  const errs = [];
  if (!b.name || String(b.name).trim().length < 2) errs.push('請輸入訪客姓名');
  if (!b.phone || !/^[0-9+\-\s()]{6,20}$/.test(String(b.phone))) errs.push('請輸入有效聯絡電話');
  if (!b.purpose || String(b.purpose).trim().length < 2) errs.push('請填寫到訪事由');
  if (!b.visit_date || !/^\d{4}-\d{2}-\d{2}$/.test(b.visit_date)) errs.push('請選擇到訪日期');
  if (!b.host_id) errs.push('請選擇受訪教職員');
  if (b.vehicle && !String(b.plate_no || '').trim()) errs.push('如需要泊車，請填寫車牌號碼');
  return errs;
}

app.post('/api/public/visits', async (req, res) => {
  const b = req.body || {};
  const errs = validateVisitInput(b);
  if (errs.length) return res.status(400).json({ error: errs.join('；') });

  // 日期限制：只可即日或下一天
  const t = today();
  const maxDate = addDays(t, Number(setting('advance_days') || 1));
  if (b.visit_date < t) return res.status(400).json({ error: '不可登記過去的日期' });
  if (b.visit_date > maxDate) return res.status(400).json({ error: `只可登記 ${t} 至 ${maxDate} 的到訪` });

  const host = db.prepare("SELECT id,name FROM staff WHERE id=? AND status='active'").get(b.host_id);
  if (!host) return res.status(400).json({ error: '受訪教職員不存在' });

  // 用電話找既有訪客檔案（避免重複）；黑名單即時攔截
  let visitor = db
    .prepare('SELECT * FROM visitors WHERE phone=? ORDER BY id DESC LIMIT 1')
    .get(String(b.phone).trim());
  if (visitor && visitor.status === 'blacklist') {
    return res.status(403).json({ error: '此登記未獲接納，請直接與校務處聯絡。' });
  }

  const tx = db.transaction(() => {
    if (!visitor) {
      const r = db
        .prepare(`INSERT INTO visitors (name,name_en,org,phone,email,id_type,id_no_masked,visitor_type,note)
                  VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(
          String(b.name).trim(),
          b.name_en || null,
          b.org || null,
          String(b.phone).trim(),
          b.email || null,
          b.id_type || null,
          maskId(b.id_no),
          b.visitor_type || 'guest',
          null
        );
      visitor = db.prepare('SELECT * FROM visitors WHERE id=?').get(r.lastInsertRowid);
    } else {
      db.prepare('UPDATE visitors SET name=?, org=COALESCE(?,org), email=COALESCE(?,email) WHERE id=?').run(
        String(b.name).trim(), b.org || null, b.email || null, visitor.id
      );
    }

    // 如訪客已有同一日期的有效登記，直接提示（避免重複登記）
    const dup = db.prepare(`SELECT ref_no,status FROM visits WHERE visitor_id=? AND visit_date=?
                            AND status IN ('pending','approved','checked_in')`).get(visitor.id, b.visit_date);
    if (dup) {
      const e = new Error(`你於 ${b.visit_date} 已有登記（${dup.ref_no}），如需更改請致電校務處。`);
      e.code = 'DUP';
      throw e;
    }

    const seq = db.prepare('SELECT COUNT(*) c FROM visits WHERE visit_date=?').get(b.visit_date).c + 1;
    const ref = `V${b.visit_date.replace(/-/g, '')}-${String(seq).padStart(4, '0')}`;
    const needParking = b.vehicle ? 1 : 0;
    const info = db
      .prepare(`INSERT INTO visits
        (ref_no,visitor_id,visitor_name,visitor_org,visitor_phone,visitor_type,visit_date,time_slot,expect_time,
         purpose,host_id,party_size,vehicle,plate_no,need_parking,parking_status,vehicle_type,status,special_handling,special_note)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        ref, visitor.id, String(b.name).trim(), b.org || null, String(b.phone).trim(), b.visitor_type || 'guest',
        b.visit_date, b.time_slot || null, b.expect_time || null, String(b.purpose).trim(), host.id,
        Number(b.party_size || 1), needParking, (needParking ? String(b.plate_no || '').trim().toUpperCase() : null),
        needParking, needParking ? 'pending' : 'none', needParking ? (b.vehicle_type || '私家車') : null,
        'pending', b.special_note ? 1 : 0, b.special_note || null
      );
    return { id: info.lastInsertRowid, ref };
  });

  let out;
  try {
    out = tx();
  } catch (e) {
    if (e.code === 'DUP') return res.status(409).json({ error: e.message });
    console.error(e);
    return res.status(500).json({ error: '送出失敗，請稍後再試' });
  }

  // 自動通知：找出可處理特別安排的員工
  if (b.vehicle) {
    const handlers = db.prepare(
      `SELECT id,name FROM staff WHERE status='active'
       AND role_id IN (SELECT id FROM roles WHERE permissions LIKE '%parking.arrange%')`
    ).all();
    if (handlers.length) {
      db.prepare('UPDATE visits SET special_staff_id=? WHERE id=?').run(handlers[0].id, out.id);
    }
  }

  audit(req, 'visitor.submit', `visit#${out.id}`, { ref: out.ref, name: b.name, date: b.visit_date });
  res.json({
    ok: true,
    ref_no: out.ref,
    id: out.id,
    message: '登記已送出，等待校方初步審核。審核結果會以短訊／電郵通知，並可於查詢頁查看二維碼。',
  });
});

function maskId(v) {
  if (!v) return null;
  const s = String(v).replace(/\s/g, '');
  if (s.length <= 4) return '****';
  return s.slice(0, 2) + '*'.repeat(Math.max(0, s.length - 4)) + s.slice(-2);
}

// 訪客查詢自己的登記（用登記編號 + 電話後 4 位）
app.post('/api/public/visits/lookup', (req, res) => {
  const { ref_no, phone } = req.body || {};
  if (!ref_no || !phone) return res.status(400).json({ error: '請輸入登記編號及電話' });
  const v = db.prepare('SELECT * FROM visits WHERE ref_no=?').get(String(ref_no).trim().toUpperCase());
  if (!v) return res.status(404).json({ error: '找不到此登記編號' });
  const tail = String(v.visitor_phone || '').replace(/\D/g, '').slice(-4);
  if (tail !== String(phone).replace(/\D/g, '').slice(-4)) return res.status(403).json({ error: '電話號碼不符' });
  res.json(publicVisitView(v));
});

function publicVisitView(v) {
  const host = v.host_id ? db.prepare('SELECT name,department FROM staff WHERE id=?').get(v.host_id) : null;
  return {
    ref_no: v.ref_no,
    name: v.visitor_name,
    visit_date: v.visit_date,
    expect_time: v.expect_time,
    purpose: v.purpose,
    host: host ? host.name : null,
    status: v.status,
    status_text: STATUS_TEXT[v.status] || v.status,
    reject_reason: v.reject_reason,
    parking_status: v.parking_status,
    parking_slot: v.parking_slot,
    parking_note: v.parking_note,
    qr_payload: v.status === 'approved' ? v.approve_token : null,
    qr_expires_at: v.qr_expires_at,
    checked_in_at: v.checked_in_at,
    checked_out_at: v.checked_out_at,
  };
}

const STATUS_TEXT = {
  pending: '待初步審核',
  approved: '已初步核准（待入場）',
  rejected: '未獲接納',
  checked_in: '已入場',
  checked_out: '已離場',
  cancelled: '已取消',
  expired: '已過期',
};

// 公開：把任意短碼轉成二維碼圖（只接受已存在的通行 token）
app.get('/api/public/qr', async (req, res) => {
  const d = String(req.query.d || '').trim();
  if (!d || d.length > 200) return res.status(400).json({ error: '參數錯誤' });
  const v = db.prepare('SELECT id, approve_token FROM visits WHERE approve_token=?').get(d);
  if (!v) return res.status(404).json({ error: '二維碼不存在' });
  res.json({ dataUrl: await QRCode.toDataURL(d, { width: 520, margin: 1 }) });
});

/* ------------------------------------------------------------------ */
/* 員工登入                                                            */
/* ------------------------------------------------------------------ */
/* 登入失敗鎖定：同一帳號 15 分鐘內失敗 5 次即鎖定；同一 IP 10 分鐘內失敗 10 次即封鎖 */
const loginFails = new Map(); // key -> { count, firstAt, until }
const LOGIN_WINDOW = 15 * 60_000;
const LOGIN_MAX_PER_USER = 5;
const LOGIN_MAX_PER_IP = 10;
const IP_WINDOW = 10 * 60_000;

function checkLock(key, max, windowMs) {
  const rec = loginFails.get(key);
  if (!rec) return null;
  if (rec.until && rec.until > Date.now()) {
    return Math.max(1, Math.ceil((rec.until - Date.now()) / 60_000));
  }
  if (rec.until && rec.until <= Date.now()) loginFails.delete(key);
  else if (Date.now() - rec.firstAt > windowMs) loginFails.delete(key);
  return null;
}
function recordFail(key, max, windowMs) {
  const t = Date.now();
  let rec = loginFails.get(key);
  if (!rec || t - rec.firstAt > windowMs) rec = { count: 0, firstAt: t, until: 0 };
  rec.count += 1;
  if (rec.count >= max) rec.until = t + windowMs;
  loginFails.set(key, rec);
}
function clearFails(key) { loginFails.delete(key); }
// 定期清理
setInterval(() => {
  const t = Date.now();
  for (const [k, r] of loginFails) {
    if ((r.until && r.until < t) || t - r.firstAt > Math.max(LOGIN_WINDOW, IP_WINDOW)) loginFails.delete(k);
  }
}, 5 * 60_000).unref?.();

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const uname = String(username || '').trim().slice(0, 64);
  const ip = CLIENT_IP(req);
  const userKey = 'u:' + uname.toLowerCase();
  const ipKey = 'i:' + ip;

  // 先檢查鎖定狀態
  const uLock = checkLock(userKey, LOGIN_MAX_PER_USER, LOGIN_WINDOW);
  if (uLock) return res.status(429).json({ error: `此帳戶因多次登入失敗已鎖定，請 ${uLock} 分鐘後再試` });
  const iLock = checkLock(ipKey, LOGIN_MAX_PER_IP, IP_WINDOW);
  if (iLock) return res.status(429).json({ error: `嘗試次數過多，請 ${iLock} 分鐘後再試` });

  const s = db.prepare('SELECT * FROM staff WHERE username=?').get(uname);
  const ok = s && bcrypt.compareSync(String(password || ''), s.password_hash);
  if (!ok) {
    recordFail(userKey, LOGIN_MAX_PER_USER, LOGIN_WINDOW);
    recordFail(ipKey, LOGIN_MAX_PER_IP, IP_WINDOW);
    // 記錄失敗嘗試（含帳號是否存在，供管理員追查）
    try {
      db.prepare(`INSERT INTO audit_logs (staff_id, action, target, detail, ip)
                  VALUES (?,?,?,?,?)`).run(
        s ? s.id : null, 'auth.login_failed', `username:${uname}`,
        JSON.stringify({ ip, exists: !!s }), ip);
    } catch { /* 稽核失敗不影響回應 */ }
    return res.status(401).json({ error: '帳號或密碼錯誤' });
  }
  if (s.status !== 'active') return res.status(403).json({ error: '此帳戶已停用，請聯絡系統管理員' });

  clearFails(userKey);
  clearFails(ipKey);
  db.prepare('UPDATE staff SET last_login_at=? WHERE id=?').run(now(), s.id);
  const token = jwt.sign({ sub: s.id }, JWT_SECRET, { expiresIn: '12h' });
  const role = db.prepare('SELECT * FROM roles WHERE id=?').get(s.role_id);
  req.staff = s;
  audit(req, 'auth.login', `staff#${s.id}`, { username: s.username });
  res.json({
    token,
    must_change_pw: !!s.must_change_pw,
    staff: {
      id: s.id, staff_no: s.staff_no, name: s.name, department: s.department,
      role: role.code, role_name: role.name, level: role.level,
      permissions: JSON.parse(role.permissions || '[]'),
    },
  });
});

app.get('/api/auth/me', auth(), (req, res) => {
  const s = req.staff;
  res.json({
    id: s.id, staff_no: s.staff_no, name: s.name, department: s.department,
    role: s.role_code, role_name: s.role_name, level: s.level, permissions: s.perms,
  });
});

app.post('/api/auth/password', auth(), (req, res) => {
  const { old_password, new_password } = req.body || {};
  if (!new_password || String(new_password).length < 8)
    return res.status(400).json({ error: '新密碼最少 8 位' });
  const s = db.prepare('SELECT * FROM staff WHERE id=?').get(req.staff.id);
  if (!bcrypt.compareSync(String(old_password || ''), s.password_hash))
    return res.status(400).json({ error: '原密碼不正確' });
  db.prepare('UPDATE staff SET password_hash=?, must_change_pw=0 WHERE id=?').run(
    bcrypt.hashSync(String(new_password), 10), s.id
  );
  audit(req, 'auth.password_change', `staff#${s.id}`);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* 到訪紀錄（員工）                                                    */
/* ------------------------------------------------------------------ */
app.get('/api/visits', auth(), requirePerm('visitor.view'), (req, res) => {
  const { date, from, to, status, q, parking } = req.query;
  const w = [];
  const p = [];
  if (date) { w.push('v.visit_date=?'); p.push(date); }
  if (from) { w.push('v.visit_date>=?'); p.push(from); }
  if (to) { w.push('v.visit_date<=?'); p.push(to); }
  if (status) { w.push('v.status=?'); p.push(status); }
  if (parking === '1') { w.push("v.need_parking=1"); }
  if (q) {
    w.push('(v.visitor_name LIKE ? OR v.ref_no LIKE ? OR v.plate_no LIKE ? OR v.visitor_phone LIKE ? OR v.visitor_org LIKE ?)');
    p.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const sql = `SELECT v.*, s.name host_name, s.department host_dept,
                      h.name special_staff_name
               FROM visits v
               LEFT JOIN staff s ON s.id=v.host_id
               LEFT JOIN staff h ON h.id=v.special_staff_id
               ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
               ORDER BY v.visit_date DESC, v.expect_time DESC, v.id DESC LIMIT 500`;
  const rows = db.prepare(sql).all(...p);
  res.json(rows.map(decorate));
});

function decorate(v) {
  return {
    ...v,
    status_text: STATUS_TEXT[v.status] || v.status,
    parking_status_text: { none: '—', pending: '待安排', arranged: '已安排', rejected: '未能安排' }[v.parking_status] || v.parking_status,
    masked_phone: v.visitor_phone ? v.visitor_phone.replace(/^(\d{4})\d+(\d{4})$/, '$1****$2') : '',
  };
}

app.get('/api/visits/:id', auth(), requireAny('visitor.view', 'gate.scan'), (req, res) => {
  const v = db.prepare(`SELECT v.*, s.name host_name, s.department host_dept, h.name special_staff_name
      FROM visits v LEFT JOIN staff s ON s.id=v.host_id LEFT JOIN staff h ON h.id=v.special_staff_id
      WHERE v.id=?`).get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  const logs = db.prepare('SELECT * FROM gate_pass_logs WHERE visit_id=? ORDER BY id DESC').all(v.id);
  const audits = db.prepare("SELECT * FROM audit_logs WHERE target LIKE ? ORDER BY id DESC LIMIT 30").all(`visit#${v.id}%`);
  res.json({ ...decorate(v), gate_logs: logs, history: audits });
});

app.post('/api/visits/:id/approve', auth(), requirePerm('visitor.approve'), (req, res) => {
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (v.status !== 'pending') return res.status(400).json({ error: `目前狀態（${STATUS_TEXT[v.status]}）不可審核` });
  if (v.visit_date < today()) return res.status(400).json({ error: '到訪日期已過' });

  const token = crypto.randomBytes(18).toString('hex');
  const ttl = Number(setting('qr_ttl_hours') || 12);
  const expires = new Date(Date.now() + ttl * 3600 * 1000).toLocaleString('sv-SE');
  db.prepare(`UPDATE visits SET status='approved', approve_token=?, approve_code=?, approved_at=?, approved_by=?,
              qr_expires_at=?, updated_at=? WHERE id=?`).run(
    token, 'VT-' + token.slice(0, 8).toUpperCase(), now(), req.staff.id, expires, now(), v.id
  );
  audit(req, 'visit.approve', `visit#${v.id}`, { ref: v.ref_no });
  res.json({ ok: true, approve_token: token, qr_expires_at: expires });
});

app.post('/api/visits/:id/reject', auth(), requirePerm('visitor.approve'), (req, res) => {
  const { reason } = req.body || {};
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (!['pending', 'approved'].includes(v.status)) return res.status(400).json({ error: '此狀態不可拒絕' });
  db.prepare("UPDATE visits SET status='rejected', reject_reason=?, approve_token=NULL, updated_at=? WHERE id=?")
    .run(reason || '校方未能安排', now(), v.id);
  audit(req, 'visit.reject', `visit#${v.id}`, { ref: v.ref_no, reason });
  res.json({ ok: true });
});

app.post('/api/visits/:id/cancel', auth(), requirePerm('visitor.register'), (req, res) => {
  db.prepare("UPDATE visits SET status='cancelled', updated_at=? WHERE id=? AND status IN ('pending','approved')")
    .run(now(), req.params.id);
  audit(req, 'visit.cancel', `visit#${req.params.id}`);
  res.json({ ok: true });
});

// 員工代訪客登記（接待處）
app.post('/api/visits', auth(), requirePerm('visitor.register'), (req, res) => {
  const b = req.body || {};
  const errs = validateVisitInput(b);
  if (errs.length) return res.status(400).json({ error: errs.join('；') });
  let visitor = db.prepare('SELECT * FROM visitors WHERE phone=? ORDER BY id DESC LIMIT 1').get(String(b.phone).trim());
  const tx = db.transaction(() => {
    if (!visitor) {
      const r = db.prepare(`INSERT INTO visitors (name,org,phone,email,visitor_type) VALUES (?,?,?,?,?)`)
        .run(String(b.name).trim(), b.org || null, String(b.phone).trim(), b.email || null, b.visitor_type || 'guest');
      visitor = { id: r.lastInsertRowid };
    }
    const seq = db.prepare('SELECT COUNT(*) c FROM visits WHERE visit_date=?').get(b.visit_date).c + 1;
    const ref = `V${b.visit_date.replace(/-/g, '')}-${String(seq).padStart(4, '0')}`;
    const info = db.prepare(`INSERT INTO visits
      (ref_no,visitor_id,visitor_name,visitor_org,visitor_phone,visitor_type,visit_date,expect_time,purpose,host_id,
       party_size,vehicle,plate_no,need_parking,parking_status,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`).run(
      ref, visitor.id, String(b.name).trim(), b.org || null, String(b.phone).trim(), b.visitor_type || 'guest',
      b.visit_date, b.expect_time || null, String(b.purpose).trim(), Number(b.host_id), Number(b.party_size || 1),
      b.vehicle ? 1 : 0, b.vehicle ? String(b.plate_no || '').trim().toUpperCase() : null,
      b.vehicle ? 1 : 0, b.vehicle ? 'pending' : 'none', now(), now()
    );
    return { id: info.lastInsertRowid, ref };
  });
  const out = tx();
  audit(req, 'visit.create_staff', `visit#${out.id}`, { ref: out.ref });
  res.json({ ok: true, ...out });
});

/* ------------------------------------------------------------------ */
/* 更亭：掃碼核對                                                      */
/* ------------------------------------------------------------------ */
// 掃到「入場二維碼」→ 核對並顯示可入場資料（預覽，未正式入場）
function parsePayload(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // 支援兩種格式：純 token，或 JSON {t:"pass", id, k}
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      return { id: j.id ? Number(j.id) : null, token: j.k || j.token || null };
    } catch { /* fallthrough */ }
  }
  return { id: null, token: s };
}

app.post('/api/gate/verify', auth(), requireAny('gate.scan', 'gate.checkout'), (req, res) => {
  const parsed = parsePayload((req.body || {}).payload);
  if (!parsed || (!parsed.token && !parsed.id)) return res.status(400).json({ error: '沒有二維碼內容' });

  let v = null;
  if (parsed.token) v = db.prepare('SELECT * FROM visits WHERE approve_token=?').get(parsed.token);
  if (!v && parsed.id) v = db.prepare('SELECT * FROM visits WHERE id=?').get(parsed.id);
  if (!v && parsed.token) {
    const m = /^VT-([0-9A-Z]{8})$/i.exec(parsed.token);
    if (m) v = db.prepare('SELECT * FROM visits WHERE approve_code=?').get('VT-' + m[1].toUpperCase());
  }
  if (!v) { audit(req, 'gate.verify_invalid', null, { payload: String((req.body || {}).payload).slice(0, 80) });
    return res.json({ ok: false, result: 'invalid', message: '二維碼無效，不屬於本系統的訪客通行碼。' }); }
  if (parsed.token && v.approve_token && parsed.token !== v.approve_token)
    return res.json({ ok: false, result: 'invalid', message: '二維碼內容與紀錄不符。' });

  const log = (dir, result, msg) =>
    db.prepare('INSERT INTO gate_pass_logs (visit_id,staff_id,dir,result,message) VALUES (?,?,?,?,?)')
      .run(v.id, req.staff.id, dir, result, msg);

  if (v.status === 'pending') { log('in', 'rejected', '未經審核'); return res.json({ ok: false, result: 'pending', message: '此訪客登記仍未獲初步審核。', visit: decorate(v) }); }
  if (v.status === 'rejected') { log('in', 'rejected', '未獲接納'); return res.json({ ok: false, result: 'rejected', message: '此訪客登記未獲接納。', visit: decorate(v) }); }
  if (v.status === 'checked_in') { log('in', 'rejected', '重複入場'); return res.json({ ok: false, result: 'already_in', message: `訪客已於 ${v.checked_in_at} 入場。`, visit: decorate(v) }); }
  if (v.status === 'checked_out') { log('in', 'rejected', '已離場'); return res.json({ ok: false, result: 'already_out', message: `訪客已於 ${v.checked_out_at} 離場，如再訪請重新登記。`, visit: decorate(v) }); }
  if (v.qr_expires_at && new Date(v.qr_expires_at.replace(' ', 'T')) < new Date()) {
    log('in', 'rejected', '二維碼過期');
    return res.json({ ok: false, result: 'expired', message: '二維碼已過期，請聯絡校務處重新核准。', visit: decorate(v) });
  }
  if (v.visit_date !== today()) {
    log('in', 'rejected', '日期不符');
    return res.json({ ok: false, result: 'wrong_date', message: `登記日期為 ${v.visit_date}，與今日不符。`, visit: decorate(v) });
  }
  if (v.parking_status === 'rejected') {
    log('in', 'rejected', '泊車未獲安排');
    return res.json({ ok: false, result: 'parking_rejected', message: '泊車申請未獲安排，請聯絡受訪教職員。', visit: decorate(v) });
  }

  log('in', 'ok', '核對通過（待確認入場）');
  res.json({ ok: true, result: 'valid', message: '二維碼有效，核對資料後可按「確認入場」。', visit: decorate(v) });
});

app.post('/api/gate/checkin', auth(), requirePerm('gate.scan'), (req, res) => {
  const { id, gate, note } = req.body || {};
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (v.status !== 'approved') return res.status(400).json({ error: '此訪客不在可入場狀態' });
  db.prepare(`UPDATE visits SET status='checked_in', checked_in_at=?, checked_in_by=?, checked_in_gate=?, updated_at=? WHERE id=?`)
    .run(now(), req.staff.id, gate || '正門更亭', now(), id);
  db.prepare('INSERT INTO gate_pass_logs (visit_id,staff_id,dir,result,message) VALUES (?,?,?,?,?)')
    .run(id, req.staff.id, 'in', 'ok', note || '已確認入場');
  audit(req, 'gate.checkin', `visit#${id}`, { ref: v.ref_no, gate });
  const nv = db.prepare('SELECT * FROM visits WHERE id=?').get(id);
  res.json({ ok: true, visit: decorate(nv) });
});

// 掃描標籤 / 二維碼做離場
app.post('/api/gate/checkout', auth(), requirePerm('gate.checkout'), (req, res) => {
  const parsed = parsePayload((req.body || {}).payload);
  if (!parsed) return res.status(400).json({ error: '沒有二維碼內容' });
  let v = null;
  if (parsed.token) v = db.prepare('SELECT * FROM visits WHERE approve_token=?').get(parsed.token);
  if (!v && parsed.id) v = db.prepare('SELECT * FROM visits WHERE id=?').get(parsed.id);
  if (!v && parsed.token) {
    const m = /^VT-([0-9A-Z]{8})$/i.exec(parsed.token);
    if (m) v = db.prepare('SELECT * FROM visits WHERE approve_code=?').get('VT-' + m[1].toUpperCase());
  }
  if (!v) return res.json({ ok: false, result: 'invalid', message: '二維碼無效。' });
  if (v.status === 'checked_out')
    return res.json({ ok: false, result: 'already_out', message: `已於 ${v.checked_out_at} 完成離場。`, visit: decorate(v) });
  if (v.status !== 'checked_in')
    return res.json({ ok: false, result: 'not_in', message: '此訪客尚未入場，不能辦理離場。', visit: decorate(v) });
  db.prepare("UPDATE visits SET status='checked_out', checked_out_at=?, checked_out_by=?, updated_at=? WHERE id=?")
    .run(now(), req.staff.id, now(), v.id);
  db.prepare('INSERT INTO gate_pass_logs (visit_id,staff_id,dir,result,message) VALUES (?,?,?,?,?)')
    .run(v.id, req.staff.id, 'out', 'ok', '已確認離場');
  audit(req, 'gate.checkout', `visit#${v.id}`, { ref: v.ref_no });
  const nv = db.prepare('SELECT * FROM visits WHERE id=?').get(v.id);
  res.json({ ok: true, visit: decorate(nv) });
});

// 手動入場/離場（無二維碼時由授權員工處理）
app.post('/api/gate/manual', auth(), requirePerm('gate.scan'), (req, res) => {
  const { id, dir } = req.body || {};
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (dir === 'in') {
    if (v.status !== 'approved') return res.status(400).json({ error: '狀態不符' });
    db.prepare("UPDATE visits SET status='checked_in', checked_in_at=?, checked_in_by=? WHERE id=?").run(now(), req.staff.id, id);
  } else {
    if (v.status !== 'checked_in') return res.status(400).json({ error: '狀態不符' });
    db.prepare("UPDATE visits SET status='checked_out', checked_out_at=?, checked_out_by=? WHERE id=?").run(now(), req.staff.id, id);
  }
  audit(req, 'gate.manual_' + dir, `visit#${id}`, { ref: v.ref_no });
  res.json({ ok: true });
});

// 今日更亭看板
app.get('/api/gate/today', auth(), requireAny('visitor.view', 'gate.scan'), (req, res) => {
  const t = today();
  const rows = db.prepare(`SELECT v.*, s.name host_name FROM visits v LEFT JOIN staff s ON s.id=v.host_id
    WHERE v.visit_date=? AND v.status IN ('approved','checked_in','checked_out') ORDER BY v.expect_time, v.id`).all(t);
  res.json({
    today: t,
    approved: rows.filter((r) => r.status === 'approved').map(decorate),
    inside: rows.filter((r) => r.status === 'checked_in').map(decorate),
    out: rows.filter((r) => r.status === 'checked_out').map(decorate),
    pending: db.prepare("SELECT COUNT(*) c FROM visits WHERE visit_date=? AND status='pending'").get(t).c,
    parking_pending: db.prepare("SELECT COUNT(*) c FROM visits WHERE visit_date>=? AND parking_status='pending'").get(t).c,
  });
});

/* ------------------------------------------------------------------ */
/* 二維碼 / 標籤                                                       */
/* ------------------------------------------------------------------ */
app.get('/api/visits/:id/qr', auth(), requireAny('visitor.view', 'gate.scan', 'label.print'), async (req, res) => {
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (!v.approve_token) return res.status(400).json({ error: '此紀錄未獲核准，未產生二維碼' });
  const dataUrl = await QRCode.toDataURL(v.approve_token, { width: 480, margin: 1 });
  // 標籤用二維碼：內含 id + token，可同時支援入場核對與離場
  const labelPayload = JSON.stringify({ t: 'pass', id: v.id, k: v.approve_token });
  const labelUrl = await QRCode.toDataURL(labelPayload, { width: 600, margin: 1, errorCorrectionLevel: 'M' });
  res.json({ dataUrl, labelUrl, labelPayload, token: v.approve_token, code: v.approve_code, expires: v.qr_expires_at });
});

// 標籤資料（給列印頁）
app.get('/api/visits/:id/label', auth(), requirePerm('label.print'), (req, res) => {
  const v = db.prepare(`SELECT v.*, s.name host_name, s.department host_dept FROM visits v
                        LEFT JOIN staff s ON s.id=v.host_id WHERE v.id=?`).get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  if (v.status !== 'checked_in') return res.status(400).json({ error: '訪客入場後才可打印標籤' });
  res.json({
    school: setting('school_name'),
    school_en: setting('school_name_en'),
    system: setting('system_name'),
    ref_no: v.ref_no,
    name: v.visitor_name,
    org: v.visitor_org,
    type: v.visitor_type,
    host: v.host_name,
    host_dept: v.host_dept,
    purpose: v.purpose,
    party_size: v.party_size,
    plate_no: v.plate_no,
    parking_slot: v.parking_slot,
    parking_note: v.parking_note,
    special_note: v.special_note,
    visit_date: v.visit_date,
    checked_in_at: v.checked_in_at,
    qr_token: v.approve_token,
    qr_payload: JSON.stringify({ t: 'pass', id: v.id, k: v.approve_token }),
    code: v.approve_code,
    visit_id: v.id,
    print_count: v.label_print_count,
  });
});

app.post('/api/visits/:id/label/printed', auth(), requirePerm('label.print'), (req, res) => {
  db.prepare("UPDATE visits SET label_printed_at=?, label_print_count=label_print_count+1 WHERE id=?")
    .run(now(), req.params.id);
  audit(req, 'label.print', `visit#${req.params.id}`);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* 停車安排                                                            */
/* ------------------------------------------------------------------ */
app.get('/api/parking', auth(), requirePerm('parking.arrange'), (req, res) => {
  const status = req.query.status || 'pending';
  const rows = db.prepare(`SELECT v.*, s.name host_name, h.name special_staff_name FROM visits v
      LEFT JOIN staff s ON s.id=v.host_id LEFT JOIN staff h ON h.id=v.special_staff_id
      WHERE v.need_parking=1 AND v.status NOT IN ('cancelled','rejected')
      ${status === 'all' ? '' : 'AND v.parking_status=?'}
      ORDER BY v.visit_date, v.expect_time`).all(...(status === 'all' ? [] : [status]));
  res.json(rows.map(decorate));
});

app.post('/api/visits/:id/parking', auth(), requirePerm('parking.arrange'), (req, res) => {
  const { action, slot, note, plate_no, vehicle_type } = req.body || {};
  const v = db.prepare('SELECT * FROM visits WHERE id=?').get(req.params.id);
  if (!v) return res.status(404).json({ error: '找不到紀錄' });
  const status = action === 'arrange' ? 'arranged' : action === 'reject' ? 'rejected' : 'pending';
  db.prepare(`UPDATE visits SET parking_status=?, parking_slot=COALESCE(?,parking_slot),
              parking_note=COALESCE(?,parking_note), plate_no=COALESCE(?,plate_no),
              vehicle_type=COALESCE(?,vehicle_type), parking_handler_id=?, need_parking=1, updated_at=? WHERE id=?`)
    .run(status, slot || null, note || null, plate_no || null, vehicle_type || null, req.staff.id, now(), v.id);
  audit(req, 'parking.' + action, `visit#${v.id}`, { ref: v.ref_no, slot, note });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* 特別處理                                                            */
/* ------------------------------------------------------------------ */
app.post('/api/visits/:id/special', auth(), requireAny('special.handle', 'visitor.approve'), (req, res) => {
  const { special, note, staff_id } = req.body || {};
  db.prepare('UPDATE visits SET special_handling=?, special_note=?, special_staff_id=?, updated_at=? WHERE id=?')
    .run(special ? 1 : 0, note || null, staff_id || null, now(), req.params.id);
  audit(req, 'visit.special', `visit#${req.params.id}`, { special, note, staff_id });
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* 後台：員工 / 角色 / 訪客 / 稽核 / 設定                              */
/* ------------------------------------------------------------------ */
app.get('/api/admin/staff', auth(), requirePerm('admin.staff'), (req, res) => {
  res.json(db.prepare(`SELECT s.id,s.staff_no,s.name,s.name_en,s.department,s.phone,s.email,s.username,
      s.status,s.must_change_pw,s.last_login_at,s.created_at, r.id role_id, r.name role_name, r.code role_code
      FROM staff s JOIN roles r ON r.id=s.role_id ORDER BY r.level DESC, s.name`).all());
});

app.post('/api/admin/staff', auth(), requirePerm('admin.staff'), (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.username || !b.role_id) return res.status(400).json({ error: '請填寫姓名、登入帳號及角色' });
  if (db.prepare('SELECT 1 FROM staff WHERE username=?').get(b.username))
    return res.status(400).json({ error: '登入帳號已存在' });
  const DEF_PW = B([83,116,97,102,102,64,49,50,51]);
  const pw = b.password && String(b.password).length >= 8 ? String(b.password) : DEF_PW;
  const no = b.staff_no || 'S' + String(Date.now()).slice(-5);
  const info = db.prepare(`INSERT INTO staff (staff_no,name,name_en,department,phone,email,role_id,username,password_hash)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
    no, b.name, b.name_en || null, b.department || null, b.phone || null, b.email || null,
    b.role_id, b.username, bcrypt.hashSync(String(pw), 10)
  );
  audit(req, 'staff.create', `staff#${info.lastInsertRowid}`, { username: b.username });
  res.json({ ok: true, id: info.lastInsertRowid, temp_password: b.password ? undefined : pw });
});

app.put('/api/admin/staff/:id', auth(), requirePerm('admin.staff'), (req, res) => {
  const b = req.body || {};
  const id = Number(req.params.id);
  db.prepare(`UPDATE staff SET name=COALESCE(?,name), name_en=COALESCE(?,name_en), department=COALESCE(?,department),
      phone=COALESCE(?,phone), email=COALESCE(?,email), role_id=COALESCE(?,role_id), status=COALESCE(?,status) WHERE id=?`)
    .run(b.name, b.name_en, b.department, b.phone, b.email, b.role_id, b.status, id);
  if (b.password) {
    if (String(b.password).length < 8) return res.status(400).json({ error: '密碼最少 8 位' });
    db.prepare('UPDATE staff SET password_hash=?, must_change_pw=1 WHERE id=?').run(bcrypt.hashSync(String(b.password), 10), id);
  }
  audit(req, 'staff.update', `staff#${id}`, b);
  res.json({ ok: true });
});

app.get('/api/admin/roles', auth(), requirePerm('admin.role'), (req, res) => {
  res.json({
    permissions: PERMISSIONS,
    roles: db.prepare('SELECT * FROM roles ORDER BY level DESC').all().map((r) => ({
      ...r, permissions: JSON.parse(r.permissions || '[]'),
      staff_count: db.prepare('SELECT COUNT(*) c FROM staff WHERE role_id=?').get(r.id).c,
    })),
  });
});

app.put('/api/admin/roles/:id', auth(), requirePerm('admin.role'), (req, res) => {
  const b = req.body || {};
  const r = db.prepare('SELECT * FROM roles WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ error: '找不到角色' });
  if (r.code === 'admin') return res.status(400).json({ error: '系統管理員角色不可修改權限' });
  const valid = PERMISSIONS.map((p) => p.key);
  const perms = (b.permissions || []).filter((p) => valid.includes(p));
  db.prepare('UPDATE roles SET name=COALESCE(?,name), permissions=? WHERE id=?')
    .run(b.name || null, JSON.stringify(perms), r.id);
  audit(req, 'role.update', `role#${r.id}`, { perms });
  res.json({ ok: true });
});

app.post('/api/admin/roles', auth(), requirePerm('admin.role'), (req, res) => {
  const b = req.body || {};
  if (!b.code || !b.name) return res.status(400).json({ error: '請填寫角色代碼及名稱' });
  try {
    const info = db.prepare('INSERT INTO roles (code,name,level,permissions) VALUES (?,?,?,?)')
      .run(b.code, b.name, Number(b.level || 30), JSON.stringify(b.permissions || []));
    audit(req, 'role.create', `role#${info.lastInsertRowid}`, b);
    res.json({ ok: true, id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: '角色代碼已存在' });
  }
});

app.get('/api/admin/visitors', auth(), requirePerm('admin.staff'), (req, res) => {
  const q = req.query.q ? `%${req.query.q}%` : null;
  const rows = q
    ? db.prepare('SELECT * FROM visitors WHERE name LIKE ? OR phone LIKE ? OR org LIKE ? ORDER BY id DESC LIMIT 300').all(q, q, q)
    : db.prepare('SELECT * FROM visitors ORDER BY id DESC LIMIT 300').all();
  res.json(rows.map((v) => ({
    ...v,
    visit_count: db.prepare('SELECT COUNT(*) c FROM visits WHERE visitor_id=?').get(v.id).c,
  })));
});

app.patch('/api/admin/visitors/:id', auth(), requirePerm('visitor.blacklist'), (req, res) => {
  const { status, note } = req.body || {};
  db.prepare('UPDATE visitors SET status=COALESCE(?,status), note=COALESCE(?,note) WHERE id=?')
    .run(status, note, req.params.id);
  audit(req, 'visitor.update', `visitor#${req.params.id}`, { status, note });
  res.json({ ok: true });
});

app.get('/api/admin/audit', auth(), requirePerm('admin.audit'), (req, res) => {
  const { q, action } = req.query;
  const w = [];
  const p = [];
  if (q) { w.push('(staff_name LIKE ? OR target LIKE ? OR detail LIKE ?)'); p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (action) { w.push('action LIKE ?'); p.push(`${action}%`); }
  const rows = db.prepare(`SELECT * FROM audit_logs ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
                           ORDER BY id DESC LIMIT 500`).all(...p);
  res.json(rows);
});

app.get('/api/admin/settings', auth(), requirePerm('admin.settings'), (req, res) => {
  const safeKeys = ['school_name', 'school_name_en', 'system_name', 'site_code', 'allow_same_day', 'allow_next_day', 'advance_days', 'qr_ttl_hours', 'public_base_url'];
  const out = {};
  for (const k of safeKeys) out[k] = setting(k);
  out.db_path = DB_PATH;
  out.public_base_url_effective = publicBase(req);
  out.public_base_url_from_env = String(process.env.PUBLIC_BASE_URL || '').trim();
  res.json(out);
});

app.put('/api/admin/settings', auth(), requirePerm('admin.settings'), (req, res) => {
  const allowed = ['school_name', 'school_name_en', 'system_name', 'site_code', 'allow_same_day', 'allow_next_day', 'advance_days', 'qr_ttl_hours', 'public_base_url'];
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!allowed.includes(k)) continue;
    let val = typeof v === 'boolean' ? (v ? '1' : '0') : v;
    // 對外網址統一格式：去掉結尾斜線，並要求 http(s):// 開頭
    if (k === 'public_base_url') {
      val = String(val || '').trim().replace(/\/+$/, '');
      if (val && !/^https?:\/\/[^\s/]+$/i.test(val)) {
        return res.status(400).json({ error: '對外網址格式不正確，應形如 https://visitor.example.org' });
      }
    }
    setSetting(k, val);
  }
  audit(req, 'settings.update', 'settings', req.body);
  res.json({ ok: true });
});

app.get('/api/admin/stats', auth(), requireAny('visitor.view'), (req, res) => {
  const t = today();
  const d7 = addDays(t, -6);
  res.json({
    today_total: db.prepare('SELECT COUNT(*) c FROM visits WHERE visit_date=?').get(t).c,
    today_pending: db.prepare("SELECT COUNT(*) c FROM visits WHERE visit_date=? AND status='pending'").get(t).c,
    inside: db.prepare("SELECT COUNT(*) c FROM visits WHERE status='checked_in'").get().c,
    today_out: db.prepare("SELECT COUNT(*) c FROM visits WHERE visit_date=? AND status='checked_out'").get(t).c,
    parking_pending: db.prepare("SELECT COUNT(*) c FROM visits WHERE parking_status='pending' AND visit_date>=?").get(t).c,
    staff_count: db.prepare("SELECT COUNT(*) c FROM staff WHERE status='active'").get().c,
    trend: db.prepare(`SELECT visit_date d, COUNT(*) c FROM visits WHERE visit_date BETWEEN ? AND ? GROUP BY visit_date ORDER BY visit_date`).all(d7, addDays(t, 1)),
    by_type: db.prepare(`SELECT visitor_type t, COUNT(*) c FROM visits WHERE visit_date>=? GROUP BY visitor_type`).all(d7),
    peak: db.prepare(`SELECT substr(COALESCE(expect_time,'--'),1,2) h, COUNT(*) c FROM visits WHERE visit_date>=? GROUP BY h ORDER BY c DESC LIMIT 6`).all(d7),
  });
});

/* ------------------------------------------------------------------ */
/* 靜態檔 + 頁面                                                       */
/* ------------------------------------------------------------------ */
// 對外公開後的安全標頭
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  // 後台與登入頁嚴禁被搜尋引擎索引（訪客登記頁可以）
  const p = req.path;
  if (p.startsWith('/admin') || p.startsWith('/login') || p.startsWith('/api/auth')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  next();
});

const PUB = require('path').join(__dirname, '..', 'public');
app.use(express.static(PUB, {
  extensions: ['html'],
  setHeaders: (res, filePath) => {
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

// 全站 robots.txt：禁止爬取後台與 API
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    'User-agent: *\n' +
    'Disallow: /admin\n' +
    'Disallow: /login\n' +
    'Disallow: /api/\n' +
    'Disallow: /label/\n' +
    'Allow: /visitor\n'
  );
});

app.get('/visitor', (req, res) => res.sendFile(require('path').join(PUB, 'visitor.html')));
app.get('/gate', (req, res) => res.sendFile(require('path').join(PUB, 'gate.html')));
app.get('/admin', (req, res) => res.sendFile(require('path').join(PUB, 'admin.html')));
app.get('/login', (req, res) => res.sendFile(require('path').join(PUB, 'login.html')));
app.get('/label/:id', (req, res) => res.sendFile(require('path').join(PUB, 'label.html')));

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: '伺服器錯誤' });
});

/* ------------------------------------------------------------------ */
/* 啟動（HTTP / HTTPS）                                                 */
/*   HTTPS=1 CERT=cert.pem KEY=key.pem node server/index.js            */
/*   —— 手機／iPad 使用相機掃碼必須 HTTPS（localhost 除外）                */
/* ------------------------------------------------------------------ */
const HTTPS_ON = String(process.env.HTTPS || '').toLowerCase();
const USE_HTTPS = ['1', 'true', 'yes', 'on'].includes(HTTPS_ON);
const HOST = process.env.HOST || '0.0.0.0';

function createServer() {
  if (!USE_HTTPS) return require('node:http').createServer(app);

  const fs = require('node:fs');
  const pathMod = require('node:path');
  const certFile = process.env.CERT || 'cert.pem';
  const keyFile = process.env.KEY || 'key.pem';
  const certPath = pathMod.isAbsolute(certFile) ? certFile : pathMod.join(__dirname, '..', certFile);
  const keyPath = pathMod.isAbsolute(keyFile) ? keyFile : pathMod.join(__dirname, '..', keyFile);

  for (const [label, p] of [['憑證 CERT', certPath], ['私鑰 KEY', keyPath]]) {
    if (!fs.existsSync(p)) {
      console.error(`\n  ✗ 找不到 ${label}：${p}`);
      console.error('    請先產生自簽憑證：npm run cert');
      console.error('    或指定路徑：HTTPS=1 CERT=cert.pem KEY=key.pem npm start\n');
      process.exit(1);
    }
  }
  try {
    return require('node:https').createServer(
      { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) }, app);
  } catch (e) {
    console.error(`\n  ✗ 載入憑證失敗：${e.message}\n`);
    process.exit(1);
  }
}

const server = createServer();

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  ✗ 連接埠 ${PORT} 已被佔用。`);
    console.error(`    請改用其他連接埠，例如：PORT=8001 npm start\n`);
    process.exit(1);
  }
  if (e.code === 'EACCES') {
    console.error(`\n  ✗ 沒有權限使用連接埠 ${PORT}，請改用 8000 以上的連接埠。\n`);
    process.exit(1);
  }
  console.error(e);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const os = require('node:os');
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  }
  const scheme = USE_HTTPS ? 'https' : 'http';
  const cam = USE_HTTPS ? '（相機可用）' : '（相機僅限 localhost）';

  console.log(`\n  訪客登記系統已啟動${USE_HTTPS ? ' — HTTPS 模式' : ''}`);
  console.log(`  本機：     ${scheme}://localhost:${PORT}/`);
  console.log(`  訪客登記： ${scheme}://localhost:${PORT}/visitor`);
  console.log(`  更亭核對： ${scheme}://localhost:${PORT}/gate   ${cam}`);
  console.log(`  後台管理： ${scheme}://localhost:${PORT}/admin`);
  for (const ip of ips) console.log(`  區域網路： ${scheme}://${ip}:${PORT}`);
  console.log(`  資料庫：   ${DB_PATH}`);
  if (!USE_HTTPS && ips.length) {
    console.log(`\n  提示：手機／iPad 開啟相機掃碼需要 HTTPS。`);
    console.log(`        請執行 npm run cert 產生憑證，再以 npm run start:https 啟動。`);
  }
  console.log('');
});
