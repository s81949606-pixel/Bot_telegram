// ============================================================
//  TG-Style Messenger — сервер (Express + WebSocket + файлы)
// ============================================================
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
[DATA_DIR, UPLOAD_DIR].forEach((d) => fs.mkdirSync(d, { recursive: true }));

// ---------------- Хранилище (JSON-файл) ----------------
const dbPath = path.join(DATA_DIR, 'db.json');
let db = { users: {}, chats: {}, messages: {} };
try {
  db = Object.assign({ users: {}, chats: {}, messages: {} }, JSON.parse(fs.readFileSync(dbPath, 'utf8')));
} catch (_) { /* первый запуск */ }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, dbPath);
  }, 120);
}

const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => Date.now();

// Цвета аватаров — палитра Telegram
const AVATAR_COLORS = ['#e17076', '#eda86c', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];
const pickColor = (key) => {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

// Общий чат существует всегда
if (!db.chats.main) {
  db.chats.main = { id: 'main', type: 'group', title: 'Общий чат', members: [], lastRead: {}, createdAt: now() };
  db.messages.main = [];
  save();
}

function hashPass(salt, pass) {
  return crypto.createHash('sha256').update(salt + ':' + pass).digest('hex');
}

function registerUser(name, username, password) {
  const key = username.trim().toLowerCase();
  const salt = crypto.randomBytes(8).toString('hex');
  const user = {
    id: key,
    name: name.trim(),
    username: key,
    color: pickColor(key),
    salt,
    passHash: hashPass(salt, password),
    createdAt: now(),
  };
  db.users[key] = user;
  if (!db.chats.main.members.includes(key)) db.chats.main.members.push(key);
  save();
  return user;
}

function verifyLogin(username, password) {
  const key = String(username || '').trim().toLowerCase();
  const u = db.users[key];
  if (!u || !u.salt || u.passHash !== hashPass(u.salt, String(password))) return null;
  return u;
}

function publicUser(u) {
  return u ? { id: u.id, name: u.name, username: u.username || u.id, color: u.color } : null;
}

// Для личного чата: ключ из двух id (порядок неважен)
const dmId = (a, b) => 'dm_' + [a, b].sort().join('__');

function dmChat(a, b) {
  const id = dmId(a, b);
  if (!db.chats[id]) {
    db.chats[id] = { id, type: 'dm', members: [a, b], lastRead: {}, createdAt: now() };
    db.messages[id] = [];
    save();
  }
  return db.chats[id];
}

const MAX_HISTORY = 500;

function addMessage(chatId, fromId, text, attachment) {
  if (!db.messages[chatId]) db.messages[chatId] = [];
  const msg = { id: uid(), chatId, from: fromId, text: text || '', attachment: attachment || null, time: now() };
  db.messages[chatId].push(msg);
  if (db.messages[chatId].length > MAX_HISTORY) {
    db.messages[chatId] = db.messages[chatId].slice(-MAX_HISTORY);
  }
  const chat = db.chats[chatId];
  if (chat) chat.lastRead[fromId] = msg.time; // авторство = прочитано автором
  save();
  return msg;
}

function chatSummary(chat, viewerId) {
  const msgs = db.messages[chat.id] || [];
  const last = msgs[msgs.length - 1] || null;
  const myRead = chat.lastRead?.[viewerId] || 0;
  const unread = msgs.filter((m) => m.time > myRead && m.from !== viewerId).length;
  const base = {
    id: chat.id,
    type: chat.type,
    lastMessage: last || null,
    unread,
    lastRead: chat.lastRead || {},
  };
  if (chat.type === 'dm') {
    const otherId = chat.members.find((m) => m !== viewerId) || chat.members[0];
    return { ...base, user: publicUser(db.users[otherId]) || { id: otherId, name: 'Пользователь', color: '#999' } };
  }
  return { ...base, title: chat.title, members: chat.members.length };
}

function chatsFor(userId) {
  return Object.values(db.chats)
    .filter((c) => c.type === 'group' || c.members.includes(userId))
    .sort((a, b) => {
      const la = (db.messages[a.id] || []).slice(-1)[0]?.time || a.createdAt || 0;
      const lb = (db.messages[b.id] || []).slice(-1)[0]?.time || b.createdAt || 0;
      return lb - la;
    })
    .map((c) => chatSummary(c, userId));
}

// ---------------- HTTP ----------------
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).slice(0, 12).replace(/[^.\w-]/g, '');
    cb(null, uid() + ext);
  },
});
const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file' });
  res.json({
    url: '/uploads/' + req.file.filename,
    name: req.file.originalname,
    size: req.file.size,
    mime: req.file.mimetype,
  });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, users: Object.keys(db.users).length }));

// ---------------- WebSocket ----------------
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const clients = new Map(); // ws -> userId

const send = (ws, payload) => {
  if (ws.readyState === 1) ws.send(JSON.stringify(payload));
};
const onlineIds = () => [...new Set(clients.values())];
const broadcast = (payload, filter) => {
  for (const [ws, id] of clients) if (!filter || filter(id)) send(ws, payload);
};

// Успешный вход/регистрация: фиксируем сессию и раздаём данные
function completeAuth(ws, user) {
  clients.set(ws, user.id);
  send(ws, {
    type: 'auth_ok',
    me: publicUser(user),
    chats: chatsFor(user.id),
    users: Object.values(db.users).map(publicUser),
    online: onlineIds(),
  });
  broadcast({ type: 'online', online: onlineIds() });
  broadcast({ type: 'user_joined', user: publicUser(user) }, (id) => id !== user.id);
}
const pushChatToMembers = (chat, payloadFn) => {
  for (const [ws, id] of clients) {
    if (chat.members.includes(id) || chat.type === 'group') {
      const payload = payloadFn(id);
      if (payload) send(ws, payload);
    }
  }
};

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data || typeof data.type !== 'string') return;
    const meId = clients.get(ws);

    switch (data.type) {
      // ---------- Регистрация ----------
      case 'register': {
        const name = String(data.name || '').trim();
        const username = String(data.username || '').trim();
        const password = String(data.password || '');
        const fail = (field, error) => send(ws, { type: 'auth_error', form: 'register', field, error });

        if (!name || name.length > 60) return fail('name', 'Имя: от 1 до 60 символов');
        if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) return fail('username', 'Юзернейм: 3–30 символов, только a-z, 0-9 и _');
        if (password.length < 4 || password.length > 64) return fail('password', 'Пароль: от 4 до 64 символов');
        if (db.users[username.toLowerCase()]) return fail('username', 'Такой юзернейм уже занят');

        completeAuth(ws, registerUser(name, username, password));
        break;
      }
      // ---------- Вход ----------
      case 'login': {
        const user = verifyLogin(data.username, data.password);
        const silent = !!data.silent;
        if (!user) {
          return send(ws, { type: 'auth_error', form: 'login', field: null, silent, error: 'Неверный юзернейм или пароль' });
        }
        completeAuth(ws, user);
        break;
      }
      case 'typing': {
        if (!meId) return;
        const chat = db.chats[data.chatId];
        if (!chat) return;
        pushChatToMembers(chat, (id) =>
          id !== meId ? { type: 'typing', chatId: chat.id, user: publicUser(db.users[meId]), isTyping: !!data.isTyping } : null);
        break;
      }
      case 'message': {
        if (!meId) return;
        const chat = db.chats[data.chatId];
        if (!chat) return;
        const text = String(data.text || '').slice(0, 4000);
        let attachment = null;
        if (data.attachment && typeof data.attachment.url === 'string' && data.attachment.url.startsWith('/uploads/')) {
          attachment = {
            url: data.attachment.url,
            name: String(data.attachment.name || 'file').slice(0, 120),
            size: Number(data.attachment.size) || 0,
            mime: String(data.attachment.mime || '').slice(0, 80),
          };
        }
        if (!text.trim() && !attachment) return;
        const msg = addMessage(chat.id, meId, text.trim(), attachment);
        pushChatToMembers(chat, (id) => ({ type: 'message', message: { ...msg, lastRead: chat.lastRead } }));
        // обновить списки чатов у участников
        for (const [cws, id] of clients) {
          if (chat.members.includes(id) || chat.type === 'group') {
            send(cws, { type: 'chat_update', chat: chatSummary(chat, id) });
          }
        }
        break;
      }
      case 'history': {
        if (!meId) return;
        const chat = db.chats[data.chatId];
        if (!chat) return;
        send(ws, { type: 'history', chatId: chat.id, messages: (db.messages[chat.id] || []).map(m => ({ ...m, lastRead: chat.lastRead })) });
        break;
      }
      case 'open_dm': {
        if (!meId) return;
        const other = db.users[data.userId];
        if (!other || other.id === meId) return;
        const chat = dmChat(meId, other.id);
        send(ws, { type: 'chat_update', chat: chatSummary(chat, meId) });
        // и собеседнику тоже, если онлайн
        for (const [cws, id] of clients) if (id === other.id) send(cws, { type: 'chat_update', chat: chatSummary(chat, id) });
        send(ws, { type: 'open_chat', chatId: chat.id });
        break;
      }
      case 'read': {
        if (!meId) return;
        const chat = db.chats[data.chatId];
        if (!chat) return;
        chat.lastRead[meId] = now();
        save();
        pushChatToMembers(chat, (id) => ({ type: 'read', chatId: chat.id, by: meId, lastRead: chat.lastRead }));
        break;
      }
      case 'clear': {
        if (!meId) return;
        const chat = db.chats[data.chatId];
        if (!chat) return;
        db.messages[chat.id] = [];
        chat.lastRead = { [meId]: now() };
        save();
        pushChatToMembers(chat, () => ({ type: 'chat_cleared', chatId: chat.id }));
        for (const [cws, id] of clients) {
          if (chat.members.includes(id) || chat.type === 'group') {
            send(cws, { type: 'chat_update', chat: chatSummary(chat, id) });
          }
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    const had = clients.delete(ws);
    if (had) broadcast({ type: 'online', online: onlineIds() });
  });
});

// heartbeat: отбрасываем зависшие соединения
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { clients.delete(ws); ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Мессенджер запущен: http://0.0.0.0:${PORT}`);
});
