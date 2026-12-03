const $ = (selector) => document.querySelector(selector);
const api = async (path, options = {}) => {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
  } catch {
    throw new Error("NELA's laptop server is not reachable. On your phone, sign in to search the web.");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
};

const messageInput = $("#message-input");
const messages = $("#messages");
const welcome = $("#welcome");
const typing = $("#typing");
const sendButton = $("#send-button");
const runningLocally = ["localhost", "127.0.0.1"].includes(location.hostname);
let toastTimer;
let installPrompt = null;
const DEFAULT_CONVERSATION = "10000000-0000-4000-8000-000000000001";
let conversationId = localStorage.getItem("nela-conversation-id") || DEFAULT_CONVERSATION;
if (conversationId === "main") conversationId = DEFAULT_CONVERSATION;
localStorage.setItem("nela-conversation-id", conversationId);

function toast(text) {
  const node = $("#toast");
  node.textContent = text;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2800);
}

function escapeText(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function showMessage(role, text, mode = "") {
  welcome.classList.add("hidden");
  const row = document.createElement("div");
  row.className = `message-row ${role}`;
  const bubble = `<div class="message-bubble">${escapeText(text)}</div>`;
  if (role === "assistant") {
    row.innerHTML = `<div class="message-avatar">N</div><div>${bubble}${mode ? `<div class="message-mode">${escapeText(mode)}</div>` : ""}<button class="save-response" data-save-note="${escapeText(text)}">Save to Notes</button></div>`;
  } else {
    row.innerHTML = bubble;
  }
  messages.appendChild(row);
  $("#chat-scroll").scrollTop = $("#chat-scroll").scrollHeight;
}

function updateCloudStatus(message = "") {
  const ready = window.nelaCloud?.ready();
  const configured = window.nelaCloud?.configured();
  const title = $("#storage-title");
  const caption = $("#storage-caption");
  const status = $("#cloud-status");
  const memoryReadout = $("#memory-readout");
  const topSignIn = $("#open-cloud-top");
  if (topSignIn) {
    topSignIn.textContent = ready ? "Cloud account" : "Sign in";
    topSignIn.setAttribute("aria-label", ready ? "Open cloud account settings" : "Sign in to NELA cloud");
  }
  if (ready) {
    const email = window.nelaCloud.user()?.email || "account connected";
    title.textContent = "Cloud sync connected";
    caption.textContent = "Offline copy stays on this device";
    if (memoryReadout) memoryReadout.textContent = "CLOUD + CACHE";
    $("#model-label").textContent = runningLocally ? "Ollama + web search" : "Web search · no AI model";
    $("#composer-note").textContent = runningLocally
      ? "Ask normally for local AI, or start with /online to search the web."
      : "This hosted page searches the web after sign-in. Local AI runs on your laptop.";
    if (status) {
      status.textContent = message || "Connected as " + email + ". Cloud sync is active.";
      status.className = "cloud-status" + (message.startsWith("Cloud sync needs attention:") ? " warning" : " connected");
    }
  } else {
    title.textContent = configured ? "Sign in to enable cloud sync" : "Cloud sync is off";
    caption.textContent = "This device keeps the offline copy";
    if (memoryReadout) memoryReadout.textContent = "DEVICE CACHE";
    $("#composer-note").textContent = runningLocally
      ? "Ask normally for local AI, or start with /online to search the web."
      : "On this hosted page, sign in to search the web. Local AI runs on your laptop.";
    if (status) {
      status.textContent = message || (configured ? "Project connected. Sign in to sync your NELA data." : "Add the project publishable key, then sign in.");
      status.className = "cloud-status warning";
    }
  }
}

async function syncCloud(quiet = true) {
  if (!window.nelaCloud?.ready()) {
    updateCloudStatus();
    return false;
  }
  try {
    await window.nelaCloud.sync();
    updateCloudStatus("Synced to Supabase. Older local copies cleared; recent data remains available offline.");
    return true;
  } catch (error) {
    updateCloudStatus("Cloud sync needs attention: " + error.message);
    if (!quiet) toast("Saved to this device. Cloud sync needs attention.");
    return false;
  }
}

async function loadHistory() {
  try {
    await window.nelaStore.migrateLegacyData();
    const history = await window.nelaStore.messages(conversationId);
    if (history.length) {
      welcome.classList.add("hidden");
      history.forEach((item) => showMessage(item.role, item.content));
    }
  } catch { toast("NELA could not open this device’s saved chats."); }
}

async function loadStatus() {
  if (window.nelaCloud?.ready()) {
    $("#connection-label").textContent = "Cloud connected";
    $("#model-label").textContent = "Web search · Ollama on laptop";
    $("#status-dot").classList.add("ready");
    $("#core-readout").textContent = "NELA CLOUD";
    $("#core-readout").closest(".readout").classList.remove("engine-down");
    return;
  }
  try {
    const status = await api("/api/status");
    $("#connection-label").textContent = status.ollama ? "AI ready" : "AI not connected";
    $("#model-label").textContent = status.model;
    $("#status-dot").classList.toggle("ready", Boolean(status.ollama));
    const coreReadout = $("#core-readout");
    coreReadout.textContent = status.ollama ? "LOCAL ENGINE READY" : "ENGINE OFFLINE";
    coreReadout.closest(".readout").classList.toggle("engine-ready", Boolean(status.ollama));
    coreReadout.closest(".readout").classList.toggle("engine-down", !status.ollama);
  } catch {
    $("#connection-label").textContent = "Open on your laptop";
    $("#model-label").textContent = "Sign in for cloud search";
    $("#core-readout").textContent = "CLOUD SIGN IN";
    $("#core-readout").closest(".readout").classList.add("engine-down");
  }
}

async function sendMessage() {
  const text = messageInput.value.trim();
  if (!text || sendButton.disabled) return;
  const explicitOnlineSearch = /^\/online(?:\s|$)/i.test(text);
  const onlineRequest = explicitOnlineSearch || !runningLocally;
  const searchQuery = explicitOnlineSearch ? text.replace(/^\/online\s*/i, "").trim() : text;
  if (explicitOnlineSearch && !searchQuery) {
    toast("Add a question after /online to search the web.");
    return;
  }
  if (onlineRequest && !window.nelaCloud.ready()) {
    openCloudDialog();
    updateCloudStatus("Sign in with your email to use online search and cloud sync.");
    toast("Sign in to NELA to search online.");
    return;
  }
  showMessage("user", text);
  messageInput.value = "";
  messageInput.style.height = "auto";
  sendButton.disabled = true;
  typing.classList.remove("hidden");
  try {
    await window.nelaStore.addMessage(conversationId, "user", text, onlineRequest);
    const [history, notes] = await Promise.all([
      window.nelaStore.messages(conversationId), window.nelaStore.notes(),
    ]);
    let result;
    if (onlineRequest) {
      result = await window.nelaCloud.searchOnline(searchQuery);
    } else {
      result = await api("/api/chat", {
        method: "POST",
        body: JSON.stringify({
          message: text,
          online: false,
          deviceStorage: true,
          history: history.slice(0, -1).slice(-20).map(({ role, content }) => ({ role, content })),
          notes: notes.slice(0, 12).map(({ text: note }) => note),
        }),
      });
    }
    const answer = result.answer || "No search results were found.";
    await window.nelaStore.addMessage(conversationId, "assistant", answer, onlineRequest);
    showMessage("assistant", answer, onlineRequest ? "Web search · saved to your cloud history" : "Local AI · works offline");
    if (window.nelaCloud.ready()) await syncCloud(true);
    else if (onlineRequest) updateCloudStatus("This search is saved on this device. Sign in to keep its history in Supabase.");
  } catch (error) {
    showMessage("assistant", `I couldn't complete that: ${error.message}`);
  } finally {
    typing.classList.add("hidden");
    sendButton.disabled = false;
    messageInput.focus();
  }
}

function setView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === name));
  $(`#${name}-view`).classList.add("active");
  closeSidebar();
  if (name === "notes") loadNotes();
  if (name === "reminders") loadReminders();
}

function openSidebar() {
  $("#sidebar").classList.add("open");
  $("#scrim").classList.add("visible");
}
function closeSidebar() {
  $("#sidebar").classList.remove("open");
  $("#scrim").classList.remove("visible");
}

function formatDate(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.valueOf())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

async function loadNotes() {
  try {
    await window.nelaStore.migrateLegacyData();
    const notes = await window.nelaStore.notes();
    $("#note-count").textContent = notes.length || "";
    $("#notes-subtitle").textContent = `${notes.length} saved`;
    $("#notes-list").innerHTML = notes.length ? notes.map((note) => `
      <article class="saved-item"><div class="saved-item-main"><div class="saved-item-text">${escapeText(note.text)}</div><div class="saved-item-meta">Saved ${escapeText(formatDate(note.created_at))}</div></div><button class="delete-button" data-delete-note="${note.id}" aria-label="Delete note">×</button></article>
    `).join("") : '<div class="empty-state">Your notes will show up here.</div>';
  } catch { toast("NELA could not open this device’s notes."); }
}

async function loadReminders() {
  try {
    await window.nelaStore.migrateLegacyData();
    const reminders = await window.nelaStore.reminders();
    $("#reminder-count").textContent = reminders.length || "";
    $("#reminders-subtitle").textContent = `${reminders.length} pending`;
    $("#reminders-list").innerHTML = reminders.length ? reminders.map((item) => `
      <article class="saved-item"><button class="complete-button" data-complete-reminder="${item.id}" title="Mark complete" aria-label="Mark reminder complete">○</button><div class="saved-item-main"><div class="saved-item-text">${escapeText(item.text)}</div><div class="saved-item-meta">${escapeText(formatDate(item.due_at))}</div></div><button class="delete-button" data-delete-reminder="${item.id}" aria-label="Delete reminder">×</button></article>
    `).join("") : '<div class="empty-state">Nothing scheduled. Add a reminder above.</div>';
  } catch { toast("NELA could not open this device’s reminders."); }
}

$("#send-button").addEventListener("click", sendMessage);
messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); }
});
messageInput.addEventListener("input", () => {
  messageInput.style.height = "auto";
  messageInput.style.height = `${Math.min(messageInput.scrollHeight, 120)}px`;
});
$("#new-chat").addEventListener("click", () => {
  messages.replaceChildren();
  welcome.classList.remove("hidden");
  conversationId = crypto.randomUUID();
  localStorage.setItem("nela-conversation-id", conversationId);
  setView("chat");
  messageInput.focus();
});
document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
document.querySelectorAll(".suggestion[data-prompt]").forEach((item) => item.addEventListener("click", () => {
  messageInput.value = item.dataset.prompt;
  messageInput.focus();
}));
document.querySelectorAll(".suggestion[data-action]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.action === "note" ? "notes" : "reminders")));
$("#activate-voice").addEventListener("click", () => $("#voice-button").click());
$("#open-sidebar").addEventListener("click", openSidebar);
$("#close-sidebar").addEventListener("click", closeSidebar);
$("#scrim").addEventListener("click", closeSidebar);

$("#note-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#note-input");
  if (!input.value.trim()) return;
  try {
    await window.nelaStore.addNote(input.value.trim());
    const synced = await syncCloud(true);
    input.value = "";
    toast(synced ? "Note saved and synced." : "Note saved on this device.");
    loadNotes();
  } catch { toast("NELA could not save this note on your device."); }
});

$("#organize-button").addEventListener("click", () => {
  const transcript = currentTranscript.trim();
  if (!transcript) return;
  messageInput.value = `Turn this lesson transcript into clear, well-organized study notes. Use a short summary, headings, key ideas, and definitions when useful. Keep the notes faithful to the transcript.\n\nTRANSCRIPT:\n${transcript}`;
  messageInput.dispatchEvent(new Event("input"));
  messageInput.focus();
  toast("Ready to ask NELA to organize the lesson notes.");
});

$("#reminder-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("#reminder-input").value.trim();
  const dueAt = new Date($("#reminder-date").value);
  if (!text || Number.isNaN(dueAt.valueOf())) { toast("Choose what and when to be reminded."); return; }
  try {
    await window.nelaStore.addReminder(text, dueAt.toISOString());
    const synced = await syncCloud(true);
    $("#reminder-input").value = "";
    toast(synced ? "Reminder saved and synced." : "Reminder saved on this device.");
    loadReminders();
  } catch { toast("NELA could not save this reminder on your device."); }
});

document.addEventListener("click", async (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  if (target.dataset.deleteNote) {
    try { await window.nelaStore.deleteNote(target.dataset.deleteNote); await syncCloud(true); loadNotes(); }
    catch { toast("NELA could not delete that note."); }
  }
  if (target.dataset.deleteReminder) {
    try { await window.nelaStore.deleteReminder(target.dataset.deleteReminder); await syncCloud(true); loadReminders(); }
    catch { toast("NELA could not delete that reminder."); }
  }
  if (target.dataset.completeReminder) {
    try { await window.nelaStore.completeReminder(target.dataset.completeReminder); await syncCloud(true); loadReminders(); toast("Reminder completed."); }
    catch { toast("NELA could not update that reminder."); }
  }
  if (target.dataset.saveNote) {
    try {
      await window.nelaStore.addNote(target.dataset.saveNote);
      const synced = await syncCloud(true);
      loadNotes();
      toast(synced ? "Saved to Notes and synced." : "Saved to Notes on this device.");
    } catch { toast("NELA could not save that note."); }
  }
});

$("#enable-alerts").addEventListener("click", async () => {
  if (!("Notification" in window)) { toast("This browser does not support desktop alerts."); return; }
  const permission = await Notification.requestPermission();
  toast(permission === "granted" ? "Browser alerts enabled while the NELA app is open." : "Browser alerts were not enabled.");
});

async function checkDueReminders() {
  try {
    const due = await window.nelaStore.dueReminders(new Date().toISOString());
    due.forEach((reminder) => {
      toast(`Reminder: ${reminder.text}`);
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("NELA reminder", { body: reminder.text, tag: `nela-${reminder.id}` });
      }
    });
    if (due.length) loadReminders();
  } catch { /* Keep the app usable if local reminder polling briefly fails. */ }
}

const cloudDialog = $("#cloud-dialog");
function openCloudDialog() {
  const saved = window.nelaCloud.config();
  $("#supabase-url").value = saved.url || window.nelaCloud.DEFAULT_URL;
  $("#supabase-key").value = saved.key || "";
  updateCloudStatus();
  cloudDialog.classList.remove("hidden");
  closeSidebar();
  $("#cloud-email").focus();
}
$("#open-cloud").addEventListener("click", openCloudDialog);
$("#open-cloud-top").addEventListener("click", openCloudDialog);
$("#close-cloud").addEventListener("click", () => cloudDialog.classList.add("hidden"));
cloudDialog.addEventListener("click", (event) => {
  if (event.target === cloudDialog) cloudDialog.classList.add("hidden");
});
$("#cloud-config-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = $("#supabase-url").value.trim();
  const key = $("#supabase-key").value.trim();
  if (!url.startsWith("https://") || !key) {
    updateCloudStatus("Enter the HTTPS project URL and its publishable key.");
    return;
  }
  window.nelaCloud.saveConfig({ url, key });
  updateCloudStatus("Connection details saved on this device. Sign in to start syncing.");
  toast("Supabase connection details saved.");
});
$("#cloud-signin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await window.nelaCloud.signIn($("#cloud-email").value.trim());
    updateCloudStatus("Sign-in link sent. Open it on this device to finish connecting.");
  } catch (error) { updateCloudStatus(error.message); }
});
$("#sync-cloud").addEventListener("click", () => syncCloud(false));
$("#signout-cloud").addEventListener("click", async () => {
  await window.nelaCloud.signOut();
  updateCloudStatus("Signed out. This device's offline cache is still available.");
});

async function initializeStorage() {
  try {
    await window.nelaStore.migrateLegacyData();
    await window.nelaStore.reassignConversation("main", DEFAULT_CONVERSATION);
    const state = await window.nelaCloud.initialize();
    updateCloudStatus();
    if (state.signedIn) await syncCloud(true);
  } catch (error) {
    updateCloudStatus(error.message);
  }
  loadStatus();
  loadHistory();
  loadNotes();
  loadReminders();
}

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const voiceButton = $("#voice-button");
let recognition;
let recording = false;
let transcriptBase = "";
let currentTranscript = "";
if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const phrase = event.results[index][0].transcript;
      if (event.results[index].isFinal) currentTranscript += `${phrase} `;
      else interim += phrase;
    }
    const separator = transcriptBase && !transcriptBase.endsWith(" ") ? " " : "";
    messageInput.value = `${transcriptBase}${separator}${currentTranscript}${interim}`;
    messageInput.dispatchEvent(new Event("input"));
  };
  recognition.onerror = (event) => {
    if (event.error !== "no-speech" && event.error !== "aborted") toast(`Voice input: ${event.error}.`);
  };
  recognition.onend = () => {
    if (recording) {
      recording = false;
      voiceButton.classList.remove("listening");
      voiceButton.setAttribute("aria-label", "Start voice dictation");
      if (currentTranscript.trim()) toast("Transcript captured. Send it or ask NELA to turn it into clear notes.");
      $("#organize-button").classList.toggle("hidden", !currentTranscript.trim());
    }
  };
  voiceButton.addEventListener("click", () => {
    if (recording) {
      recording = false;
      recognition.stop();
      voiceButton.classList.remove("listening");
      voiceButton.setAttribute("aria-label", "Start voice dictation");
    } else {
      transcriptBase = messageInput.value.trim();
      currentTranscript = "";
        $("#organize-button").classList.add("hidden");
      try {
        recognition.start();
        recording = true;
        voiceButton.classList.add("listening");
        voiceButton.setAttribute("aria-label", "Stop voice dictation");
        toast("Listening in English. Tap Voice again to stop.");
      } catch { toast("Voice input could not start. Check microphone permission."); }
    }
  });
} else {
  voiceButton.addEventListener("click", () => toast("Voice dictation needs a browser with speech recognition, such as Chrome."));
  voiceButton.title = "Voice dictation is not supported in this browser";
}

const defaultReminder = new Date(Date.now() + 60 * 60 * 1000);
defaultReminder.setMinutes(Math.ceil(defaultReminder.getMinutes() / 5) * 5, 0, 0);
$("#reminder-date").value = new Date(defaultReminder.getTime() - defaultReminder.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
initializeStorage();
setInterval(loadStatus, 30_000);
setInterval(checkDueReminders, 15_000);
setInterval(() => syncCloud(true), 60_000);
checkDueReminders();
window.addEventListener("online", () => syncCloud(true));
window.addEventListener("focus", () => {
  if (navigator.onLine) syncCloud(true);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && navigator.onLine) syncCloud(true);
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  const button = $("#install-app");
  if (button) button.hidden = false;
});

$("#install-app")?.addEventListener("click", async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  installPrompt = null;
  $("#install-app").hidden = true;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js").catch(() => {});
}


