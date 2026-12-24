// Рейтинг ставки по вашим правилам. Все веса и пороги собраны здесь, чтобы их было легко менять.
import { other } from './logic.js';

export const RULES = {
  maxOdd: 1.8, // выше: пропуск, или мелкая ставка при рейтинге > 70
  maxOddException: 70,
  topLeagues: new Set(['eng.1', 'ita.1', 'ger.1']), // АПЛ, Серия A, Бундеслига
  cups: /\b(cup|copa|coppa|pokal|coupe|ta[çc]a|trophy|champions league|europa league|conference league)\b/i,
  notIntense: /\b(u-?\d\d|women|youth|reserves?)\b/i,
  sizes: [
    { from: 70, name: 'крупная', sum: '100–170 BYN' },
    { from: 50, name: 'средняя', sum: '40–80 BYN' },
    { from: 30, name: 'мелкая', sum: '5–40 BYN' },
  ],
};

export function matchType(league) {
  if (RULES.notIntense.test(league.name)) return 'other';
  if (RULES.topLeagues.has(league.slug)) return 'top';
  return RULES.cups.test(league.name) ? 'cup' : 'other';
}

/** Окно по времени: последние 8 минут тайма, во 2-м тайме навал считаем с 70'. */
export function timeWindow(status, m) {
  if (status === '1H') return m > 37 ? 'push' : 'early';
  if (status === '2H') return m >= 70 ? 'push' : 'open';
  return 'closed';
}

const TIME = { push: 35, open: 15, early: 15, closed: 0 };
const TYPE = { cup: 10, top: 5, other: 0 };

/** Факты о матче со стороны фаворита. null означает «нет данных». */
export function factsFrom(match, side, cornersAvg) {
  const mine = match[side];
  const opp = match[other(side)];
  return {
    status: match.status, minute: match.minute, type: matchType(match.league),
    cornerDeficit: mine.corners === null || opp.corners === null ? null : opp.corners - mine.corners,
    cornersAvg, opponentRed: opp.reds > 0, goalDiff: mine.goals - opp.goals,
    possession: mine.possession, shots: mine.shots,
  };
}

export function rate(f) {
  const window = timeWindow(f.status, f.minute);
  const strong = (f.possession > 60) + (f.shots > 10);
  const factors = {
    A: TIME[window],
    B: f.cornerDeficit === null ? null : f.cornerDeficit >= 3 ? 25 : f.cornerDeficit === 2 ? 15 : f.cornerDeficit === 1 ? 5 : 0,
    C: f.cornersAvg === null ? null : f.cornersAvg > 6 ? 20 : f.cornersAvg >= 4.5 ? 5 : 0,
    D: f.opponentRed ? 20 : 0,
    E: f.goalDiff < 0 ? 15 : f.goalDiff === 0 ? 8 : 0,
    F: f.possession === null && f.shots === null ? null : [0, 8, 15][strong],
    G: TYPE[f.type],
  };
  factors.bonus = window === 'push' && f.cornerDeficit > 0 && strong > 0 ? 10 : 0;
  const sum = Object.values(factors).reduce((a, b) => a + (b ?? 0), 0);
  return { factors, sum, rating: Math.min(100, Math.round(sum / 1.5)) };
}

/** Причины пропуска, которые не зависят от рейтинга. */
export function hardFilters(f) {
  const reasons = [];
  const window = timeWindow(f.status, f.minute);
  if (window === 'early') reasons.push('1-й тайм раньше последних 8 минут');
  if (window === 'closed') reasons.push('перерыв или дополнительное время');
  if (f.type === 'other') reasons.push('не топ-лига и не кубок');
  return reasons;
}

export function decide(facts, odd) {
  const { factors, sum, rating } = rate(facts);
  const edge = (rating / 100) * odd - 1;
  const reasons = hardFilters(facts);
  const highOdd = odd > RULES.maxOdd;
  if (highOdd && rating <= RULES.maxOddException) reasons.push(`кэф выше ${RULES.maxOdd}`);
  const size = RULES.sizes.find((s) => rating >= s.from);
  if (!size) reasons.push('оценка ниже 30%');
  if (edge <= 0) reasons.push('Edge не выше 0');
  const verdict = reasons.length ? 'skip' : 'bet';
  const stake = verdict === 'skip' ? null : highOdd ? RULES.sizes[2] : size;
  return { rating, edge, verdict, stake: stake && `${stake.name}, ${stake.sum}`, details: { factors, sum, reasons, facts } };
}
