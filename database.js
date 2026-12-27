import { DatabaseSync } from 'node:sqlite';

export const days = [
  'Понедельник', 'Вторник', 'Среда', 'Четверг',
  'Пятница', 'Суббота', 'Воскресенье'
];

export const types = ['Салат', 'Первое', 'Второе', 'Напиток', 'Десерт'];

const catalog = [
  ['Капрезе', 'Цезарь с курицей', 'Греческий салат', 'Салат с рукколой'],
  ['Томатный суп', 'Минестроне', 'Грибной крем-суп', 'Куриный бульон'],
  ['Пицца «Маргарита»', 'Пицца «Пепперони»', 'Пицца «Четыре сыра»', 'Лазанья'],
  ['Домашний лимонад', 'Морс из клюквы', 'Апельсиновый сок', 'Эспрессо'],
  ['Тирамису', 'Панна-котта', 'Чизкейк', 'Джелато']
];

const prefixes = { menus: 'm', catalog: 'c', dishes: 'd' };

function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function migrateIds(db) {
  transaction(db, () => {
    db.exec(`
      PRAGMA defer_foreign_keys = ON;
      CREATE TABLE id_counters (
        prefix TEXT PRIMARY KEY NOT NULL,
        lastId INTEGER NOT NULL
      );
    `);
    const setCounter = db.prepare('INSERT INTO id_counters VALUES (?, ?)');
    const links = {
      menus: db.prepare('UPDATE dishes SET menuId = ? WHERE menuId = ?'),
      catalog: db.prepare('UPDATE dishes SET itemId = ? WHERE itemId = ?')
    };

    for (const [table, prefix] of Object.entries(prefixes)) {
      const rows = db.prepare(`SELECT id FROM ${table} ORDER BY rowid`).all();
      const shortId = new RegExp(`^${prefix}[0-9]+$`);
      let lastId = 0;
      for (const { id } of rows) {
        if (shortId.test(id)) lastId = Math.max(lastId, Number(id.slice(1)));
      }

      const rename = db.prepare(`UPDATE ${table} SET id = ? WHERE id = ?`);
      for (const { id } of rows) {
        if (shortId.test(id)) continue;
        lastId++;
        const next = prefix + lastId;
        rename.run(next, id);
        links[table]?.run(next, id);
      }
      setCounter.run(prefix, lastId);
    }

    if (db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('Нарушены связи между таблицами');
    }
    db.exec('PRAGMA user_version = 2');
  });
}

export function createRecord(db, table, save) {
  return transaction(db, () => {
    const prefix = prefixes[table];
    const { lastId } = db.prepare(`
      UPDATE id_counters SET lastId = lastId + 1 WHERE prefix = ? RETURNING lastId
    `).get(prefix);
    return save(prefix + lastId);
  });
}

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS menus (
      id TEXT PRIMARY KEY NOT NULL,
      day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 6),
      number TEXT NOT NULL,
      UNIQUE(day, number)
    );
    CREATE TABLE IF NOT EXISTS catalog (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT UNIQUE NOT NULL,
      type INTEGER NOT NULL CHECK(type BETWEEN 0 AND 4)
    );
    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY NOT NULL,
      menuId TEXT NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
      itemId TEXT NOT NULL REFERENCES catalog(id),
      type INTEGER NOT NULL CHECK(type BETWEEN 0 AND 4),
      UNIQUE(menuId, type)
    );
  `);

  if (!db.prepare('PRAGMA user_version').get().user_version) {
    db.exec('BEGIN');
    const addItem = db.prepare('INSERT INTO catalog VALUES (?, ?, ?)');
    const addMenu = db.prepare('INSERT INTO menus VALUES (?, ?, ?)');
    const addDish = db.prepare('INSERT INTO dishes VALUES (?, ?, ?, ?)');

    catalog.forEach((names, type) => {
      names.forEach((name, i) => addItem.run(`c${type}${i}`, name, type));
    });

    const variants = [[0, 1], [0, 2], [1, 1], [2, 1], [3, 1], [4, 1]];
    variants.forEach(([day, number], i) => {
      const id = `m${i + 1}`;
      addMenu.run(id, day, String(number));
      types.forEach((_, type) => {
        if (i === 4 && type === 4) return;
        addDish.run(`d${i + 1}${type}`, id, `c${type}${i % 3}`, type);
      });
    });
    db.exec('PRAGMA user_version = 1; COMMIT');
  }

  if (db.prepare('PRAGMA user_version').get().user_version === 1) migrateIds(db);
  return db;
}
