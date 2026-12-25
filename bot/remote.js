const KEY = 'corner-picks-users';

/**
 * Хранилище в Upstash Redis: на Render файлы пропадают при каждом перезапуске.
 * Всё читается при старте, дальше работаем из памяти, а изменения отправляем следом.
 */
export async function createRemoteStorages({ url, token, fetchFn = fetch, log = console.error, retryMs = 5000 }) {
  async function command(...args) {
    let body;
    try {
      const res = await fetchFn(url, {
        method: 'POST', headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify(args), signal: AbortSignal.timeout(20_000),
      });
      body = await res.json();
    } catch {
      throw new Error(`Upstash ${args[0]}: нет ответа`);
    }
    if (body.error) throw new Error(`Upstash ${args[0]}: ${body.error}`);
    return body.result;
  }

  const users = new Map();
  const saved = await command('HGETALL', KEY);
  for (let i = 0; i < saved.length; i += 2) users.set(Number(saved[i]), JSON.parse(saved[i + 1]));

  const dirty = new Set();
  let writing = null;
  async function write() {
    while (dirty.size) {
      const [id] = dirty;
      dirty.delete(id);
      try {
        await command('HSET', KEY, String(id), JSON.stringify(users.get(id)));
      } catch (e) {
        dirty.add(id);
        log(e.message);
        await new Promise((resolve) => { setTimeout(resolve, retryMs); });
      }
    }
    writing = null;
  }

  return {
    ids: () => [...users.keys()],
    open: (id) => ({
      getItem: (key) => users.get(id)?.[key] ?? null,
      setItem(key, value) {
        users.set(id, { ...users.get(id), [key]: value });
        dirty.add(id);
        writing ??= write();
      },
    }),
    /** Ждёт, пока все изменения сохранятся. */
    flush: async () => { await writing; },
  };
}
