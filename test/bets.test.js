import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSource } from '../docs/demo.js';
import { favoriteFrom, grade, losingSide, pickLine, settle } from '../docs/logic.js';
import { decide, matchType, rate, timeWindow } from '../docs/rating.js';
import { createService } from '../docs/service.js';
import { createSource, decimalOdd, findCornerEvent, matchStatus, oddFromBook, parseSummary, sameTeam } from '../docs/source.js';
import { createStore, statsOf } from '../docs/store.js';

const memory = () => {
  const data = {};
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const setup = (source = createDemoSource()) => {
  const store = createStore(memory());
  return { source, store, service: createService({ source, store }) };
};
const facts = (over = {}) => ({
  status: '2H', minute: 77, cornerDeficit: 3, cornersAvg: 7, opponentRed: false,
  goalDiff: -3, possession: 65, shots: 15, type: 'league', ...over,
});

test('фаворит и проигрывающая сторона', () => {
  assert.equal(losingSide({ home: { goals: 0 }, away: { goals: 1 } }), 'home');
  assert.equal(losingSide({ home: { goals: 1 }, away: { goals: 1 } }), null);
  assert.equal(losingSide({ home: { goals: null }, away: { goals: null } }), null);
  assert.equal(favoriteFrom({ home: null, away: 2 }), null);
  assert.deepEqual(favoriteFrom({ home: 3, away: 2 }), { side: 'away', odd: 2 });
});

test('выбор линии', () => {
  const q = (...odds) => odds.map((odd, i) => ({ line: i + 0.5, odd }));
  assert.equal(pickLine(q(1.05, 1.4, 1.75, 2.5)).odd, 1.75);
  assert.equal(pickLine(q(1.05, 2.5, 1.9)).odd, 1.9);
  assert.equal(pickLine(q(1.05)), null);
});

test('расчёт итога', () => {
  assert.deepEqual(grade({ line: 5.5, odd: 2 }, 6), { status: 'won', profit: 1 });
  assert.deepEqual(grade({ line: 5.5, odd: 2 }, 5), { status: 'lost', profit: -1 });
  const pick = { side: 'home', line: 5.5, odd: 2 };
  const m = (status, corners = 8) => ({ status, home: { corners }, away: { corners: 1 } });
  assert.equal(settle(pick, m('2H')), null);
  assert.equal(settle(pick, m('NS')), null);
  assert.equal(settle(pick, m('FT')).status, 'won');
  assert.equal(settle(pick, m('FT', null)).status, 'review');
  assert.equal(settle(pick, m('AET')).status, 'review');
  assert.equal(settle(pick, m('VOID')).status, 'void');
});

test('примеры из правил', () => {
  const second = decide(facts(), 1.51);
  assert.deepEqual([second.details.sum, second.rating, second.verdict], [125, 83, 'bet']);
  assert.match(second.stake, /крупная/);
  const third = decide(facts({ status: '1H', minute: 33, cornerDeficit: 1, cornersAvg: 5, goalDiff: 0, possession: 50, shots: 5 }), 1.55);
  assert.deepEqual([third.details.sum, third.rating, third.verdict], [38, 25, 'skip']);
  const first = decide(facts({ status: '1H', minute: 34, cornerDeficit: 2 }), 1.45);
  assert.ok(first.details.reasons.includes('1-й тайм раньше последних 8 минут'));
});

test('кэф выше 1.8, границы времени, тип матча, нет данных', () => {
  assert.match(decide(facts(), 1.9).stake, /мелкая/);
  assert.equal(decide(facts({ cornersAvg: 0 }), 1.9).verdict, 'skip');
  assert.equal(timeWindow('1H', 37), 'early');
  assert.equal(timeWindow('1H', 38), 'push');
  assert.equal(timeWindow('HT', 45), 'closed');
  assert.equal(matchType({ name: 'Norwegian Eliteserien' }), 'league');
  for (const name of ['English FA Cup', 'English Carabao Cup', 'German Cup', 'Coppa Italia', 'UEFA Champions League', 'UEFA Conference League', 'CONMEBOL Libertadores']) {
    assert.equal(matchType({ slug: 'x', name }), 'cup', name);
  }
  assert.equal(rate(facts({ cornerDeficit: null })).factors.B, null);
});

test('ESPN: статусы, коэффициенты, статистика', () => {
  const s = (name, state, period) => matchStatus({ type: { name, state }, period });
  assert.deepEqual([s('STATUS_FIRST_HALF', 'in', 1), s('STATUS_HALFTIME', 'in', 1), s('STATUS_SECOND_HALF', 'in', 2), s('STATUS_OVERTIME', 'in', 3)], ['1H', 'HT', '2H', 'ET']);
  assert.deepEqual([s('STATUS_FULL_TIME', 'post', 2), s('STATUS_FINAL_PEN', 'post', 5), s('STATUS_POSTPONED', 'post', 0)], ['FT', 'AET', 'VOID']);
  assert.deepEqual([decimalOdd('+120'), decimalOdd('-200'), decimalOdd('EVEN'), decimalOdd(undefined)], [2.2, 1.5, 2, null]);
  const parsed = parseSummary({
    header: { competitions: [{ status: { type: { name: 'STATUS_FULL_TIME', state: 'post' } }, competitors: [
      { homeAway: 'home', id: '1', score: '0' }, { homeAway: 'away', id: '2', score: '1' }] }] },
    boxscore: { teams: [{ team: { id: '1' }, statistics: [{ name: 'wonCorners', displayValue: '0' }, { name: 'possessionPct', displayValue: '61.5' }] }] },
  });
  assert.deepEqual([parsed.home.corners, parsed.home.possession, parsed.away.corners, parsed.prematch.home], [0, 61.5, null, null]);
});

test('Polymarket: команды и пустой стакан', () => {
  assert.ok(sameTeam('Brighton & Hove Albion', 'Brighton & Hove Albion FC'));
  assert.ok(sameTeam('Borussia Mönchengladbach', 'Borussia Monchengladbach'));
  assert.ok(!sameTeam('Manchester City', 'Manchester United FC'));
  const event = { slug: 'epl-a-b-total-corners', teams: [{ ordering: 'away', name: 'Leeds United FC' }, { ordering: 'home', name: 'Aston Villa FC' }] };
  assert.equal(findCornerEvent([event], { home: { name: 'Aston Villa' }, away: { name: 'Leeds United' } }), event);
  assert.equal(findCornerEvent([event], { home: { name: 'Leeds United' }, away: { name: 'Aston Villa' } }), undefined);
  assert.ok(sameTeam('Bayern Munich', 'FC Bayern München') && sameTeam('FC Cologne', '1. FC Köln') && sameTeam('Lyon', 'Olympique Lyonnais'));
  // Одного совпавшего названия хватает, но только если оно указывает на один матч.
  const lyon = { home: { name: 'Troyes' }, away: { name: 'OL' } };
  const troyes = { slug: 'fl1-x-total-corners', teams: [{ ordering: 'home', name: 'ES Troyes AC' }, { ordering: 'away', name: 'Olympique Lyonnais' }] };
  assert.equal(findCornerEvent([event, troyes], lyon), troyes);
  assert.equal(findCornerEvent([troyes, { ...troyes }], lyon), undefined);
  const book = (bid, ask) => ({ bids: [{ price: '0.01' }, { price: bid }], asks: [{ price: '0.99' }, { price: ask }] });
  assert.equal(oddFromBook(book('0.55', '0.625')), 1.6);
  assert.equal(oddFromBook(book('0.35', '0.97')), null);
  assert.equal(oddFromBook({ bids: [], asks: [] }), null);
});

test('ошибки сети: одна лига не мешает остальным, все сразу дают ошибку', async () => {
  const ok = Response.json({ leagues: [{ name: 'X' }], events: [] });
  const partial = createSource(async (url) => (url.includes('/eng.1/') ? new Response('', { status: 500 }) : ok.clone()));
  assert.deepEqual(await partial.liveMatches(), { matches: [], failed: ['eng.1'] });
  await assert.rejects(createSource(async () => { throw new Error('x'); }).liveMatches(), /Нет ответа от site.api.espn.com/);
});

test('полный цикл: нашли, оценили, не задвоили, рассчитали', async () => {
  const { store, service } = setup();
  const first = await service.check(2);
  assert.deepEqual(first.found.map((p) => [p.id, p.verdict, p.change]), [['1', 'bet', 'new'], ['2', 'skip', 'new']]);
  assert.deepEqual([first.found[0].line, first.needPrice.map((c) => c.base.home)], [5.5, ['Демо Норд']]);
  assert.ok((await service.check(2)).found.every((p) => p.change === 'same'));
  assert.equal(store.all().length, 2);
  assert.deepEqual(await service.settlePending(), { pending: 2, settled: 2, failed: 0 });
  const s = statsOf(store.all());
  assert.deepEqual([s.won, s.lost, s.hitRate], [1, 1, 0.5]);
  assert.ok(Math.abs(s.profit + 0.49) < 1e-9);
  assert.equal((await setup().service.check(1.5)).found.length, 1);
});

test('«пропустить» становится «ставить», когда матч дозрел', async () => {
  const { source, store, service } = setup();
  await service.check(2);
  const m = source.matches[1];
  Object.assign(m, { minute: 80, final: [6, 2] });
  Object.assign(m.away, { possession: 65, shots: 14 });
  const p = (await service.check(2)).found.find((x) => x.id === '2');
  assert.deepEqual([p.verdict, p.change, p.minute], ['bet', 'upgraded', 80]);
  assert.equal(store.all().length, 2);
});

test('ошибка по одному матчу не теряет остальные', async () => {
  const source = createDemoSource();
  const { cornerQuotes } = source;
  source.cornerQuotes = async (m) => (m.id === '2' ? Promise.reject(new Error('сбой')) : cornerQuotes(m));
  const r = await setup(source).service.check(2);
  assert.deepEqual([r.found.length, r.errors], [1, ['Демо Ровер – Демо Атлетик: сбой']]);
});

test('перенос статистики в другой браузер', async () => {
  const { store, service } = setup();
  await service.check(2);
  const copy = createStore(memory());
  assert.equal(copy.import(store.export()), 2);
  copy.update('1', { status: 'won' });
  copy.import(store.export());
  assert.equal(copy.get('1').status, 'won');
  assert.throws(() => copy.import('[{"id":1}]'), /не файл статистики/);
});

test('кэф букмекера: проверка ввода, вердикт и расчёт', async () => {
  const { store, service } = setup();
  const [c] = (await service.check(2)).needPrice;
  assert.throws(() => service.addPrice(c, 5.3, 1.6), /Линия/);
  assert.throws(() => service.addPrice(c, 3.5, 1.6), /уже 5 угловых/);
  assert.throws(() => service.addPrice(c, 7.5, 1), /Кэф/);
  assert.equal(store.get('5'), undefined);
  const p = service.addPrice(c, 7.5, 1.75);
  assert.deepEqual([p.rating, p.verdict, p.priceFrom], [c.rating, 'bet', 'manual']);
  const again = await service.check(2);
  assert.deepEqual([again.needPrice.length, again.found.find((x) => x.id === '5').change], [0, 'same']);
  await service.settlePending();
  assert.equal(store.get('5').status, 'won');
});

test('после полуночи в Нью-Йорке запрашиваются обе даты без дублей', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-08-15T05:30:00Z') });
  const urls = [];
  const event = { id: '7', date: 'x', status: { type: { state: 'in', name: 'STATUS_FIRST_HALF' }, period: 1, displayClock: "30'" },
    competitions: [{ competitors: ['home', 'away'].map((homeAway) => ({ homeAway, id: homeAway, score: '0', team: { displayName: homeAway } })) }] };
  const source = createSource(async (url) => {
    urls.push(url);
    return Response.json({ leagues: [{ name: 'X' }], events: url.includes('/jpn.1/') ? [event] : [] });
  });
  assert.equal((await source.liveMatches()).matches.length, 1);
  assert.ok(urls.some((u) => u.endsWith('jpn.1/scoreboard?dates=20260814')) && urls.some((u) => u.endsWith('jpn.1/scoreboard?dates=20260815')));
});
