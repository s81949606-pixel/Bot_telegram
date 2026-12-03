/* ============================================================
   TG-Style Messenger — клиент
   ============================================================ */
'use strict';

// Режим: http(s):// — через сервер (WebSocket); file:// — локальный движок в браузере
const IS_LOCAL = location.protocol === 'file:';
let localTransport = null; // создаётся при старте, если IS_LOCAL

// ---------------- Состояние ----------------
const state = {
  me: null,
  ws: null,
  chats: new Map(),          // chatId -> chatSummary
  messages: new Map(),       // chatId -> [msg]
  users: new Map(),          // userId -> {id,name,color}
  online: new Set(),
  currentChatId: null,
  typingUsers: new Map(),    // chatId -> Map(userId -> {name, timer})
  muted: new Set(JSON.parse(localStorage.getItem('muted') || '[]')),
  tab: 'chats',
  chatSearch: null,
  reconnectDelay: 800,
  authMode: 'login',         // 'login' | 'register'
  reconnectAttempts: 0,
};

// ---------------- Хелперы ----------------
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmtTime = (t) => {
  const d = new Date(t);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
const fmtListTime = (t) => {
  const d = new Date(t), n = new Date();
  const sameDay = d.toDateString() === n.toDateString();
  const week = 7 * 24 * 3600 * 1000;
  if (sameDay) return fmtTime(t);
  if (n - d < week) return ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'][d.getDay()];
  return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getFullYear()).slice(2);
};
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const fmtDateSep = (t) => {
  const d = new Date(t), n = new Date();
  const yesterday = new Date(n); yesterday.setDate(n.getDate() - 1);
  if (d.toDateString() === n.toDateString()) return 'Сегодня';
  if (d.toDateString() === yesterday.toDateString()) return 'Вчера';
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '');
};
const fmtSize = (b) => {
  if (b < 1024) return b + ' Б';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' КБ';
  return (b / 1024 / 1024).toFixed(1) + ' МБ';
};

const chatTitle = (c) => (c.type === 'dm' ? (c.user ? c.user.name : 'Пользователь') : c.title);
const initials = (name) => String(name).trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

function numSuffix(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// Тост
let toastTimer = null;
function toast(text, ok = false, hold = 2200) {
  const el = $('#conn-toast');
  el.textContent = text;
  el.classList.toggle('ok', ok);
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), hold);
}

// Звук уведомления (маленький «блип»)
let audioCtx = null;
function blip() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = 880;
    g.gain.setValueAtTime(0.06, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.18);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.2);
  } catch (_) { /* звук недоступен */ }
}

// ---------------- Тема ----------------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('theme', theme);
  $('#menu-theme-icon').innerHTML = theme === 'dark' ? icon('sun') : icon('moon');
  $('#menu-theme-text').textContent = theme === 'dark' ? 'Светлая тема' : 'Тёмная тема';
}
const getTheme = () => document.documentElement.dataset.theme || 'light';

// ---------------- Сохранённые учётки ----------------
// sessionStorage — привязка к вкладке: разные вкладки = разные аккаунты.
// Это позволяет открыть вторую вкладку и войти под другим юзернеймом.
const getSavedCreds = () => {
  try { return JSON.parse(sessionStorage.getItem('creds')); } catch { return null; }
};
const saveCreds = (username, password) => sessionStorage.setItem('creds', JSON.stringify({ username, password }));
const clearCreds = () => sessionStorage.removeItem('creds');

// ---------------- Статус соединения (экран входа + приложение) ----------------
function setConnPill(s, text) {
  const pill = $('#conn-pill');
  pill.dataset.state = s;
  $('#conn-pill-text').textContent = text;
  pill.classList.toggle('hidden', false);
}

function showOfflineToast() {
  const t = $('#conn-toast');
  t.dataset.kind = 'offline';
  t.classList.remove('ok');
  t.textContent = 'Нет соединения. Переподключаем…';
  t.classList.remove('hidden');
}

// ---------------- Транспорт: WebSocket или локальный движок ----------------
function connect() {
  if (IS_LOCAL) {
    // работаем без сервера: «сервер» живёт в этой же вкладке,
    // а синхронизация между вкладками — через localStorage/BroadcastChannel
    localTransport = new LocalTransport(handleEvent);
    localTransport.connect();
    setConnPill('ok', 'Локальный режим — работает прямо в браузере');
    const creds = getSavedCreds();
    if (creds) {
      localTransport.send({ type: 'login', username: creds.username, password: creds.password, silent: true });
    }
    return;
  }

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(proto + '://' + location.host);
  state.ws = ws;

  ws.onopen = () => {
    state.reconnectDelay = 800;
    state.reconnectAttempts = 0;
    setConnPill('ok', 'Сервер на связи');

    // автоматический вход по сохранённым учёткам
    const creds = getSavedCreds();
    if (creds) {
      ws.send(JSON.stringify({ type: 'login', username: creds.username, password: creds.password, silent: true }));
    }

    const t = $('#conn-toast');
    if (!t.classList.contains('hidden') && t.dataset.kind === 'offline') {
      toast('Соединение восстановлено', true, 1600);
    }
  };

  ws.onmessage = (ev) => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    handleEvent(data);
  };

  ws.onclose = () => {
    const wasLogged = !!state.me;
    if (!wasLogged) setConnPill('err', 'Нет связи с сервером — повторяем…');
    else showOfflineToast();
    state.reconnectAttempts++;
    setTimeout(connect, state.reconnectDelay);
    state.reconnectDelay = Math.min(state.reconnectDelay * 1.6, 8000);
  };
}

const send = (payload) => {
  if (IS_LOCAL) {
    if (localTransport) localTransport.send(payload);
    return;
  }
  if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(payload));
};

// ---------------- Обработка событий сервера ----------------
function handleEvent(data) {
  switch (data.type) {
    case 'auth_ok': {
      const silentLogin = !!getSavedCreds() && $('#auth-screen').classList.contains('hidden');
      if (saveTempCreds) { saveCreds(saveTempCreds.username, saveTempCreds.password); saveTempCreds = null; }
      state.me = data.me;
      state.chats.clear(); state.users.clear();
      data.chats.forEach((c) => state.chats.set(c.id, c));
      data.users.forEach((u) => state.users.set(u.id, u));
      state.online = new Set(data.online);

      setAuthLoading(false);
      $('#auth-screen').classList.add('hidden');
      $('#app').classList.remove('hidden');

      renderChats();
      renderUsers();
      if (state.currentChatId) {
        const id = state.currentChatId;
        state.currentChatId = null;
        openChat(id);
      }
      if (!silentLogin) toast(state.me ? 'Привет, ' + state.me.name.split(' ')[0] + '! 👋' : 'Добро пожаловать!', true, 2000);
      break;
    }

    case 'auth_error': {
      setAuthLoading(false);
      if (data.silent) {
        // сохранённые учётки не подошли (пароль сменили/акк удалили) — показываем форму
        clearCreds();
        $('#app').classList.add('hidden');
        $('#auth-screen').classList.remove('hidden');
      }
      const form = data.form || state.authMode;
      if (form !== state.authMode) switchAuthMode(form, true);
      showAuthError(data.error || 'Ошибка входа');
      highlightField(data.field);
      break;
    }

    case 'online':
      state.online = new Set(data.online);
      renderUsers();
      renderChats();
      updateHeaderStatus();
      break;

    case 'user_joined':
      state.users.set(data.user.id, data.user);
      renderUsers();
      break;

    case 'chat_update': {
      const c = data.chat;
      state.chats.set(c.id, c);
      renderChats();
      break;
    }

    case 'open_chat':
      openChat(data.chatId);
      break;

    case 'history': {
      state.messages.set(data.chatId, data.messages);
      renderMessages(true);
      scrollBottom();
      break;
    }

    case 'message': {
      const m = data.message;
      const arr = state.messages.get(m.chatId);
      if (arr && !arr.some((x) => x.id === m.id)) {
        arr.push(m);
        if (m.chatId === state.currentChatId) {
          appendMessage(m, true);
          scrollBottom();
          send({ type: 'read', chatId: m.chatId });
        }
      }
      // звук + сброс «печатает»
      if (m.from !== state.me.id) {
        if (!state.muted.has(m.chatId)) blip();
        clearTyping(m.chatId, m.from);
      }
      break;
    }

    case 'read': {
      const arr = state.messages.get(data.chatId);
      if (arr) arr.forEach((m) => (m.lastRead = data.lastRead));
      if (data.chatId === state.currentChatId) updateTicks(data.lastRead);
      const chat = state.chats.get(data.chatId);
      if (chat) { chat.lastRead = data.lastRead; }
      renderChats();
      break;
    }

    case 'typing': {
      showTyping(data.chatId, data.user, data.isTyping);
      break;
    }

    case 'chat_cleared': {
      state.messages.set(data.chatId, []);
      if (data.chatId === state.currentChatId) renderMessages(true);
      renderChats();
      break;
    }
  }
}

// ---------------- Экран входа ----------------
function switchAuthMode(mode, instant = false) {
  if (mode === state.authMode) return;
  state.authMode = mode;
  const sw = $('#auth-switch');
  sw.dataset.mode = mode;
  sw.querySelectorAll('.auth-switch-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.mode === mode));
  const forms = { login: $('#login-form'), register: $('#register-form') };
  Object.entries(forms).forEach(([k, f]) => {
    f.classList.toggle('hidden', k !== mode);
    if (!instant && k === mode) { f.style.animation = 'none'; void f.offsetHeight; f.style.animation = ''; }
  });
  clearAuthError();
}

function showAuthError(text) {
  const el = $('#auth-error');
  el.textContent = text;
  el.classList.remove('shake'); void el.offsetHeight; el.classList.add('shake');
}
function clearAuthError() { $('#auth-error').textContent = ''; }

function highlightField(field) {
  ['login-username', 'login-password', 'reg-name', 'reg-username', 'reg-password', 'reg-password2']
    .forEach((id) => { const el = document.getElementById(id); if (el) el.style.borderColor = ''; });
  if (!field) return;
  const map = {
    name: 'reg-name', username: state.authMode === 'login' ? 'login-username' : 'reg-username',
    password: state.authMode === 'login' ? 'login-password' : 'reg-password',
  };
  const el = document.getElementById(map[field] || '');
  if (el) { el.style.borderColor = 'var(--danger)'; el.focus(); }
}

function setAuthLoading(on, form) {
  const f = form || (state.authMode === 'login' ? '#login-form' : '#register-form');
  const btn = $(f + ' .auth-btn');
  if (btn) btn.classList.toggle('loading', on);
}

// ---------------- Рендер списка чатов ----------------
function renderChats() {
  const list = $('#chat-list');
  const q = ($('#search-input').value || '').trim().toLowerCase();

  let chats = [...state.chats.values()].sort((a, b) => (b.lastMessage?.time || 0) - (a.lastMessage?.time || 0));
  if (q) chats = chats.filter((c) => chatTitle(c).toLowerCase().includes(q));

  list.innerHTML = chats.map((c) => {
    const name = chatTitle(c);
    const last = c.lastMessage;
    let preview = 'Нет сообщений';
    if (last) {
      const who = last.from === state.me.id ? 'Вы: ' : (c.type === 'group' ? (state.users.get(last.from)?.name || '').split(' ')[0] + ': ' : '');
      preview = who + (last.text || (last.attachment ? (last.attachment.mime.startsWith('image/') ? 'Фотография' : 'Файл') : ''));
    }
    const online = c.type === 'dm' && c.user && state.online.has(c.user.id);
    const color = c.type === 'dm' ? (c.user?.color || '#999') : '#65aadd';
    return `
      <div class="chat-item ${c.id === state.currentChatId ? 'active' : ''}" data-chat="${c.id}">
        <div class="avatar" style="background:${color}">
          ${c.type === 'group' ? icon('users') : esc(initials(name))}
          ${online ? '<span class="online-dot"></span>' : ''}
        </div>
        <div class="chat-item-body">
          <div class="chat-item-top">
            <div class="chat-item-name">${esc(name)}</div>
            <div class="chat-item-time">${last ? fmtListTime(last.time) : ''}</div>
          </div>
          <div class="chat-item-bottom">
            <div class="chat-item-msg">${esc(preview)}</div>
            ${state.muted.has(c.id) ? `<span class="dot-mute">${icon('bellOff')}</span>` : ''}
            ${c.unread ? `<span class="unread-badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}
          </div>
        </div>
      </div>`;
  }).join('') || `<div style="text-align:center;color:var(--text-3);padding:30px 10px;font-size:14px">Ничего не найдено</div>`;
}

// ---------------- Рендер вкладки «Пользователи» ----------------
function renderUsers() {
  const q = ($('#search-input').value || '').trim().toLowerCase();
  let users = [...state.users.values()].filter((u) => u.id !== state.me?.id);
  users.sort((a, b) => (state.online.has(b.id) ? 1 : 0) - (state.online.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name));
  if (q) users = users.filter((u) => u.name.toLowerCase().includes(q) || (u.username || '').includes(q));

  $('#online-count').textContent = Math.max(state.online.size - 1, 0) || '';

  $('#user-list').innerHTML = users.map((u) => {
    const on = state.online.has(u.id);
    return `
      <div class="chat-item" data-user="${u.id}">
        <div class="avatar" style="background:${u.color}">
          ${esc(initials(u.name))}
          ${on ? '<span class="online-dot"></span>' : ''}
        </div>
        <div class="chat-item-body">
          <div class="chat-item-name">${esc(u.name)}</div>
          <div class="user-sub ${on ? 'online' : ''}">${on ? 'в сети' : '@' + esc(u.username || u.id)}</div>
        </div>
      </div>`;
  }).join('') || `<div style="text-align:center;color:var(--text-3);padding:30px 10px;font-size:14px">Здесь появятся пользователи —<br/>зарегистрируй второй аккаунт с другого браузера!<br/>(или инкогнито окна)</div>`;
}

// ---------------- Открытие чата ----------------
function openChat(chatId) {
  const chat = state.chats.get(chatId);
  if (!chat) return;
  state.currentChatId = chatId;
  closePopover(); closeDropdowns();

  $('#empty-chat').classList.add('hidden');
  $('#chat-header').classList.remove('hidden');
  $('#composer').classList.remove('hidden');
  document.body.classList.add('chat-open');

  const title = chatTitle(chat);
  const color = chat.type === 'dm' ? (chat.user?.color || '#999') : '#65aadd';
  const pa = $('#peer-avatar');
  pa.innerHTML = chat.type === 'group' ? icon('users') : esc(initials(title));
  pa.style.background = color;
  pa.classList.remove('ring'); void pa.offsetHeight; pa.classList.add('ring');
  $('#peer-name').textContent = title;
  updateHeaderStatus();

  if (!state.messages.has(chatId)) send({ type: 'history', chatId });
  else { renderMessages(true); scrollBottom(); }

  send({ type: 'read', chatId });
  chat.unread = 0;
  renderChats();
  $('#msg-input').focus();
}

function updateHeaderStatus() {
  const chat = state.chats.get(state.currentChatId);
  if (!chat) return;
  const st = $('#peer-status');

  const typing = state.typingUsers.get(chat.id);
  if (typing && typing.size) {
    st.className = 'peer-status typing';
    st.textContent = chat.type === 'dm'
      ? 'печатает…'
      : [...typing.values()].map((t) => t.name).join(', ') + ' печатает…';
    return;
  }

  if (chat.type === 'dm') {
    const on = chat.user && state.online.has(chat.user.id);
    const un = chat.user?.username ? '@' + chat.user.username : '';
    st.className = 'peer-status' + (on ? ' online' : '');
    st.textContent = on ? 'в сети' : 'не в сети' + (un ? ' · ' + un : '');
  } else {
    const onCount = state.online.size || 0;
    st.className = 'peer-status';
    st.textContent = `${chat.members} участник${numSuffix(chat.members, '', 'а', 'ов')} · ${onCount} в сети`;
  }
}

function showTyping(chatId, user, isTyping) {
  if (!state.typingUsers.has(chatId)) state.typingUsers.set(chatId, new Map());
  const map = state.typingUsers.get(chatId);

  if (isTyping) {
    clearTimeout(map.get(user.id)?.timer);
    map.set(user.id, {
      name: user.name,
      timer: setTimeout(() => { map.delete(user.id); refreshTypingUI(chatId); }, 3200),
    });
  } else {
    clearTimeout(map.get(user.id)?.timer);
    map.delete(user.id);
  }
  refreshTypingUI(chatId);
}

function clearTyping(chatId, userId) {
  const map = state.typingUsers.get(chatId);
  if (map) { clearTimeout(map.get(userId)?.timer); map.delete(userId); refreshTypingUI(chatId); }
}

function refreshTypingUI(chatId) {
  if (chatId !== state.currentChatId) return;
  updateHeaderStatus();
  const ind = $('#typing-indicator');
  if (ind) ind.remove();
}

// ---------------- Рендер сообщений ----------------
const isMy = (m) => m.from === state.me.id;

function msgReadState(m) {
  if (!isMy(m)) return null;
  const lr = m.lastRead || {};
  return Object.entries(lr).some(([uid2, t]) => uid2 !== state.me.id && t >= m.time);
}

function attachmentHtml(a) {
  if (!a) return '';
  if (a.mime && a.mime.startsWith('image/')) {
    return `<img class="msg-img" src="${esc(a.url)}" alt="${esc(a.name)}" onclick="window.open('${esc(a.url)}','_blank')" loading="lazy"/>`;
  }
  return `
    <a class="msg-file" href="${esc(a.url)}" target="_blank" download="${esc(a.name)}">
      <span class="msg-file-icon">${icon('file')}</span>
      <span>
        <span class="msg-file-name">${esc(a.name)}</span><br/>
        <span class="msg-file-size">${fmtSize(a.size || 0)}</span>
      </span>
    </a>`;
}

function messageHtml(m) {
  const my = isMy(m);
  const chat = state.chats.get(m.chatId);
  const sender = state.users.get(m.from);
  const read = msgReadState(m);
  const showSender = !my && chat && chat.type === 'group';
  const text = m.text ? `<div class="msg-text">${highlight(esc(m.text))}</div>` : '';
  return `
    <div class="msg-row ${my ? 'out' : 'in'}" data-mid="${m.id}">
      <div class="msg">
        ${showSender ? `<div class="msg-sender" style="color:${sender?.color || 'var(--accent)'}">${esc(sender?.name || 'Пользователь')}</div>` : ''}
        ${attachmentHtml(m.attachment)}
        ${text}
        <span class="msg-meta">${fmtTime(m.time)}${my ? `<span class="ticks ${read ? 'read' : ''}">${read ? icon('checks') : icon('check')}</span>` : ''}</span>
      </div>
    </div>`;
}

function highlight(escapedText) {
  const q = state.chatSearch;
  if (!q) return escapedText;
  const qEsc = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escapedText.replace(new RegExp('(' + qEsc + ')', 'gi'), '<mark>$1</mark>');
}

function renderMessages(full) {
  const chatId = state.currentChatId;
  if (!chatId) return;
  const msgs = (state.messages.get(chatId) || [])
    .filter((m) => !state.chatSearch || m.text.toLowerCase().includes(state.chatSearch.toLowerCase()));

  let html = '';
  let lastDay = '';
  for (const m of msgs) {
    const day = new Date(m.time).toDateString();
    if (day !== lastDay) { lastDay = day; html += `<div class="date-sep">${fmtDateSep(m.time)}</div>`; }
    html += messageHtml(m);
  }
  $('#messages').innerHTML = html || `<div style="text-align:center;color:var(--text-3);margin-top:40px;font-size:14px">Нет сообщений.<br/>Напиши первым!</div>`;
}

function appendMessage(m) {
  const list = $('#messages');
  const day = new Date(m.time).toDateString();
  const seps = list.querySelectorAll('.date-sep');
  const lastSep = seps.length ? seps[seps.length - 1].dataset.day : null;
  if (lastSep !== day) {
    const div = document.createElement('div');
    div.className = 'date-sep';
    div.dataset.day = day;
    div.textContent = fmtDateSep(m.time);
    list.appendChild(div);
  }
  list.insertAdjacentHTML('beforeend', messageHtml(m));
}

function updateTicks(lastRead) {
  const arr = state.messages.get(state.currentChatId) || [];
  for (const m of arr) {
    if (!isMy(m)) continue;
    const read = Object.entries(lastRead || {}).some(([uid2, t]) => uid2 !== state.me.id && t >= m.time);
    const el = document.querySelector(`.msg-row[data-mid="${m.id}"] .ticks`);
    if (el) {
      el.classList.toggle('read', read);
      el.innerHTML = read ? icon('checks') : icon('check');
    }
  }
}

function scrollBottom() {
  const el = $('#messages');
  el.scrollTop = el.scrollHeight;
}

// ---------------- Отправка ----------------
function sendMessage() {
  const input = $('#msg-input');
  const text = input.value.trim();
  const chatId = state.currentChatId;
  if (!chatId || !text) return;
  send({ type: 'message', chatId, text });
  input.value = '';
  autoGrow();
  send({ type: 'typing', chatId, isTyping: false });
  typingSent = false;
  input.focus();
}

let typingSent = false;
let typingIdle = null;
function onInput() {
  autoGrow();
  const chatId = state.currentChatId;
  if (!chatId) return;
  if (!typingSent) {
    typingSent = true;
    send({ type: 'typing', chatId, isTyping: true });
  }
  clearTimeout(typingIdle);
  typingIdle = setTimeout(() => {
    typingSent = false;
    send({ type: 'typing', chatId, isTyping: false });
  }, 2200);
}

function autoGrow() {
  const el = $('#msg-input');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 132) + 'px';
}

// ---------------- Вложения ----------------
async function uploadFile(file) {
  const btn = $('#attach-btn');
  btn.classList.add('loading');
  try {
    let meta;
    if (IS_LOCAL) {
      // без сервера: файл ложим в сообщение как data-URL (картинки до ~700 КБ — идеально)
      meta = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ url: reader.result, name: file.name, size: file.size, mime: file.type || 'application/octet-stream' });
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    } else {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      if (!res.ok) throw new Error('upload failed');
      meta = await res.json();
    }
    send({ type: 'message', chatId: state.currentChatId, text: $('#msg-input').value.trim(), attachment: meta });
    $('#msg-input').value = '';
    autoGrow();
  } catch (e) {
    toast('Не удалось загрузить файл');
  } finally {
    btn.classList.remove('loading');
    $('#file-input').value = '';
  }
}

// ---------------- Эмодзи ----------------
const EMOJIS = ['😀','😁','😂','🤣','😊','😍','😘','😉','😎','🤔','🙃','😴','😢','😭','😡','🥺','😱','🤗','🤩','😇',
  '👍','👎','👏','🙌','🤝','👋','✌️','🤞','💪','🖐️',
  '❤️','🔥','🎉','✨','💯','⭐','🌙','☀️','🌈','☁️',
  '🍕','🍔','🍩','☕','🎂','🍓','🥑','🍉',
  '🐱','🐶','🦊','🐼','🐸','🐢','🦄','🐝',
  '🚀','✈️','🚗','⚽','🏀','🎮','🎧','📚','💡','🔒','✅','❌','⏰','📎'];
function buildEmoji() {
  $('#emoji-popover').innerHTML = EMOJIS.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join('');
}
function closePopover() { $('#emoji-popover').classList.add('hidden'); closeChatSearch(); }

// ---------------- Меню/дропдауны ----------------
function toggleDropdown(el, anchor) {
  const hidden = el.classList.contains('hidden');
  closeDropdowns();
  if (hidden) {
    const r = anchor.getBoundingClientRect();
    el.classList.remove('hidden');
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.min(r.left, innerWidth - w - 10) + 'px';
    el.style.top = Math.min(r.bottom + 6, innerHeight - h - 10) + 'px';
  }
}
function closeDropdowns() {
  $('#menu-dropdown').classList.add('hidden');
  $('#chat-dropdown').classList.add('hidden');
}

function syncMuteMenu() {
  const mutedCur = state.muted.has(state.currentChatId);
  $('#chat-mute-icon').innerHTML = mutedCur ? icon('bell') : icon('bellOff');
  $('#chat-mute-text').textContent = mutedCur ? 'Включить звук' : 'Без звука';
}

// ---------------- Поиск по чату ----------------
function openChatSearch() {
  const header = $('#chat-header');
  if (!header.querySelector('.chat-search-box')) {
    const box = document.createElement('div');
    box.className = 'chat-search-box';
    box.innerHTML = `<input id="chat-search-input" placeholder="Поиск сообщений…"/><button class="icon-btn" id="chat-search-close" style="width:34px;height:34px">${icon('close')}</button>`;
    $('#peer-info').classList.add('hidden');
    header.insertBefore(box, $('.chat-actions'));
    box.querySelector('input').focus();
    box.querySelector('input').addEventListener('input', (e) => {
      state.chatSearch = e.target.value.trim() || null;
      renderMessages();
    });
    box.querySelector('#chat-search-close').addEventListener('click', closeChatSearch);
  }
}
function closeChatSearch() {
  const box = $('.chat-search-box');
  if (box) { box.remove(); $('#peer-info').classList.remove('hidden'); }
  if (state.chatSearch) { state.chatSearch = null; renderMessages(); }
}

// ---------------- Инициализация ----------------
function initIcons() {
  $('#auth-logo').innerHTML = '<svg viewBox="0 0 64 64"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#37aee2"/><stop offset="1" stop-color="#1e96c8"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#lg)"/><path d="M26.8 38.2l-1.5 10.9c1.3 0 1.9-.6 2.6-1.3l6.1-5.8 12.7 9.3c2.3 1.3 4 .6 4.7-2.2L60 16.7c.8-3.4-1.3-4.7-3.6-3.9L4.6 29.4c-3.4 1.3-3.3 3.2-.6 4l12.7 4 29.5-16.6c1.4-.8 2.7-.4 1.6.5l-21 16.9z" fill="#fff"/></svg>';
  $('#menu-btn').innerHTML = icon('menu');
  $('#search-icon').innerHTML = icon('search');
  $('#new-chat-btn').innerHTML = icon('edit');
  $('#back-btn').innerHTML = icon('back');
  $('#call-btn').innerHTML = icon('phone');
  $('#chat-search-btn').innerHTML = icon('search');
  $('#chat-more-btn').innerHTML = icon('more');
  $('#emoji-btn').innerHTML = icon('smile');
  $('#attach-btn').innerHTML = icon('attach');
  $('#send-btn').innerHTML = icon('send');
  $('#menu-about-icon').innerHTML = icon('info');
  $('#menu-logout-icon').innerHTML = icon('logout');
  $('#chat-clear-icon').innerHTML = icon('trash');

  const bubbles = $('#auth-bubbles');
  let bh = '';
  for (let i = 0; i < 14; i++) {
    const size = 20 + Math.random() * 90;
    bh += `<span style="width:${size}px;height:${size}px;left:${Math.random() * 100}%;animation-duration:${9 + Math.random() * 14}s;animation-delay:-${Math.random() * 12}s"></span>`;
  }
  bubbles.innerHTML = bh;
}

function bindEvents() {
  // --- выбор режима «Вход / Создать аккаунт» ---
  document.querySelectorAll('.auth-switch-btn').forEach((b) =>
    b.addEventListener('click', () => switchAuthMode(b.dataset.mode)));

  // --- вход ---
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const username = $('#login-username').value.trim();
    const password = $('#login-password').value;
    if (!username || !password) return showAuthError('Заполни оба поля');
    clearAuthError();
    setAuthLoading(true, '#login-form');
    saveTempCreds = { username, password };
    send({ type: 'login', username, password });
  });

  // --- регистрация ---
  $('#register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#reg-name').value.trim();
    const username = $('#reg-username').value.trim();
    const password = $('#reg-password').value;
    const password2 = $('#reg-password2').value;

    if (!name) return showAuthError('Укажи имя'), highlightField('name');
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) { showAuthError('Юзернейм: 3–30 символов, только a-z, 0-9 и _'); return highlightField('username'); }
    if (password.length < 4) { showAuthError('Пароль — минимум 4 символа'); return highlightField('password'); }
    if (password !== password2) { showAuthError('Пароли не совпадают'); highlightField('password'); return; }

    clearAuthError();
    setAuthLoading(true, '#register-form');
    saveTempCreds = { username, password };
    send({ type: 'register', name, username, password });
  });

  // вкладки
  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      state.tab = t.dataset.tab;
      $('#chat-list').classList.toggle('hidden', state.tab !== 'chats');
      $('#user-list').classList.toggle('hidden', state.tab !== 'users');
    }));

  // поиск
  $('#search-input').addEventListener('input', () => {
    state.tab === 'chats' ? renderChats() : renderUsers();
  });

  // открытие чата из списка
  $('#chat-list').addEventListener('click', (e) => {
    const item = e.target.closest('[data-chat]');
    if (item) openChat(item.dataset.chat);
  });
  $('#user-list').addEventListener('click', (e) => {
    const item = e.target.closest('[data-user]');
    if (item) {
      send({ type: 'open_dm', userId: item.dataset.user });
      $('#tab-chats').click();
    }
  });

  // новый чат -> вкладка пользователей
  $('#new-chat-btn').addEventListener('click', () => $('#tab-users').click());

  // композер
  $('#send-btn').addEventListener('click', sendMessage);
  $('#msg-input').addEventListener('input', onInput);
  $('#msg-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  // вложения
  $('#attach-btn').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) uploadFile(f);
  });

  // эмодзи
  $('#emoji-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#emoji-popover').classList.toggle('hidden');
  });
  $('#emoji-popover').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-e]');
    if (!b) return;
    const input = $('#msg-input');
    const pos = input.selectionStart ?? input.value.length;
    input.value = input.value.slice(0, pos) + b.dataset.e + input.value.slice(input.selectionEnd ?? pos);
    input.focus();
    input.selectionStart = input.selectionEnd = pos + b.dataset.e.length;
    onInput();
  });

  // меню слева
  $('#menu-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleDropdown($('#menu-dropdown'), e.currentTarget);
  });
  $('#menu-theme').addEventListener('click', () => {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
    closeDropdowns();
  });
  $('#menu-about').addEventListener('click', () => {
    toast('Messenger — демо веб-мессенджер в стиле Telegram');
    closeDropdowns();
  });
  $('#menu-logout').addEventListener('click', () => {
    clearCreds();
    location.reload();
  });

  // шапка чата
  $('#back-btn').addEventListener('click', () => {
    document.body.classList.remove('chat-open');
    state.currentChatId = null;
    renderChats();
  });
  $('#chat-more-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    syncMuteMenu();
    toggleDropdown($('#chat-dropdown'), e.currentTarget);
  });
  $('#chat-mute').addEventListener('click', () => {
    const id = state.currentChatId;
    if (!id) return;
    state.muted.has(id) ? state.muted.delete(id) : state.muted.add(id);
    localStorage.setItem('muted', JSON.stringify([...state.muted]));
    renderChats();
    closeDropdowns();
  });
  $('#chat-clear').addEventListener('click', () => {
    const id = state.currentChatId;
    if (!id) return;
    if (confirm('Очистить историю этого чата у всех участников?')) {
      send({ type: 'clear', chatId: id });
    }
    closeDropdowns();
  });
  $('#chat-search-btn').addEventListener('click', openChatSearch);
  $('#call-btn').addEventListener('click', () => toast('Звонки появятся в следующей версии'));

  // общие клики — закрыть поповеры
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#emoji-popover') && !e.target.closest('#emoji-btn')) closePopover();
    if (!e.target.closest('.dropdown') && !e.target.closest('#menu-btn') && !e.target.closest('#chat-more-btn')) closeDropdowns();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closePopover(); closeDropdowns(); }
  });
}

// временные учётки, введённые только что в форме (сохраним после auth_ok)
let saveTempCreds = null;

// ---------------- Старт ----------------
applyTheme(localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
initIcons();
buildEmoji();
bindEvents();

// file:// — работаем в локальном режиме (LocalTransport), баннер не нужен
// http(s):// — подключаемся к серверу по WebSocket
connect();

// если есть сохранённая учётка — сразу пробуем войти молча
{
  const creds = getSavedCreds();
  if (creds) {
    $('#auth-sub').textContent = 'С возвращением…';
  } else {
    $('#login-username').focus();
  }
}
