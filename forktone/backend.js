/* Forktone 同場：AI（玩家自己的 Gemini 金鑰）與資料庫（Supabase）
   設定值放在 config.js，這個檔案通常不用改。 */
(function () {
  "use strict";
  const C = window.TC_CONFIG || {};
  const KEY_LS = "tc_gkey";
  const qs = new URLSearchParams(location.search);
  const BK = (window.BK = { test: qs.has("test"), uid: null, isAnon: true, email: null, admin: false, sb: null, err: null });

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const mkErr = (code, message) => { const e = new Error(message || code); e.code = code; return e; };

  /* ---------- Gemini ---------- */
  BK.getKey = () => { try { return localStorage.getItem(KEY_LS) || ""; } catch { return ""; } };
  BK.setKey = k => { try { k ? localStorage.setItem(KEY_LS, k) : localStorage.removeItem(KEY_LS); } catch {} };

  let useThinking = !!C.THINKING_LEVEL;
  async function generate(prompt, signal) {
    const key = BK.getKey();
    if (!key) throw mkErr("no_key");
    const model = C.GEMINI_MODEL || "gemini-flash-latest";
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
    for (let attempt = 0; attempt < 3; attempt++) {
      const gc = { responseMimeType: "application/json", temperature: 0.9 };
      if (useThinking) gc.thinkingConfig = { thinkingLevel: C.THINKING_LEVEL };
      let res;
      const ac = new AbortController(), tm = setTimeout(() => ac.abort("timeout"), 45000);
      if (signal) signal.addEventListener("abort", () => ac.abort(), { once: true });
      try {
        res = await fetch(url, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: gc }) });
      } catch (e) {
        clearTimeout(tm);
        if (ac.signal.reason === "timeout") throw mkErr("timeout");
        if (e && e.name === "AbortError") throw e;
        if (attempt < 2) { await sleep(800 * (attempt + 1)); continue; }
        throw mkErr("network");
      }
      clearTimeout(tm);
      if (res.ok) {
        const j = await res.json();
        const c = j.candidates && j.candidates[0];
        if (!c) throw mkErr("refused", j.promptFeedback && j.promptFeedback.blockReason);
        const text = ((c.content && c.content.parts) || []).filter(p => !p.thought).map(p => p.text || "").join("");
        if (!text) throw mkErr(c.finishReason === "SAFETY" || c.finishReason === "PROHIBITED_CONTENT" ? "refused" : "empty", c.finishReason);
        return text;
      }
      let info = {};
      try { info = (await res.json()).error || {}; } catch {}
      const raw = JSON.stringify(info), msg = String(info.message || "");
      if (res.status === 400 && useThinking && /thinking/i.test(msg)) { useThinking = false; attempt--; continue; }
      if (/API_KEY_INVALID|API key not valid|API_KEY_SERVICE_BLOCKED/i.test(raw) || res.status === 401) throw mkErr("bad_key", msg);
      if (res.status === 403) throw mkErr("bad_key", msg);
      if (res.status === 429) throw mkErr("rate_limited", msg);
      if (res.status === 404) throw mkErr("no_model", msg);
      if (/location is not supported/i.test(msg)) throw mkErr("region", msg);
      if (res.status >= 500 && attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      console.warn("Gemini error", res.status, raw.slice(0, 400));
      throw mkErr("api_error", res.status + " " + msg.slice(0, 160));
    }
    throw mkErr("api_error");
  }
  function parseJSON(text) {
    let t = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    try { return JSON.parse(t); } catch {}
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
    throw mkErr("bad_json", t.slice(0, 120));
  }
  BK.sample = {
    json: async (prompt, opts) => {
      const text = await generate(prompt, opts && opts.signal);
      try { return parseJSON(text); }
      catch { return parseJSON(await generate(prompt + "\n\n（上一次的輸出不是合法 JSON。這次只輸出一個 JSON 物件，不要任何其他文字。）", opts && opts.signal)); }
    },
  };
  BK.testKey = async () => { const r = await BK.sample.json('只輸出這個 JSON，不要其他文字：{"ok":true}'); return !!(r && r.ok); };

  /* ---------- Supabase ---------- */
  BK.ready = (async () => {
    if (!C.SUPABASE_URL || !C.SUPABASE_KEY) { BK.err = "not_configured"; return false; }
    if (!window.supabase || !window.supabase.createClient) { BK.err = "no_library"; return false; }
    const sb = (BK.sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }));
    let { data: { session } } = await sb.auth.getSession();
    if (!session) {
      const { data, error } = await sb.auth.signInAnonymously();
      if (error) { BK.err = "anon: " + error.message; return false; }
      session = data.session;
    }
    const u = session.user;
    BK.uid = u.id; BK.isAnon = !!u.is_anonymous; BK.email = u.email || null;
    if (!BK.isAnon) { const { data } = await sb.rpc("is_admin"); BK.admin = data === true; }
    return true;
  })().catch(e => { BK.err = String((e && e.message) || e); return false; });

  const withTest = data => (BK.test ? { ...data, test: true } : data);
  BK.saveRun = async (id, status, data) => {
    if (!(await BK.ready)) throw mkErr("no_db", BK.err);
    const { error } = await BK.sb.from("runs").upsert({ id, status, data: withTest(data) }, { onConflict: "id" });
    if (error) throw mkErr("db", error.message);
  };
  BK.bump = async (id, field) => {
    if (!(await BK.ready)) return;
    const { data: row, error } = await BK.sb.from("runs").select("data").eq("id", id).maybeSingle();
    if (error || !row) return;
    const d = row.data || {}; d[field] = (d[field] || 0) + 1;
    await BK.sb.from("runs").update({ data: d }).eq("id", id);
  };
  BK.loadAll = async () => {
    if (!(await BK.ready)) throw mkErr("no_db", BK.err);
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await BK.sb.from("runs").select("id,player,status,data,created_at,updated_at").order("created_at", { ascending: false }).range(from, from + 999);
      if (error) throw mkErr("db", error.message);
      for (const r of data) out.push({ ...r.data, id: r.id, player: r.player, status: r.status || (r.data && r.data.status), at: (r.data && r.data.at) || r.created_at, updatedAt: r.updated_at });
      if (data.length < 1000) break;
    }
    return out;
  };
  BK.loginGoogle = async () => {
    if (!(await BK.ready) && !BK.sb) throw mkErr("no_db", BK.err);
    const { error } = await BK.sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname + location.search + "#admin" } });
    if (error) throw mkErr("auth", error.message);
  };
  BK.logout = async () => { if (BK.sb) await BK.sb.auth.signOut(); location.hash = ""; location.reload(); };
})();
