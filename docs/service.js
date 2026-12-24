import { favoriteFrom, losingSide, pickLine, settle } from './logic.js';
import { RULES, decide, factsFrom } from './rating.js';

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

  /** Находит подходящие live-матчи, считает рейтинг и записывает предложения. */
  async function check(maxFavoriteOdd) {
    const { matches, failed } = await source.liveMatches();
    const report = { live: matches.length, losing: 0, noFavorite: 0, noCorners: [], errors: [], found: [] };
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
      const decision = quote && decide(factsFrom(match, side, cornersAverage), quote.odd);
      if (existing && decision?.verdict !== 'bet') {
        report.found.push({ ...existing, change: 'same' });
        return;
      }
      if (!quote) {
        report.noCorners.push(`${match.home.name} – ${match.away.name}`);
        return;
      }
      const pick = {
        id: match.id, createdAt: new Date().toISOString(), kickoff: match.kickoff, league: match.league.name,
        home: match.home.name, away: match.away.name, side, favoriteOdd: favorite.odd,
        minute: match.minute, score: `${match.home.goals}:${match.away.goals}`, ...quote, ...decision,
        status: 'pending', profit: 0, corners: null, oppCorners: null,
      };
      store.put(pick);
      report.found.push({ ...pick, change: existing ? 'upgraded' : 'new' });
    }

    const results = await Promise.allSettled(matches.map(inspect));
    results.forEach((r, i) => {
      if (r.status === 'rejected') report.errors.push(`${matches[i].home.name} – ${matches[i].away.name}: ${r.reason.message}`);
    });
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

  return { check, settlePending, resolve };
}
