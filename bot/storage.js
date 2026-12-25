import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Замена localStorage: один JSON-файл. */
export function createFileStorage(path) {
  mkdirSync(dirname(path), { recursive: true });
  let data = {};
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    // Повреждённый файл не затираем: в нём статистика.
    if (e.code !== 'ENOENT') throw new Error(`Не читается файл статистики ${path}: ${e.message}`);
  }
  return {
    getItem: (key) => data[key] ?? null,
    setItem(key, value) {
      data = { ...data, [key]: value };
      // Запись через временный файл: сбой посередине не испортит статистику.
      writeFileSync(`${path}.tmp`, JSON.stringify(data));
      renameSync(`${path}.tmp`, path);
    },
  };
}

/** Свой файл у каждого пользователя: <dir>/<id чата>.json. */
export function createUserStorages(dir) {
  mkdirSync(dir, { recursive: true });
  return {
    ids: () => readdirSync(dir).map((name) => /^(\d+)\.json$/.exec(name)?.[1]).filter(Boolean).map(Number),
    open: (id) => createFileStorage(join(dir, `${id}.json`)),
  };
}
