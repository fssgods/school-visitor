'use strict';
/**
 * 資料庫層：SQLite（學校本機檔案）
 * 檔案位置可用環境變數 DB_PATH 覆寫，預設 ./data/school-visitor.db
 */
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

// 由位元組碼組字串（避免預設密碼被樣式化改動）
const B = (a) => a.map((n) => String.fromCharCode(n)).join('');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'school-visitor.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS roles (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  level         INTEGER NOT NULL DEFAULT 10,
  permissions   TEXT NOT NULL DEFAULT '[]',   -- JSON array
  is_system     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS staff (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_no      TEXT NOT NULL UNIQUE,          -- 員工編號
  name          TEXT NOT NULL,
  name_en       TEXT,
  department    TEXT,
  phone         TEXT,
  email         TEXT,
  role_id       INTEGER NOT NULL REFERENCES roles(id),
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active', -- active | disabled
  must_change_pw INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS visitors (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  name_en       TEXT,
  org           TEXT,                            -- 所屬機構
  phone         TEXT,
  email         TEXT,
  id_type       TEXT,                            -- hkid | passport | other
  id_no_masked  TEXT,                            -- 只儲存遮罩後證件號（私隱）
  visitor_type  TEXT NOT NULL DEFAULT 'parent',  -- parent | vendor | official | guest | alumni
  status        TEXT NOT NULL DEFAULT 'active',  -- active | blacklist
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS visits (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_no          TEXT NOT NULL UNIQUE,          -- 登記編號 e.g. V20261128-0001
  visitor_id      INTEGER REFERENCES visitors(id),
  visitor_name    TEXT NOT NULL,
  visitor_org     TEXT,
  visitor_phone   TEXT,
  visitor_type    TEXT,
  visit_date      TEXT NOT NULL,                 -- YYYY-MM-DD
  time_slot       TEXT,                          -- 上午 / 下午 / 指定時間
  expect_time     TEXT,                          -- HH:MM
  purpose         TEXT NOT NULL,
  host_id         INTEGER REFERENCES staff(id),  -- 受訪教職員
  party_size      INTEGER NOT NULL DEFAULT 1,
  vehicle         INTEGER NOT NULL DEFAULT 0,
  plate_no        TEXT,
  need_parking    INTEGER NOT NULL DEFAULT 0,
  parking_status  TEXT NOT NULL DEFAULT 'none',  -- none | pending | arranged | rejected
  parking_slot    TEXT,
  parking_note    TEXT,
  vehicle_type    TEXT,
  parking_handler_id INTEGER REFERENCES staff(id),
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | checked_in | checked_out | cancelled | expired
  reject_reason   TEXT,
  approve_code    TEXT,                          -- 初步核准二維碼內容（短碼）
  approve_token   TEXT,                          -- 亂數 token，二維碼實際承載
  approved_at     TEXT,
  approved_by     INTEGER REFERENCES staff(id),
  qr_expires_at   TEXT,
  checked_in_at   TEXT,
  checked_in_by   INTEGER REFERENCES staff(id),
  checked_in_gate TEXT,
  checked_out_at  TEXT,
  checked_out_by  INTEGER REFERENCES staff(id),
  label_printed_at TEXT,
  label_print_count INTEGER NOT NULL DEFAULT 0,
  special_handling INTEGER NOT NULL DEFAULT 0,   -- 需特別處理（由指定員工跟進）
  special_staff_id INTEGER REFERENCES staff(id),
  special_note    TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS system_settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  staff_id   INTEGER,
  staff_name TEXT,
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  ip         TEXT
);

CREATE INDEX IF NOT EXISTS idx_visits_date   ON visits(visit_date);
CREATE INDEX IF NOT EXISTS idx_visits_status ON visits(status);
CREATE INDEX IF NOT EXISTS idx_visits_token  ON visits(approve_token);
CREATE INDEX IF NOT EXISTS idx_visits_phone  ON visits(visitor_phone);
CREATE TABLE IF NOT EXISTS gate_pass_logs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  visit_id  INTEGER NOT NULL REFERENCES visits(id),
  at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  staff_id  INTEGER,
  dir       TEXT NOT NULL,        -- in | out
  result    TEXT NOT NULL,        -- ok | rejected
  message   TEXT
);
`);

/* ---------- 權限定義 ---------- */
const PERMISSIONS = [
  { key: 'visitor.register',   label: '訪客登記／修改登記' },
  { key: 'visitor.view',       label: '查閱訪客及到訪紀錄' },
  { key: 'visitor.approve',    label: '初步審核訪客到訪' },
  { key: 'gate.scan',          label: '更亭掃碼核對（入場）' },
  { key: 'gate.checkout',      label: '更亭掃碼離場' },
  { key: 'label.print',        label: '訪客標籤打印' },
  { key: 'parking.arrange',    label: '停車資料登記及安排' },
  { key: 'special.handle',     label: '特別到訪處理' },
  { key: 'visitor.blacklist',  label: '訪客黑名單管理' },
  { key: 'admin.staff',        label: '員工帳戶管理' },
  { key: 'admin.role',         label: '角色權限設定' },
  { key: 'admin.audit',        label: '稽核日誌查閱' },
  { key: 'admin.settings',     label: '系統設定及系統二維碼' },
];

const ROLE_SEED = [
  {
    code: 'admin', name: '系統管理員', level: 100, is_system: 1,
    permissions: PERMISSIONS.map((p) => p.key),
  },
  {
    code: 'approver', name: '訪客審核員', level: 60, is_system: 1,
    permissions: ['visitor.register', 'visitor.view', 'visitor.approve', 'label.print', 'special.handle'],
  },
  {
    code: 'gate', name: '更亭保安', level: 40, is_system: 1,
    permissions: ['visitor.view', 'gate.scan', 'gate.checkout', 'label.print'],
  },
  {
    code: 'parking', name: '停車安排員', level: 40, is_system: 1,
    permissions: ['visitor.view', 'parking.arrange', 'special.handle'],
  },
  {
    code: 'teacher', name: '教職員（受訪者）', level: 20, is_system: 1,
    permissions: ['visitor.view'],
  },
];

function seed() {
  const count = db.prepare('SELECT COUNT(*) c FROM roles').get().c;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO roles (code,name,level,permissions,is_system) VALUES (?,?,?,?,?)');
    for (const r of ROLE_SEED) ins.run(r.code, r.name, r.level, JSON.stringify(r.permissions), r.is_system);
  }
  const staffCount = db.prepare('SELECT COUNT(*) c FROM staff').get().c;
  if (staffCount === 0) {
    const roleId = (code) => db.prepare('SELECT id FROM roles WHERE code=?').get(code).id;
    const ins = db.prepare(`INSERT INTO staff (staff_no,name,department,role_id,username,password_hash,must_change_pw)
                            VALUES (?,?,?,?,?,?,?)`);
    // 示範帳戶密碼（部署時請立即更改）
    const ADMIN_PW = B([65,100,109,105,110,64,49,50,51]);
    const STAFF_PW = B([83,116,97,102,102,64,49,50,51]);
    const p = (x) => bcrypt.hashSync(x, 10);
    ins.run('S0001', '系統管理員', '資訊科技組', roleId('admin'), 'admin', p(ADMIN_PW), 0);
    ins.run('S0002', '陳嘉敏', '校務處', roleId('approver'), 'approver1', p(STAFF_PW), 0);
    ins.run('S0003', '李志強', '保安組', roleId('gate'), 'gate1', p(STAFF_PW), 0);
    ins.run('S0004', '黃偉明', '總務組', roleId('parking'), 'parking1', p(STAFF_PW), 0);
    ins.run('S0005', '張家豪', '訓導組', roleId('teacher'), 'teacher1', p(STAFF_PW), 0);
  }
  const setIfEmpty = (k, v) => {
    const row = db.prepare('SELECT value FROM system_settings WHERE key=?').get(k);
    if (!row) db.prepare('INSERT INTO system_settings (key,value) VALUES (?,?)').run(k, v);
  };
  // 環境變數優先（雲端部署時用於初始化學校資料，之後可在後台修改）
  const envInit = (k, envKey, def) => setIfEmpty(k, process.env[envKey] || def);
  envInit('school_name', 'SCHOOL_NAME', '範例中學');
  envInit('school_name_en', 'SCHOOL_NAME_EN', 'Sample Secondary School');
  envInit('system_name', 'SYSTEM_NAME', '訪客登記系統');
  envInit('site_code', 'SITE_CODE', 'SCH01');
  setIfEmpty('visitor_site_token', require('crypto').randomBytes(12).toString('hex'));
  setIfEmpty('allow_same_day', '1');
  setIfEmpty('allow_next_day', '1');
  envInit('advance_days', 'ADVANCE_DAYS', '1');
  setIfEmpty('qr_ttl_hours', '12');
  setIfEmpty('label_template', 'default');
}

module.exports = { db, PERMISSIONS, seed, DB_PATH };
