import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBot } from '../bot/bot.js';
import { cacheSource } from '../bot/cache.js';
import { createRemoteStorages } from '../bot/remote.js';
import { createFileStorage, createUserStorages } from '../bot/storage.js';
import { createTelegram } from '../bot/telegram.js';
import { createDemoSource } from '../docs/demo.js';

const OWNER = 100;
const memory = () => {
  const users = new Map();
  return {
    ids: () => [...users.keys()],
    open(id) {
      if (!users.has(id)) users.set(id, {});
      const data = users.get(id);
      return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
    },
  };
};

function setup({ source = createDemoSource(), storages = memory(), file = '', fail = () => {} } = {}) {
  const calls = [];
  const telegram = {
    call: async (method, params) => {
      fail(params);
      calls.push({ method, ...params, message_id: calls.length + 1 });
      return { message_id: calls.length };
    },
    download: async () => file,
  };
  const bot = createBot({ telegram, source, storages, log: () => {} });
  /** Отправляет сообщение и возвращает ответы бота. */
  const say = async (text, extra = {}, chat = OWNER) => {
    const from = calls.length;
    await bot.handle({ message: { chat: { id: chat, type: 'private' }, text, ...extra } });
    return calls.slice(from);
  };
  const tick = async () => {
    const from = calls.length;
    await bot.tick();
    return calls.slice(from);
  };
  return { bot, calls, say, tick, source, storages };
}

test('у каждого пользователя свои статистика, настройки и слежение', async () => {
  const { say, tick } = setup();
  assert.match((await say('/start'))[0].text, /фаворит проигрывает/);
  await say('/start', {}, 200);
  await say('Проверить');
  await say('/favorite 1.5');
  await say('Слежение: выкл', {}, 200);
  const mine = (await say('Статистика')).at(-1);
  assert.equal(mine.chat_id, OWNER);
  assert.match(mine.text, /<b>Все<\/b>: 2/);
  const other = (await say('Статистика', {}, 200)).at(-1);
  assert.equal(other.chat_id, 200);
  assert.match(other.text, /<b>Все<\/b>: 0/);
  assert.match((await say('/favorite', {}, 200))[0].text, /не выше 2/);
  assert.equal(mine.reply_markup.keyboard[0][1], 'Слежение: выкл');
  assert.equal(other.reply_markup.keyboard[0][1], 'Слежение: вкл');
  assert.ok((await tick()).every((m) => m.chat_id === 200));
});

test('в группах бот молчит', async () => {
  const { say } = setup();
  assert.equal((await say('/start', { chat: { id: -5, type: 'group' } })).length, 0);
});

test('остановивший бота не мешает другим и получает сообщения после возвращения', async () => {
  let blocked = false;
  let attempts = 0;
  const { say, tick } = setup({ fail: (p) => {
    if (!blocked || p.chat_id !== OWNER) return;
    attempts++;
    throw Object.assign(new Error('blocked'), { code: 403 });
  } });
  await say('Слежение: выкл');
  await say('Слежение: выкл', {}, 200);
  blocked = true;
  assert.ok((await tick()).some((m) => m.chat_id === 200));
  assert.equal(attempts, 1);
  await tick();
  assert.equal(attempts, 1);
  blocked = false;
  assert.equal((await say('/start')).length, 1);
});

test('лишние сообщения одного человека не копятся, другим это не мешает', async () => {
  const { bot, calls } = setup();
  const send = (id) => bot.handle({ message: { chat: { id, type: 'private' }, text: '/start' } });
  await Promise.all([...Array(20).fill(OWNER), 200].map(send));
  assert.equal(calls.filter((c) => c.chat_id === OWNER).length, 5);
  assert.equal(calls.filter((c) => c.chat_id === 200).length, 1);
  await send(OWNER);
  assert.equal(calls.filter((c) => c.chat_id === OWNER).length, 6);
});

test('общий кэш: один запрос на всех, ошибки не запоминаются', async (t) => {
  let count = 0;
  let broken = true;
  const summary = async (id) => {
    count++;
    if (broken) throw new Error('сбой');
    return id;
  };
  const source = cacheSource({ summary });
  await assert.rejects(source.summary('1'));
  broken = false;
  assert.deepEqual(await Promise.all([source.summary('1'), source.summary('1'), source.summary('2')]), ['1', '1', '2']);
  assert.equal(count, 3);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  await source.summary('1');
  assert.equal(count, 4);
});

test('Telegram просит подождать: сообщение отправляется повторно', async () => {
  const answers = [{ ok: false, error_code: 429, parameters: { retry_after: 0 } }, { ok: true, result: 'ok' }];
  const telegram = createTelegram('T', async () => ({ json: async () => answers.shift() }));
  assert.equal(await telegram.call('sendMessage'), 'ok');
});

test('проверка, ввод кэфа ответом и статистика', async () => {
  const { say } = setup();
  await say('/start');
  const replies = await say('Проверить');
  assert.match(replies[1].text, /Демо Сити 0:1 Демо Юнайтед[\s\S]*83%[\s\S]*Ставить: крупная/);
  const card = replies.find((m) => m.text.includes('Ответьте на это сообщение'));
  assert.match(replies.at(-1).text, /Ставить: 1, пропустить: 1, без цены: 1/);

  const reply = { reply_to_message: { message_id: card.message_id } };
  assert.match((await say('5.5', reply))[0].text, /два числа/);
  assert.match((await say('3.5 1.75', reply))[0].text, /уже 5 угловых/);
  assert.match((await say('7,5 1,75', reply))[0].text, /Демо Норд: угловых больше 7.5[\s\S]*Записано/);
  assert.match((await say('7.5 1.75', reply))[0].text, /устарела/);

  const stats = (await say('Статистика')).at(-1).text;
  assert.match(stats, /<b>Ставить<\/b>: 2\nзашло 2/);
  assert.match(stats, /<b>Все<\/b>: 3/);
  assert.match((await say('Последние'))[0].text, /✅ зашло \(\+0.75\) Демо Норд/);
});

test('слежение: пишет один раз, без пропусков и слабых матчей', async () => {
  const { say, tick } = setup();
  assert.equal((await tick()).length, 0);
  await say('/start');
  assert.equal((await tick()).length, 0);
  assert.equal((await say('Слежение: выкл'))[0].reply_markup.keyboard[0][1], 'Слежение: вкл');
  const first = await tick();
  assert.equal(first.length, 2);
  assert.match(first[0].text, /Демо Сити/);
  assert.match(first[1].text, /Демо Норд[\s\S]*Ответьте/);
  const second = await tick();
  // Матч закончился: приходит итог ставки, но не новое уведомление и не пропущенный матч.
  assert.deepEqual(second.map((m) => m.text.split('\n')[0]), ['✅ зашло (+0.51) Демо Сити – Демо Юнайтед']);
});

test('устаревшая карточка не принимает кэф', async (t) => {
  const { say } = setup();
  await say('/start');
  const card = (await say('Проверить')).find((m) => m.text.includes('Ответьте'));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  assert.match((await say('7.5 1.75', { reply_to_message: { message_id: card.message_id } }))[0].text, /больше 10 минут/);
});

test('ручной итог кнопкой, чужое нажатие не меняет мою запись', async () => {
  const source = createDemoSource();
  const { bot, say, calls } = setup({ source });
  await say('/start');
  await say('Проверить');
  source.matches[0].final = [null, null];
  const ask = (await say('Последние')).find((m) => m.reply_markup.inline_keyboard);
  const press = (from) => bot.handle({ callback_query: { id: 'q', from: { id: from }, data: 'won:1', message: { message_id: ask.message_id, chat: { id: from, type: 'private' } } } });
  await press(200);
  assert.ok(!calls.some((c) => c.method === 'editMessageText'));
  assert.match((await say('Последние')).at(-1).text, /❓ проверить/);
  await press(OWNER);
  assert.match(calls.at(-1).text, /✅ зашло \(\+0.51\)/);
});

test('настройки и статистика переживают перезапуск', async () => {
  const first = setup();
  await first.say('/start');
  await first.say('/favorite 1,5');
  await first.say('Слежение: выкл');
  const second = setup({ storages: first.storages });
  assert.match((await second.say('/favorite'))[0].text, /не выше 1.5/);
  assert.equal((await second.tick()).length, 1);
});

test('перенос файла с сайта и ошибки', async () => {
  const bad = setup({ file: 'не json' });
  await bad.say('/start');
  assert.match((await bad.say(undefined, { document: { file_id: 'x' } }))[0].text, /не файл статистики/);
  const source = createDemoSource();
  source.liveMatches = async () => { throw new Error('нет ответа <ESPN>'); };
  const broken = setup({ source });
  await broken.say('/start');
  assert.match((await broken.say('Проверить')).at(-1).text, /Не получилось: нет ответа &lt;ESPN&gt;/);
});

test('токен не попадает в текст ошибки', async () => {
  const telegram = createTelegram('SECRET', async (url) => { throw new Error(url); });
  await assert.rejects(telegram.call('getMe'), (e) => !e.message.includes('SECRET') && !e.cause);
});

test('файл статистики сохраняется, повреждённый не затирается', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'bot-')), 'data', 'bot.json');
  createFileStorage(path).setItem('a', '1');
  assert.equal(createFileStorage(path).getItem('a'), '1');
  writeFileSync(path, '{сломан');
  assert.throws(() => createFileStorage(path), /Не читается/);
  assert.equal(readFileSync(path, 'utf8'), '{сломан');
});

test('у каждого пользователя свой файл', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'bot-')), 'users');
  createUserStorages(dir).open(100).setItem('a', '1');
  const storages = createUserStorages(dir);
  assert.deepEqual(storages.ids(), [100]);
  assert.equal(storages.open(200).getItem('a'), null);
});

test('база Upstash: данные переживают перезапуск и сбой записи, токен не попадает в ошибку', async () => {
  const hash = {};
  let failures = 1;
  const fetchFn = async (url, { body, headers }) => {
    assert.equal(headers.authorization, 'Bearer SECRET');
    const [name, , id, value] = JSON.parse(body);
    if (name === 'HGETALL') return { json: async () => ({ result: Object.entries(hash).flat() }) };
    if (failures-- > 0) throw new Error('SECRET');
    hash[id] = value;
    return { json: async () => ({ result: 1 }) };
  };
  const errors = [];
  const options = { url: 'https://db', token: 'SECRET', fetchFn, log: (m) => errors.push(m), retryMs: 1 };
  const first = await createRemoteStorages(options);
  first.open(100).setItem('a', '1');
  first.open(100).setItem('b', '2');
  first.open(200).setItem('a', '3');
  await first.flush();
  assert.deepEqual(errors, ['Upstash HSET: нет ответа']);
  const second = await createRemoteStorages(options);
  assert.deepEqual(second.ids(), [100, 200]);
  assert.deepEqual(['a', 'b'].map((k) => second.open(100).getItem(k)), ['1', '2']);
  assert.equal(second.open(300).getItem('a'), null);
});
