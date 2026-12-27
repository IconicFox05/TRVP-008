const find = selector => document.querySelector(selector);
const list = find('.menulists-container');
const filters = find('.filters');
const dialog = find('dialog');
const form = find('form');
const fields = find('.fields');
const warning = find('.warning');
const submit = find('[type=submit]');
const dishIcons = ['salad', 'soup', 'pizza', 'cup-soda', 'cake-slice'];

let menus = [];
let catalog = [];
let days = [];
let types = [];
let directory = false;
let filter = -1;
let timer;

async function request(path, method = 'GET', data) {
  const response = await fetch('/api/' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message);
  return result;
}

function notify(message) {
  const toast = find('#toast');
  clearTimeout(timer);
  toast.textContent = message;
  toast.hidden = false;
  timer = setTimeout(() => toast.hidden = true, 3500);
}

async function refresh() {
  const [variants, reference] = await Promise.all([request('menus'), request('catalog')]);
  menus = variants;
  catalog = reference.items;
  days = reference.days;
  types = reference.types;
  render();
}

function control(icon, title, action) {
  const button = document.createElement('button');
  button.className = 'icon';
  button.title = title;
  button.setAttribute('aria-label', title);
  button.innerHTML = `<svg aria-hidden="true"><use href="/icons.svg#${icon}"/></svg>`;
  button.onclick = action;
  return button;
}

function dishCard(dish, menu) {
  const row = find('#dish-template').content.firstElementChild.cloneNode(true);
  row.querySelector('use').setAttribute('href', '/icons.svg#' + dishIcons[dish.type]);
  row.querySelector('svg').classList.add('type' + dish.type);
  row.querySelector('small').textContent = types[dish.type];
  const edit = () => menu ? dishForm(menu, dish) : itemForm(dish);
  const name = document.createElement('button');
  name.className = 'dish-name';
  name.textContent = dish.name;
  name.title = 'Изменить блюдо';
  name.onclick = edit;
  row.querySelector('h3').append(name);
  const controls = row.querySelector('.controls');
  if (menu) controls.append(control('arrow-right-left', 'Перенести блюдо', () => moveDish(dish)));
  controls.append(control('pencil', 'Изменить блюдо', edit));
  const resource = menu ? 'dishes' : 'catalog';
  const title = menu ? 'Убрать из меню' : 'Удалить из справочника';
  controls.append(control('trash-2', title, () => remove(resource, dish, menu)));
  return row;
}

function menuCard(menu) {
  const card = find('#menu-template').content.firstElementChild.cloneNode(true);
  card.querySelector('h2').textContent = days[menu.day];
  card.querySelector('.variant').textContent = 'Вариант ' + menu.number;
  card.querySelector('.controls').append(
    control('pencil', 'Изменить меню', () => menuForm(menu)),
    control('trash-2', 'Удалить меню', () => remove('menus', menu))
  );
  const rows = card.querySelector('.dishes-container');
  for (const dish of menu.dishes) rows.append(dishCard(dish, menu));
  if (!menu.dishes.length) rows.textContent = 'В этом меню пока нет блюд';
  card.querySelector('.add-dish-btn').onclick = () => dishForm(menu);
  return card;
}

function render() {
  find('#lunch').classList.toggle('active', !directory);
  find('#catalog').classList.toggle('active', directory);
  find('h1').textContent = directory ? 'Справочник блюд' : 'Бизнес-ланчи';
  find('#create span').textContent = directory ? 'Новое блюдо' : 'Добавить меню';
  filters.replaceChildren();
  list.replaceChildren();
  list.classList.toggle('directory', directory);

  const labels = directory ? ['Все блюда', ...types] : ['Все дни', ...days];
  labels.forEach((label, index) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.classList.toggle('selected', filter === index - 1);
    button.onclick = () => {
      filter = index - 1;
      render();
    };
    filters.append(button);
  });

  if (directory) {
    for (const item of catalog) {
      if (filter === -1 || filter === item.type) list.append(dishCard(item));
    }
    if (!list.children.length) list.textContent = 'Блюд пока нет.';
  } else {
    for (const menu of menus) {
      if (filter === -1 || filter === menu.day) list.append(menuCard(menu));
    }
    if (!list.children.length) list.textContent = 'Меню пока нет. Добавьте первый вариант.';
  }
}

function openForm(title, action, handle) {
  form.querySelector('h2').textContent = title;
  fields.replaceChildren();
  warning.hidden = true;
  submit.textContent = action;
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await handle();
      dialog.close();
      await refresh().catch(() => notify('Обновите страницу для загрузки данных'));
    } catch (error) {
      warning.textContent = error.message;
      warning.hidden = false;
    } finally {
      submit.disabled = false;
    }
  };
}

function field(title, input) {
  const label = document.createElement('label');
  label.textContent = title;
  label.append(input);
  fields.append(label);
  return input;
}

function select(title, options, value) {
  const input = document.createElement('select');
  options.forEach((option, i) => {
    input.add(typeof option === 'string' ? new Option(option, i) : new Option(option.name, option.id));
  });
  input.required = true;
  input.value = value;
  return field(title, input);
}

function textField(title, value = '') {
  const input = document.createElement('input');
  input.required = true;
  input.value = value;
  input.maxLength = 80;
  return field(title, input);
}

function show(id) {
  if (id) {
    const info = document.createElement('small');
    info.textContent = 'ID: ' + id;
    fields.append(info);
  }
  dialog.showModal();
  fields.querySelector('input, select')?.focus();
}

function menuForm(menu) {
  openForm(menu ? 'Изменить меню' : 'Новое меню', 'Сохранить', async () => {
    const data = { day: Number(day.value), number: number.value.trim() };
    if (menu) await request('menus/' + menu.id, 'PUT', data);
    else await request('menus', 'POST', data);
    if (filter !== -1) filter = data.day;
  });

  const day = select('День недели', days, menu?.day ?? Math.max(filter, 0));
  const number = textField('Номер варианта', menu?.number);
  number.inputMode = 'numeric';
  number.maxLength = 9;
  function suggestNumber() {
    let n = 1;
    while (menus.some(m => m.day === Number(day.value) && m.number === String(n))) n++;
    number.value = n;
  }
  if (!menu) {
    suggestNumber();
    day.onchange = suggestNumber;
  }
  show(menu?.id);
}

function itemForm(item) {
  const title = item ? 'Изменить блюдо' : 'Новое блюдо';
  openForm(title, item ? 'Сохранить' : 'Добавить', async () => {
    const data = { name: name.value, type: Number(type.value) };
    if (item) await request('catalog/' + item.id, 'PUT', data);
    else await request('catalog', 'POST', data);
    if (filter !== -1) filter = data.type;
  });
  const name = textField('Название блюда', item?.name);
  const type = select('Тип по умолчанию', types, item?.type ?? Math.max(filter, 0));
  show(item?.id);
}

function dishForm(menu, dish) {
  if (!catalog.length) return notify('Сначала добавьте блюдо в справочник');
  openForm(dish ? 'Изменить блюдо' : 'Добавить блюдо', 'Сохранить', async () => {
    const data = { menuId: menu.id, itemId: item.value, type: Number(type.value) };
    if (dish) await request('dishes/' + dish.id, 'PUT', data);
    else await request('dishes', 'POST', data);
  });

  const first = catalog.find(item => !menu.dishes.some(d => d.type === item.type)) ?? catalog[0];
  const item = select('Название блюда', catalog, dish?.itemId ?? first.id);
  const type = select('Тип блюда', types, dish?.type ?? first.type);
  item.onchange = () => {
    type.value = catalog[item.selectedIndex].type;
  };
  show(dish?.id);
}

function moveDish(dish) {
  const targets = menus.filter(m => m.id !== dish.menuId);
  if (!targets.length) return notify('Сначала создайте ещё одно меню');
  openForm('Перенести блюдо', 'Перенести', async () => {
    await request('dishes/' + dish.id, 'PATCH', { menuId: target.value });
    if (filter !== -1) filter = targets[target.selectedIndex].day;
    notify('Блюдо перенесено');
  });
  fields.textContent = dish.name;
  const free = targets.find(m => !m.dishes.some(d => d.type === dish.type));
  const target = select('Куда перенести', targets, free?.id ?? targets[0].id);
  show(dish.id);
}

function remove(resource, entry, menu) {
  const titles = {
    menus: 'Удалить меню?',
    dishes: 'Убрать блюдо из меню?',
    catalog: 'Удалить из справочника?'
  };
  openForm(titles[resource], menu ? 'Убрать' : 'Удалить', () =>
    request(resource + '/' + entry.id, 'DELETE')
  );
  fields.textContent = entry.name;
  if (menu) {
    const variant = document.createElement('small');
    variant.textContent = menu.name;
    fields.append(variant);
  }
  if (resource === 'menus' && entry.dishes.length) {
    fields.append('. Все блюда этого варианта будут удалены из меню.');
  }
  show();
}

function switchPage(value) {
  directory = value;
  filter = -1;
  render();
}

find('#catalog').onclick = () => switchPage(true);
find('#lunch').onclick = () => switchPage(false);
find('#create').onclick = () => directory ? itemForm() : menuForm();
find('#close').onclick = find('#cancel').onclick = () => dialog.close();
form.oninput = () => warning.hidden = true;
refresh().catch(() => notify('Не удалось загрузить данные. Обновите страницу.'));
