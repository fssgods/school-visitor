/* 共用工具：API / 認證 / Toast / 掃描器 / 格式化 */
(function (global) {
  'use strict';

  const TOKEN_KEY = 'sv_token';

  const Auth = {
    get token() { return localStorage.getItem(TOKEN_KEY); },
    set(t) { localStorage.setItem(TOKEN_KEY, t); },
    clear() { localStorage.removeItem(TOKEN_KEY); },
    get staff() {
      try { return JSON.parse(localStorage.getItem('sv_staff') || 'null'); } catch { return null; }
    },
    setStaff(s) { localStorage.setItem('sv_staff', JSON.stringify(s)); },
    can(perm) {
      const s = this.staff;
      if (!s) return false;
      return s.level >= 100 || (s.permissions || []).includes(perm);
    },
    logout() {
      this.clear();
      localStorage.removeItem('sv_staff');
      location.href = '/login';
    },
  };

  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
    if (Auth.token) headers.Authorization = 'Bearer ' + Auth.token;
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
    });
    let data = null;
    const txt = await res.text();
    try { data = txt ? JSON.parse(txt) : null; } catch { data = { error: txt }; }
    if (res.status === 401 && !path.startsWith('/api/public') && !path.startsWith('/api/auth/login')) {
      Auth.clear();
      if (!location.pathname.startsWith('/login')) location.href = '/login';
    }
    if (!res.ok) {
      const err = new Error((data && (data.error || data.message)) || '請求失敗');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function toast(msg, type = '') {
    let host = document.querySelector('.toast-host');
    if (!host) {
      host = document.createElement('div');
      host.className = 'toast-host';
      document.body.appendChild(host);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 2600);
    setTimeout(() => el.remove(), 3000);
  }

  /* ---- 日期工具 ---- */
  const fmtDate = (d) => d.toLocaleDateString('sv-SE');
  const todayStr = () => fmtDate(new Date());
  const addDays = (s, n) => {
    const d = new Date(s + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return fmtDate(d);
  };
  const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const weekday = (s) => '星期' + WEEK[new Date(s + 'T00:00:00').getDay()];
  const timeOnly = (s) => (s ? String(s).slice(11, 16) : '—');
  const dateOnly = (s) => (s ? String(s).slice(0, 10) : '—');

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS = {
    pending: '待審核',
    approved: '已核准',
    rejected: '未接納',
    checked_in: '已入場',
    checked_out: '已離場',
    cancelled: '已取消',
    expired: '已過期',
  };
  const badge = (s) => `<span class="badge dot ${s}">${STATUS[s] || s}</span>`;

  const TYPES = { parent: '家長', vendor: '承辦商／送貨', official: '政府／機構', guest: '一般訪客', alumni: '校友' };
  const typeText = (t) => TYPES[t] || t || '—';

  /* ---- 條碼 / 二維碼掃描器 ---- */
  class Scanner {
    constructor(container, onResult) {
      this.el = typeof container === 'string' ? document.querySelector(container) : container;
      this.onResult = onResult;
      this.stream = null;
      this.raf = null;
      this.detector = null;
      this.lastCode = null;
      this.lastTime = 0;
      this.running = false;
      this.useCanvasFallback = false;
      this.render();
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    render(placeholder) {
      this.el.innerHTML = `
        <div class="scanner">
          <video playsinline muted autoplay></video>
          <div class="frame" style="display:none"></div>
          <div class="ph">
            <div class="big">▣</div>
            <div>${placeholder || '按「啟動相機」掃描訪客二維碼'}</div>
          </div>
        </div>`;
      this.video = this.el.querySelector('video');
      this.frameEl = this.el.querySelector('.frame');
      this.ph = this.el.querySelector('.ph');
    }
    async start() {
      if (this.running) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('此瀏覽器不支援相機。如用手機／iPad 開啟，請確認網址為 https 或 localhost。');
      }
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => {});
      this.ph.style.display = 'none';
      this.frameEl.style.display = 'block';
      this.running = true;

      if ('BarcodeDetector' in window) {
        try {
          const fmts = await window.BarcodeDetector.getSupportedFormats();
          const wanted = ['qr_code'].filter((f) => fmts.includes(f));
          if (wanted.length) this.detector = new window.BarcodeDetector({ formats: wanted });
        } catch { /* ignore */ }
      }
      this.loop();
    }
    async loop() {
      if (!this.running) return;
      try {
        if (this.detector) {
          const codes = await this.detector.detect(this.video);
          if (codes && codes.length) {
            this.hit(codes[0].rawValue);
            return;
          }
        } else {
          // 備用：用 canvas 取樣 + jsQR（若已載入）
          if (global.jsQR && this.video.readyState >= 2) {
            const vw = this.video.videoWidth, vh = this.video.videoHeight;
            if (vw && vh) {
              const scale = Math.min(1, 900 / Math.max(vw, vh));
              this.canvas.width = Math.round(vw * scale);
              this.canvas.height = Math.round(vh * scale);
              this.ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
              const img = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
              const qr = global.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
              if (qr && qr.data) {
                this.hit(qr.data);
                return;
              }
            }
          }
        }
      } catch (e) { /* 個別 frame 失敗就跳過 */ }
      this.raf = setTimeout(() => this.loop(), 140);
    }
    hit(code) {
      const now = Date.now();
      if (code === this.lastCode && now - this.lastTime < 3000) return;
      this.lastCode = code;
      this.lastTime = now;
      if (navigator.vibrate) navigator.vibrate(60);
      this.onResult(code);
    }
    stop() {
      this.running = false;
      clearTimeout(this.raf);
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.video.srcObject = null;
      this.ph.style.display = 'flex';
      this.frameEl.style.display = 'none';
      this.ph.innerHTML = '<div class="big">▣</div><div>相機已停止</div>';
    }
  }

  global.SV = { api, Auth, toast, esc, Scanner, STATUS, badge, typeText, TYPES, fmtDate, todayStr, addDays, weekday, timeOnly, dateOnly };
})(window);
