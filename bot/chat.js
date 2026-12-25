import { createService } from '../docs/service.js';
import { createStore, statsOf } from '../docs/store.js';
import { esc, pickCard, priceCard, resultLine, statsText } from './messages.js';

const SETTINGS = 'bot-settings';
const PRICE_TTL = 10 * 60_000;
const MAX_CARDS = 8;
// Больше сообщений от одного человека в очередь не берём.
const MAX_QUEUE = 5;
const MAX_DATA = 2_000_000;
// При меньшей оценке Edge не станет положительным даже при кэфе 1.8.
const MIN_RATING = 56;

const HELP = `Ищу матчи, где фаворит проигрывает, и оцениваю ставку на его угловые.

<b>Проверить</b>: найти матчи сейчас
<b>Слежение</b>: сам проверяю каждые 3 минуты и пишу, когда есть подходящая ставка
<b>Статистика</b> и <b>Последние</b>: что зашло, а что нет. Они у каждого свои
/favorite 1.8: максимальный кэф фаворита до матча

Оценка прохода считается по формуле, это не проверенная вероятность.

Чтобы перенести статистику с сайта, нажмите там «Скачать» и пришлите файл сюда.`;

/** Один пользователь: его настройки, слежение и статистика. */
export function createChat({ chatId, telegram, source, storage, log }) {
  const store = createStore(storage);
  let settings = { watch: false, blocked: false, maxFavoriteOdd: 2, notified: {}, ...JSON.parse(storage.getItem(SETTINGS) ?? '{}') };
  const save = (changes) => {
    settings = { ...settings, ...changes };
    storage.setItem(SETTINGS, JSON.stringify(settings));
  };

  // Сервис помнит средние угловые команд, раз в день начинаем заново.
  let service;
  let serviceDay;
  const getService = () => {
    const day = new Date().toDateString();
    if (day !== serviceDay) {
      service = createService({ source, store });
      serviceDay = day;
    }
    return service;
  };

  /** Сообщения, на которые можно ответить линией и кэфом. */
  const awaiting = new Map();

  const keyboard = () => ({
    keyboard: [['Проверить', `Слежение: ${settings.watch ? 'вкл' : 'выкл'}`], ['Статистика', 'Последние']],
    resize_keyboard: true,
  });
  const send = (text, markup = keyboard()) => telegram.call('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML', reply_markup: markup,
  });

  async function sendPriceCard(candidate) {
    const message = await send(priceCard(candidate));
    for (const [id, { at }] of awaiting) if (Date.now() - at > 24 * 3_600_000) awaiting.delete(id);
    awaiting.set(message.message_id, { candidate, at: Date.now() });
  }

  async function check() {
    await send('Проверяю матчи…');
    const r = await getService().check(settings.maxFavoriteOdd);
    const bets = r.found.filter((p) => p.verdict === 'bet');
    const skips = r.found.filter((p) => p.verdict === 'skip');
    for (const p of bets.slice(0, MAX_CARDS)) await send(pickCard(p));
    for (const c of r.needPrice.slice(0, MAX_CARDS)) await sendPriceCard(c);
    const lines = [
      `Ставить: ${bets.length}, пропустить: ${skips.length}, без цены: ${r.needPrice.length}.`,
      `В лайве ${r.live}, кто-то проигрывает в ${r.losing}.`,
      ...skips.slice(0, MAX_CARDS).map((p) => `⚪️ ${esc(p.home)} ${p.score} ${esc(p.away)}: ${p.rating}%, ${esc(p.details.reasons.join(', '))}`),
    ];
    if (r.noFavorite) lines.push(`Фаворит неизвестен: ${r.noFavorite}.`);
    if (r.errors.length) lines.push(`Не всё удалось проверить: ${esc(r.errors.slice(0, 5).join('; '))}.`);
    await send(lines.join('\n'));
  }

  /** Рассчитывает закончившиеся матчи и сообщает об итогах. */
  async function settle() {
    const before = store.pending().map((p) => p.id);
    if (!before.length) return;
    await getService().settlePending();
    for (const p of before.map((id) => store.get(id)).filter((x) => x.status !== 'pending')) {
      if (p.status === 'review') {
        await send(`${resultLine(p)}\nЧисло угловых за 90 минут неизвестно. Что со ставкой?`, {
          inline_keyboard: [[['✅ Зашло', 'won'], ['❌ Не зашло', 'lost'], ['↩️ Возврат', 'void']]
            .map(([text, status]) => ({ text, callback_data: `${status}:${p.id}` }))],
        });
      } else if (p.verdict === 'bet' || p.priceFrom === 'manual') await send(resultLine(p));
    }
  }

  async function watch() {
    const r = await getService().check(settings.maxFavoriteOdd);
    for (const p of r.found) if (p.verdict === 'bet' && p.change !== 'same') await send(pickCard(p));
    const dayAgo = Date.now() - 24 * 3_600_000;
    for (const c of r.needPrice) {
      if (c.rating < MIN_RATING || settings.notified[c.base.id]) continue;
      await sendPriceCard(c);
      const recent = Object.entries(settings.notified).filter(([, at]) => at > dayAgo);
      save({ notified: { ...Object.fromEntries(recent), [c.base.id]: Date.now() } });
    }
  }

  async function addPrice(message) {
    const entry = awaiting.get(message.reply_to_message.message_id);
    if (!entry) return send('Эта карточка устарела. Нажмите «Проверить».');
    if (Date.now() - entry.at > PRICE_TTL) {
      awaiting.delete(message.reply_to_message.message_id);
      return send('Прошло больше 10 минут, счёт мог измениться. Нажмите «Проверить».');
    }
    const numbers = message.text.replaceAll(',', '.').match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
    if (numbers.length !== 2) return send('Нужны два числа: линия и кэф, например <code>5.5 1.75</code>');
    if (store.get(entry.candidate.base.id)?.verdict === 'bet') return send('Ставка на этот матч уже записана.');
    const pick = getService().addPrice(entry.candidate, ...numbers);
    awaiting.delete(message.reply_to_message.message_id);
    return send(`${pickCard(pick)}\n\nЗаписано в статистику.`);
  }

  async function importFile(document) {
    if (store.export().length + (document.file_size ?? 0) > MAX_DATA) throw new Error('Файл слишком большой');
    let count;
    try {
      count = store.import(await telegram.download(document.file_id));
    } catch (e) {
      throw e instanceof SyntaxError ? new Error('Это не файл статистики с сайта') : e;
    }
    return send(`Загружено записей: ${count}.`);
  }

  async function onMessage(message) {
    if (settings.blocked) save({ blocked: false });
    if (message.document) return importFile(message.document);
    const text = message.text ?? '';
    if (message.reply_to_message && /^\s*\d/.test(text)) return addPrice(message);
    if (text === 'Проверить' || text.startsWith('/check')) return check();
    if (text.startsWith('Слежение') || text.startsWith('/watch')) {
      save({ watch: !settings.watch });
      return send(settings.watch ? 'Слежу за матчами. Напишу, когда появится подходящая ставка.' : 'Слежение выключено.');
    }
    if (text === 'Статистика' || text.startsWith('/stats')) {
      await settle();
      const picks = store.all();
      return send(statsText([
        ['Ставить', statsOf(picks.filter((p) => p.verdict === 'bet'))],
        ['Пропустить', statsOf(picks.filter((p) => p.verdict === 'skip'))],
        ['Все', statsOf(picks)],
      ]));
    }
    if (text === 'Последние' || text.startsWith('/last')) {
      await settle();
      return send(store.all().slice(0, 10).map(resultLine).join('\n\n') || 'Пока пусто. Нажмите «Проверить» во время матчей.');
    }
    if (text.startsWith('/favorite')) {
      const odd = Number(text.split(/\s+/)[1]?.replace(',', '.'));
      if (!(odd > 1 && odd <= 10)) return send(`Сейчас не выше ${settings.maxFavoriteOdd}. Изменить: <code>/favorite 1.8</code>`);
      save({ maxFavoriteOdd: odd });
      return send(`Фаворит: кэф до матча не выше ${odd}.`);
    }
    return send(HELP);
  }

  async function onCallback(query) {
    const [status, id] = query.data.split(':');
    if (['won', 'lost', 'void'].includes(status)) getService().resolve(id, status);
    await telegram.call('answerCallbackQuery', { callback_query_id: query.id });
    const pick = store.get(id);
    if (pick) {
      await telegram.call('editMessageText', {
        chat_id: chatId, message_id: query.message.message_id, text: resultLine(pick), parse_mode: 'HTML',
      });
    }
  }

  // Кнопка и слежение не должны проверять матчи одновременно.
  let queue = Promise.resolve();
  const exclusive = (job) => {
    const run = queue.then(job);
    queue = run.catch(() => {});
    return run;
  };

  let queued = 0;
  return {
    async handle(update) {
      if (queued >= MAX_QUEUE) return;
      queued++;
      await exclusive(async () => {
        try {
          if (update.message) await onMessage(update.message);
          else await onCallback(update.callback_query);
        } catch (e) {
          log(e.message);
          if (update.message) await send(`Не получилось: ${esc(e.message)}`).catch(() => {});
        }
      });
      queued--;
    },
    /** Итоги приходят всегда, новые ставки только при включённом слежении. */
    tick: () => exclusive(async () => {
      for (const job of settings.watch ? [settle, watch] : [settle]) {
        if (settings.blocked) return;
        await job().catch((e) => {
          log(e.message);
          // Пользователь остановил бота: не пишем, пока он не вернётся.
          if (e.code === 403) save({ blocked: true });
        });
      }
    }),
  };
}
