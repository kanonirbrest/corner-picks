const KEY = 'corner-picks-v1';

/** Записи хранятся в этом браузере. storage: localStorage или его замена. */
export function createStore(storage) {
  let picks = JSON.parse(storage.getItem(KEY) ?? '[]');
  const save = (next) => {
    storage.setItem(KEY, JSON.stringify(next));
    picks = next;
  };

  return {
    all: () => picks,
    get: (id) => picks.find((p) => p.id === id),
    pending: () => picks.filter((p) => p.status === 'pending'),
    /** Новая запись, или замена прежней по тому же матчу. */
    put: (pick) => save([pick, ...picks.filter((p) => p.id !== pick.id)]),
    update: (id, changes) => save(picks.map((p) => (p.id === id ? { ...p, ...changes } : p))),
    export: () => JSON.stringify(picks, null, 2),
    /** Добавляет записи из файла. Рассчитанная запись важнее той, что ещё ждёт. */
    import(text) {
      const incoming = JSON.parse(text);
      const valid = (p) => typeof p?.id === 'string' && Number.isFinite(p.odd) && Number.isFinite(p.line)
        && Number.isFinite(p.rating) && Number.isFinite(p.edge) && Number.isFinite(p.profit)
        && ['home', 'away'].includes(p.side) && p.details?.factors
        && ['pending', 'won', 'lost', 'void', 'review'].includes(p.status);
      if (!Array.isArray(incoming) || !incoming.every(valid)) throw new Error('Это не файл статистики с этого сайта');
      const merged = new Map(picks.map((p) => [p.id, p]));
      for (const p of incoming) if (!merged.has(p.id) || merged.get(p.id).status === 'pending') merged.set(p.id, p);
      save([...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      return incoming.length;
    },
  };
}

export function statsOf(picks) {
  const count = (status) => picks.filter((p) => p.status === status).length;
  const decided = picks.filter((p) => p.status === 'won' || p.status === 'lost');
  const [won, lost, voided] = [count('won'), count('lost'), count('void')];
  const profit = picks.reduce((sum, p) => sum + p.profit, 0);
  return {
    total: picks.length, won, lost, void: voided, pending: count('pending'), review: count('review'), profit,
    rating: decided.length ? decided.reduce((sum, p) => sum + p.rating, 0) / decided.length : null,
    hitRate: decided.length ? won / decided.length : null,
    roi: decided.length + voided ? profit / (decided.length + voided) : null,
  };
}
