import { escapeHtml as esc, formatRub, normalize, parsePricebookJSON, recordKey, searchRecord, sortRecords, toExportJSON, validateRecord } from './pricebook.js';
import { deleteLocalPrice, readLocalPrices, saveLocalPrices, upsertLocalPrice } from './storage.js';
import { createCloudClient, createCloudPrice, deleteCloudPrice, fetchAudit, fetchCloudPrices, getCloudConfig, getCurrentUser, getMemberRole, importCloudPrices, updateCloudPrice } from './cloud.js';

const $ = id => document.getElementById(id);
const root = $('app');
const state = {
  loading: true, mode: 'local', client: null, user: null, role: null, prices: [],
  section: 'calculator', editing: null, model: '', service: '', hasSearched: false,
  message: '', level: 'info', audit: [], auditLoaded: false, filter: '', busy: false
};

function notify(message, level = 'info') { state.message = message; state.level = level; render(); }
function setBusy(isBusy) { state.busy = isBusy; }
function safeError(error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
function titleCase(role) { return role === 'admin' ? 'Администратор' : 'Менеджер'; }
function actionsEnabled() { return state.mode === 'local' || state.role === 'admin'; }
function prettyNumber(number) { return new Intl.NumberFormat('ru-RU').format(number); }

function renderShell(contents) {
  const badge = state.mode === 'local'
    ? '<span class="pill warning">Локальный режим</span>'
    : `<span class="pill ok">Общая база · ${esc(state.role ? titleCase(state.role) : 'вход')}</span>`;
  const userBlock = state.mode === 'cloud' && state.user
    ? `<div class="session"><span class="caption">${esc(state.user.email ?? 'Сотрудник')}</span><button class="btn secondary tiny" id="signout">Выйти</button></div>`
    : '';
  root.innerHTML = `<main class="container">
    <header class="top">
      <div class="brand"><div class="logo" aria-hidden="true">М</div><div><div class="brand-name">Мобильный Ангел</div><div class="caption">Единый прайс ремонтных услуг</div></div></div>
      <div class="session">${badge}${userBlock}</div>
    </header>
    ${state.message ? `<div class="note ${state.level === 'info' ? '' : esc(state.level)}" role="status">${esc(state.message)}</div><div class="spacer"></div>` : ''}
    ${contents}
    <div class="footer">Цены показываются только из утверждённого прайса. Система не придумывает стоимость ремонта.</div>
  </main>`;
  if ($('signout')) $('signout').onclick = signOut;
}

function renderLogin() {
  renderShell(`<section class="card login">
    <h1>Вход для сотрудников</h1>
    <p class="muted small">Войдите под своей учётной записью, чтобы видеть актуальный прайс.</p>
    <form id="loginForm">
      <div><label for="email">Рабочая почта</label><input id="email" name="email" type="email" autocomplete="username" required placeholder="manager@example.com" /></div>
      <div class="spacer"></div>
      <div><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" required minlength="6" /></div>
      <div class="actions"><button class="btn" type="submit">Войти</button></div>
    </form>
    <p class="hint small">Доступ выдаёт администратор. Открытая регистрация не предусмотрена.</p>
  </section>`);
  $('loginForm').onsubmit = async event => {
    event.preventDefault();
    const button = $('loginForm').querySelector('button'); button.disabled = true;
    try {
      const { error } = await state.client.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
      if (error) throw new Error('Войти не удалось. Проверьте почту и пароль.');
      state.message = '';
      await loadUserAndPrices();
    } catch (error) { safeError(error); }
    finally { button.disabled = false; }
  };
}

function renderUnauthorized() {
  renderShell(`<section class="card login"><h1>Нет доступа к прайсу</h1>
    <p>Учётная запись <strong>${esc(state.user?.email ?? '')}</strong> авторизована, но не назначена роль менеджера или администратора.</p>
    <div class="note warning">Попросите владельца добавить сотрудника в таблицу <code>pricebook_members</code> в Supabase.</div>
  </section>`);
}

function renderSearch() {
  const models = [...new Set(state.prices.map(row => row.model))].sort((a, b) => a.localeCompare(b, 'ru'));
  const services = [...new Set(state.prices.map(row => row.service))].sort((a, b) => a.localeCompare(b, 'ru'));
  const row = state.hasSearched ? searchRecord(state.prices, state.model, state.service) : null;
  const result = !state.hasSearched ? '<div class="note">Введите модель и услугу — покажем три утверждённые цены.</div>'
    : !normalize(state.model) || !normalize(state.service) ? '<div class="note warning">Нужно указать модель и услугу.</div>'
    : !row ? '<div class="note warning">В прайсе нет этой модели и услуги. Уточните стоимость у ответственного сотрудника.</div>'
    : `<div class="result"><span class="pill ok">Найдено в прайсе</span><p style="margin-top:11px"><strong>${esc(row.model)}</strong> · ${esc(row.service)}</p>
        <div class="price-grid">
          <div class="price-box"><span>Среднее качество</span><strong>${formatRub(row.medium)}</strong></div>
          <div class="price-box"><span>Хорошее качество</span><strong>${formatRub(row.good)}</strong></div>
          <div class="price-box"><span>Оригинал</span><strong>${formatRub(row.original)}</strong></div>
        </div><p class="hint small" style="margin-top:10px">«—» означает: вариант качества не предусмотрен в утверждённом прайсе.</p></div>`;
  return `<section class="card"><div class="section-head"><h2>Подобрать цену ремонта</h2><button class="btn secondary tiny" id="refresh">Обновить прайс</button></div>
    <form id="searchForm"><div class="fields">
      <div><label for="model">Модель телефона</label><input id="model" list="models" placeholder="Например, iPhone 15 Pro" value="${esc(state.model)}" autocomplete="off" required />
        <datalist id="models">${models.map(value => `<option value="${esc(value)}"></option>`).join('')}</datalist></div>
      <div><label for="service">Услуга</label><input id="service" list="services" placeholder="Например, замена дисплея" value="${esc(state.service)}" autocomplete="off" required />
        <datalist id="services">${services.map(value => `<option value="${esc(value)}"></option>`).join('')}</datalist></div>
    </div><div class="actions"><button type="submit" class="btn">Показать 3 цены</button><button type="button" class="btn secondary" id="clearSearch">Очистить</button></div></form>
    ${result}
  </section>`;
}

function renderToolbar() {
  const cloudNotice = state.mode === 'local'
    ? '<div class="note warning">Цены сейчас хранятся только в этом браузере. Для общего прайса настройте отдельный Supabase по инструкции в README.</div>'
    : '<div class="note">Прайс хранится в общей базе Supabase. Изменения видят другие сотрудники после обновления прайса.</div>';
  const nav = `<div class="nav"><button class="btn secondary tiny" id="nav-calculator" aria-current="${state.section === 'calculator' ? 'page' : 'false'}">Калькулятор</button>
    ${actionsEnabled() ? `<button class="btn secondary tiny" id="nav-admin" aria-current="${state.section === 'admin' ? 'page' : 'false'}">Управление прайсом</button>` : ''}
    ${state.mode === 'cloud' && state.role === 'admin' ? `<button class="btn secondary tiny" id="nav-audit" aria-current="${state.section === 'audit' ? 'page' : 'false'}">История изменений</button>` : ''}</div>`;
  return `<div class="hero"><h1>Калькулятор прайса</h1><p class="muted">Точная стоимость для клиента без расчётов и догадок.</p></div>${nav}<div class="spacer"></div>${cloudNotice}<div class="spacer"></div>`;
}

function renderPriceForm() {
  const r = state.editing;
  return `<div class="card"><div class="section-head"><h2>${r ? 'Редактировать цены' : 'Добавить услугу'}</h2>${r ? '<button id="cancelEditing" class="btn secondary tiny">Отмена</button>' : ''}</div>
    <form id="priceForm"><div class="fields">
      <div><label for="editModel">Модель телефона</label><input id="editModel" required maxlength="150" placeholder="iPhone 15 Pro" value="${esc(r?.model ?? '')}" /></div>
      <div><label for="editService">Наименование услуги</label><input id="editService" required maxlength="150" placeholder="Замена дисплея" value="${esc(r?.service ?? '')}" /></div>
    </div><div class="spacer"></div><div class="fields three">
      ${[['medium','Среднее качество'],['good','Хорошее качество'],['original','Оригинал']].map(([key,label]) => `<div><label for="${key}">${label}, ₽</label><input id="${key}" type="number" min="0" max="100000000" step="1" placeholder="Не предусмотрено" value="${r?.[key] ?? ''}" /></div>`).join('')}
    </div><div class="actions"><button class="btn" type="submit">${r ? 'Сохранить изменения' : 'Сохранить в прайс'}</button></div></form>
    <p class="hint small" style="margin-top:10px">Для отсутствующего варианта качества оставьте поле пустым.</p></div>`;
}

function renderAdmin() {
  const q = normalize(state.filter);
  const rows = state.prices.filter(row => normalize(row.model).includes(q) || normalize(row.service).includes(q));
  return `${renderPriceForm()}
    <section class="card"><div class="grid-toolbar"><div><h2 style="margin-bottom:3px">Справочник цен</h2><div class="caption">Всего позиций: ${prettyNumber(state.prices.length)}</div></div>
    <input id="adminFilter" placeholder="Фильтр по модели или услуге" aria-label="Фильтр по модели или услуге" value="${esc(state.filter)}" /></div>
    <div class="table-scroll"><table><thead><tr><th>Модель</th><th>Услуга</th><th>Среднее</th><th>Хорошее</th><th>Оригинал</th><th>Действия</th></tr></thead><tbody>
      ${rows.length ? rows.map(row => `<tr><td>${esc(row.model)}</td><td>${esc(row.service)}</td><td>${formatRub(row.medium)}</td><td>${formatRub(row.good)}</td><td>${formatRub(row.original)}</td><td><div class="row-actions"><button class="btn tiny secondary" data-edit="${esc(recordKey(row))}">Изменить</button><button class="btn tiny danger" data-delete="${esc(recordKey(row))}">Удалить</button></div></td></tr>`).join('') : '<tr><td colspan="6" class="empty">Записей пока нет</td></tr>'}
    </tbody></table></div>
    <div class="actions"><button class="btn secondary" id="exportPrices">Скачать JSON</button><button class="btn secondary" id="importPrices">Импорт JSON</button>
      ${state.mode === 'cloud' ? '<button class="btn secondary" id="copyOld">Перенести локальный прайс</button>' : ''}
      <input id="priceFile" class="hidden-file" type="file" accept=".json,application/json" /></div>
    <p class="hint small" style="margin-top:11px">Перед массовым импортом сохраните резервную копию JSON. При импорте в общую базу совпадающие позиции обновляются.</p></section>`;
}

function renderAudit() {
  return `<section class="card"><div class="section-head"><h2>История изменений</h2><button class="btn secondary tiny" id="refreshAudit">Обновить</button></div>
    <p class="muted small">Последние 25 добавлений, изменений и удалений. Журнал записывается сервером, а не браузером.</p>
    <div class="table-scroll"><table><thead><tr><th>Дата</th><th>Действие</th><th>Модель</th><th>Услуга</th></tr></thead><tbody>
      ${state.audit.length ? state.audit.map(entry => {
        const record = entry.new_row ?? entry.old_row ?? {};
        const op = { INSERT: 'Добавлено', UPDATE: 'Изменено', DELETE: 'Удалено' }[entry.operation] ?? entry.operation;
        return `<tr><td>${esc(new Date(entry.changed_at).toLocaleString('ru-RU'))}</td><td>${esc(op)}</td><td>${esc(record.model)}</td><td>${esc(record.service)}</td></tr>`;
      }).join('') : '<tr><td colspan="4" class="empty">Записей нет</td></tr>'}
    </tbody></table></div></section>`;
}

function render() {
  if (state.loading) { root.innerHTML = '<div class="loading">Загрузка калькулятора…</div>'; return; }
  if (state.mode === 'cloud' && !state.user) { renderLogin(); return; }
  if (state.mode === 'cloud' && !state.role) { renderUnauthorized(); return; }
  if (!actionsEnabled() && state.section !== 'calculator') state.section = 'calculator';
  renderShell(renderToolbar() + (state.section === 'admin' ? renderAdmin() : state.section === 'audit' ? renderAudit() : renderSearch()));
  $('nav-calculator').onclick = () => { state.message = ''; state.section = 'calculator'; render(); };
  if ($('nav-admin')) $('nav-admin').onclick = () => { state.message = ''; state.section = 'admin'; render(); };
  if ($('nav-audit')) $('nav-audit').onclick = () => openAudit();
  if (state.section === 'calculator') attachSearch();
  if (state.section === 'admin') attachAdmin();
  if (state.section === 'audit') $('refreshAudit').onclick = () => openAudit();
}

function attachSearch() {
  $('searchForm').onsubmit = event => {
    event.preventDefault();
    state.model = $('model').value; state.service = $('service').value;
    state.hasSearched = true; state.message = ''; render();
  };
  $('clearSearch').onclick = () => { state.model = ''; state.service = ''; state.hasSearched = false; state.message = ''; render(); };
  $('refresh').onclick = refreshPrices;
}

function findByKey(key) { return state.prices.find(item => recordKey(item) === key); }
function currentFormRecord() {
  return validateRecord({ model: $('editModel').value, service: $('editService').value,
    medium: $('medium').value, good: $('good').value, original: $('original').value });
}

function attachAdmin() {
  $('priceForm').onsubmit = async event => {
    event.preventDefault();
    const next = currentFormRecord();
    if (!next) return notify('Проверьте модель, услугу и цены. Укажите хотя бы одну корректную цену.', 'error');
    const previous = state.editing;
    const duplicate = state.prices.find(item => recordKey(item) === recordKey(next) && item !== previous);
    if (duplicate) return notify('Такая модель и услуга уже есть в прайсе. Измените существующую запись.', 'error');
    if (state.busy) return;
    setBusy(true);
    try {
      if (state.mode === 'cloud') {
        if (previous) await updateCloudPrice(state.client, next, previous);
        else await createCloudPrice(state.client, next);
      } else {
        const remaining = previous ? deleteLocalPrice(state.prices, previous) : state.prices;
        state.prices = saveLocalPrices(upsertLocalPrice(remaining, next));
      }
      state.editing = null;
      state.model = next.model; state.service = next.service;
      await reloadPrices();
      notify('Цена сохранена.', 'success');
    } catch (error) { safeError(error); }
    finally { setBusy(false); }
  };
  if ($('cancelEditing')) $('cancelEditing').onclick = () => { state.editing = null; render(); };
  for (const button of document.querySelectorAll('button[data-edit]')) button.onclick = () => {
    const next = findByKey(button.dataset.edit);
    if (!next) return;
    state.editing = next; state.message = ''; render();
    $('editModel')?.focus(); window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  for (const button of document.querySelectorAll('button[data-delete]')) button.onclick = async () => {
    const row = findByKey(button.dataset.delete);
    if (!row || !confirm(`Удалить «${row.model} — ${row.service}»?`)) return;
    try {
      if (state.mode === 'cloud') await deleteCloudPrice(state.client, row);
      else state.prices = saveLocalPrices(deleteLocalPrice(state.prices, row));
      if (state.editing && recordKey(state.editing) === recordKey(row)) state.editing = null;
      await reloadPrices(); notify('Запись удалена.', 'success');
    } catch (error) { safeError(error); }
  };
  $('adminFilter').oninput = event => {
    // Avoid re-rendering the input on every keystroke (keeps keyboard focus and caret position).
    state.filter = event.target.value;
    const rows = document.querySelectorAll('tbody tr');
    for (const row of rows) row.hidden = !normalize(row.textContent).includes(normalize(state.filter));
  };
  $('exportPrices').onclick = () => downloadExport();
  $('importPrices').onclick = () => $('priceFile').click();
  $('priceFile').onchange = importFile;
  if ($('copyOld')) $('copyOld').onclick = importOldLocalPrices;
}

function downloadExport() {
  const blob = new Blob([toExportJSON(state.prices)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'mobile-angel-pricebook.json';
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function importRecords(items) {
  if (state.mode === 'cloud') {
    if (items.length) await importCloudPrices(state.client, items);
  } else {
    state.prices = saveLocalPrices(items);
  }
  state.editing = null;
  await reloadPrices();
  notify(`Прайс загружен: ${prettyNumber(items.length)} записей.`, 'success');
}

async function importFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('Файл больше 5 МБ.');
    const items = parsePricebookJSON(await file.text());
    const text = state.mode === 'cloud'
      ? `Импортировать ${items.length} записей в общую базу? Совпадающие позиции будут обновлены. Это может изменить цены у всех менеджеров.`
      : `Заменить текущий локальный прайс на ${items.length} записей?`;
    if (!confirm(text)) return;
    await importRecords(items);
  } catch (error) { safeError(error); }
  finally { event.target.value = ''; }
}

async function importOldLocalPrices() {
  try {
    const items = readLocalPrices();
    if (!items.length) return notify('В этом браузере нет старого прайса для переноса.');
    if (!confirm(`Добавить ${items.length} записей старого прайса в общую базу? Совпадающие цены будут обновлены.`)) return;
    await importRecords(items);
    notify('Старый прайс перенесён. Его локальная копия сохранена.', 'success');
  } catch (error) { safeError(error); }
}

async function reloadPrices() {
  state.prices = state.mode === 'cloud' ? await fetchCloudPrices(state.client) : readLocalPrices();
  if (state.auditLoaded && state.role === 'admin') state.audit = await fetchAudit(state.client);
  render();
}

async function refreshPrices() {
  try { await reloadPrices(); notify('Прайс обновлён.', 'success'); }
  catch (error) { safeError(error); }
}

async function openAudit() {
  if (state.role !== 'admin') return;
  try {
    state.audit = await fetchAudit(state.client);
    state.auditLoaded = true; state.section = 'audit'; state.message = ''; render();
  } catch (error) { safeError(error); }
}

async function signOut() {
  try { await state.client.auth.signOut(); }
  catch { /* Even if remote signout fails, stop rendering private data. */ }
  state.user = null; state.role = null; state.prices = []; state.audit = []; state.auditLoaded = false;
  state.section = 'calculator'; state.message = ''; render();
}

async function loadUserAndPrices() {
  state.loading = true; render();
  try {
    state.user = await getCurrentUser(state.client);
    state.role = state.user ? await getMemberRole(state.client, state.user.id) : null;
    state.prices = state.role ? await fetchCloudPrices(state.client) : [];
  } catch (error) { state.prices = []; state.message = error.message; state.level = 'error'; }
  finally { state.loading = false; render(); }
}

async function start() {
  try {
    const config = getCloudConfig();
    if (!config) {
      state.mode = 'local'; state.role = 'admin'; state.prices = readLocalPrices(); state.loading = false; render();
      return;
    }
    state.mode = 'cloud';
    state.client = await createCloudClient(config);
    await loadUserAndPrices();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.user && state.role && state.section === 'calculator') {
        reloadPrices().catch(error => { state.message = error.message; state.level = 'error'; render(); });
      }
    });
  } catch (error) {
    state.loading = false; state.message = error.message; state.level = 'error';
    // Misconfigured cloud MUST NOT silently fall back to unprotected local mode.
    renderShell('<section class="card"><h1>Настройка не завершена</h1><p>Проверьте подключение Supabase и <code>config.js</code>.</p></section>');
  }
}

start();
