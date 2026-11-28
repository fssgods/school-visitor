# 部署到公開網址（街外訪客可用）

> 目標：讓街外訪客在任何地方用手機掃 QR 或開網址就能登記到訪。
> 訪客登記頁對外公開；員工登入與後台仍受帳號密碼保護，並禁止搜尋引擎索引。

---

## 為什麼不能只用免費臨時隧道

| 方式 | 網址固定 | 電腦關機仍可用 | 資料庫位置 | 結論 |
|---|---|---|---|---|
| Cloudflare 臨時隧道（trycloudflare.com） | ❌ 每次重啟都變 | ❌ 必須開著 | 學校本機 | 只適合臨時測試 |
| Cloudflare 固定隧道（自有域名） | ✅ | ❌ 必須開著 | 學校本機 | 需域名 + 常駐主機 |
| **雲端平台（本方案）** | ✅ | ✅ | 雲端 | **推薦** |

免費臨時隧道的網址每次啟動都不一樣，關掉終端就斷線，**不能貼在校門給訪客用**。

---

## 方案 A：Render 免費部署（推薦，約 10 分鐘）

Render 免費方案提供 **1GB 持久磁碟**，SQLite 資料不會因重啟消失。新加坡節點離香港最近。

### 步驟

**1. 把專案放到 GitHub**

```bash
cd "你的專案目錄"
git init
git add .
git commit -m "學校訪客登記系統"

# 在 GitHub 建立一個新的 repository（可設為 Private）
git remote add origin https://github.com/你的帳號/school-visitor.git
git branch -M main
git push -u origin main
```

> `.gitignore` 已排除 `.env`、`key.pem`、`data/`、`*.db`，個資與密鑰不會上傳。
> 建議 repository 設為 **Private**。

**2. 註冊 Render**

到 https://render.com → 用 GitHub 帳號登入（免費，不需信用卡）。

**3. 建立 Blueprint**

1. 進入 Dashboard → 右上 **New** → **Blueprint**
2. 選擇剛才的 repository → **Connect**
3. Render 會自動讀取專案中的 `render.yaml`，顯示要建立的服務
4. 按 **Apply**

**4. 等待部署（約 3-5 分鐘）**

建置完成後，Dashboard 會顯示網址，格式是：

```
https://school-visitor-xxxx.onrender.com
```

**5. 設定學校資料**

首次開啟時系統已用預設值初始化。用管理員登入後到「系統設定」改成真實學校名稱：

| 頁面 | 網址 |
|---|---|
| **訪客登記（貼在校門 QR 的網址）** | `https://school-visitor-xxxx.onrender.com/visitor` |
| 員工登入 | `https://school-visitor-xxxx.onrender.com/login` |
| 更亭核對 | `https://school-visitor-xxxx.onrender.com/gate` |
| 後台 | `https://school-visitor-xxxx.onrender.com/admin` |

> 也可在建立時用環境變數 `SCHOOL_NAME` 直接指定，見下方「環境變數」。

---

## 方案 B：Railway / Fly.io（同樣免費起手）

專案已含 `Dockerfile`，任何支援 Docker 的平台都能用：

```bash
# Railway
npm i -g @railway/cli
railway login
railway init
railway up

# 記得加持久磁碟並設定 DB_PATH
railway variables set DB_PATH=/data/school-visitor.db
```

---

## 環境變數

| 變數 | 用途 | 預設 |
|---|---|---|
| `PORT` | 監聽埠（平台自動注入） | `8080` |
| `DB_PATH` | SQLite 檔案路徑 | `./data/school-visitor.db` |
| `JWT_SECRET` | 登入權杖密鑰（**必須設定**，否則每次重啟失效） | 自動產生並存入資料庫 |
| `SCHOOL_NAME` | 學校名稱（僅首次初始化用） | `範例中學` |
| `SCHOOL_NAME_EN` | 英文校名 | `Sample Secondary School` |
| `SYSTEM_NAME` | 系統顯示名稱 | `訪客登記系統` |
| `ADVANCE_DAYS` | 可提前登記天數 | `1` |
| `TZ` | 時區（影響日期判斷） | 建議 `Asia/Hong_Kong` |
| `HOST` | 綁定位址 | `0.0.0.0` |

> `render.yaml` 已設定 `JWT_SECRET` 由 Render 自動產生、`TZ=Asia/Hong_Kong`、`ADVANCE_DAYS=1`。

---

## 部署前檢查

```bash
npm run preflight
```

檢查 29 項：檔案齊全、私鑰與個資未被提交、資料庫可建立、頁面可達、
安全標頭、`robots.txt`、登入失敗鎖定、環境變數生效。

---

## 免費方案的限制（要事先知道）

| 項目 | Render 免費方案 |
|---|---|
| 閒置休眠 | 15 分鐘無請求後休眠，下次開啟需 **約 30-50 秒** 喚醒 |
| 每月額度 | 750 小時（單一服務足夠） |
| 持久磁碟 | 1GB（SQLite 夠用，可存數萬筆到訪） |
| 自訂域名 | 支援（可綁自己的域名） |

> **喚醒慢的解法**：用免費的 UptimeRobot（https://uptimerobot.com）每 10 分鐘 ping 一次
> `https://你的網址/api/public/info`，服務就不會休眠。免費方案監控 50 個網址。

**若不想休眠**：Render 付費方案每月約 US$7，或改用 Railway（有 US$5 免費額度）。

---

## 資料備份（雲端）

資料在雲端的持久磁碟上。備份方式：

1. **後台匯出**：管理員登入 → 到訪紀錄 → 匯出 CSV
2. **定期下載資料庫**：Render Dashboard → 服務 → Shell → 執行 `cp /var/data/school-visitor.db /tmp/`，再用 Render 的檔案下載功能取出
3. **電話/電郵備份**：設定一個每月提醒，手動下載一次

> 免費方案**沒有**自動備份。正式使用建議至少每週備份一次。

---

## 安全設計（對外開放後必備）

| 機制 | 說明 |
|---|---|
| **登入失敗鎖定** | 同一帳號 15 分鐘內失敗 5 次即鎖定；同一 IP 10 分鐘內失敗 10 次即封鎖 |
| **全站限流** | 每個 IP 每分鐘 300 次請求 |
| **訪客登記限流** | 每個 IP 每小時 20 筆成功登記（無效資料不佔額度） |
| **查詢限流** | 每個 IP 每小時 30 次（防撞庫猜登記編號） |
| **禁止索引** | `/admin`、`/login`、`/api/` 都送 `noindex`，`robots.txt` 亦禁止 |
| **安全標頭** | `X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy` |
| **個資保護** | 證件號只存遮罩版；訪客查詢需「登記編號 + 電話」雙重驗證 |
| **稽核日誌** | 登入成功／失敗、審核、入場、離場、列印、權限變更全部記錄 |

### 上線後必做

1. **立即更改管理員密碼**（預設 `Admin@123` 已公開在文件中）
2. **刪除或停用示範帳戶**（`approver1`、`gate1`、`parking1`、`teacher1` 密碼都是 `Staff@123`）
3. 在「員工管理」建立真實員工帳戶
4. 在「系統設定」填寫真實學校名稱
5. 到「系統二維碼」列印告示貼在校門，**確認 QR 指向雲端網址**（不是 localhost）

---

## 常見問題

**Q：訪客說網址打不開 / 很慢？**
免費方案休眠了，等 30-50 秒。或用 UptimeRobot 保持喚醒。

**Q：可以同時保留校內版和雲端版嗎？**
可以，但兩邊的資料庫是分開的，資料不會同步。建議只用一個作為正式系統。

**Q：資料庫可以搬回學校本機嗎？**
可以。在 Render Shell 執行 `cat /var/data/school-visitor.db | base64`，複製輸出，
在本機解碼後存成 `data/school-visitor.db`。或用 Render 的檔案下載功能。

**Q：想要固定又不休眠，最省的做法？**
Render 付費方案（US$7/月）或 Railway（US$5 免費額度用完後付費）。
若學校有固定 IP 與常駐主機，也可用 Cloudflare 固定隧道，資料留在校內。

**Q：訪客的相機掃碼在雲端還能用嗎？**
可以。雲端平台自帶正式 TLS 憑證，`isSecureContext` 為 true，相機正常。
（本機版才需要自簽憑證。）
