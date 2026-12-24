import { createDemoSource } from './demo.js';
import { createService } from './service.js';
import { createSource } from './source.js';
import { createStore, statsOf } from './store.js';

const memory = () => {
  const data = {};
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const demo = new URLSearchParams(location.search).has('demo');
const store = createStore(demo ? memory() : localStorage);
const service = createService({ source: demo ? createDemoSource() : createSource(), store });

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const STATUS = { pending: 'ждём', won: 'зашло', lost: 'не зашло', void: 'возврат', review: 'проверить вручную' };
const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
const percent = (n) => (n === null ? '—' : `${(n * 100).toFixed(1)}%`);
const team = (p) => (p.side === 'home' ? p.home : p.away);
const bet = (p) => `${team(p)}: угловых больше ${p.line}`;
const verdict = (p) => (p.verdict === 'bet' ? 'Ставить' : 'Пропустить');
const FACTORS = [
  ['A', 'Время', 35], ['B', 'Отставание по угловым', 25], ['C', 'Среднее угловых', 20], ['D', 'Удаление у соперника', 20],
  ['E', 'Счёт', 15], ['F', 'Владение и удары', 15], ['G', 'Тип матча', 10], ['bonus', 'Бонус навала', 10],
];
const breakdown = ({ details }) => el('details', { className: 'muted' },
  el('summary', { textContent: 'Из чего оценка' }),
  el('ul', {}, ...FACTORS.map(([k, name, max]) => el('li', {
    textContent: `${name}: ${details.factors[k] === null ? 'нет данных' : `${details.factors[k]} из ${max}`}`,
  }))));
const CHANGE = { new: 'Добавлено в статистику', upgraded: 'Было «пропустить», запись обновлена', same: 'Уже в статистике, данные на момент записи' };

function say(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
}

function render() {
  const picks = store.all();
  const heads = ['Вердикт', 'Всего', 'Зашло', 'Не зашло', 'Возврат', 'Ждём', 'Вручную', 'Средняя оценка', 'Заход', 'Прибыль', 'ROI'];
  const row = (name, s, className = '') => el('tr', { className }, el('th', { scope: 'row', textContent: name }),
    ...[s.total, s.won, s.lost, s.void, s.pending, s.review, s.rating === null ? '—' : `${s.rating.toFixed(0)}%`,
      percent(s.hitRate), signed(s.profit), percent(s.roi)].map((v) => el('td', { textContent: v })));
  $('stats').replaceChildren(
    el('thead', {}, el('tr', {}, ...heads.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, row('Ставить', statsOf(picks.filter((p) => p.verdict === 'bet')), 'main'),
      row('Пропустить', statsOf(picks.filter((p) => p.verdict === 'skip'))), row('Все', statsOf(picks))));

  $('picks').replaceChildren(...picks.map((p) => {
    const result = el('td', { className: p.status }, STATUS[p.status]);
    if (p.status === 'won' || p.status === 'lost') result.append(` ${signed(p.profit)}`);
    if (p.status === 'review') {
      result.append(el('br'), ...['won', 'lost', 'void'].map((status) => el('button', {
        type: 'button', textContent: STATUS[status], onclick: () => run(() => service.resolve(p.id, status)),
      })));
    }
    const corners = p.corners === null ? '—' : p.side === 'home' ? `${p.corners}:${p.oppCorners ?? '?'}` : `${p.oppCorners ?? '?'}:${p.corners}`;
    return el('tr', {},
      el('td', { textContent: new Date(p.createdAt).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' }) }),
      el('td', {}, `${p.home} – ${p.away}`, el('div', { className: 'muted', textContent: p.league })),
      el('td', { textContent: `${p.score}, ${p.minute ?? '?'}′` }),
      el('td', { textContent: bet(p) }), el('td', { className: 'verdict', textContent: `${p.rating}%` }),
      el('td', { textContent: p.odd.toFixed(2) }), el('td', { textContent: verdict(p) }),
      el('td', { textContent: corners }), result);
  }));
  if (!picks.length) $('picks').append(el('tr', {}, el('td', { colSpan: 9, className: 'muted', textContent: 'Пока пусто. Нажмите «Проверить» во время матчей.' })));
}

const card = (p) => el('article', { className: p.verdict === 'bet' ? 'card bet-now' : 'card' },
    el('div', { className: 'muted', textContent: p.league }),
    el('h3', { textContent: `${p.home} ${p.score} ${p.away}` }),
    el('p', { className: 'muted', textContent: `${p.minute ?? '?'}′ · фаворит ${team(p)}, до матча ${p.favoriteOdd.toFixed(2)}` }),
    el('p', { className: 'bet', textContent: bet(p) }),
    el('p', { className: 'chance' }, el('strong', { textContent: `${p.rating}%` }), ' наша оценка прохода'),
    el('p', { className: `verdict ${p.verdict === 'bet' ? 'won' : 'lost'}`, textContent: p.verdict === 'bet' ? `Ставить: ${p.stake}` : 'Пропустить' }),
    el('p', { className: 'muted', textContent: `${p.priceFrom === 'manual' ? 'Кэф букмекера' : 'Цена рынка'} ${p.odd.toFixed(2)}, это ${(100 / p.odd).toFixed(0)}%. Edge ${signed(p.edge * 100)}%` }),
    ...(p.details.reasons.length ? [el('p', { className: 'muted', textContent: `Почему: ${p.details.reasons.join(', ')}` })] : []),
    breakdown(p),
    el('p', { className: 'muted', textContent: CHANGE[p.change] }));

/** Матч без цены на рынке: линию и кэф вводит пользователь. */
function priceCard(c) {
  const { base } = c;
  const line = el('input', { type: 'number', min: 0, step: 0.5, required: true, value: (c.corners ?? 0) + 1.5 });
  const odd = el('input', { type: 'number', min: 1.01, max: 100, step: 0.01, required: true, placeholder: '1.60' });
  const error = el('p', { className: 'lost' });
  const form = el('form', {},
    el('label', {}, 'Угловых больше', line), el('label', {}, 'Кэф букмекера', odd), el('button', { textContent: 'Записать' }));
  const node = el('article', { className: 'card' },
    el('div', { className: 'muted', textContent: base.league }),
    el('h3', { textContent: `${base.home} ${base.score} ${base.away}` }),
    el('p', { className: 'muted', textContent: `${base.minute}′ · фаворит ${team(base)}, до матча ${base.favoriteOdd.toFixed(2)}, угловых сейчас ${c.corners ?? 'нет данных'}` }),
    el('p', { className: 'chance' }, el('strong', { textContent: `${c.rating}%` }), ' наша оценка прохода'),
    breakdown(c),
    el('p', { className: 'muted', textContent: 'На рынке цены нет. Введите линию и кэф своего букмекера:' }), form, error);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      node.replaceWith(card(service.addPrice(c, Number(line.value), Number(odd.value))));
      render();
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return node;
}

function renderReport(r) {
  $('found').replaceChildren(...r.found.map(card), ...r.needPrice.map(priceCard));
  const lines = [
    r.found.length + r.needPrice.length
      ? `Подходящих матчей: ${r.found.length + r.needPrice.length}, из них ставить: ${r.found.filter((p) => p.verdict === 'bet').length}, без цены: ${r.needPrice.length}.` : 'Подходящих матчей сейчас нет.',
    `В лайве ${r.live}, кто-то проигрывает в ${r.losing}.`,
  ];
  if (r.noFavorite) lines.push(`Фаворит неизвестен: ${r.noFavorite}.`);
  if (r.errors.length) lines.push(`Не всё удалось проверить: ${r.errors.join('; ')}.`);
  say(lines.join('\n'));
}

const buttons = () => document.querySelectorAll('#go, #settle, #import');

async function run(action) {
  buttons().forEach((b) => { b.disabled = true; });
  try {
    await action();
  } catch (e) {
    say(e.message, true);
  }
  render();
  buttons().forEach((b) => { b.disabled = false; });
}

$('check').addEventListener('submit', (e) => {
  e.preventDefault();
  run(async () => {
    say('Проверяем матчи…');
    renderReport(await service.check(Number($('max').value)));
  });
});
$('settle').addEventListener('click', () => run(async () => {
  say('Обновляем результаты…');
  const { pending, settled, failed } = await service.settlePending();
  say(!pending ? 'Нет ставок, которые ждут результата.'
    : `Рассчитано ставок: ${settled} из ${pending}.${failed ? ` Не удалось проверить: ${failed}.` : ''}`);
}));
$('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([store.export()], { type: 'application/json' }));
  el('a', { href: url, download: 'corner-picks.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => run(async () => {
  const [file] = $('file').files;
  if (!file) return;
  const text = await file.text();
  $('file').value = '';
  say(`Загружено записей: ${store.import(text)}.`);
}));

$('banner').hidden = !demo;
$('banner').textContent = 'Демо-режим: матчи вымышленные, статистика не сохраняется.';
render();
$('go').disabled = false;
// Матчи могли закончиться, пока сайт был закрыт.
if (!demo && store.pending().length) run(() => service.settlePending());
