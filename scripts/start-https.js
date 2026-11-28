'use strict';
/**
 * 以 HTTPS 啟動（等同 HTTPS=1 node scripts/start.js）
 * 需要相機掃碼的更亭畫面必須使用 HTTPS（localhost 除外）。
 */
process.env.HTTPS = '1';
require('./start.js');
