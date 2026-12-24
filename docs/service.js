import { favoriteFrom, losingSide, pickLine, settle } from './logic.js';
import { RULES, decide, factsFrom, rate } from './rating.js';

export function createService({ source, store }) {
  const averages = new Map();
  const average = (teamId) => {
    if (!averages.has(teamId)) {
      averages.set(teamId, source.cornersAverage(teamId).catch(() => {
        averages.delete(teamId);
        return null;
      }));
    }
    return averages.get(teamId);
  };

  function record(base, facts, { line, odd }, priceFrom) {
    const pick = {
      ...base, createdAt: new Date().toISOString(), line, odd, priceFrom, ...decide(facts, odd),
      status: 'pending', profit: 0, corners: null, oppCorners: null,
    };
    store.put(pick);
    return pick;
  }

  /** Записывает ставку с линией и кэфом букмекера, которые ввёл пользователь. */
  function addPrice({ base, facts, corners }, line, odd) {
    if (!(line >= 0 && Number.isInteger(line * 2))) throw new Error('Линия должна быть целой или с половиной, например 5.5');
    if (corners !== null && line < corners) throw new Error(`У команды уже ${corners} угловых, линия должна быть не меньше`);
    if (!(odd > 1 && odd <= 100)) throw new Error('Кэф должен быть больше 1');
    return { ...record(base, facts, { line, odd }, 'manual'), change: 'new' };
  }

  /** Находит подходящие live-матчи, считает рейтинг и записывает предложения. */
  async function check(maxFavoriteOdd) {
    const { matches, failed } = await source.liveMatches();
    const report = { live: matches.length, losing: 0, noFavorite: 0, needPrice: [], errors: [], found: [] };
    if (failed.length) report.errors.push(`не ответили лиги: ${failed.join(', ')}`);

    async function inspect(listed) {
      if (!losingSide(listed)) return;
      report.losing++;
      const { home, away, prematch } = await source.summary(listed.id);
      const match = { ...listed, home: { ...listed.home, ...home }, away: { ...listed.away, ...away } };
      const side = losingSide(match);
      if (!side) return;
      const favorite = favoriteFrom(prematch);
      if (!favorite) {
        report.noFavorite++;
        return;
      }
      if (favorite.side !== side || favorite.odd > maxFavoriteOdd) return;

      // «Ставить» фиксируем навсегда, «пропустить» пересчитываем, пока матч идёт.
      const existing = store.get(match.id);
      if (existing && (existing.verdict === 'bet' || existing.status !== 'pending')) {
        report.found.push({ ...existing, change: 'same' });
        return;
      }
      const [quotes, cornersAverage] = await Promise.all([source.cornerQuotes(match, side), average(match[side].id)]);
      const quote = pickLine(quotes, RULES.maxOdd);
      const facts = factsFrom(match, side, cornersAverage);
      const base = {
        id: match.id, kickoff: match.kickoff, league: match.league.name,
        home: match.home.name, away: match.away.name, side, favoriteOdd: favorite.odd,
        minute: match.minute, score: `${match.home.goals}:${match.away.goals}`,
      };
      if (!quote) {
        // Цены на рынке нет: её может ввести пользователь.
        const { rating, factors } = rate(facts);
        report.needPrice.push({ base, facts, rating, details: { factors }, corners: match[side].corners });
        return;
      }
      if (existing && decide(facts, quote.odd).verdict !== 'bet') {
        report.found.push({ ...existing, change: 'same' });
        return;
      }
      report.found.push({ ...record(base, facts, quote, 'polymarket'), change: existing ? 'upgraded' : 'new' });
    }

    const results = await Promise.allSettled(matches.map(inspect));
    results.forEach((r, i) => {
      if (r.status === 'rejected') report.errors.push(`${matches[i].home.name} – ${matches[i].away.name}: ${r.reason.message}`);
    });
    report.needPrice.sort((a, b) => b.rating - a.rating);
    report.found.sort((a, b) => (a.verdict === b.verdict ? b.rating - a.rating : a.verdict === 'bet' ? -1 : 1));
    return report;
  }

  /** Рассчитывает ставки по закончившимся матчам. */
  async function settlePending() {
    const pending = store.pending();
    const results = await Promise.allSettled(pending.map(async (p) => settle(p, await source.summary(p.id))));
    let settled = 0;
    let failed = 0;
    results.forEach((r, i) => {
      if (r.status === 'rejected') failed++;
      else if (r.value) {
        store.update(pending[i].id, r.value);
        settled++;
      }
    });
    return { pending: pending.length, settled, failed };
  }

  /** Ручной итог, когда число угловых за 90 минут неизвестно. */
  function resolve(id, status) {
    const p = store.get(id);
    if (p?.status !== 'review') return;
    store.update(id, { status, profit: { won: p.odd - 1, lost: -1, void: 0 }[status] });
  }

  return { check, addPrice, settlePending, resolve };
}
