import { createChat } from './chat.js';

/** Бот открыт для всех. storages: отдельное хранилище на каждого пользователя. */
export function createBot({ telegram, source, storages, log = console.error }) {
  const chats = new Map();
  const chat = (id) => {
    if (!chats.has(id)) chats.set(id, createChat({ chatId: id, telegram, source, storage: storages.open(id), log }));
    return chats.get(id);
  };

  return {
    async handle(update) {
      const { message, callback_query: query } = update;
      // Только личные чаты: в группе статистика и кнопки были бы общими.
      const from = message ?? query?.message;
      if (from?.chat.type !== 'private') return;
      try {
        await chat(from.chat.id).handle(update);
      } catch (e) {
        log(e.message);
      }
    },
    /** Вызывается по таймеру. Сбой у одного пользователя не мешает остальным. */
    async tick() {
      for (const id of storages.ids()) {
        try {
          await chat(id).tick();
        } catch (e) {
          log(e.message);
        }
      }
    },
  };
}
