const MAX_WAIT = 30;

export function createTelegram(token, fetchFn = fetch) {
  async function call(method, params = {}, timeout = 20_000, retry = true) {
    let body;
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params), signal: AbortSignal.timeout(timeout),
      });
      body = await res.json();
    } catch {
      // Адрес запроса содержит токен, поэтому исходную ошибку наружу не отдаём.
      throw new Error(`Telegram ${method}: нет ответа`);
    }
    // Telegram просит подождать, когда сообщений слишком много.
    const wait = body.parameters?.retry_after;
    if (retry && body.error_code === 429 && wait <= MAX_WAIT) {
      await new Promise((resolve) => { setTimeout(resolve, wait * 1000); });
      return call(method, params, timeout, false);
    }
    if (!body.ok) throw Object.assign(new Error(`Telegram ${method}: ${body.description}`), { code: body.error_code });
    return body.result;
  }

  return {
    call,
    async download(fileId) {
      const { file_path: path } = await call('getFile', { file_id: fileId });
      try {
        const res = await fetchFn(`https://api.telegram.org/file/bot${token}/${path}`, { signal: AbortSignal.timeout(20_000) });
        return await res.text();
      } catch {
        throw new Error('Не удалось скачать файл из Telegram');
      }
    },
  };
}
