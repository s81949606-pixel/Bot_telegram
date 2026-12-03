/* ============================================================
   Локальный «сервер» мессенджера прямо в браузере.
   Используется, когда страница открыта как file:// (без Node.js):
   - аккаунты/чаты/сообщения хранятся в localStorage;
   - вкладки одного браузера общаются через BroadcastChannel
     (+ fallback на событие 'storage');
   - открыли страницу во 2-й вкладке → второй человек онлайн.
   ============================================================ */
'use strict';

const LS_DB_KEY   = 'msgr_local_db_v2';
const LS_BUS_KEY  = 'msgr_local_bus';
const PRESENCE_PREFIX = 'msgr_local_presence_';
const PRESENCE_TTL = 4500;   // мс — кто молчит дольше, тот офлайн
const PRESENCE_TICK = 1500;  // мс — как часто бъёт «сердце»
const MAX_HISTORY = 300;

// ---------- Мини-хранилище (localStorage / память в Node-тестах) ----------
const _mem = new Map();
const storage = (typeof localStorage !== 'undefined') ? localStorage : {
  getItem: (k) => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: (k) => _mem.delete(k),
  key: (i) => [..._mem.keys()][i] ?? null,
  get length() { return _mem.size; },
};

const lsNow = () => Date.now();
const lsUid = () => Math.random().toString(16).slice(2) + Date.now().toString(16);

// Палитра аватаров (та же, что на сервере)
const LS_COLORS = ['#e17076', '#eda86c', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];
const lsPickColor = (key) => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LS_COLORS[h % LS_COLORS.length];
};

// ---------- «База данных» ----------
function loadLocalDb() {
  let db;
  try { db = JSON.parse(storage.getItem(LS_DB_KEY)); } catch { db = null; }
  if (!db || typeof db !== 'object') db = { users: {}, chats: {}, messages: {} };
  db.users = db.users || {};
  db.chats = db.chats || {};
  db.messages = db.messages || {};
  if (!db.chats.main) {
    db.chats.main = { id: 'main', type: 'group', title: 'Общий чат', members: [], lastRead: {}, createdAt: lsNow() };
    db.messages.main = [];
  }
  return db;
}

function saveLocalDb(db) {
  try {
    storage.setItem(LS_DB_KEY, JSON.stringify(db));
  } catch (_) {
    // localStorage переполнен (большие вложения) — режем историю и пробуем ещё
    for (const id of Object.keys(db.messages)) db.messages[id] = db.messages[id].slice(-50);
    try { storage.setItem(LS_DB_KEY, JSON.stringify(db)); } catch {
      for (const id of Object.keys(db.messages)) db.messages[id] = db.messages[id].slice(-10);
      try { storage.setItem(LS_DB_KEY, JSON.stringify(db)); } catch { /* совсем всё плохо — живём в памяти */ }
    }
  }
}

// ---------- Хеш пароля (SHA-256; fallback — простой хеш, если subtle недоступен) ----------
async function lsHash(salt, pass) {
  const plain = salt + ':' + pass;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plain));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (_) { /* уходим в fallback */ }
  }
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < plain.length; i++) {
    const c = plain.charCodeAt(i);
    h1 = (h1 * 33) ^ c; h2 = (h2 * 33) ^ c;
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
}

// ---------- Пользователи / чаты / сообщения ----------
function lsPublicUser(u) {
  return u ? { id: u.id, name: u.name, username: u.username || u.id, color: u.color } : null;
}

const lsDmId = (a, b) => 'dm_' + [a, b].sort().join('__');

function lsAddMessage(db, chatId, fromId, text, attachment) {
  if (!db.messages[chatId]) db.messages[chatId] = [];
  const msg = { id: lsUid(), chatId, from: fromId, text: text || '', attachment: attachment || null, time: lsNow() };
  db.messages[chatId].push(msg);
  if (db.messages[chatId].length > MAX_HISTORY) db.messages[chatId] = db.messages[chatId].slice(-MAX_HISTORY);
  const chat = db.chats[chatId];
  if (chat) chat.lastRead[fromId] = msg.time;
  return msg;
}

function lsChatSummary(db, chat, viewerId) {
  const msgs = db.messages[chat.id] || [];
  const last = msgs[msgs.length - 1] || null;
  const myRead = chat.lastRead?.[viewerId] || 0;
  const unread = msgs.filter((m) => m.time > myRead && m.from !== viewerId).length;
  const base = { id: chat.id, type: chat.type, lastMessage: last, unread, lastRead: chat.lastRead || {} };
  if (chat.type === 'dm') {
    const otherId = chat.members.find((m) => m !== viewerId) || chat.members[0];
    return { ...base, user: lsPublicUser(db.users[otherId]) || { id: otherId, name: 'Пользователь', color: '#999' } };
  }
  return { ...base, title: chat.title, members: chat.members.length };
}

function lsChatsFor(db, userId) {
  return Object.values(db.chats)
    .filter((c) => c.type === 'group' || c.members.includes(userId))
    .sort((a, b) => {
      const la = (db.messages[a.id] || []).slice(-1)[0]?.time || a.createdAt || 0;
      const lb = (db.messages[b.id] || []).slice(-1)[0]?.time || b.createdAt || 0;
      return lb - la;
    })
    .map((c) => lsChatSummary(db, c, userId));
}

// ---------- Присутствие (кто онлайн в каких вкладках) ----------
function writePresence(userId) {
  storage.setItem(PRESENCE_PREFIX + userId, String(lsNow()));
}
function removePresence(userId) {
  storage.removeItem(PRESENCE_PREFIX + userId);
}
function readOnline() {
  const out = [];
  const nowT = lsNow();
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(PRESENCE_PREFIX)) {
      const ts = Number(storage.getItem(k));
      if (nowT - ts < PRESENCE_TTL) out.push(k.slice(PRESENCE_PREFIX.length));
      else if (nowT - ts > 60_000) storage.removeItem(k); // уборка мусора
    }
  }
  return out;
}

// ---------- Шина между вкладками ----------
class LocalBus {
  constructor() {
    this._seen = new Set();
    this._cbs = [];
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel('msgr_local_channel');
      this.bc.onmessage = (ev) => this._deliver(ev.data);
    } else {
      this.bc = null;
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (ev) => {
        if (ev.key === LS_BUS_KEY && ev.newValue) {
          try { this._deliver(JSON.parse(ev.newValue)); } catch { /* пропускаем */ }
        }
      });
    }
  }
  _deliver(env) {
    if (!env || !env.id || this._seen.has(env.id)) return;
    this._seen.add(env.id);
    if (this._seen.size > 300) this._seen.clear();
    this._cbs.forEach((cb) => cb(env.payload));
  }
  post(payload) {
    const env = { id: lsUid(), payload };
    // localStorage — как надёжный канал; BroadcastChannel — быстрый
    try { this.bc && this.bc.postMessage(env); } catch { /* ok */ }
    try { storage.setItem(LS_BUS_KEY, JSON.stringify(env)); } catch { /* ok */ }
    // самим себе не дублируем (BroadcastChannel не эхоит, а storage-событие — только в других вкладках)
  }
  subscribe(cb) { this._cbs.push(cb); }
  close() { try { this.bc && this.bc.close(); } catch { /* ok */ } }
}

// ============================================================
//  LocalTransport — тот же интерфейс, что у WebSocket-слоя:
//  .connect() .send(payload) .close() + onEvent(event)
// ============================================================
class LocalTransport {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.me = null;
    this.bus = new LocalBus();
    this.presenceTimer = null;
    this.prevOnline = new Set();
    this.bus.subscribe((payload) => this._onBus(payload));
  }

  connect() {
    this.presenceTimer = setInterval(() => this._tick(), PRESENCE_TICK);
    this._tick();
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.close());
    }
  }

  close() {
    if (this.me) {
      removePresence(this.me.id);
      this.bus.post({ subtype: 'presence' });
      this.me = null;
    }
    clearInterval(this.presenceTimer);
    this.bus.close();
  }

  _tick() {
    if (this.me) writePresence(this.me.id);
    const cur = new Set(readOnline());
    const same = cur.size === this.prevOnline.size && [...cur].every((x) => this.prevOnline.has(x));
    if (!same) {
      this.prevOnline = cur;
      this.onEvent({ type: 'online', online: [...cur] });
    }
  }

  _onBus(payload) {
    if (!payload || !this.me) {
      // presence приходится обработать и без логина — вдруг мы на экране входа
      if (payload?.subtype === 'presence') this._tick();
      return;
    }
    const db = loadLocalDb();
    switch (payload.subtype) {
      case 'message': {
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        const relevant = chat.type === 'group' || chat.members.includes(this.me.id);
        if (!relevant) return;
        this.onEvent({ type: 'message', message: { ...payload.message, lastRead: chat.lastRead } });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        break;
      }
      case 'typing': {
        if (payload.userId === this.me.id) return;
        const user = lsPublicUser(db.users[payload.userId]);
        if (user) this.onEvent({ type: 'typing', chatId: payload.chatId, user, isTyping: payload.isTyping });
        break;
      }
      case 'read': {
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        const relevant = chat.type === 'group' || chat.members.includes(this.me.id);
        if (!relevant) return;
        this.onEvent({ type: 'read', chatId: payload.chatId, by: payload.by, lastRead: chat.lastRead });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        break;
      }
      case 'chat_cleared': {
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        const relevant = chat.type === 'group' || chat.members.includes(this.me.id);
        if (!relevant) return;
        this.onEvent({ type: 'chat_cleared', chatId: payload.chatId });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        break;
      }
      case 'chat_created': {
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        if (chat.type === 'dm' && chat.members.includes(this.me.id)) {
          this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        }
        break;
      }
      case 'user_joined':
        if (payload.user && payload.user.id !== this.me.id) {
          this.onEvent({ type: 'user_joined', user: payload.user });
        }
        break;
      case 'presence':
        this._tick();
        break;
    }
  }

  async send(payload) {
    const db = loadLocalDb();
    switch (payload.type) {
      // ------- регистрация -------
      case 'register': {
        const name = String(payload.name || '').trim();
        const username = String(payload.username || '').trim();
        const password = String(payload.password || '');
        const fail = (field, error) => this.onEvent({ type: 'auth_error', form: 'register', field, error });

        if (!name || name.length > 60) return fail('name', 'Имя: от 1 до 60 символов');
        if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) return fail('username', 'Юзернейм: 3–30 символов, только a-z, 0-9 и _');
        if (password.length < 4 || password.length > 64) return fail('password', 'Пароль: от 4 до 64 символов');
        const key = username.toLowerCase();
        if (db.users[key]) return fail('username', 'Такой юзернейм уже занят');

        const salt = lsUid();
        const user = {
          id: key, name, username: key, color: lsPickColor(key),
          salt, passHash: await lsHash(salt, password), createdAt: lsNow(),
        };
        db.users[key] = user;
        if (!db.chats.main.members.includes(key)) db.chats.main.members.push(key);
        saveLocalDb(db);
        this._finishAuth(user);
        this.bus.post({ subtype: 'user_joined', user: lsPublicUser(user) });
        this.bus.post({ subtype: 'presence' });
        break;
      }
      // ------- вход -------
      case 'login': {
        const key = String(payload.username || '').trim().toLowerCase();
        const u = db.users[key];
        const hash = u ? await lsHash(u.salt, String(payload.password)) : null;
        if (!u || u.passHash !== hash) {
          return this.onEvent({ type: 'auth_error', form: 'login', field: null, silent: !!payload.silent, error: 'Неверный юзернейм или пароль' });
        }
        this._finishAuth(u);
        this.bus.post({ subtype: 'presence' });
        break;
      }
      // ------- сообщение -------
      case 'message': {
        if (!this.me) return;
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        const text = String(payload.text || '').slice(0, 4000).trim();
        let attachment = null;
        if (payload.attachment && (payload.attachment.url || '').length) {
          attachment = {
            url: payload.attachment.url,
            name: String(payload.attachment.name || 'file').slice(0, 120),
            size: Number(payload.attachment.size) || 0,
            mime: String(payload.attachment.mime || '').slice(0, 80),
          };
        }
        if (!text && !attachment) return;
        const msg = lsAddMessage(db, chat.id, this.me.id, text, attachment);
        saveLocalDb(db);
        // себе — сразу, остальным — через шину
        this.onEvent({ type: 'message', message: { ...msg, lastRead: chat.lastRead } });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        this.bus.post({ subtype: 'message', chatId: chat.id, message: msg });
        break;
      }
      case 'typing': {
        if (!this.me) return;
        this.bus.post({ subtype: 'typing', chatId: payload.chatId, userId: this.me.id, isTyping: !!payload.isTyping });
        break;
      }
      case 'read': {
        if (!this.me) return;
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        chat.lastRead[this.me.id] = lsNow();
        saveLocalDb(db);
        this.onEvent({ type: 'read', chatId: chat.id, by: this.me.id, lastRead: chat.lastRead });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        this.bus.post({ subtype: 'read', chatId: chat.id, by: this.me.id });
        break;
      }
      case 'history': {
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        this.onEvent({ type: 'history', chatId: chat.id, messages: (db.messages[chat.id] || []).map((m) => ({ ...m, lastRead: chat.lastRead })) });
        break;
      }
      case 'open_dm': {
        if (!this.me) return;
        const other = db.users[payload.userId];
        if (!other || other.id === this.me.id) return;
        const id = lsDmId(this.me.id, other.id);
        if (!db.chats[id]) {
          db.chats[id] = { id, type: 'dm', members: [this.me.id, other.id], lastRead: {}, createdAt: lsNow() };
          db.messages[id] = [];
          saveLocalDb(db);
          this.bus.post({ subtype: 'chat_created', chatId: id });
        }
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, db.chats[id], this.me.id) });
        this.onEvent({ type: 'open_chat', chatId: id });
        break;
      }
      case 'clear': {
        if (!this.me) return;
        const chat = db.chats[payload.chatId];
        if (!chat) return;
        db.messages[chat.id] = [];
        chat.lastRead = { [this.me.id]: lsNow() };
        saveLocalDb(db);
        this.onEvent({ type: 'chat_cleared', chatId: chat.id });
        this.onEvent({ type: 'chat_update', chat: lsChatSummary(db, chat, this.me.id) });
        this.bus.post({ subtype: 'chat_cleared', chatId: chat.id });
        break;
      }
    }
  }

  _finishAuth(user) {
    this.me = lsPublicUser(user);
    writePresence(user.id);
    const db = loadLocalDb();
    this.prevOnline = new Set(readOnline());
    this.onEvent({
      type: 'auth_ok',
      me: this.me,
      chats: lsChatsFor(db, user.id),
      users: Object.values(db.users).map(lsPublicUser),
      online: [...this.prevOnline],
    });
    // отдельным событием — чтобы вкладка сразу отрисовала онлайн-список
    this.onEvent({ type: 'online', online: [...this.prevOnline] });
  }
}

// Возможность использовать в Node для тестов
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { LocalTransport, loadLocalDb, saveLocalDb, readOnline, LS_DB_KEY };
}
