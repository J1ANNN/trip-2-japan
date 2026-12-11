# 東京八日 — 極簡旅程指南 (Trip to Japan)

以「和紙 × 墨色 × 朱漆」編輯風質感美學打造的東京八天七夜自由行網頁應用，零外部框架依賴、純靜態 HTML / CSS / JavaScript，直接打開瀏覽器或部署至 GitHub Pages 即可使用。

## 功能特色

- **高級編輯風介面**：暖白和紙底色與細微紙紋、墨黑主色搭配單一朱紅點綴、Noto Serif 明朝體標題與 Inter 內文、髮絲線分隔與柔和層次陰影，並支援**淺色／深色外觀切換**。
- **8 日行程時間軸（2027/1/6–1/13）**：內建完整東京冬日 8 天 7 夜路線（抵達新宿、明治神宮／表參道、新宿→河口湖、大池公園日出／忍野八海→淺草、淺草／上野阿美橫丁、築地／澀谷 Oakley 與 Sky 日落、江之島湘南の宝石、淺草直達成田返台），支援**勾選完成、分類篩選、即時搜尋、一鍵開啟 Google Maps，以及新增／編輯／刪除景點**。行程頁以單一時間軸呈現：上方天數列捲動時固定在頂端，手機可**左右滑動切換天數**、列表底部有前一天／下一天；搜尋與篩選收在放大鏡按鈕裡，手機上的路線地圖點「地圖」才展開；刪除景點改在編輯視窗內（會先確認）；旅途期間打開會自動跳到當天。
- **預算總覽**：固定支出（機票、住宿等）點任一列即可編輯或刪除，可用日圓或台幣輸入並加標籤；新增支出與調整預算上限都在面板中完成。
- **旅費與日圓即時換算**：雙向 JPY ↔ TWD 匯率試算、一鍵開啟 **10% 日本免稅試算**，並自動整合固定支出（含已確認 Mi-HOTEL 淺草 4 晚）與 8 日行程預估預算。
- **記帳頁（活潑風格）**：記帳分頁改為黃色、粗墨框、圓角卡片的記帳 App 風格（其他分頁維持和紙編輯風）。上方是總支出／我的分攤與可左右滑的圓環（當天預算、整趟旅程分類）；明細每天一張卡片、每筆有分類圖示。點下方紅色 ＋ 開啟全螢幕「記一筆」：分類圖示格、¥／NT$ 切換、項目與常用項目快捷鈕、日期左右切換、計算機鍵盤（可直接算 1200+300），電腦也能用實體鍵盤輸入。新增、編輯、還款都在同一個畫面，誰付的、分攤、付款方式、標籤、備註放在「詳細設定」。
- **旅途記帳＋分帳**：每筆實際花費記下日期、分類、誰付的、付款方式（現金／信用卡／Suica／PayPay）、分攤成員與備註，可用**日圓或台幣**記（台幣的帳會依目前匯率換算），自動算出每人已付、應分攤與**最少次數的結算轉帳**（誰該給誰多少）。
  - **編輯與刪除**：點明細中的任一筆會開啟編輯視窗（手機為底部面板），可修改所有欄位、刪除，或複製成新的一筆。
  - **標籤**：記帳與固定支出都能加多個標籤（例如 #伴手禮、#代購），常用標籤點一下就能套用；明細可依標籤篩選或搜尋 `#標籤`，花費分析也會列出各標籤的金額。
  - **還款紀錄**：結算建議旁按「已還」或「記錄一筆還款」，記下誰還了誰多少，結算與每人收支會自動扣除；還款不算進總花費。
  - **當天預算**：記帳最上方以圓環顯示某一天花了多少、預算剩多少，圓環依分類分色（超支時外圈變紅），旁邊列出各分類金額與比例；可設每日預算、單日另設金額、各分類每日預算，並選擇算全部花費或只算自己的分攤。用 ‹ › 或點明細的日期切換日子。
  - **搜尋與篩選**：依項目或備註搜尋、依分類或成員篩選，並顯示篩選後的合計與該成員的分攤。
  - **花費分析**：日均花費、最高單日、單筆最高，以及依分類、依付款方式的比例。
  - **匯出 CSV**：明細可匯出成 Excel／Numbers／Google 試算表可直接開啟的 CSV。
  - 明細依日期分組並標示對應的行程 DAY；成員名稱可自訂。
- **Firebase 雲端同步（選用）**：以 Google 登入後，行程、勾選進度、預算、清單與記帳全部同步到你自己的 Firestore，手機與電腦共用同一份資料；離線時照常使用，恢復連線後自動補上。
- **行前待辦與行李清單**：分門別類（行前待辦、證件與票券、攝影與 3C、冬日衣物與日常）追蹤訂票、查證項目與裝備進度，支援自訂項目。
- **專為手機單手操作設計（iOS PWA）**：手機版自動切換為類原生 iOS 底部毛玻璃分頁列（總覽／行程／記帳／清單／資訊），支援 Safari「加入主畫面」全螢幕開啟與離線快取（地鐵無訊號也能看行程與算匯率）。
- **東京實用資訊與大字日語卡**：Apple Wallet Suica、機場特快指南、免稅與緊急聯絡，點擊日語卡片即可**放大出示給店員**或一鍵複製。
- **本機自動儲存與 JSON 備份**：所有編輯一律先保存於瀏覽器 `localStorage`（未設定 Firebase 時就只存本機），並可隨時匯出／匯入 JSON 備份檔。

## 網址與部署

網站有兩個網址，內容相同、資料都同步到同一個 Firebase：

| 網址 | 部署方式 | 說明 |
| --- | --- | --- |
| **https://trip-2-japan.firebaseapp.com**（亦可用 `trip-2-japan.web.app`） | Firebase Hosting（推薦） | 合併進 `main` 後由 GitHub Actions 自動部署；使用 `.firebaseapp.com` 時 Google 登入與網站同網域，iPhone 主畫面 App 登入最穩定 |
| https://j1annn.github.io/trip-2-japan/ | GitHub Pages | Settings → Pages → `Deploy from a branch`、`main` / `/ (root)`，合併後自動更新 |

### Firebase Hosting 自動部署（一次性設定）

需要一台有 [Node.js](https://nodejs.org/) 的電腦，在終端機執行：

```bash
npm install -g firebase-tools
firebase login
git clone https://github.com/J1ANNN/trip-2-japan.git && cd trip-2-japan
firebase init hosting:github
```

`firebase init hosting:github` 的問題這樣回答：

- GitHub 倉庫：`J1ANNN/trip-2-japan`
- 部署前要跑 build script？**No**
- 合併 PR 時自動部署到正式網站？**Yes**，分支 `main`
- 詢問是否覆蓋 `.github/workflows/` 裡的檔案：**No**（倉庫已附好）

它會在 GitHub 建立 `FIREBASE_SERVICE_ACCOUNT_TRIP_2_JAPAN` 這個 secret。接著做第一次部署（同時發布 Firestore 安全規則）：

```bash
firebase deploy --only hosting,firestore:rules
```

之後每次合併進 `main` 都會自動部署；每個 PR 也會得到一個 7 天有效的預覽網址（預覽網址無法 Google 登入，只供瀏覽）。

### iPhone 加入主畫面

用 Safari 開 **https://trip-2-japan.firebaseapp.com** → 分享 → **加入主畫面**，即可像原生 App 一樣全螢幕使用並支援離線瀏覽。

## Firebase 雲端同步設定（約 10 分鐘，一次就好）

沒設定也能正常使用，只是資料只存在各自的裝置。設定後右上角雲朵圖示可用 Google 登入，手機與電腦會共用同一份資料。

1. **建立專案**：到 [Firebase Console](https://console.firebase.google.com/) → 新增專案（Google Analytics 可關閉）。
2. **新增網頁應用程式**：專案總覽 → 點 `</>` 新增網頁應用程式（不用勾 Hosting）→ 複製畫面上的 `firebaseConfig` 物件。
3. **填入設定**：打開 `firebase-config.js`，把 `window.FIREBASE_CONFIG = null;` 換成剛剛複製的物件（檔案內有範例格式），commit 推上 `main`。
4. **啟用 Google 登入**：Build → Authentication → 開始使用 → 登入方式 → 啟用 **Google**。
5. **授權網域**：Authentication → 設定 → 授權網域 → 新增 `j1annn.github.io`（`trip-2-japan.web.app`、`trip-2-japan.firebaseapp.com` 與 `localhost` 預設已在清單內）。
6. **建立資料庫**：Build → Firestore Database → 建立資料庫（地區建議選 `asia-northeast1` 東京）→ 以**正式版模式**開始。
7. **安全規則**：Firestore → 規則，把本倉庫 `firestore.rules` 的內容整段貼上並**發布**（或用上方的 `firebase deploy --only hosting,firestore:rules` 一併發布）。規則只允許登入者讀寫自己 `users/{uid}` 底下的資料；如果想鎖成只有你的 Google 帳號能用，檔案內有附註解掉的寫法。

完成後重新開啟網頁 → 點右上角雲朵 → **使用 Google 登入**。

- **第一次在某台裝置登入**：若雲端已經有資料、而這台裝置的內容不同，會詢問要保留哪一份；沒被選上的那份會另存在本機（`trip2japan_state_backup_v1`），不會直接消失。
- **離線時**：照常記帳與修改，資料會先存本機，恢復連線後自動上傳。
- **資料位置**：Firestore `users/{你的 uid}/trips/tokyo-2027`，整份旅程以 JSON 字串存在 `stateJson` 欄位。
- `firebase-config.js` 裡的值本來就會出現在前端，不是密碼；資料安全靠第 5、7 步的授權網域與安全規則。
- iPhone「加入主畫面」的全螢幕 App 建議使用 **trip-2-japan.firebaseapp.com** 網址：在這個網址登入會直接在同一網域完成，不受 Safari 阻擋第三方 Cookie 影響。從 `.web.app` 或 GitHub Pages 網址加入主畫面時，偶爾會無法跳出登入視窗。

