// Быстрый end-to-end тест: 2 клиента, общий чат, личка
const WebSocket = require('ws');
const URL = 'ws://localhost:3000';

let failures = 0;
const ok = (cond, label) => {
  console.log((cond ? '✅' : '❌') + ' ' + label);
  if (!cond) failures++;
};

function client(name) {
  const ws = new WebSocket(URL);
  const c = { ws, name, events: [], me: null };
  ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', name })));
  ws.on('message', (raw) => {
    const data = JSON.parse(raw);
    c.events.push(data);
    if (data.type === 'auth_ok') c.me = data.me;
  });
  return c;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const alice = client('Алиса Тест');
  const bob = client('Боб Тест');
  await wait(500);

  ok(alice.me && alice.me.name === 'Алиса Тест', 'Алиса авторизовалась');
  ok(bob.me && bob.me.name === 'Боб Тест', 'Боб авторизовался');
  ok(alice.events.some((e) => e.type === 'online' && e.online.includes('боб тест')), 'Алиса видит Боба онлайн');
  ok(alice.events.some((e) => e.type === 'auth_ok' && e.chats.some((c) => c.id === 'main')), 'у Алисы есть общий чат');

  // сообщение в общий чат
  alice.ws.send(JSON.stringify({ type: 'message', chatId: 'main', text: 'Привет всем!' }));
  await wait(300);
  ok(bob.events.some((e) => e.type === 'message' && e.message.text === 'Привет всем!' && e.message.from === 'алиса тест'), 'Боб получил сообщение в общем чате');
  ok(bob.events.some((e) => e.type === 'chat_update' && e.chat.unread >= 1), 'У Боба вырос счётчик непрочитанных');

  // typing
  bob.ws.send(JSON.stringify({ type: 'typing', chatId: 'main', isTyping: true }));
  await wait(200);
  ok(alice.events.some((e) => e.type === 'typing' && e.isTyping), 'Алиса видит «Боб печатает»');

  // личка
  alice.ws.send(JSON.stringify({ type: 'open_dm', userId: 'боб тест' }));
  await wait(300);
  const dmEv = alice.events.find((e) => e.type === 'open_chat');
  ok(!!dmEv, 'Создана личка Алиса↔Боб');
  const dmId = dmEv.chatId;
  ok(bob.events.some((e) => e.type === 'chat_update' && e.chat.id === dmId), 'Боб получил уведомление о личке');

  alice.ws.send(JSON.stringify({ type: 'message', chatId: dmId, text: 'Привет, Боб! Это личка' }));
  await wait(300);
  ok(bob.events.some((e) => e.type === 'message' && e.message.chatId === dmId && e.message.text.includes('личка')), 'Боб получил личное сообщение');

  // прочитано -> галочки
  bob.ws.send(JSON.stringify({ type: 'read', chatId: dmId }));
  await wait(300);
  ok(alice.events.some((e) => e.type === 'read' && e.chatId === dmId && e.by === 'боб тест'), 'Алиса получила событие прочтения');

  // история
  bob.ws.send(JSON.stringify({ type: 'history', chatId: dmId }));
  await wait(200);
  ok(bob.events.some((e) => e.type === 'history' && e.chatId === dmId && e.messages.length === 1), 'История лички из 1 сообщения');

  // офлайн
  bob.ws.close();
  await wait(400);
  ok(alice.events.some((e) => e.type === 'online' && !e.online.includes('боб тест')), 'Алиса видит, что Боб офлайн');

  alice.ws.close();
  await wait(200);
  console.log(failures === 0 ? '\nВСЕ ТЕСТЫ ПРОШЛИ' : `\nПРОВАЛЕНО: ${failures}`);
  process.exit(failures ? 1 : 0);
})();
