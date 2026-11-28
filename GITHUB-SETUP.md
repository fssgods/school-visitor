# 上傳到你的 GitHub 帳號 · 完整步驟

> 這份指引帶你把應用放到自己的 GitHub 倉庫，然後一鍵部署到 Render 取得公開網址。
> 全程約 15 分鐘。每一步都有「看到什麼」可以對照。

---

## 🎉 步驟 1 與 2 已完成

倉庫已建好並上傳完畢，你可以直接跳到 **[步驟 3：部署到 Render](#步驟-3部署到-render取得公開網址)**。

| 項目 | 狀態 |
|---|---|
| GitHub 倉庫 | ✅ **https://github.com/fssgods/school-visitor**（Private 🔒） |
| 已上傳檔案 | ✅ 31 個 |
| 敏感檔案檢查 | ✅ 確認遠端無 `.env`、`key.pem`、`cert.pem`、`data/`、`*.db` |
| 本地與遠端同步 | ✅ `main...origin/main` 無差異 |
| 之後更新 | 直接 `git push` 即可（上游追蹤已設定） |

> 剩下的只有：部署到 Render 取得公開網址 → 上線後 4 件事。

---

## 開始前：你已經有的東西

本地倉庫已經準備好了，不需要再做任何 git 初始化：

| 項目 | 狀態 |
|---|---|
| Git 倉庫 | ✅ 已建立（分支 `main`） |
| 提交紀錄 | ✅ 3 個 commit |
| 檔案 | ✅ 31 個 |
| 敏感檔案排除 | ✅ 已確認 `.env`、`key.pem`、`data/*.db` 都不會被上傳 |
| 你的 git 身分 | `fssgods` / `fssgods@users.noreply.github.com` |
| Git 憑證管理員 | ✅ 已安裝（推送時會自動彈出登入視窗） |

專案位置：

```
C:\Users\fms-kks\WorkBuddy AI\2026-11-28-13-45-57
```

---

## 步驟 1：在 GitHub 建立空倉庫 ✅ 已完成

> 倉庫已建立：`fssgods/school-visitor`（Private）


### 1-1 開啟建立頁面

在瀏覽器開啟：

```
https://github.com/new
```

如果未登入，會先要求登入（帳號 `fssgods`）。

### 1-2 填寫倉庫資料

| 欄位 | 填什麼 | 說明 |
|---|---|---|
| **Repository name** | `school-visitor` | 名稱可自訂，建議用英文 |
| **Description** | `學校訪客二維碼登記系統` | 選填 |
| **Visibility** | **🔒 Private** | **強烈建議選 Private** — 系統含學校業務邏輯，不需公開 |
| **Add a README file** | ❌ **不要勾** | 勾了會造成推送衝突 |
| **Add .gitignore** | ❌ **不要選** | 專案已有自己的 `.gitignore` |
| **Choose a license** | ❌ **不要選** | 選填，之後可加 |

> ⚠️ **最重要的兩個「不要」**：不要勾 README、不要選 gitignore。
> 如果勾了，GitHub 會先建立一個 commit，導致你的推送被拒絕，需要額外處理。

### 1-3 點擊 "Create repository"

建立後會看到一個「Quick setup」頁面，顯示倉庫網址。

**你要記下的網址格式：**

```
https://github.com/fssgods/school-visitor.git
```

---

## 步驟 2：連接並推送 ✅ 已完成

> 已推送成功：`* [new branch] main -> main`（31 個檔案）

### 之後如何更新（已設好上游，直接推送即可）

```bash
cd "C:/Users/fms-kks/WorkBuddy AI/2026-11-28-13-45-57"
git add -A
git commit -m "說明這次改了什麼"
git push
```

> 若提示需要登入，第一次輸入帳號 `fssgods`、密碼欄貼上存取權杖（Personal Access Token），
> Git Credential Manager 會記住。

<details>
<summary>（參考）從零開始的推送流程</summary>

### 方式 A：告訴我網址，我幫你推

在對話中回覆你的倉庫網址，例如：

```
https://github.com/fssgods/school-visitor.git
```

我會執行連接與推送。**過程中瀏覽器會跳出 GitHub 登入視窗**，你只要在視窗中點「Sign in with your browser」並授權即可（Git Credential Manager 會處理，不需要手動建權杖）。

### 方式 B：自己執行（複製貼上即可）

開啟 **Git Bash**（開始選單搜尋「Git Bash」），貼上以下指令（**把網址換成你自己的**）：

```bash
cd "C:/Users/fms-kks/WorkBuddy AI/2026-11-28-13-45-57"

git remote add origin https://github.com/fssgods/school-visitor.git
git push -u origin main
```

> `git remote add` 若顯示 `remote origin already exists`，改用：
> ```bash
> git remote set-url origin https://github.com/fssgods/school-visitor.git
> ```

### 推送時會發生什麼

1. 終端顯示 `Select an account` 或彈出視窗
2. **瀏覽器自動開啟** GitHub 授權頁
3. 點 **Authorize** / **授權**
4. 回到終端，顯示類似：

```
Enumerating objects: 38, done.
Writing objects: 100% (38/38), 559 KB, done.
To https://github.com/fssgods/school-visitor.git
 * [new branch]      main -> main
branch 'main' set up to track 'origin/main'.
```

看到 `[new branch] main -> main` 就成功了。

### 驗證

重新整理你的 GitHub 倉庫頁面，應該看到這些檔案：

```
✓ README.md          ✓ DEPLOY.md         ✓ render.yaml
✓ Dockerfile         ✓ server/           ✓ public/
✓ scripts/           ✓ test/             ✓ package.json
```

**確認沒有** `.env`、`key.pem`、`cert.pem`、`data/` 這些檔案。若看到了，**立刻告訴我**（表示 `.gitignore` 失效）。

</details>

---

## 步驟 3：部署到 Render（取得公開網址）


### 3-1 註冊 Render

```
https://render.com
```

點 **Get Started** → 選 **GitHub** 登入（不需要信用卡）。
授權時選擇 **Only select repositories** → 勾選剛建立的 `school-visitor`。

### 3-2 建立 Blueprint

1. 進入 Dashboard：`https://dashboard.render.com`
2. 右上角 **New +** → 選 **Blueprint**
3. 在清單中找到 `school-visitor` → 點 **Connect**
4. Render 會自動讀取專案裡的 `render.yaml`，畫面顯示：

```
Service: school-visitor
Runtime: Node
Region: Singapore
Plan: Free
Disk: visitor-data (1 GB)
```

5. 點 **Apply** 或 **Create Resources**

### 3-3 等待建置（約 3-5 分鐘）

建置日誌會依序顯示：

```
Cloning repository...
Installing dependencies...
  added 145 packages in 25s
Starting service...
  ✓ 學校訪客登記系統 · 已啟動
```

看到 `Live` 綠色標籤就是成功了。

### 3-4 取得你的網址

在服務頁面上方會顯示：

```
https://school-visitor-xxxx.onrender.com
```

**四個重要網址：**

| 用途 | 網址 |
|---|---|
| **訪客登記**（貼在校門 QR 用的就是這個） | `https://school-visitor-xxxx.onrender.com/visitor` |
| 員工登入 | `https://school-visitor-xxxx.onrender.com/login` |
| 更亭核對 | `https://school-visitor-xxxx.onrender.com/gate` |
| 後台管理 | `https://school-visitor-xxxx.onrender.com/admin` |

---

## 步驟 4：上線後立刻做的 4 件事

### ① 更改管理員密碼（最優先）

用 `admin` / `Admin@123` 登入 → 右上角帳戶 → 更改密碼。

> 這個預設密碼寫在公開文件裡，**不改等於沒有密碼**。

### ② 停用示範帳戶

到「員工管理」，把這 4 個帳戶設為停用（它們的密碼都是 `Staff@123`）：

- `approver1`（審核員）
- `gate1`（更亭保安）
- `parking1`（停車管理）
- `teacher1`（教職員）

然後建立真實的員工帳戶。

### ③ 填寫真實學校資料

到「系統設定」：

- 學校名稱（中文）
- 學校名稱（英文）
- 系統名稱
- 校園代碼

### ④ 重新列印校門告示

到「系統二維碼」→ 列印告示。

> ⚠️ **關鍵**：確認 QR 碼內容指向的是 **`https://school-visitor-xxxx.onrender.com/visitor`**，
> 而不是 `localhost` 或學校內部 IP。若沿用之前本機印的舊告示，訪客掃了會打不開。

---

## 步驟 5：防止免費方案休眠（建議）

Render 免費方案 15 分鐘無請求就休眠，訪客第一次開啟要等 30-50 秒。

**解法：用 UptimeRobot 每 10 分鐘自動 ping 一次。**

1. 到 `https://uptimerobot.com` 註冊（免費）
2. **Add New Monitor**
   - Monitor Type：`HTTP(s)`
   - Friendly Name：`School Visitor`
   - URL：`https://school-visitor-xxxx.onrender.com/api/public/info`
   - Monitoring Interval：`10 minutes`
3. **Create Monitor**

這樣服務就永遠保持喚醒。免費額度可監控 50 個網址。

---

## 之後如何更新程式

當你修改了本機的程式碼，要同步到線上：

```bash
cd "C:/Users/fms-kks/WorkBuddy AI/2026-11-28-13-45-57"

git add -A
git commit -m "說明這次改了什麼"
git push
```

推到 GitHub 後，Render 會**自動重新部署**（`render.yaml` 已設 `autoDeploy: true`），約 2-3 分鐘生效。

---

## 常見問題排查

### ❌ `remote origin already exists`

```bash
git remote set-url origin https://github.com/fssgods/school-visitor.git
```

### ❌ `failed to push some refs` / `rejected`

原因：你在 GitHub 建立倉庫時勾了 README 或 gitignore，導致遠端有你本地沒有的 commit。

**解法 A（推薦，保留本地版本）：**

```bash
git push -u origin main --force
```

> 這會用你的本地版本覆蓋 GitHub 上那個空的 README commit。因為遠端只有自動生成的檔案，安全。

**解法 B（保守）：**

```bash
git pull origin main --allow-unrelated-histories
git push -u origin main
```

### ❌ `Authentication failed`

Git 憑證管理員沒彈出視窗。手動清除後重試：

```bash
git credential-manager erase <<< "protocol=https
host=github.com"
git push -u origin main
```

### ❌ Render 建置失敗 `gyp ERR!` 或 `better-sqlite3` 編譯錯誤

檢查 `package.json` 中是否為：

```json
"better-sqlite3": "~12.4.1"
```

**不要用 13.x** — 該版本沒有任何預編譯檔，雲端必須從原始碼編譯，容易失敗。

### ❌ 部署成功但開網頁顯示 `Application failed to respond`

1. 到 Render → 服務 → **Logs** 分頁看錯誤
2. 常見原因：`DB_PATH` 沒指向持久磁碟
3. 確認 `render.yaml` 中 `DB_PATH=/var/data/school-visitor.db` 且磁碟 `mountPath: /var/data`

### ❌ Render 免費方案「休眠」導致訪客抱怨慢

見上方步驟 5，用 UptimeRobot 保持喚醒。

### ❌ 想改回校內本機運行

本機版仍然完全可用：

```bash
cd "C:/Users/fms-kks/WorkBuddy AI/2026-11-28-13-45-57"
npm run start:https
```

> 注意：雲端與本機的**資料庫是分開的**，資料不會同步。

---

## 檢查清單

上傳前：

- [ ] GitHub 建立倉庫時**沒勾** README
- [ ] GitHub 建立倉庫時**沒選** gitignore
- [ ] Visibility 設為 **Private**

上線後：

- [ ] 已更改管理員密碼
- [ ] 已停用 4 個示範帳戶
- [ ] 已填寫真實學校名稱
- [ ] 已重新列印校門告示（QR 指向雲端網址）
- [ ] 已設定 UptimeRobot 防休眠

---

## 需要協助？

把遇到的錯誤訊息貼給我就好。特別是：

- 推送失敗的完整輸出
- Render 建置日誌的錯誤段落
- 網頁顯示的錯誤畫面

我會幫你判斷問題並修正。
