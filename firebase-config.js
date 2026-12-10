/* ==========================================================================
   Firebase 設定（選用）
   --------------------------------------------------------------------------
   保持 null：所有資料只存在這台裝置的瀏覽器（和以前一樣）。
   填入設定：右上角雲朵可用 Google 登入，行程、進度、預算、清單與記帳
             會同步到你自己的 Firestore，手機與電腦共用同一份資料。

   取得方式：Firebase Console → 專案設定 → 一般 → 你的應用程式（網頁 </>）
             → 「SDK 設定和配置」選 Config，把整段物件貼到下面。
   這些值本來就會出現在前端程式碼裡，不是密碼；真正保護資料的是
   firestore.rules 的安全規則與 Authentication 的「授權網域」。
   完整步驟見 README 的「Firebase 雲端同步」。
   ========================================================================== */

window.FIREBASE_CONFIG = null;

/* 範例（把 null 換成你的設定）：
window.FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef"
};
*/
