// Чистые правила: кто фаворит, какую ставку берём, зашла ли она.

export const other = (side) => (side === 'home' ? 'away' : 'home');

/** Фаворит по коэффициентам на победу до матча. */
export function favoriteFrom(prematch) {
  const { home, away } = prematch ?? {};
  if (!(home > 1 && away > 1) || home === away) return null;
  return home < away ? { side: 'home', odd: home } : { side: 'away', odd: away };
}

/** Сторона, которая сейчас проигрывает, или null при ничьей. */
export function losingSide({ home, away }) {
  if (!Number.isInteger(home.goals) || !Number.isInteger(away.goals) || home.goals === away.goals) return null;
  return home.goals < away.goals ? 'home' : 'away';
}

/** Самый высокий кэф в пределах правила, а если таких нет, самый низкий. Ниже 1.2 ставка уже почти сыграла. */
export function pickLine(quotes, maxOdd = 1.8, minOdd = 1.2) {
  const usable = quotes.filter((q) => q.odd >= minOdd).sort((a, b) => a.odd - b.odd);
  return usable.findLast((q) => q.odd <= maxOdd) ?? usable[0] ?? null;
}

/** null: матч ещё не закончен. profit считается на ставку в 1 единицу. */
export function settle(pick, match) {
  if (match.status === 'VOID') return { status: 'void', profit: 0, corners: null, oppCorners: null };
  if (match.status !== 'FT' && match.status !== 'AET') return null;
  const corners = match[pick.side].corners;
  const oppCorners = match[other(pick.side)].corners;
  // Ставка считается по 90 минутам, а статистика включает дополнительное время.
  if (match.status === 'AET' || corners === null) return { status: 'review', profit: 0, corners, oppCorners };
  return { ...grade(pick, corners), corners, oppCorners };
}

export function grade({ line, odd }, corners) {
  if (corners === line) return { status: 'void', profit: 0 };
  return corners > line ? { status: 'won', profit: odd - 1 } : { status: 'lost', profit: -1 };
}
