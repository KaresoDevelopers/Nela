(() => {
  const DEFAULT_URL = "https://sgmbwcoejqeychtwhnbk.supabase.co";
  // Supabase publishable keys are designed for browser apps. RLS limits each
  // signed-in user to their own rows; never put a secret/service-role key here.
  const DEFAULT_KEY = "sb_publishable_Qp1qGKejnvvj2xjHqv9dBA_ZGykmvKf";
  const CONFIG_KEY = "nela-cloud-config";
  const SESSION_KEY = "nela-cloud-session";
  const cleanUrl = (url) => String(url || "").trim().replace(/\/+$/, "");
  const validUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value || "");

  function config() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}");
      return {
        url: cleanUrl(saved.url || DEFAULT_URL),
        key: String(saved.key || DEFAULT_KEY).trim(),
      };
    } catch { return { url: DEFAULT_URL, key: DEFAULT_KEY }; }
  }
  function saveConfig(value) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({
      url: cleanUrl(value.url || DEFAULT_URL),
      key: String(value.key || "").trim(),
    }));
  }
  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); }
    catch { return null; }
  }
  function saveSession(value) {
    if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
    else localStorage.removeItem(SESSION_KEY);
  }
  function configured() {
    const current = config();
    return Boolean(current.url && current.key);
  }
  function user() { return readSession()?.user || null; }
  function ready() {
    const session = readSession();
    return configured() && Boolean(session?.access_token && session?.user?.id);
  }

  async function authFetch(path, body, token = "") {
    const current = config();
    if (!current.url || !current.key) throw new Error("Add the Supabase project URL and publishable key first.");
    const response = await fetch(current.url + "/auth/v1/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: current.key,
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.msg || payload.message || payload.error_description || payload.error || "Supabase sign-in failed (" + response.status + ").");
    return payload;
  }

  async function refreshSession() {
    const session = readSession();
    if (!session?.refresh_token) return null;
    const refreshed = await authFetch("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    const next = {
      ...refreshed, user: refreshed.user || session.user,
      expires_at: refreshed.expires_at || Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    };
    saveSession(next);
    return next;
  }

  async function accessToken() {
    let session = readSession();
    if (!session?.access_token) return "";
    if (session.expires_at && session.expires_at * 1000 < Date.now() + 60_000) session = await refreshSession();
    return session?.access_token || "";
  }

  async function request(path, options = {}, retried = false) {
    const current = config();
    if (!configured()) throw new Error("Supabase is not configured on this device.");
    const token = await accessToken();
    if (!token) throw new Error("Sign in to enable cloud storage.");
    const response = await fetch(current.url + "/rest/v1/" + path, {
      ...options,
      headers: {
        apikey: current.key,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (response.status === 401 && !retried && await refreshSession()) return request(path, options, true);
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.message || payload?.hint || "Cloud request failed (" + response.status + ").");
    return payload;
  }

  async function searchOnline(query) {
    const current = config();
    if (!ready()) throw new Error("Sign in to NELA cloud storage before using online search.");
    const token = await accessToken();
    const response = await fetch(current.url + "/functions/v1/nela-search", {
      method: "POST",
      headers: {
        apikey: current.key,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.message || payload.error || "NELA's online search service is not deployed yet (" + response.status + ").");
    }
    return payload;
  }

  async function signIn(email) {
    const current = config();
    if (!current.url || !current.key) throw new Error("Add the Supabase project URL and publishable key first.");
    const redirectTo = window.location.origin + window.location.pathname;
    const path = "otp?redirect_to=" + encodeURIComponent(redirectTo);
    await authFetch(path, { email: String(email).trim(), create_user: true });
  }

  async function consumeSignInLink() {
    if (!window.location.hash.includes("access_token=")) return false;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const access_token = params.get("access_token");
    const refresh_token = params.get("refresh_token");
    if (!access_token || !refresh_token) return false;
    const current = config();
    const response = await fetch(current.url + "/auth/v1/user", {
      headers: { apikey: current.key, Authorization: "Bearer " + access_token },
    });
    const account = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(account.message || "The sign-in link could not be verified.");
    const expires_in = Number(params.get("expires_in") || 3600);
    saveSession({ access_token, refresh_token, user: account, expires_at: Math.floor(Date.now() / 1000) + expires_in });
    history.replaceState(null, "", window.location.pathname + window.location.search);
    return true;
  }

  async function signOut() {
    const token = await accessToken();
    if (token) {
      try { await authFetch("logout", {}, token); } catch { /* Clear the local session even if offline. */ }
    }
    saveSession(null);
  }

  async function fetchTable(table, select, { order = "created_at.asc", limit = 500 } = {}) {
    return (await request(table + "?select=" + encodeURIComponent(select) + "&order=" + encodeURIComponent(order) + "&limit=" + limit)) || [];
  }

  async function pull() {
    const [conversations, messages, notes, reminders] = await Promise.all([
      fetchTable("nela_conversations", "id,user_id,kind,title,created_at,updated_at"),
      fetchTable("nela_messages", "id,user_id,conversation_id,role,content,online_search,created_at", { order: "created_at.desc", limit: 20 }),
      fetchTable("nela_notes", "id,user_id,kind,title,content,created_at,updated_at", { order: "created_at.desc", limit: 10 }),
      fetchTable("nela_reminders", "id,user_id,text,due_at,completed_at,created_at", { order: "created_at.desc", limit: 200 }),
    ]);
    await window.nelaStore.importCloudData({ conversations, messages, notes, reminders });
    return { conversations, messages, notes, reminders };
  }

  async function upsert(table, rows) {
    for (let offset = 0; offset < rows.length; offset += 100) {
      await request(table + "?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(rows.slice(offset, offset + 100)),
      });
    }
  }

  async function deletePending() {
    const data = await window.nelaStore.exportData();
    for (const item of data.deleted) {
      if (!/^(nela_notes|nela_reminders)$/.test(item.table) || !validUuid(item.cloud_id)) continue;
      await request(item.table + "?id=eq." + encodeURIComponent(item.cloud_id), { method: "DELETE" });
    }
    await window.nelaStore.clearCloudDeletes();
  }

  async function push() {
    const data = await window.nelaStore.exportData();
    const accountId = user().id;
    const grouped = new Map();
    for (const item of data.messages) {
      if (!validUuid(item.conversation)) continue;
      if (!grouped.has(item.conversation)) grouped.set(item.conversation, []);
      grouped.get(item.conversation).push(item);
    }
    const conversations = [...grouped.entries()].map(([id, unsortedItems]) => {
      const items = [...unsortedItems].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      const firstUserMessage = items.find((item) => item.role === "user")?.content || "NELA conversation";
      return {
        id, user_id: accountId, kind: "assistant", title: firstUserMessage.slice(0, 160),
        created_at: items[0]?.created_at || new Date().toISOString(),
        updated_at: items.at(-1)?.created_at || new Date().toISOString(),
      };
    });
    const messages = data.messages.filter((item) => validUuid(item.conversation)).map((item) => ({
      id: item.cloud_id, user_id: accountId, conversation_id: item.conversation,
      role: item.role, content: item.content, online_search: Boolean(item.online_search),
      created_at: item.created_at,
    }));
    const notes = data.notes.map((item) => ({
      id: item.cloud_id, user_id: accountId, kind: item.kind || "note",
      title: item.title || "", content: item.text, created_at: item.created_at,
      updated_at: item.updated_at || item.created_at,
    }));
    const reminders = data.reminders.map((item) => ({
      id: item.cloud_id, user_id: accountId, text: item.text, due_at: item.due_at,
      completed_at: item.completed ? (item.completed_at || item.updated_at || new Date().toISOString()) : null,
      created_at: item.created_at,
    }));
    await upsert("nela_conversations", conversations);
    await upsert("nela_messages", messages);
    await upsert("nela_notes", notes);
    await upsert("nela_reminders", reminders);
    await window.nelaStore.clearCloudDirty();
  }

  async function sync() {
    if (!ready()) return false;
    const activeUser = user().id;
    const previousOwner = localStorage.getItem("nela-cloud-owner");
    if (previousOwner && previousOwner !== activeUser) {
      throw new Error("This device's offline cache belongs to another Supabase account. Sign back into that account before syncing.");
    }
    await deletePending();
    await pull();
    await push();
    await window.nelaStore.pruneCache();
    localStorage.setItem("nela-cloud-owner", activeUser);
    return true;
  }

  async function initialize() {
    try { await consumeSignInLink(); }
    catch (error) { saveSession(null); throw error; }
    return { configured: configured(), signedIn: ready(), user: user() };
  }

  window.nelaCloud = { DEFAULT_URL, config, saveConfig, configured, ready, user, initialize, signIn, signOut, sync, searchOnline };
})();


