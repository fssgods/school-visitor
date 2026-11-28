# 學校訪客二維碼登記系統 · 部署及使用手冊

一套訪客登記系統。訪客掃描二維碼自行登記，校方初步核准後發出通行二維碼，更亭員工以手機／iPad 相機掃碼核對放行、打印訪客標籤，訪客離校時再掃一次標籤完成離場記錄。資料庫使用 SQLite，可放在學校本機，也可部署到雲端供街外訪客使用。

> **要讓街外訪客使用？** 見 **[DEPLOY.md](DEPLOY.md)** — 約 10 分鐘取得固定的公開網址。
> 快速指令：`npm run preflight`（部署前檢查）→ 推到 GitHub → Render Blueprint 一鍵部署。

---

## 三種部署方式

| 方式 | 適用 | 網址 | 資料庫 | 費用 | 說明 |
|---|---|---|---|---|---|
| **A. 校內本機 + Cloudflare Tunnel** ★推薦 | 校內外都能用 | 固定 `https://visitor.你的域名` | **學校電腦** | **$0** | 見 **[DEPLOY-ONSITE.md](DEPLOY-ONSITE.md)** |
| **B. 純校內本機** | 只在校內使用 | 區域網路 IP / localhost | 校內本機 | $0 | 見第二節；手機掃碼需 HTTPS（第五節） |
| **C. 雲端公開（Render）** | 街外訪客、願付費 | 固定 `https://xxx.onrender.com` | 雲端持久磁碟 | 免費版需綁卡且無持久磁碟 | 見 **[DEPLOY.md](DEPLOY.md)** |

> **為什麼推薦 A？**
> 街外訪客掃碼能連上，但資料庫檔案仍留在學校電腦，不經第三方儲存；
> 不需要信用卡，不需要 IT 開防火牆 port（隧道由校內主動連出）。
>
> 免費臨時隧道（`trycloudflare.com` quick tunnel）**不適合**正式使用：網址每次啟動都不同，張貼的二維碼會全部失效。
> 正式運作請用 named tunnel（`npm run tunnel:setup`）。

---

## 一、系統架構

```
        訪客手機                    伺服器（本機或雲端）               更亭 iPad／手機
    ┌──────────────┐            ┌────────────────────┐          ┌────────────────┐
    │ 掃描校門QR碼 │──HTTPS──▶  │ Express + SQLite   │  ◀────── │ 相機掃碼核對    │
    │ 填寫到訪資料 │            │  ·訪客／員工／權限  │   HTTPS  │ 放行／標籤列印  │
    │ 即時上傳     │            │  ·到訪／停車／稽核  │          │ 掃標籤辦離場    │
    └──────────────┘            └────────────────────┘          └────────────────┘
                                         │
                                 data/school-visitor.db
                              （本機檔案，或雲端持久磁碟）
```

| 模組 | 位置 | 用途 |
|---|---|---|
| 訪客登記頁 | `/visitor` | 訪客自行登記（公開） |
| 更亭核對頁 | `/gate` | 掃碼放行、標籤列印、離場 |
| 後台管理 | `/admin` | 審核、員工、權限、停車、稽核 |
| 員工登入 | `/login` | 所有受保護功能的入口 |
| 標籤列印 | `/label/:id` | 62×100mm 訪客標籤 |

---

## 二、快速開始（學校本機）

### 1. 安裝需求
- **Node.js 22**（[nodejs.org](https://nodejs.org) 下載 LTS 版本）
- 一部可長期運作的電腦（校務處／校內伺服器）
- 如需手機／iPad 掃碼：一部可上網的裝置 + **HTTPS 憑證**（見第五節）

### 2. 啟動

**校內 + 校外都可用（推薦）** — 詳見 [DEPLOY-ONSITE.md](DEPLOY-ONSITE.md)

```bash
npm install          # 首次安裝依賴（約 1-2 分鐘）
npm run tunnel:setup # 一次性設定 Cloudflare 固定網址
npm run start:all    # 正式啟動：HTTPS + 隧道 + 每日自動備份
```

**只在校內使用**

```bash
cd 專案目錄
npm install        # 首次安裝依賴（約 1-2 分鐘）
npm run start:https  # 啟動 HTTPS（手機/iPad 掃碼必需）
```

啟動後終端機會顯示：

```
  訪客登記（公開）  https://localhost:8000/visitor
  更亭核對          https://localhost:8000/gate
  後台管理          https://localhost:8000/admin
  區域網路：https://192.168.1.100:8000
```

### 3. 首次設定（重要）

| 步驟 | 動作 |
|---|---|
| 1 | 以管理員登入 `/login`，帳號 `admin` / 密碼 `Admin@123` |
| 2 | 到「我的帳戶」更改管理員密碼 |
| 3 | 到「員工管理」停用 4 個示範帳戶（`staff01`／`staff02`／`staff03`／`teacher01`，密碼均為 `Staff@123`），並建立真正的員工帳戶 |
| 4 | 到「角色權限」按需要微調各角色的功能權限 |
| 5 | 到「系統設定」填寫學校名稱、可登記日數、二維碼有效期 |
| 6 | **（對外開放時必做）** 系統設定 → 對外網址 → 填入 Cloudflare 固定網址，並按「測試連通」 |
| 7 | 到「系統二維碼」列印告示，張貼於校門、更亭、接待處。**列印前確認顯示綠色「已設定對外固定網址」** |

> **示範帳戶**（部署後請停用或改密）：
> `approver1` 審核員、`gate1` 更亭、`parking1` 停車、`teacher1` 教職員，密碼均為 `Staff@123`

---

## 三、完整使用流程

### 步驟 1 — 訪客自行登記

1. 訪客用相機掃描校門告示的 QR 碼 → 自動開啟 `/visitor`
2. 選擇**今日**或**明日**（系統只接受這兩天，管理員可調整）
3. 填寫姓名、電話、機構、類別、受訪教職員、到訪事由、同行人數
4. 如需駛入校園，勾選「需要泊車安排」並填寫車牌
5. 送出 → 資料**即時寫入學校本機資料庫**，取得登記編號（如 `V20261128-0001`）

### 步驟 2 — 校方初步核准

1. 審核員在 `/admin#visits` 找到「待審核」登記
2. 開啟詳情 → 「✓ 核准並發出二維碼」，或「拒絕」並填寫原因
3. 系統產生通行二維碼（有效時數可設定，預設 12 小時）

### 步驟 3 — 訪客取得二維碼

訪客在登記頁「查詢登記」輸入**登記編號 + 電話**即可取得二維碼（手機截圖亦可）。校方可代為以電郵／WhatsApp 傳送。

### 步驟 4 — 更亭掃碼核對及放行

1. 更亭員工用 iPad／手機開啟 `/gate` → 登入 → 「啟動相機」
2. 掃描訪客手機上的二維碼
3. 系統即時顯示核對結果：
   - ✅ **綠色「可放行」** — 資料相符，按「✓ 確認入場」
   - ❌ **紅色拒絕** — 附具體原因（未核准／日期不符／已入場／二維碼過期／泊車未安排）
4. 確認入場後按「🖨 列印訪客標籤」，貼於訪客胸前

> 同時支援**掃碼槍**：直接掃入下方「或輸入二維碼內容」欄位即可。

### 步驟 5 — 掃描標籤辦理離場

1. 訪客離校時，把**標籤交回更亭**
2. 更亭員工切換至「離場核對」→ 掃描標籤右上角二維碼
3. 系統記錄離場時間，該訪客狀態變為「已離場」

標籤右上角的二維碼同時支援入場與離場，因此一個標籤全程通用。

### 步驟 6 — 停車安排（可選）

1. 訪客登記時填報車牌 → 系統自動派給「停車安排員」角色
2. 總務組在 `/admin#parking` 登記車位編號及泊車指示
3. 更亭畫面會以醒目方式顯示車牌與車位，更亭員工口頭指示訪客

### 步驟 7 — 特別處理（可選）

審核員可在到訪詳情勾選「★ 特別處理」並指定跟進員工。更亭畫面會顯示醒目的黃色提示，指定員工需親自接待。

---

## 四、角色與權限

權限可在「角色權限」逐項勾選，系統內置 5 個角色：

| 角色 | 等級 | 主要功能 |
|---|---|---|
| 系統管理員 | 100 | 全部功能，含員工、權限、稽核、系統設定（權限不可被降） |
| 訪客審核員 | 60 | 初步審核、查看紀錄、列印標籤、特別處理 |
| 更亭保安 | 40 | 掃碼核對、入場／離場、列印標籤 |
| 停車安排員 | 40 | 停車資料登記及車位安排、特別處理 |
| 教職員（受訪者） | 20 | 僅查閱到訪紀錄 |

權限代碼（13 項）：`visitor.register`、`visitor.view`、`visitor.approve`、`gate.scan`、`gate.checkout`、`label.print`、`parking.arrange`、`special.handle`、`visitor.blacklist`、`admin.staff`、`admin.role`、`admin.audit`、`admin.settings`

### 資料保護設計
- 訪客只能**輸入**自己的資料，**無法查閱任何其他訪客紀錄**
- 訪客查詢自己的登記需同時提供**登記編號 + 電話**雙重驗證
- 訪客證件號碼只儲存**遮罩版本**（如 `AB****12`）
- 所有讀寫資料庫的 API 都需要 JWT 驗證 + 權限檢查
- 訪客黑名單：加入後即時無法再登記
- 每一次登入、審核、入場、離場、列印、權限變更都寫入**稽核日誌**（含登入失敗與來源 IP）

### 對外開放的安全防護（雲端部署必備）

| 機制 | 設定 | 說明 |
|---|---|---|
| **登入失敗鎖定** | 帳號 15 分鐘 5 次 / IP 10 分鐘 10 次 | 防止暴力破解密碼 |
| **全站限流** | 每 IP 每分鐘 300 次 | 防止濫用 |
| **訪客登記限流** | 每 IP 每小時 20 筆成功登記 | 防止灌單；**無效資料不佔額度**，不影響正常訪客 |
| **查詢限流** | 每 IP 每小時 30 次 | 防止撞庫猜登記編號 |
| **禁止索引** | `/admin`、`/login`、`/api/` 送 `noindex` + `robots.txt` 禁止 | 不會出現在 Google 搜尋結果 |
| **安全標頭** | `X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy` | 防點擊劫持、MIME 嗅探 |
| **信任代理** | `trust proxy = 1` | 在雲端平台後方正確取得真實訪客 IP |

> 限流計數存於記憶體，重啟即清空。單機部署足夠；若要多台負載均衡，需改用 Redis。

---

## 五、讓手機／iPad 能用相機掃碼（重要）

瀏覽器的相機權限**只在使用 HTTPS 或 localhost 時**才可開啟。若更亭以區域網路 IP（如 `http://192.168.1.100:8000`）開啟，按「啟動相機」會被瀏覽器拒絕。

### 方案 A — 自簽憑證（最快，適合校內）★ 建議

系統內建憑證產生器，**一行指令**即可（會自動把本機所有區域網路 IP 寫入 SAN，Windows 上用系統 OpenSSL，沒有時自動改用 Node 內建實作）：

```bash
npm run cert          # 產生 cert.pem / key.pem（有效期 10 年）
npm run start:https   # 以 HTTPS 啟動
```

或直接一步到位（憑證不存在時會自動產生）：

```bash
npm run start:https
```

手動指定憑證路徑（例如學校已有正式憑證）：

```bash
PORT=8000 HTTPS=1 CERT=cert.pem KEY=key.pem node server/index.js
```

啟動後終端會印出：

```
訪客登記系統已啟動 — HTTPS 模式
更亭核對： https://localhost:8000/gate   （相機可用）
區域網路： https://192.168.1.100:8000
```

用畫面顯示的 `https://` 網址在 iPad 開啟。首次會有安全警告，處理方式：

| 裝置 | 操作 |
|---|---|
| iPad / iPhone（Safari） | 「顯示詳細資料」→「瀏覽此網站」 |
| Android（Chrome） | 「進階」→「繼續前往」 |
| Windows 電腦（Edge/Chrome） | 「進階」→「繼續前往」 |

> **想完全消除警告？** 把 `cert.pem` 安裝到裝置的「受信任憑證」即可。或用 [mkcert](https://github.com/FiloSottile/mkcert) 產生由本機 CA 簽發的憑證：
> ```bash
> mkcert -install
> mkcert -cert-file cert.pem -key-file key.pem localhost 127.0.0.1 192.168.1.100
> npm run start:https
> ```

> **注意**：憑證綁定 IP。若學校的伺服器 IP 變了（例如 DHCP 重新派發），需重新執行 `npm run cert --force`。建議在路由器為該電腦設定固定 IP。

### 方案 B — 正式憑證（適合對外服務）
到學校網域申請 Let's Encrypt 憑證，用 Nginx 反向代理到本機 `8000` 埠。

### 方案 C — 掃碼槍（不需 HTTPS）
使用 USB／藍牙掃碼槍，模擬鍵盤輸入。直接掃入更亭畫面下方輸入欄即可，功能完全相同。

> 掃碼引擎：優先使用瀏覽器原生 `BarcodeDetector`，不支援時自動降級至本地 `jsQR`（已內建於 `public/js/jsqr.js`，無需外網）。

---

## 六、標籤打印

### 瀏覽器列印（內建，無需驅動）
1. 更亭畫面按「🖨 列印訪客標籤」
2. 在列印對話框設定紙張大小（預設 62×100mm，另提供 40×60mm、89×36mm）
3. 邊界設為「無」，縮放設為 100%

### 對接實體標籤機
如需 Zebra／TSC 熱敏標籤機，`/api/visits/:id/label` 會回傳完整標籤資料（含二維碼 Payload），可自行產生 ZPL／TSPL 指令轉發給打印機。標籤 HTML 亦可直接改為對應指令格式。

---

## 七、日常維護

```bash
npm run backup        # 備份資料庫到 backups/（一致性線上備份）
npm run reset-db      # 清空到訪紀錄（保留員工及設定）
npm run reset-db -- --all   # 整個資料庫重設
npm test              # 執行 63 項端到端測試（自動使用獨立資料庫）
```

### 資料庫位置
由 `.env` 的 `DB_PATH` 指定，預設 `data/school-visitor.db`（含 `-wal` / `-shm` 兩個輔助檔）。
**備份時三個檔案需一併複製，或直接使用 `npm run backup`（已處理一致性）。**

### 開機自動啟動（Windows）
以系統管理員身分開啟「命令提示字元」：

```bash
schtasks /create /tn "VisitorSystem" /tr "node C:\path\to\專案\scripts\start.js" /sc onstart /ru SYSTEM
```

---

## 八、檔案結構

```
├── server/
│   ├── db.js              資料表定義、權限定義、種子資料
│   └── index.js           API 路由、認證、稽核
├── public/
│   ├── index.html         首頁（三個入口）
│   ├── visitor.html       訪客登記 + 查詢二維碼
│   ├── gate.html          更亭掃碼核對（iPad 優化）
│   ├── admin.html         後台（總覽／到訪／停車／訪客／員工／權限／QR／設定／稽核）
│   ├── label.html         訪客標籤列印
│   ├── login.html         員工登入
│   ├── css/app.css        共用樣式（淺色主題）
│   └── js/common.js       API 封裝、掃描器、格式化
├── scripts/
│   ├── start.js           啟動腳本（自動產生 .env、檢查依賴）
│   ├── start-https.js     以 HTTPS 啟動
│   ├── make-cert.js       產生自簽憑證（自動寫入區域網路 IP）
│   ├── backup.js          資料庫線上備份
│   └── reset-db.js        資料庫重設
├── test/
│   ├── run.js             測試執行器（獨立資料庫）
│   ├── e2e.js             63 項端到端測試
│   ├── shots.js           介面截圖
│   └── gate-flow.js       更亭流程測試
├── .env                   本機設定（自動產生，含 JWT 密鑰）
├── cert.pem / key.pem     HTTPS 憑證（自簽，勿外傳私鑰）
└── data/                  資料庫檔案（不應外傳）
```

---

## 九、API 一覽

**公開（無需登入）**
| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/api/public/info` | 學校資訊、可用日期、訪客類別 |
| GET | `/api/public/hosts` | 受訪教職員名單（只有姓名及部門） |
| GET | `/api/public/signin-qr` | 產生校門登記二維碼 |
| POST | `/api/public/visits` | 提交訪客登記 |
| POST | `/api/public/visits/lookup` | 以編號 + 電話查詢自己的登記 |
| GET | `/api/public/qr` | 通行 token 轉二維碼圖 |

**需登入**
| 方法 | 路徑 | 權限 |
|---|---|---|
| POST | `/api/auth/login` | — |
| POST | `/api/auth/password` | 任何登入者 |
| GET | `/api/visits` | `visitor.view` |
| POST | `/api/visits` | `visitor.register` |
| POST | `/api/visits/:id/approve` | `visitor.approve` |
| POST | `/api/visits/:id/reject` | `visitor.approve` |
| GET | `/api/visits/:id/qr` | `visitor.view` / `gate.scan` |
| GET | `/api/visits/:id/label` | `label.print` |
| POST | `/api/gate/verify` | `gate.scan` |
| POST | `/api/gate/checkin` | `gate.scan` |
| POST | `/api/gate/checkout` | `gate.checkout` |
| GET | `/api/gate/today` | `visitor.view` |
| GET | `/api/parking` | `parking.arrange` |
| POST | `/api/visits/:id/parking` | `parking.arrange` |
| POST | `/api/visits/:id/special` | `special.handle` |
| GET/POST/PUT | `/api/admin/staff` | `admin.staff` |
| GET/PUT/POST | `/api/admin/roles` | `admin.role` |
| GET/PATCH | `/api/admin/visitors` | `admin.staff` / `visitor.blacklist` |
| GET | `/api/admin/audit` | `admin.audit` |
| GET/PUT | `/api/admin/settings` | `admin.settings` |

---

## 十、常見問題

**Q：訪客掃碼後打不開頁面？**
A：二維碼內含的網址必須與校內實際服務位址一致。請先在學校電腦開啟 `/admin#qr` 頁面，確認網址列顯示的是正確的校內 IP 或網域，再列印該頁的二維碼。

**Q：更亭按「啟動相機」沒反應／提示權限拒絕？**
A：見第五節，需 HTTPS 或 localhost。若無法設定憑證，改用掃碼槍即可。

**Q：訪客想改資料或重複登記？**
A：同一電話在同一日已有有效登記時，系統會擋下並提示。請致電校務處由職員在後台處理。

**Q：忘記密碼？**
A：管理員在「員工管理」重設該員工密碼（重設後該員工下次登入須更改密碼）。

**Q：如何匯出報表？**
A：目前支援在畫面上篩選及列印（瀏覽器列印 → 另存 PDF）。如需 Excel 匯出，可在「訪客登記」列表篩選後複製貼上，或直接以 SQLite 工具查詢 `visits` 表。

---

## 十一、測試結果

`npm test` 涵蓋 14 組情境、63 項斷言，全部通過：

| 組別 | 涵蓋內容 |
|---|---|
| 1. 登入與權限 | 5 種角色登入、錯誤密碼、未登入拒絕、跨角色越權阻擋 |
| 2. 訪客登記 | 日期範圍限制、必填驗證、公開名單不含帳戶資料 |
| 3-5. 查詢與審核 | 電話雙重驗證、未核准不發碼、重複核准阻擋 |
| 6. 停車安排 | 待辦清單、車牌大寫、權限隔離 |
| 7-9. 更亭 | 掃碼核對、車位顯示、重複掃碼、標籤資料、離場流程 |
| 10-11. 狀態與黑名單 | 未核准不可入場、未入場不可離場、黑名單即時封鎖 |
| 12. 員工與角色 | 新增帳戶、重複帳號、權限更新、管理員不可降權 |
| 13. 稽核與統計 | 稽核記錄、權限隔離、統計數據 |
| 14. 頁面 | 6 個頁面可載入 |
