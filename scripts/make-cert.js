'use strict';
/**
 * 產生自簽 HTTPS 憑證（cert.pem / key.pem）
 *
 * 用途：手機／iPad 的瀏覽器只有在 HTTPS（或 localhost）下才允許使用相機，
 *      更亭掃碼功能因此需要 HTTPS。
 *
 * 做法：優先呼叫系統 OpenSSL；若不存在，改用 Node 內建模組自行產生
 *      （純 JS 產生 RSA 金鑰 + 自簽 X.509 憑證，不需任何外部工具）。
 *
 * 用法：
 *   node scripts/make-cert.js                 # 自動偵測本機 IP 寫入 SAN
 *   node scripts/make-cert.js --host gate.local
 *   node scripts/make-cert.js --days 3650
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CERT = path.join(ROOT, 'cert.pem');
const KEY = path.join(ROOT, 'key.pem');

/* ---------- 參數 ---------- */
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DAYS = Number(arg('days', 3650));
const extraHosts = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--host' && argv[i + 1]) extraHosts.push(argv[i + 1]);
}

function localIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const c of list || []) if (c.family === 'IPv4' && !c.internal) out.push(c.address);
  }
  return out;
}
const IPs = localIPs();
const DNS_NAMES = ['localhost', 'visitor.local', ...extraHosts];

function report(how) {
  console.log('\n  ✓ 憑證已產生（' + how + '）');
  console.log(`    憑證：${CERT}`);
  console.log(`    私鑰：${KEY}`);
  console.log(`    有效：${DAYS} 天`);
  console.log(`    域名：${DNS_NAMES.join(', ')}`);
  console.log(`    位址：${['127.0.0.1', ...IPs].join(', ')}\n`);
  console.log('  啟動：npm run start:https\n');
  console.log('  ⚠ 這是自簽憑證，瀏覽器首次開啟會顯示不安全警告：');
  console.log('    iPad/iPhone（Safari）→「顯示詳細資料」→「瀏覽此網站」');
  console.log('    Android（Chrome）  →「進階」→「繼續前往」');
  console.log('    學校若已有正式憑證，直接使用 CERT=/KEY= 指定即可，毋須本腳本。\n');
}

/* ---------- 方案 1：系統 openssl ---------- */
function tryOpenssl() {
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['openssl'], {
    encoding: 'utf8',
  });
  if (which.status !== 0 || !String(which.stdout).trim()) return false;
  // 'where' 可能回多行，取第一行且去掉 \r
  const bin = String(which.stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
  if (!bin) return false;

  const san = [
    ...DNS_NAMES.map((d) => `DNS:${d}`),
    ...['127.0.0.1', ...IPs].map((ip) => `IP:${ip}`),
  ].join(',');

  // shell:false + 參數陣列 → Windows 路徑含空格也不會被拆分
  const r = spawnSync(bin, [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', 'key.pem', '-out', 'cert.pem',
    '-days', String(DAYS), '-sha256',
    '-subj', '/C=HK/O=School Visitor System/CN=localhost',
    '-addext', `subjectAltName=${san}`,
    '-addext', 'basicConstraints=critical,CA:FALSE',
    '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
    '-addext', 'extendedKeyUsage=serverAuth',
  ], { cwd: ROOT, encoding: 'utf8', shell: false });

  if (r.status !== 0) {
    console.log('  ！openssl 執行失敗，改用 Node 內建方式');
    if (r.stderr) console.log(String(r.stderr).trim().slice(0, 400));
    return false;
  }
  return fs.existsSync(CERT) && fs.existsSync(KEY);
}

/* ---------- 方案 2：純 Node 自簽 ---------- */
function tryNode() {
  // Node 20+ 的 X509Certificate 只能讀不能簽；此處以最小 DER 編碼手寫自簽憑證。
  const c = require('node:crypto');

  const { publicKey, privateKey } = c.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  /* --- 極簡 DER 編碼工具 --- */
  const len = (n) => {
    if (n < 0x80) return Buffer.from([n]);
    const b = [];
    while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
    return Buffer.from([0x80 | b.length, ...b]);
  };
  const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
  const SEQ = (...x) => tlv(0x30, Buffer.concat(x));
  const SET = (...x) => tlv(0x31, Buffer.concat(x));
  const INT = (buf) => {
    let b = Buffer.isBuffer(buf) ? buf : Buffer.from([buf]);
    while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b = b.subarray(1);
    if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
    return tlv(0x02, b);
  };
  const OID = (str) => {
    const p = str.split('.').map(Number);
    const out = [p[0] * 40 + p[1]];
    for (const n of p.slice(2)) {
      const st = [];
      let v = n;
      do { st.unshift(v & 0x7f); v >>= 7; } while (v > 0);
      for (let i = 0; i < st.length - 1; i++) st[i] |= 0x80;
      out.push(...st);
    }
    return tlv(0x06, Buffer.from(out));
  };
  const NULL = Buffer.from([0x05, 0x00]);
  const UTF8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
  const PRINTABLE = (s) => tlv(0x13, Buffer.from(s, 'latin1'));
  const OCTET = (b) => tlv(0x04, b);
  const BITSTR = (b) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
  const CTX = (n, body, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, body);

  /* --- 時間 --- */
  const pad = (n) => String(n).padStart(2, '0');
  const utc = (d) => {
    const y = d.getUTCFullYear();
    const s = y >= 2000 && y < 2050
      ? String(y).slice(2) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
        pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z'
      : String(y) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
        pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
    return tlv(y >= 2000 && y < 2050 ? 0x17 : 0x18, Buffer.from(s, 'latin1'));
  };
  const notBefore = new Date(Date.now() - 24 * 3600 * 1000);
  const notAfter = new Date(Date.now() + DAYS * 24 * 3600 * 1000);

  /* --- Name --- */
  const RDN = (oid, val) => SET(SEQ(OID(oid), val));
  const subject = SEQ(
    RDN('2.5.4.6', PRINTABLE('HK')),
    RDN('2.5.4.10', UTF8('School Visitor System')),
    RDN('2.5.4.3', UTF8('localhost')),
  );

  /* --- 擴展 --- */
  const san = SEQ(
    ...DNS_NAMES.map((d) => CTX(2, Buffer.from(d, 'latin1'), false)),
    ...['127.0.0.1', ...IPs].map((ip) => CTX(7, Buffer.from(ip.split('.').map(Number)))),
  );
  const ext = (oid, crit, value) => SEQ(
    OID(oid),
    ...(crit ? [tlv(0x01, Buffer.from([0xff]))] : []),
    OCTET(value),
  );
  const extensions = CTX(3, SEQ(
    ext('2.5.29.19', true, SEQ()),                                  // basicConstraints CA:FALSE
    ext('2.5.29.15', true, BITSTR(Buffer.from([0xa0]))),             // keyUsage digitalSignature+keyEncipherment
    ext('2.5.29.37', false, SEQ(OID('1.3.6.1.5.5.7.3.1'))),         // EKU serverAuth
    ext('2.5.29.17', false, san),                                    // subjectAltName
  ));

  /* --- TBSCertificate --- */
  const serial = c.randomBytes(16);
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  const sigAlg = SEQ(OID('1.2.840.113549.1.1.11'), NULL); // sha256WithRSAEncryption
  const tbs = SEQ(
    CTX(0, INT(2)),            // version v3
    INT(serial),
    sigAlg,
    subject,                   // issuer = subject（自簽）
    SEQ(utc(notBefore), utc(notAfter)),
    subject,
    publicKey,                 // SPKI DER
    extensions,
  );

  const sig = c.sign('sha256', tbs, privateKey);
  const der = SEQ(tbs, sigAlg, BITSTR(sig));

  const b64 = (buf, type) =>
    `-----BEGIN ${type}-----\n` +
    buf.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '') +
    `\n-----END ${type}-----\n`;

  fs.writeFileSync(KEY, privateKey, { mode: 0o600 });
  fs.writeFileSync(CERT, b64(der, 'CERTIFICATE'));

  // 自我驗證
  const x509 = new c.X509Certificate(fs.readFileSync(CERT));
  if (!x509.checkPrivateKey(c.createPrivateKey(privateKey))) {
    throw new Error('憑證與私鑰不匹配');
  }
  console.log(`  自簽憑證主體：${x509.subject.replace(/\n/g, ' ')}`);
  return true;
}

/* ---------- 主流程 ---------- */
if (fs.existsSync(CERT) && fs.existsSync(KEY) && !argv.includes('--force')) {
  console.log('\n  ！cert.pem / key.pem 已存在，未覆寫。');
  console.log('    如需重新產生，請加上 --force\n');
  process.exit(0);
}

console.log('\n  正在產生 HTTPS 自簽憑證…');
const ok = tryOpenssl() || tryNode();
if (!ok) {
  console.error('\n  ✗ 憑證產生失敗。請安裝 OpenSSL 後重試，或使用學校提供的正式憑證。\n');
  process.exit(1);
}
report(fs.existsSync(CERT) ? 'self-signed' : 'unknown');
