(() => {
  const DATABASE = "nela-device-data";
  const VERSION = 2;
  const STORES = ["messages", "notes", "reminders", "deleted"];

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => {
        for (const name of STORES) {
          if (!request.result.objectStoreNames.contains(name)) {
            request.result.createObjectStore(name, { keyPath: "id", autoIncrement: true });
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Device storage could not be opened."));
    });
  }

  async function transact(name, mode, operation) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(name, mode);
      const request = operation(transaction.objectStore(name));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Device storage request failed."));
      transaction.oncomplete = () => database.close();
      transaction.onerror = () => reject(transaction.error || new Error("Device storage transaction failed."));
      transaction.onabort = () => reject(transaction.error || new Error("Device storage transaction was cancelled."));
    });
  }

  async function save(name, value) {
    return transact(name, "readwrite", (store) => store.add(value));
  }

  async function all(name) {
    return (await transact(name, "readonly", (store) => store.getAll())) || [];
  }

  async function remove(name, id) {
    return transact(name, "readwrite", (store) => store.delete(Number(id)));
  }

  async function update(name, value) {
    return transact(name, "readwrite", (store) => store.put(value));
  }

  let migrationPromise;
  async function importLegacyData() {
    if (localStorage.getItem("nela-legacy-imported") === "true") return;
    try {
      const responses = await Promise.all([
        fetch("/api/history"), fetch("/api/notes"), fetch("/api/reminders"),
      ]);
      if (responses.some((response) => !response.ok)) return;
      const [messages, notes, reminders] = await Promise.all(responses.map((response) => response.json()));
      const database = await openDatabase();
      const counts = await Promise.all(STORES.map((name) => new Promise((resolve, reject) => {
        const transaction = database.transaction(name, "readonly");
        const request = transaction.objectStore(name).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })));
      database.close();
      if (counts[0] === 0 && Array.isArray(messages)) {
        for (const item of messages) await save("messages", {
          conversation: "main", role: item.role, content: item.content,
          cloud_id: crypto.randomUUID(), online_search: false,
          created_at: item.created_at || new Date().toISOString(),
        });
      }
      if (counts[1] === 0 && Array.isArray(notes)) {
        for (const item of notes) await save("notes", {
          text: item.text, cloud_id: crypto.randomUUID(), created_at: item.created_at || new Date().toISOString(),
        });
      }
      if (counts[2] === 0 && Array.isArray(reminders)) {
        for (const item of reminders) await save("reminders", {
          text: item.text, due_at: item.due_at, completed: Boolean(item.completed),
          cloud_id: crypto.randomUUID(),
          notified: false, created_at: item.created_at || new Date().toISOString(),
        });
      }
      localStorage.setItem("nela-legacy-imported", "true");
    } catch {
      // Migration is best-effort; existing device data remains untouched if the local server is unavailable.
    }
  }

  function migrateLegacyData() {
    if (!migrationPromise) {
      migrationPromise = importLegacyData().finally(() => {
        if (localStorage.getItem("nela-legacy-imported") !== "true") migrationPromise = null;
      });
    }
    return migrationPromise;
  }

  const api = {
    async messages(conversation) {
      return (await all("messages"))
        .filter((item) => item.conversation === conversation)
        .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at)) || String(left.id).localeCompare(String(right.id)));
    },
    async addMessage(conversation, role, content, online_search = false) {
      return save("messages", {
        conversation, role, content, online_search, cloud_id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      });
    },
    async notes() {
      return (await all("notes")).sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
    },
    async addNote(text) {
      return save("notes", { text, cloud_id: crypto.randomUUID(), created_at: new Date().toISOString() });
    },
    async deleteNote(id) {
      const item = (await all("notes")).find((row) => row.id === Number(id));
      if (item?.cloud_id) await save("deleted", { table: "nela_notes", cloud_id: item.cloud_id });
      return remove("notes", id);
    },
    async reminders() {
      return (await all("reminders")).filter((item) => !item.completed)
        .sort((left, right) => left.due_at.localeCompare(right.due_at));
    },
    addReminder(text, due_at) {
      return save("reminders", {
        text, due_at, completed: false, notified: false, cloud_id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
      });
    },
    async completeReminder(id) {
      const item = (await all("reminders")).find((reminder) => reminder.id === Number(id));
      if (item) await update("reminders", {
        ...item, completed: true, completed_at: new Date().toISOString(), cloud_dirty: true,
      });
    },
    async deleteReminder(id) {
      const item = (await all("reminders")).find((row) => row.id === Number(id));
      if (item?.cloud_id) await save("deleted", { table: "nela_reminders", cloud_id: item.cloud_id });
      return remove("reminders", id);
    },
    async dueReminders(now) {
      const due = (await all("reminders")).filter((item) => !item.completed && !item.notified && item.due_at <= now);
      for (const item of due) await update("reminders", { ...item, notified: true });
      return due;
    },
    async exportData() {
      const [messages, notes, reminders] = await Promise.all([all("messages"), all("notes"), all("reminders")]);
      for (const [storeName, rows] of [["messages", messages], ["notes", notes], ["reminders", reminders]]) {
        for (const row of rows) {
          if (!row.cloud_id) {
            row.cloud_id = crypto.randomUUID();
            await update(storeName, row);
          }
        }
      }
      return {
        messages: await all("messages"), notes: await all("notes"), reminders: await all("reminders"),
        deleted: await all("deleted"),
      };
    },
    async clearCloudDeletes() {
      for (const item of await all("deleted")) await remove("deleted", item.id);
    },
    async clearCloudDirty() {
      for (const storeName of ["messages", "notes", "reminders"]) {
        for (const item of await all(storeName)) {
          if (item.cloud_dirty) await update(storeName, { ...item, cloud_dirty: false });
        }
      }
    },
    async pruneCache() {
      const [messages, notes, reminders] = await Promise.all([all("messages"), all("notes"), all("reminders")]);
      const newest = (items) => items.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      for (const item of newest(messages).slice(200)) await remove("messages", item.id);
      for (const item of newest(notes).slice(100)) await remove("notes", item.id);
      const completed = newest(reminders.filter((item) => item.completed));
      for (const item of completed.slice(40)) await remove("reminders", item.id);
    },
    async reassignConversation(from, to) {
      for (const item of await all("messages")) {
        if (item.conversation === from) await update("messages", { ...item, conversation: to });
      }
    },
    async importCloudData(data) {
      async function merge(storeName, remoteRows, convert) {
        const current = await all(storeName);
        const byCloudId = new Map(current.filter((item) => item.cloud_id).map((item) => [item.cloud_id, item]));
        for (const remote of remoteRows || []) {
          const item = convert(remote);
          const existing = byCloudId.get(item.cloud_id);
          if (existing?.cloud_dirty) continue;
          await update(storeName, existing ? { ...existing, ...item, id: existing.id } : item);
        }
      }
      await merge("messages", data.messages, (item) => ({
        cloud_id: item.id, conversation: item.conversation_id, role: item.role,
        content: item.content, online_search: Boolean(item.online_search),
        created_at: item.created_at,
      }));
      await merge("notes", data.notes, (item) => ({
        cloud_id: item.id, kind: item.kind, title: item.title, text: item.content,
        created_at: item.created_at, updated_at: item.updated_at,
      }));
      await merge("reminders", data.reminders, (item) => ({
        cloud_id: item.id, text: item.text, due_at: item.due_at,
        completed: Boolean(item.completed_at), completed_at: item.completed_at,
        notified: false, created_at: item.created_at,
      }));
    },
    migrateLegacyData,
  };

  window.nelaStore = api;
})();

