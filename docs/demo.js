// Вымышленные матчи для демо-режима (?demo) и тестов.
const match = (id, home, away, goals, minute, slug, prematch, corners, final, favorite, quotes) => ({
  id: String(id), minute, prematch, final, quotes, average: favorite.average,
  kickoff: new Date(Date.now() - (minute + 15) * 60_000).toISOString(),
  league: { slug, name: 'Тестовая лига' }, status: minute > 45 ? '2H' : '1H',
  home: { id: `${id}h`, name: home, goals: goals[0], corners: corners[0], reds: 0, possession: favorite.possession, shots: favorite.shots },
  away: { id: `${id}a`, name: away, goals: goals[1], corners: corners[1], reds: 0, possession: favorite.possession, shots: favorite.shots },
});

export function createDemoSource() {
  const strong = { possession: 64, shots: 15, average: 7 };
  const weak = { possession: 52, shots: 8, average: 5 };
  const matches = [
    match(1, 'Демо Сити', 'Демо Юнайтед', [0, 1], 77, 'eng.1', { home: 1.45, away: 6.5 }, [4, 7], [7, 8], strong, [{ line: 5.5, odd: 1.51 }, { line: 7.5, odd: 2.6 }]),
    match(2, 'Демо Ровер', 'Демо Атлетик', [2, 1], 61, 'ita.1', { home: 4.8, away: 1.7 }, [3, 2], [4, 5], weak, [{ line: 5.5, odd: 1.75 }]),
    match(3, 'Демо Спартанс', 'Демо Олимпик', [1, 0], 40, 'ger.1', { home: 1.6, away: 5.2 }, [3, 1], [6, 4], weak, [{ line: 3.5, odd: 1.7 }]),
    match(4, 'Демо Вест', 'Демо Ист', [0, 0], 33, 'eng.1', { home: 1.5, away: 6 }, [2, 1], [7, 2], weak, [{ line: 5.5, odd: 1.7 }]),
    match(5, 'Демо Норд', 'Демо Зюйд', [0, 2], 75, 'eng.1', { home: 1.55, away: 5.5 }, [5, 1], [8, 1], strong, []),
  ];
  const seen = new Set();
  return {
    matches,
    liveMatches: async () => ({ matches: matches.map((m) => structuredClone(m)), failed: [] }),
    // Первый запрос отдаёт идущий матч, следующий уже закончившийся.
    async summary(id) {
      const m = structuredClone(matches.find((x) => x.id === id));
      if (seen.has(id)) {
        m.status = 'FT';
        [m.home.corners, m.away.corners] = m.final;
      }
      seen.add(id);
      return m;
    },
    cornerQuotes: async (m) => matches.find((x) => x.id === m.id).quotes,
    cornersAverage: async (teamId) => matches.find((x) => teamId.startsWith(x.id)).average,
  };
}
