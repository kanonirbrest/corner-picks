// Данные без ключей: ESPN (счёт, статистика, фаворит) и Polymarket (цены на угловые команд).
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const GAMMA = 'https://gamma-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';
// Турниры, по которым ESPN отдаёт угловые, владение, удары и коэффициенты до матча.
export const LEAGUES = [
  'eng.1', 'ita.1', 'ger.1', 'esp.1', 'fra.1', 'usa.1', 'nor.1', 'swe.1', 'gre.1', 'den.1', 'ned.1', 'por.1',
  'bel.1', 'tur.1', 'sco.1', 'aut.1', 'eng.2', 'eng.3', 'eng.4', 'ger.2', 'ita.2', 'esp.2', 'fra.2', 'ned.2',
  'arg.1', 'bra.1', 'bra.2', 'mex.1', 'col.1', 'chi.1', 'per.1', 'ecu.1', 'par.1',
  'ksa.1', 'jpn.1', 'chn.1', 'aus.1', 'ind.1', 'rsa.1',
  'uefa.champions', 'uefa.europa', 'uefa.europa.conf', 'conmebol.libertadores', 'conmebol.sudamericana',
  'eng.fa', 'eng.league_cup', 'ita.coppa_italia', 'ger.dfb_pokal',
];
// Если между покупкой и продажей больше 10 центов, рынок пустой и цена ничего не значит.
const MAX_SPREAD = 0.1;

const toNumber = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

export function decimalOdd(american) {
  const n = /^even$/i.test(american) ? 100 : Number(american);
  if (!n) return null;
  return n > 0 ? 1 + n / 100 : 1 + 100 / -n;
}

export function matchStatus({ type, period }) {
  if (/POSTPONED|CANCEL|ABANDONED|FORFEIT/.test(type.name)) return 'VOID';
  if (type.state === 'pre') return 'NS';
  if (type.state === 'in') return /HALFTIME/.test(type.name) ? 'HT' : ({ 1: '1H', 2: '2H' }[period] ?? 'ET');
  return type.name === 'STATUS_FULL_TIME' ? 'FT' : 'AET';
}

const STOP = new Set(['fc', 'afc', 'cf', 'ac', 'as', 'ss', 'ssc', 'sc', 'the']);
const CITY = { munchen: 'munich', koln: 'cologne', praha: 'prague', lyonnais: 'lyon' };
const words = (name) => new Set([...rawWords(name)].map((w) => CITY[w] ?? w));
const rawWords = (name) => new Set(
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w)) ?? [],
);
/** «Leeds United» и «Leeds United FC» это одна команда, «Manchester City» и «Manchester United» разные. */
export function sameTeam(a, b) {
  const [x, y] = [words(a), words(b)];
  return x.size > 0 && y.size > 0 && (x.isSubsetOf(y) || y.isSubsetOf(x));
}

export function parseEvent(event, league) {
  const c = event.competitions[0];
  const side = (name) => {
    const t = c.competitors.find((x) => x.homeAway === name);
    return { id: t.id, name: t.team.displayName, goals: toNumber(t.score) };
  };
  return {
    id: event.id, kickoff: event.date, league,
    status: matchStatus(event.status), minute: parseInt(event.status.displayClock, 10) || 0,
    home: side('home'), away: side('away'),
  };
}

/** Статистика и счёт из ответа summary. Значения, которых нет, остаются null. */
export function parseSummary(summary) {
  const c = summary.header.competitions[0];
  const side = (name) => {
    const t = c.competitors.find((x) => x.homeAway === name);
    const stats = summary.boxscore?.teams?.find((x) => x.team.id === t.id)?.statistics ?? [];
    const stat = (key) => toNumber(stats.find((s) => s.name === key)?.displayValue);
    return {
      id: t.id, goals: toNumber(t.score),
      corners: stat('wonCorners'), possession: stat('possessionPct'), shots: stat('totalShots'), reds: stat('redCards'),
    };
  };
  const line = (summary.pickcenter ?? summary.odds)?.find((o) => o?.moneyline)?.moneyline;
  const odd = (name) => decimalOdd(line?.[name]?.close?.odds ?? line?.[name]?.open?.odds);
  return {
    status: matchStatus({ type: c.status.type, period: c.status.period }),
    home: side('home'), away: side('away'), prematch: { home: odd('home'), away: odd('away') },
  };
}

const eventTeam = (event, side) => event.teams?.find((t) => t.ordering === side)?.name ?? '';

/**
 * events: матчи с тем же временем начала. Команда не играет два матча сразу, поэтому
 * достаточно одного совпавшего названия: второе источники могут писать по-разному.
 */
export function findCornerEvent(events, match) {
  const corners = events.filter((e) => e.slug?.endsWith('-total-corners'));
  const hits = (e) => ['home', 'away'].filter((s) => sameTeam(eventTeam(e, s), match[s].name)).length;
  const both = corners.find((e) => hits(e) === 2);
  const one = corners.filter((e) => hits(e) === 1);
  return both ?? (one.length === 1 ? one[0] : undefined);
}

/** Коэффициент по лучшей цене покупки или null, если рынок пустой. */
export function oddFromBook(book) {
  const prices = (side) => (book[side] ?? []).map((x) => Number(x.price));
  const ask = Math.min(...prices('asks'));
  const bid = Math.max(...prices('bids'));
  return Number.isFinite(ask) && Number.isFinite(bid) && ask - bid <= MAX_SPREAD + 1e-9 ? 1 / ask : null;
}

export function createSource(fetchFn = (...args) => fetch(...args)) {
  async function get(url) {
    let res;
    try {
      res = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new Error(`Нет ответа от ${new URL(url).hostname}`);
    }
    if (!res.ok) throw new Error(`${new URL(url).hostname}: HTTP ${res.status}`);
    return res.json();
  }
  // ESPN ведёт расписание по времени Нью-Йорка. После полуночи там ещё идут вчерашние матчи
  // Америки и уже начались сегодняшние в Азии, поэтому берём обе даты.
  const espnDay = (time) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(time)).replaceAll('-', '');
  const summary = async (id) => parseSummary(await get(`${ESPN}/all/summary?event=${id}`));

  return {
    /** Идущие матчи всех лиг. failed: лиги, которые не ответили. */
    async liveMatches() {
      const now = Date.now();
      const days = [...new Set([now, now - 4 * 3_600_000].map(espnDay))];
      const results = await Promise.allSettled(LEAGUES.map(async (slug) => {
        const boards = await Promise.all(days.map((day) => get(`${ESPN}/${slug}/scoreboard?dates=${day}`)));
        const league = { slug, name: boards[0].leagues[0].name };
        const events = new Map(boards.flatMap((b) => b.events).map((e) => [e.id, e]));
        return [...events.values()].filter((e) => e.status.type.state === 'in').map((e) => parseEvent(e, league));
      }));
      const failed = LEAGUES.filter((_, i) => results[i].status === 'rejected');
      if (failed.length === LEAGUES.length) throw results[0].reason;
      return { matches: results.flatMap((r) => r.value ?? []), failed };
    },

    summary,

    /** Линии «угловых команды больше X» с реальной ценой. */
    async cornerQuotes(match, side) {
      const around = (min) => new Date(Date.parse(match.kickoff) + min * 60_000).toISOString();
      const events = await get(`${GAMMA}/events?limit=100&closed=false&tag_slug=soccer`
        + `&start_time_min=${around(-10)}&start_time_max=${around(10)}`);
      const event = findCornerEvent(events, match);
      const markets = (event?.markets ?? []).filter((m) => m.sportsMarketType === 'soccer_team_total_corners'
        && m.acceptingOrders && !m.closed && m.groupItemTitle.split(' Corners:')[0] === eventTeam(event, side));
      const quotes = await Promise.all(markets.map(async (m) => {
        const over = JSON.parse(m.outcomes).indexOf('Over');
        const token = JSON.parse(m.clobTokenIds)[over];
        // Список рынков кэшируется на 5 минут, поэтому цену берём из стакана.
        return token ? { line: m.line, odd: oddFromBook(await get(`${CLOB}/book?token_id=${token}`)) } : null;
      }));
      return quotes.filter((q) => q?.odd);
    },

    /** Среднее угловых за 10 последних матчей без товарищеских. null: мало данных. */
    async cornersAverage(teamId) {
      const { events } = await get(`${ESPN}/all/teams/${teamId}/schedule`);
      const recent = events
        .filter((e) => e.competitions[0].status.type.completed && !/friendly/.test(e.league?.slug))
        .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
        .slice(0, 10);
      const all = await Promise.all(recent.map((e) => summary(e.id).catch(() => null)));
      const values = all.map((s) => [s?.home, s?.away].find((t) => t?.id === String(teamId))?.corners).filter(Number.isInteger);
      return values.length >= 3 ? values.reduce((a, b) => a + b, 0) / values.length : null;
    },
  };
}
