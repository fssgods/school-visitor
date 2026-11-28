# 校內部署完整手冊（Cloudflare Tunnel 固定網址）

> **這份手冊給你什麼**
> 把訪客登記系統架在校內一台常開的電腦上，資料庫留在學校，
> 街外訪客掃校門二維碼照樣能登記。**不需要信用卡、不需要在防火牆開 port。**

---

## 一、先理解這套架構（1 分鐘）

```
   街外訪客手機
        │  https://visitor.你的學校域名
        ▼
   Cloudflare（只做轉發，不儲存任何資料）
        │  加密隧道（由校內主動連出，不需開防火牆）
        ▼
   校內常開的電腦 ──┬── Node.js 網頁服務（:8000）
                   └── data/school-visitor.db  ← 所有資料只存在這裡
```

**三個關鍵事實：**

| 你可能擔心的事 | 實際情況 |
|---|---|
| 資料會不會跑到雲端？ | **不會**。Cloudflare 只轉發請求，資料庫檔案就在學校電腦的 `data/` 資料夾。 |
| 要不要請 IT 開防火牆 port？ | **不用**。隧道由校內電腦主動往外連線，防火牆不需要任何 inbound 規則。 |
| 要不要付錢？ | **不用**。Cloudflare Tunnel 免費，無流量上限、無需信用卡。 |

**為什麼不用之前提的 Render？** Render 免費方案要求綁信用卡，且免費版沒有持久磁碟（重啟資料清空）。這套架構完全避開這兩個問題。

---

## 二、你需要準備什麼

### 必備

- [ ] **一台常開的 Windows 電腦**（校務處電腦、伺服器室主機都可以）
  - 建議至少 4GB RAM、Windows 10/11
  - 需設定為「永不睡眠」（第五節說明）
- [ ] **Node.js 22**（若已能執行 `npm test` 就表示已裝好）
- [ ] **一個網域**，且已加入 Cloudflare 免費帳號
  - 學校若已有 `school.edu.hk`，把其中一個子網域（例如 `visitor.school.edu.hk`）交給 Cloudflare 管理即可
  - **完全沒有網域**也可以，見附錄 A「免費網域方案」

### 建議（非必須）

- [ ] 一台 UPS 不斷電系統（停電時保護資料庫寫入）
- [ ] 一個外接硬碟或 NAS 做異地備份

---

## 三、第一步：把系統跑起來（先確認校內可用）

### 3-1 放到定位

把整個專案資料夾複製到電腦上的固定位置，例如：

```
C:\SchoolVisitor\
```

> ⚠️ **不要放在「桌面」或「下載」**。那些位置容易被誤刪，且路徑含中文可能出問題。
> 路徑**不要含空格或中文**，用 `C:\SchoolVisitor\` 最穩。

### 3-2 安裝依賴

開啟「命令提示字元」（在資料夾上按住 Shift + 右鍵 → 「在此處開啟命令視窗」），執行：

```bat
npm install
```

看到 `added XXX packages` 就成功。

### 3-3 啟動測試

```bat
npm run start:https
```

應該看到：

```
  ╭──────────────────────────────────────────────────╮
  │  學校訪客登記系統 · HTTPS 啟動                     │
  ╰──────────────────────────────────────────────────╯
  訪客登記（公開）  https://localhost:8000/visitor
  ...
```

### 3-4 驗證

用**這台電腦的瀏覽器**開 `https://localhost:8000/login`

- 會先看到「憑證不受信任」警告 → 點「進階」→「繼續前往」
- 用 `admin` / `Admin@123` 登入
- 能進去就代表系統正常

> **這一步過了再往下做**。若失敗，先看第十節「疑難排解」。

### 3-5 立刻改密碼（不要跳過）

登入後 → 左側「我的帳戶」→ 改掉 `Admin@123`。

`Admin@123` 是公開的預設密碼，改之前**不要**對外開放。

按 `Ctrl+C` 停止伺服器。

---

## 四、第二步：建立 Cloudflare 固定網址

### 4-1 下載 cloudflared

1. 開 https://github.com/cloudflare/cloudflared/releases/latest
2. 找到 **`cloudflared-windows-amd64.exe`**（Windows 64 位元），點下載
3. **改名為 `cloudflared.exe`**
4. 放到專案根目錄，即 `C:\SchoolVisitor\cloudflared.exe`

> 💡 檔案必須跟 `package.json` 同一個資料夾。放錯位置工具會找不到。

驗證：

```bat
npm run tunnel
```

結尾應該顯示 `cloudflared.exe ✓ 存在`（但登入憑證仍是 ✗，正常）。

### 4-2 一次性設定隧道

```bat
node scripts/tunnel.js setup
```

過程分三步：

**第 1 步：登入 Cloudflare**

終端機會顯示一個 `https://dash.cloudflare.com/argotunnel?...` 的網址，並自動開啟瀏覽器。

1. 登入你的 Cloudflare 帳號
2. **選擇要使用的網域**（例如 `school.edu.hk`）
3. 點 **Authorize**

> 若瀏覽器沒自動開啟，手動複製終端機上的網址貼到瀏覽器。

成功後終端機會印出 `✓ 登入完成`。

**第 2 步：建立隧道**

工具自動執行，印出隧道 ID（形如 `a1b2c3d4-...`）。

**第 3 步：綁定網域**

工具會問你網域（若無法自動偵測）。輸入你剛才授權的網域，例如：

```
school.edu.hk
```

工具會自動建立 `visitor.school.edu.hk` 的 DNS 紀錄。

> 想用不同名稱（例如 `qr.school.edu.hk`），先設定環境變數：
> ```bat
> set TUNNEL_HOST=qr.school.edu.hk
> node scripts/tunnel.js setup
> ```

**完成後會顯示：**

```
  固定網址：https://visitor.school.edu.hk
  隧道 ID ：a1b2c3d4-...
```

**把這個網址記下來**，下一步要用。

### 4-3 啟動完整系統

```bat
npm run start:all
```

這個指令會同時啟動「網頁伺服器 + 隧道」。

等約 10 秒，看到類似輸出即成功：

```
  [2/2] 檢查 Cloudflare 隧道…
  • 啟動隧道：school-visitor
  ... Registered tunnel connection
```

### 4-4 驗證校外連線

**用你的手機，關掉 Wi-Fi 只用 4G/5G**，開啟：

```
https://visitor.school.edu.hk
```

看到訪客登記頁就成功了。這一步一定要用手機行動網路測，用學校 Wi-Fi 測不出校外是否通。

---

## 五、第三步：設定校門二維碼

### 5-1 填入對外網址（關鍵一步）

打開後台（`https://visitor.school.edu.hk/login` 或本機 `https://localhost:8000/login` 都可以）：

1. 左側 → **系統設定**
2. 捲到「**對外網址（訪客掃碼用）**」
3. 在「固定網址」填入：`https://visitor.school.edu.hk`
4. 點 **儲存對外網址**
5. 點 **測試連通** → 應顯示「✓ 連通成功」

> **為什麼要填這個？**
> 如果不填，你在校內用 `localhost` 開啟後台列印二維碼時，二維碼會指向 `localhost`，
> 訪客用手機掃了必然失敗。填了之後不管在哪台電腦列印，二維碼都正確。

### 5-2 列印張貼

1. 左側 → **系統二維碼**
2. 確認畫面顯示「**已設定對外固定網址**」綠色提示
3. 確認下方網址就是你剛填的網址
4. 點 **🖨 列印告示**
5. A4 印出，張貼於校門、更亭、接待處

> 印之前請務必確認綠色提示，紅色警告代表二維碼只在校內有效。

### 5-3 用真手機試掃

拿手機**關掉 Wi-Fi**，掃剛印出來的二維碼，應該直接開啟登記頁。

這是整條鏈路的最終驗證。

---

## 六、第四步：設定開機自動啟動

電腦重啟後系統要自動恢復，否則早上訪客掃碼會發現網站掛掉。

### 6-1 先設定 Windows 不睡眠

1. 開「電源與睡眠設定」（Win + I → 系統 → 電源）
2. **螢幕**：可設為 10 分鐘關閉（省電，不影響運作）
3. **睡眠**：設為 **永不**
4. 進階：控制台 → 電源選項 → 變更進階電源設定
   - **硬碟 → 關閉硬碟前的時間**：設為 **永不**
   - **睡眠 → 允許混合睡眠**：關閉

### 6-2 安裝自動啟動

```bat
npm run autostart
```

看到 `✓ 已安裝開機自動啟動` 就成功。

**它的原理**：在 Windows「啟動」資料夾放一個 `.vbs` 腳本，登入後無視窗地在背景執行伺服器與隧道。不需要管理員權限，不修改登錄檔，完全可逆。

### 6-3 驗證自動啟動

1. **重新開機**
2. 開機後**不要手動啟動任何東西**
3. 等 1 分鐘，用手機 4G 開 `https://visitor.school.edu.hk`
4. 能開啟就代表自動啟動成功

若失敗，看日誌：

```
C:\SchoolVisitor\logs\server.log
C:\SchoolVisitor\logs\tunnel.log
```

### 6-4 檢查狀態

```bat
node scripts/install-autostart.js --status
```

### 6-5 移除自動啟動（需要時）

```bat
node scripts/install-autostart.js --uninstall
```

---

## 七、第五步：上線前最後檢查

全部打勾才能給訪客用：

- [ ] `admin` 密碼已改（不是 `Admin@123`）
- [ ] 4 個示範帳戶已停用：`staff01`、`staff02`、`staff03`、`teacher01`（密碼都是 `Staff@123`）
  - 員工管理 → 逐個點「停用」
- [ ] 系統設定已填真實學校名稱（會印在訪客標籤）
- [ ] 對外網址已填並測試連通成功
- [ ] 已用**手機 4G** 掃過實體二維碼，能開啟登記頁
- [ ] 電腦已設為永不睡眠
- [ ] 開機自動啟動已安裝並實際重開機驗證過
- [ ] 已建立至少一個真實員工帳戶並測試登入
- [ ] 已測試完整流程：登記 → 審核 → 掃碼入場 → 列印標籤 → 掃碼離場

---

## 八、日常維護

### 8-1 備份（最重要）

資料庫就是一個檔案：`C:\SchoolVisitor\data\school-visitor.db`

**自動備份**：`npm run start:all` 啟動後每天會自動備份一次到 `backups\` 資料夾，保留最近 30 份。

**手動備份**：

```bat
npm run backup
```

**異地備份（強烈建議）**：

把 `backups\` 資料夾同步到外接硬碟或 NAS。最簡單的做法：
- Windows 內建「檔案歷程記錄」指向 `C:\SchoolVisitor\backups`
- 或每週手動複製到 USB

> ⚠️ 備份時**不要只複製 `.db` 檔**。SQLite 在 WAL 模式下，資料同時存在 `.db-wal` 檔。
> `npm run backup` 會用 SQLite 的線上備份 API 產生一個完整一致的檔案，這才是正確做法。

### 8-2 查看日誌

| 檔案 | 內容 |
|---|---|
| `logs\server.log` | 網頁服務輸出、錯誤 |
| `logs\tunnel.log` | 隧道連線狀態 |

隧道斷線會在這裡看到 `Registered tunnel connection` 反覆出現。

### 8-3 更新程式碼

```bat
git pull
npm install
```

然後重啟：

1. 開工作管理員 → 結束所有 `node.exe` 與 `cloudflared.exe`
2. 雙擊「啟動」資料夾裡的 `SchoolVisitorSystem.vbs`
   （或直接重新開機）

### 8-4 查看目前狀態

```bat
npm run tunnel              ← 隧道狀態
npm run autostart -- --status  ← 自動啟動狀態
```

---

## 九、與學校 IT 溝通要點

如果 IT 同事問「這會不會有安全問題」，把這幾點給他們：

### 網路層面

- **不需要開任何 inbound port**。隧道由校內電腦用 outbound 連線（TCP 7844）主動連到 Cloudflare。
- 需要放行的 outbound 目的地：
  - `*.argotunnel.com`（TCP 7844 / UDP 7844）
  - `*.cloudflare.com`（HTTPS 443）
  - `api.cloudflare.com`（HTTPS 443）
- 若防火牆只允許特定目的地，上述三個加白名單即可。

### 資料層面

- 資料庫檔案在 `C:\SchoolVisitor\data\school-visitor.db`，**不出校園**。
- Cloudflare 只做 TLS 終止與流量轉發，不具備讀取資料庫的能力。
- 訪客個資處理：
  - 身份證號只儲存**遮罩版**（如 `A123****`）
  - 訪客查詢自己的紀錄需「登記編號 + 電話」雙重驗證
  - 所有員工操作寫入稽核日誌（含 IP、時間、操作內容）

### 應用層面

- 登入失敗鎖定：同帳戶 15 分鐘 5 次、同 IP 10 分鐘 10 次
- 三層速率限制（全域 300/分鐘、訪客登記 20/小時/IP、查詢 30/小時/IP）
- 權限分離：更亭員工不能看停車資料、員工名單、稽核日誌
- 管理員帳戶不可被降權（防止誤操作鎖死系統）

### 建議 IT 協助的事

1. 在防火牆放行上述 outbound 目的地
2. 把這台電腦的 IP 設為固定（DHCP 保留），方便日後管理
3. 把 `C:\SchoolVisitor\backups` 納入學校現有的備份機制

---

## 十、疑難排解

### 系統開不起來

**症狀**：`npm run start:all` 後馬上結束

看 `logs\server.log` 最後幾行：

| 錯誤 | 原因 | 解法 |
|---|---|---|
| `EADDRINUSE` | 8000 埠被佔用 | 關掉佔用程式，或改 `.env` 的 `PORT` |
| `EACCES` | 權限不足 | 不要放在 `Program Files`；改放 `C:\SchoolVisitor` |
| `Cannot find module` | 依賴沒裝 | 執行 `npm install` |
| `gyp ERR!` | better-sqlite3 編譯失敗 | 確認 Node 是 22.x：`node -v` |

### 隧道連不上

**症狀**：`logs\tunnel.log` 出現 `failed to connect` 或 `context deadline exceeded`

1. 確認對外網路正常：開瀏覽器連 `https://www.cloudflare.com`
2. 確認防火牆放行（見第九節）
3. 測臨時隧道確認 cloudflared 本身可用：
   ```bat
   npm run tunnel -- quick
   ```
   若臨時隧道能通，代表是固定隧道的設定問題；若不通，是網路被擋。

### 網址打不開（顯示 1033 或 502）

- **1033**：隧道沒在跑 → 檢查 `cloudflared.exe` 是否在執行（工作管理員）
- **502**：隧道通了但網頁服務沒起來 → 檢查 `node.exe` 是否在執行

### 二維碼掃了打不開

| 現象 | 原因 | 解法 |
|---|---|---|
| 掃了顯示 `localhost` | 對外網址沒填 | 系統設定 → 對外網址 → 填入隧道網址 |
| 掃了顯示 192.168.x.x | 同上 | 同上 |
| 掃了連不上 | 隧道沒跑或 DNS 未生效 | 先確認手機 4G 能直接開網址 |
| 完全掃不出 | 二維碼印太小或模糊 | 重新列印，A4 至少佔 6cm × 6cm |

### 相機掃碼沒反應

- 確認網址是 `https://`（HTTP 下瀏覽器禁止用相機）
- 確認已授權相機權限（網址列左邊的鎖頭圖示 → 網站設定）
- iPad 需 Safari 14 以上

### 資料不見了

先**不要慌**，也**不要**重新執行 `npm run reset-db`。

1. 開 `backups\` 資料夾，找最近日期的備份
2. 停止系統（工作管理員結束 `node.exe`）
3. 把備份檔複製回 `data\school-visitor.db`
4. 刪除 `data\school-visitor.db-wal` 與 `data\school-visitor.db-shm`（如果存在）
5. 重新啟動

---

## 附錄 A：完全沒有網域怎麼辦

Cloudflare Tunnel 的固定網址**必須掛在一個網域下**。若學校沒有網域，三個選項：

### 選項 1：買一個便宜網域（推薦）

- 費用：約 HK$80–120/年（`.com` 或 `.net`）
- 買了之後把 Nameserver 指向 Cloudflare（免費）
- 這是長期最穩的做法

### 選項 2：使用學校現有網域的子網域

若學校網站由 IT 或外判商管理，請他們建立一筆 CNAME 給 Cloudflare Tunnel 即可。多數學校樂意配合。

### 選項 3：Cloudflare 免費子網域服務

有些免費服務提供 `xxx.trycloudflare.com` 以外的固定子網域，但穩定性不如自有網域，**不建議正式使用**。

> ⚠️ **臨時網址（quick tunnel）不可用於正式運作**：`npm run tunnel quick` 產生的網址每次重啟都不同，
> 印出去的二維碼會全部失效。

---

## 附錄 B：為什麼不用 Render 免費方案

這裡記錄決策原因，避免日後重複討論。

| 問題 | Render 免費方案 | 本方案（校內 + 隧道） |
|---|---|---|
| 需要信用卡 | **需要**（即使免費方案也要驗證） | 不需要 |
| 持久儲存 | **無**（免費方案不支援 Disk，重啟資料清空） | 有（本機硬碟） |
| 資料位置 | 新加坡／美國機房 | **學校電腦** |
| 休眠 | 15 分鐘沒人用就休眠，訪客要等 30–60 秒 | 不休眠 |
| 費用 | 要持久磁碟須 US$7/月起 | $0 |
| 網址 | 固定 | 固定（自有網域） |

Render 的 `render.yaml` 與 `Dockerfile` 仍保留在專案中，若日後學校願意付費使用雲端，可直接切換。

---

## 附錄 C：快速指令對照表

| 指令 | 用途 |
|---|---|
| `npm install` | 安裝依賴（首次） |
| `npm run start:https` | 只啟動網頁服務（測試用） |
| `npm run start:all` | **正式啟動**：網頁 + 隧道 + 每日備份 |
| `npm run tunnel:setup` | 一次性設定 Cloudflare 隧道（登入 + 建立 + 綁定網域） |
| `npm run tunnel:status` | 查看隧道狀態 |
| `npm run tunnel:quick` | 臨時網址（免登入，網址每次不同） |
| `npm run autostart` | 安裝開機自動啟動 |
| `node scripts/install-autostart.js --status` | 查看自動啟動狀態 |
| `npm run backup` | 手動備份資料庫 |
| `npm test` | 執行 63 項端到端測試 |
| `npm run preflight` | 部署前 29 項檢查 |
