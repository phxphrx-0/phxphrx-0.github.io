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

  /* 模型：依 config.js 的 GEMINI_MODELS 順序，挑第一個這把金鑰能用、而且回得夠快的；挑到的記在這台裝置。 */
  const MODEL_LS = "tc_gmodel";
  const PREF = (C.GEMINI_MODELS && C.GEMINI_MODELS.length ? C.GEMINI_MODELS : [C.GEMINI_MODEL || "gemini-flash-latest"]).slice();
  let available = null;                      // 這把金鑰能用的模型（從 Google 查到的清單）
  const noThinking = new Set();               // 不接受 thinkingConfig 的模型
  BK.model = () => { try { return localStorage.getItem(MODEL_LS) || ""; } catch { return ""; } };
  const setModel = m => { try { m ? localStorage.setItem(MODEL_LS, m) : localStorage.removeItem(MODEL_LS); } catch {} };
  function candidates() {
    const cur = BK.model(), list = PREF.filter(m => !available || available.has(m));
    return cur && list.includes(cur) ? [cur, ...list.filter(m => m !== cur)] : list.length ? list : PREF;
  }
  function thinkingFor(model) {
    if (noThinking.has(model)) return null;
    if (/^gemini-2\.5/.test(model)) return /pro/.test(model) ? null : { thinkingBudget: 0 };
    return C.THINKING_LEVEL ? { thinkingLevel: C.THINKING_LEVEL } : null;
  }
  async function callModel(model, prompt, signal, timeoutMs) {
    const key = BK.getKey();
    if (!key) throw mkErr("no_key");
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
    for (let attempt = 0; attempt < 2; attempt++) {
      const gc = { responseMimeType: "application/json", temperature: 0.9 };
      const th = thinkingFor(model); if (th) gc.thinkingConfig = th;
      const ac = new AbortController(), tm = setTimeout(() => ac.abort("timeout"), timeoutMs);
      if (signal) signal.addEventListener("abort", () => ac.abort(), { once: true });
      let res;
      try {
        res = await fetch(url, { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: gc }) });
      } catch (e) {
        clearTimeout(tm);
        if (ac.signal.reason === "timeout") throw mkErr("timeout", model);
        if (e && e.name === "AbortError") throw e;
        if (attempt < 1) { await sleep(800); continue; }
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
      if (res.status === 400 && th && /thinking/i.test(msg)) { noThinking.add(model); attempt--; continue; }
      if (/API_KEY_INVALID|API key not valid|API_KEY_SERVICE_BLOCKED/i.test(raw) || res.status === 401 || res.status === 403) throw mkErr("bad_key", msg);
      if (/location is not supported/i.test(msg)) throw mkErr("region", msg);
      console.warn("Gemini error", model, res.status, raw.slice(0, 400));
      if (res.status === 429) throw mkErr("rate_limited", model + ": " + msg.slice(0, 160));
      if (res.status === 404) throw mkErr("no_model", model);
      if (res.status >= 500) throw mkErr("overloaded", model + " " + res.status);
      throw mkErr("api_error", model + " " + res.status + " " + msg.slice(0, 160));
    }
    throw mkErr("api_error", model);
  }
  /* 依序嘗試模型：太慢、找不到、額度用完、Google 忙線時換下一個 */
  async function generate(prompt, signal, timeoutMs) {
    let last;
    for (const m of candidates()) {
      try { const t = await callModel(m, prompt, signal, timeoutMs || C.TIMEOUT_MS || 30000); if (BK.model() !== m) setModel(m); return t; }
      catch (e) {
        last = e;
        if (!["timeout", "no_model", "rate_limited", "overloaded"].includes(e.code)) throw e;
        console.warn("Gemini: " + m + " 失敗（" + e.code + "），換下一個模型");
      }
    }
    throw last || mkErr("api_error");
  }
  async function listModels() {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { headers: { "x-goog-api-key": BK.getKey() } });
      if (res.status === 400 || res.status === 401 || res.status === 403) { const j = await res.json().catch(() => ({})); throw mkErr("bad_key", (j.error && j.error.message) || ""); }
      if (!res.ok) return null;
      const j = await res.json();
      return new Set((j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => String(m.name).replace(/^models\//, "")));
    } catch (e) { if (e.code === "bad_key") throw e; return null; }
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
  BK.testKey = async () => {
    setModel("");
    available = await listModels();
    if (available && !PREF.some(m => available.has(m))) available = null;   // 清單裡一個都對不上時，照設定順序硬試
    const t0 = Date.now();
    const text = await generate('只輸出這個 JSON，不要其他文字：{"ok":true}', null, 20000);
    const r = parseJSON(text);
    return { ok: !!(r && r.ok), model: BK.model(), sec: Math.round((Date.now() - t0) / 100) / 10 };
  };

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
