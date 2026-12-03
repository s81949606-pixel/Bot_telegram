// Тест локального движка (file:// режим): две «вкладки» общаются без сервера.
// Запуск: node test/local-e2e.js
const { LocalTransport, loadLocalDb, saveLocalDb } = require('../public/js/local-server.js');

let failures = 0;
const ok = (cond, label) => {
  console.log((cond ? '✅' : '❌') + ' ' + label);
  if (!cond) failures++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // чистая база
  saveLocalDb({ users: {}, chats: {}, messages: {} });

  const eventsA = [], eventsB = [];
  const tabA = new LocalTransport((e) => eventsA.push(e));
  const tabB = new LocalTransport((e) => eventsB.push(e));
  tabA.connect();
  tabB.connect();

  // --- регистрация Алисы (вкладка A) ---
  await tabA.send({ type: 'register', name: 'Алиса Локальная', username: 'alice_local', password: '1234' });
  ok(eventsA.some((e) => e.type === 'auth_ok' && e.me.username === 'alice_local'), 'вкладка A: Алиса зарегистрировалась (auth_ok)');

  // --- регистрация Боба (вкладка B) ---
  await tabB.send({ type: 'register', name: 'Боб Локальный', username: 'bob_local', password: 'abcd' });
  ok(eventsB.some((e) => e.type === 'auth_ok' && e.me.username === 'bob_local'), 'вкладка B: Боб зарегистрировался');
  await wait(200);
  ok(eventsA.some((e) => e.type === 'user_joined' && e.user.username === 'bob_local'), 'вкладка A узнала, что Боб появился (user_joined)');

  // --- онлайн-статусы ---
  await wait(1900); // тик presence
  ok(eventsA.some((e) => e.type === 'online' && e.online.includes('alice_local') && e.online.includes('bob_local')), 'вкладка A видит онлайн обоих');
  ok(eventsB.some((e) => e.type === 'online' && e.online.length >= 2), 'вкладка B тоже видит онлайн');

  // --- ошибки ---
  const errsA = () => eventsA.filter((e) => e.type === 'auth_error');
  await tabA.send({ type: 'register', name: 'Дубликат', username: 'bob_local', password: '9999' });
  ok(errsA().some((e) => e.field === 'username'), 'дубликат юзернейма отклонён в локальном режиме');
  await tabA.send({ type: 'login', username: 'alice_local', password: '0000' });
  ok(errsA().some((e) => e.form === 'login'), 'неверный пароль отклонён в локальном режиме');

  // --- общий чат ---
  await tabA.send({ type: 'message', chatId: 'main', text: 'Привет из вкладки A!' });
  await wait(250);
  ok(eventsB.some((e) => e.type === 'message' && e.message.text === 'Привет из вкладки A!' && e.message.from === 'alice_local'), 'вкладка B получила сообщение в общий чат');
  ok(eventsA.some((e) => e.type === 'message' && e.message.from === 'alice_local'), 'вкладка A получила своё же сообщение (эхо)');

  // --- typing по шине ---
  await tabB.send({ type: 'typing', chatId: 'main', isTyping: true });
  await wait(250);
  ok(eventsA.some((e) => e.type === 'typing' && e.user && e.user.id === 'bob_local'), 'вкладка A видит «Боб печатает»');

  // --- личка ---
  await tabA.send({ type: 'open_dm', userId: 'bob_local' });
  await wait(250);
  const openEv = eventsA.find((e) => e.type === 'open_chat');
  ok(!!openEv, 'личка создана в локальном режиме');
  const dmId = openEv.chatId;
  ok(eventsB.some((e) => e.type === 'chat_update' && e.chat.id === dmId), 'вкладка B узнала о личке');

  await tabA.send({ type: 'message', chatId: dmId, text: 'Это личка, Боб!' });
  await wait(250);
  ok(eventsB.some((e) => e.type === 'message' && e.message.chatId === dmId), 'вкладка B получила личное сообщение');

  // --- read / галочки ---
  await tabB.send({ type: 'read', chatId: dmId });
  await wait(250);
  ok(eventsA.some((e) => e.type === 'read' && e.chatId === dmId && e.by === 'bob_local'), 'вкладка A: событие прочтения');

  // --- история ---
  await tabB.send({ type: 'history', chatId: dmId });
  await wait(250);
  ok(eventsB.some((e) => e.type === 'history' && e.chatId === dmId && e.messages.length === 1), 'история лички');

  // --- очистка ---
  await tabA.send({ type: 'clear', chatId: dmId });
  await wait(250);
  ok(eventsB.some((e) => e.type === 'chat_cleared' && e.chatId === dmId), 'очистка доехала до вкладки B');

  // --- выход: Алиса офлайн ---
  tabA.close();
  await wait(400);
  ok(eventsB.some((e) => e.type === 'online' && !e.online.includes('alice_local')), 'после закрытия вкладки A Алиса офлайн у Боба');

  tabB.close();
  console.log(failures === 0 ? '\nВСЕ ЛОКАЛЬНЫЕ ТЕСТЫ ПРОШЛИ' : `\nПРОВАЛЕНО: ${failures}`);
  process.exit(failures ? 1 : 0);
})();
