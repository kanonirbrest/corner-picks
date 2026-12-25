import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createDemoSource } from '../docs/demo.js';
import { createSource } from '../docs/source.js';
import { createBot } from './bot.js';
import { cacheSource } from './cache.js';
import { createRemoteStorages } from './remote.js';
import { createUserStorages } from './storage.js';
import { createTelegram } from './telegram.js';

const TICK = 3 * 60_000;
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const demo = process.env.DEMO === '1';
const { PORT, RENDER, RENDER_EXTERNAL_URL, UPSTASH_REDIS_REST_URL: dbUrl, UPSTASH_REDIS_REST_TOKEN: dbToken } = process.env;
if (!token) {
  console.error('Впишите TELEGRAM_BOT_TOKEN в файл .env. Токен выдаёт @BotFather в Telegram.');
  process.exit(1);
}
if (RENDER && !(dbUrl && dbToken)) {
  console.error('Нужны UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN: на Render файлы не сохраняются.');
  process.exit(1);
}

// Render проверяет, что сервис отвечает по HTTP.
if (PORT) createServer((req, res) => res.end('ok')).listen(PORT, '0.0.0.0');

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const telegram = createTelegram(token);
const dir = fileURLToPath(new URL(`../data/${demo ? 'users-demo' : 'users'}`, import.meta.url));

let bot;
try {
  const storages = dbUrl && !demo ? await createRemoteStorages({ url: dbUrl.trim(), token: dbToken?.trim() }) : createUserStorages(dir);
  bot = createBot({ telegram, source: demo ? createDemoSource() : cacheSource(createSource()), storages });
  // При остановке даём изменениям сохраниться.
  process.once('SIGTERM', async () => {
    await Promise.race([storages.flush?.(), sleep(20_000)]);
    process.exit(0);
  });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

try {
  const me = await telegram.call('getMe');
  await telegram.call('setMyCommands', { commands: [
    { command: 'check', description: 'Проверить матчи' },
    { command: 'watch', description: 'Включить или выключить слежение' },
    { command: 'stats', description: 'Статистика' },
    { command: 'last', description: 'Последние ставки' },
    { command: 'favorite', description: 'Максимальный кэф фаворита' },
  ] });
  console.log(`Бот запущен${demo ? ' (демо)' : ''}: https://t.me/${me.username}`);
} catch (e) {
  console.error(e.code === 401 ? 'Telegram не принял токен. Проверьте TELEGRAM_BOT_TOKEN в .env.' : e.message);
  process.exit(1);
}

(async () => {
  for (;;) {
    await bot.tick();
    // Бесплатный сервис Render засыпает через 15 минут без входящих запросов.
    if (RENDER_EXTERNAL_URL) await fetch(RENDER_EXTERNAL_URL, { signal: AbortSignal.timeout(20_000) }).catch(() => console.error('Сервис не ответил сам себе'));
    await sleep(TICK);
  }
})();

let offset = 0;
for (;;) {
  try {
    const updates = await telegram.call('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, 60_000);
    for (const update of updates) {
      offset = update.update_id + 1;
      // Не ждём: долгая проверка одного пользователя не должна задерживать остальных.
      bot.handle(update);
    }
  } catch (e) {
    console.error(e.message);
    await sleep(5000);
  }
}
