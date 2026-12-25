const TTL = { liveMatches: 60_000, summary: 60_000, cornerQuotes: 30_000, cornersAverage: 12 * 3_600_000 };
const keyOf = (arg) => arg?.id ?? arg ?? '';

/** Общие ответы ESPN и Polymarket: число запросов не растёт с числом пользователей. */
export function cacheSource(source) {
  const cache = new Map();
  return Object.fromEntries(Object.entries(TTL).map(([method, ttl]) => [method, (...args) => {
    const key = [method, ...args.map(keyOf)].join(':');
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.until > now) return hit.value;
    for (const [k, { until }] of cache) if (until <= now) cache.delete(k);
    const entry = { value: source[method](...args), until: now + ttl };
    cache.set(key, entry);
    // Ошибку не запоминаем.
    entry.value.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    return entry.value;
  }]));
}
