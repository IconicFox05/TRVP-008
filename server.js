import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { days, types, openDatabase, createRecord } from './database.js';

const db = openDatabase(process.env.DB_FILE || new URL('./pizzeria-ms.db', import.meta.url));

const files = {
  '/index.html': 'text/html; charset=utf-8',
  '/index.css': 'text/css',
  '/index.js': 'text/javascript',
  '/icons.svg': 'image/svg+xml',
  '/fonts/FiraSans-Regular.ttf': 'font/ttf'
};

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function readBody(request) {
  let text = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 8192) fail(413, 'Слишком большой запрос');
  }

  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    fail(400, 'Ошибка формата JSON');
  }
  fail(400, 'Ожидается объект');
}

function menuInfo(menu) {
  return { ...menu, name: days[menu.day] + ' · Вариант ' + menu.number };
}

function getMenus() {
  const menus = db.prepare('SELECT * FROM menus ORDER BY day, length(number), number').all();
  const dishes = db.prepare(`
    SELECT d.*, c.name FROM dishes d JOIN catalog c ON c.id = d.itemId
    ORDER BY d.type
  `).all();

  return menus.map(menu => ({
    ...menuInfo(menu),
    dishes: dishes.filter(dish => dish.menuId === menu.id)
  }));
}

function saveMenu(id, { day, number }, edit) {
  if (!Number.isInteger(day) || !days[day]) fail(400, 'Выберите день недели');
  if (typeof number !== 'string' || !/^[1-9]\d{0,8}$/.test(number)) {
    fail(400, 'Введите положительный номер варианта до 9 цифр');
  }
  if (db.prepare('SELECT id FROM menus WHERE day = ? AND number = ? AND id <> ?').get(day, number, id)) {
    fail(409, 'На этот день уже есть вариант с таким номером');
  }

  if (edit) {
    db.prepare('UPDATE menus SET day = ?, number = ? WHERE id = ?').run(day, number, id);
  } else {
    db.prepare('INSERT INTO menus VALUES (?, ?, ?)').run(id, day, number);
  }
  return menuInfo({ id, day, number });
}

function checkType(type) {
  if (!Number.isInteger(type) || !types[type]) fail(400, 'Выберите тип блюда');
}

function saveItem(id, { name, type }, edit) {
  checkType(type);
  if (typeof name !== 'string' || !name.trim() || name.length > 80) {
    fail(400, 'Введите название блюда до 80 символов');
  }
  name = name.trim().replace(/\s+/g, ' ');
  const items = db.prepare('SELECT name FROM catalog WHERE id <> ?').all(id);
  if (items.some(item => item.name.toLowerCase() === name.toLowerCase())) {
    fail(409, 'Такое название уже есть в справочнике');
  }
  if (edit) {
    db.prepare('UPDATE catalog SET name = ?, type = ? WHERE id = ?').run(name, type, id);
  } else {
    db.prepare('INSERT INTO catalog VALUES (?, ?, ?)').run(id, name, type);
  }
  return { id, name, type };
}

function saveDish(id, { menuId, itemId, type }, edit) {
  checkType(type);
  if (typeof menuId !== 'string' || !db.prepare('SELECT id FROM menus WHERE id = ?').get(menuId)) {
    fail(404, 'Меню не найдено');
  }
  if (typeof itemId !== 'string' || !db.prepare('SELECT id FROM catalog WHERE id = ?').get(itemId)) {
    fail(400, 'Выберите блюдо из справочника');
  }
  const duplicate = db.prepare('SELECT id FROM dishes WHERE menuId = ? AND type = ? AND id <> ?');
  if (duplicate.get(menuId, type, id)) {
    fail(409, `В этом меню уже есть блюдо типа «${types[type]}». Выберите другой тип или меню.`);
  }

  if (edit) {
    db.prepare('UPDATE dishes SET menuId = ?, itemId = ?, type = ? WHERE id = ?')
      .run(menuId, itemId, type, id);
  } else {
    db.prepare('INSERT INTO dishes VALUES (?, ?, ?, ?)').run(id, menuId, itemId, type);
  }
  return { id, menuId, itemId, type };
}

function deleteRecord(table, id) {
  if (table === 'catalog') {
    const menus = db.prepare(`
      SELECT DISTINCT m.day, m.number FROM menus m
      JOIN dishes d ON d.menuId = m.id
      WHERE d.itemId = ? ORDER BY m.day, length(m.number), m.number
    `).all(id);
    if (menus.length) {
      const names = menus.map(menu => menuInfo(menu).name).join(', ');
      fail(409, 'Сначала уберите блюдо из меню: ' + names);
    }
  }
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  return { id };
}

const save = { menus: saveMenu, dishes: saveDish, catalog: saveItem };

function api(path, method, data) {
  if (method === 'GET') {
    if (path === '/api/menus') return getMenus();
    if (path === '/api/catalog') {
      return { days, types, items: db.prepare('SELECT * FROM catalog ORDER BY type, rowid').all() };
    }
  }

  const match = path.match(/^\/api\/(menus|dishes|catalog)(?:\/([\w-]+))?$/);
  if (!match) fail(404, 'Ресурс не найден');
  const [, table, id] = match;
  if (method === 'POST' && !id) {
    return createRecord(db, table, nextId => save[table](nextId, data, false));
  }
  if (id) {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!row) fail(404, 'Запись не найдена');
    if (method === 'DELETE') return deleteRecord(table, id);
    if (method === 'PUT') return save[table](id, data, true);
    if (method === 'PATCH' && table === 'dishes') {
      return saveDish(id, { ...row, menuId: data.menuId }, true);
    }
  }
  fail(405, 'Операция недоступна');
}

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    const method = request.method;
    if (path.startsWith('/api/')) {
      const data = ['POST', 'PUT', 'PATCH'].includes(method) ? await readBody(request) : {};
      send(response, method === 'POST' ? 201 : 200, api(path, method, data));
      return;
    }

    const file = path === '/' ? '/index.html' : path;
    if (!Object.hasOwn(files, file)) fail(404, 'Файл не найден');
    const content = await readFile(new URL('./public' + file, import.meta.url));
    response.writeHead(200, { 'Content-Type': files[file] });
    response.end(content);
  } catch (error) {
    if (!error.status) console.error(error);
    send(response, error.status || 500, { message: error.status ? error.message : 'Ошибка сервера' });
  }
});

server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}`);
});
