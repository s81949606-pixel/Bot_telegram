// End-to-end тест: регистрация, логин, общий чат, личка
const WebSocket = require('ws');
const URL = 'ws://localhost:3000';

let failures = 0;
const ok = (cond, label) => {
  console.log((cond ? '✅' : '❌') + ' ' + label);
  if (!cond) failures++;
};

function client() {
  const ws = new WebSocket(URL);
  const c = { ws, events: [], me: null, errors: [] };
  ws.on('message', (raw) => {
    const data = JSON.parse(raw);
    c.events.push(data);
    if (data.type === 'auth_ok') c.me = data.me;
    if (data.type === 'auth_error') c.errors.push(data);
  });
  return c;
}
const send = (c, p) => c.ws.send(JSON.stringify(p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // --- регистрация ---
  const alice = client();
  await wait(150);
  send(alice, { type: 'register', name: 'Алиса Тест', username: 'alice_t', password: '1234' });
  const bob = client();
  await wait(350);
  send(bob, { type: 'register', name: 'Боб Тест', username: 'bob_t', password: 'abcd' });
  await wait(400);

  ok(alice.me && alice.me.name === 'Алиса Тест', 'Алиса зарегистрировалась');
  ok(bob.me && bob.me.username === 'bob_t', 'Боб зарегистрировался');
  ok(alice.events.some((e) => e.type === 'online' && e.online.includes('bob_t')), 'Алиса видит Боба онлайн');
  ok(alice.events.some((e) => e.type === 'auth_ok' && e.chats.some((c) => c.id === 'main')), 'у Алисы есть общий чат');

  // --- ошибки регистрации ---
  const bad = client();
  await wait(150);
  send(bad, { type: 'register', name: 'Клон', username: 'alice_t', password: '9999' });
  await wait(250);
  ok(bad.errors.some((e) => e.field === 'username'), 'дубликат юзернейма отклонён');

  // --- ошибка логина ---
  const wrong = client();
  await wait(150);
  send(wrong, { type: 'login', username: 'alice_t', password: '0000' });
  await wait(250);
  ok(wrong.errors.some((e) => e.form === 'login'), 'неверный пароль отклонён');

  // --- успешный логин ---
  send(wrong, { type: 'login', username: 'alice_t', password: '1234' });
  await wait(300);
  ok(wrong.me && wrong.me.username === 'alice_t', 'повторный логин Алисы успешен');
  wrong.ws.close();

  // --- сообщение в общий чат ---
  send(alice, { type: 'message', chatId: 'main', text: 'Привет всем!' });
  await wait(300);
  ok(bob.events.some((e) => e.type === 'message' && e.message.text === 'Привет всем!' && e.message.from === 'alice_t'), 'Боб получил сообщение в общем чате');
  ok(bob.events.some((e) => e.type === 'chat_update' && e.chat.unread >= 1), 'у Боба вырос счётчик непрочитанных');

  // --- typing ---
  send(bob, { type: 'typing', chatId: 'main', isTyping: true });
  await wait(200);
  ok(alice.events.some((e) => e.type === 'typing' && e.isTyping), 'Алиса видит «Боб печатает»');

  // --- личка ---
  send(alice, { type: 'open_dm', userId: 'bob_t' });
  await wait(300);
  const dmEv = alice.events.find((e) => e.type === 'open_chat');
  ok(!!dmEv, 'создана личка Алиса↔Боб');
  const dmId = dmEv.chatId;
  ok(bob.events.some((e) => e.type === 'chat_update' && e.chat.id === dmId), 'Боб получил уведомление о личке');

  send(alice, { type: 'message', chatId: dmId, text: 'Привет, Боб! Это личка' });
  await wait(300);
  ok(bob.events.some((e) => e.type === 'message' && e.message.chatId === dmId && e.message.text.includes('личка')), 'Боб получил личное сообщение');

  send(bob, { type: 'read', chatId: dmId });
  await wait(300);
  ok(alice.events.some((e) => e.type === 'read' && e.chatId === dmId && e.by === 'bob_t'), 'Алиса получила событие прочтения');

  send(bob, { type: 'history', chatId: dmId });
  await wait(200);
  ok(bob.events.some((e) => e.type === 'history' && e.chatId === dmId && e.messages.length === 1), 'история лички из 1 сообщения');

  // --- офлайн ---
  bob.ws.close();
  await wait(400);
  ok(alice.events.some((e) => e.type === 'online' && !e.online.includes('bob_t')), 'Алиса видит, что Боб офлайн');

  alice.ws.close();
  bad.ws.close();
  await wait(200);
  console.log(failures === 0 ? '\nВСЕ ТЕСТЫ ПРОШЛИ' : `\nПРОВАЛЕНО: ${failures}`);
  process.exit(failures ? 1 : 0);
})();
