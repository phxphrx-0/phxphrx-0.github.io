/* Forktone 同場：網站設定。只有這個檔案需要你填。
   SUPABASE_KEY 填 anon / publishable key（可以公開的那把）。
   絕對不要填 service_role / secret key。 */
window.TC_CONFIG = {
  SUPABASE_URL: "https://gzdbwwtprhrcxiowgwdy.supabase.co",          // 例如 "https://abcdefgh.supabase.co"
  SUPABASE_KEY: "sb_publishable_DtdS-liHUs0IIVpRSQRzug_p9Y7HLhL",          // 例如 "sb_publishable_..." 或 "eyJhbGciOi..."
  // 依序嘗試：挑第一個「這把金鑰能用、而且回得夠快」的模型，記在玩家的裝置上
  GEMINI_MODELS: ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-flash-latest"],
  THINKING_LEVEL: "low",     // 讓角色回得快一點；模型不支援時會自動略過
  TIMEOUT_MS: 30000,         // 單一模型超過這個時間沒回應，就換下一個
  SITE_NAME: "Forktone 同場",
};
