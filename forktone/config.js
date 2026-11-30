/* Forktone 同場：網站設定。只有這個檔案需要你填。
   SUPABASE_KEY 填 anon / publishable key（可以公開的那把）。
   絕對不要填 service_role / secret key。 */
window.TC_CONFIG = {
  SUPABASE_URL: "",          // 例如 "https://abcdefgh.supabase.co"
  SUPABASE_KEY: "",          // 例如 "sb_publishable_..." 或 "eyJhbGciOi..."
  GEMINI_MODEL: "gemini-flash-latest",  // 一律用 Google 最新的 Flash；要固定版本可改成例如 "gemini-3.5-flash"
  THINKING_LEVEL: "low",     // 讓角色回得快一點；模型不支援時會自動略過
  SITE_NAME: "Forktone 同場",
};
