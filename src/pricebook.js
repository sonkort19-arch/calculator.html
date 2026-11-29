/** Domain rules are independent of the UI and storage provider. */
export const LEGACY_STORAGE_KEY = 'mobile-angel-pricebook-v1';
export const MAX_PRICE = 100_000_000;
export const MAX_ITEMS = 10_000;

export const normalize = value => String(value ?? '')
  .trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru');

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,
  ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export const formatRub = value => value == null ? '—' : `${new Intl.NumberFormat('ru-RU').format(value)} ₽`;

function parsePrice(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  // Number(' ') is 0, not an intentional price.
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 && number <= MAX_PRICE ? number : undefined;
}

export function validateRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { model, service } = value;
  if (typeof model !== 'string' || typeof service !== 'string') return null;
  if (!normalize(model) || !normalize(service) || model.length > 150 || service.length > 150) return null;
  const medium = parsePrice(value.medium);
  const good = parsePrice(value.good);
  const original = parsePrice(value.original);
  if ([medium, good, original].some(x => x === undefined) || [medium, good, original].every(x => x === null)) return null;
  return { model: model.trim().replace(/\s+/gu, ' '), service: service.trim().replace(/\s+/gu, ' '), medium, good, original };
}

export function recordKey(record) {
  return `${normalize(record.model)}\u0000${normalize(record.service)}`;
}

export function parsePricebookJSON(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw new Error('Файл не является корректным JSON.'); }
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error('Ожидается массив не более 10 000 записей.');
  const keys = new Set();
  const result = [];
  for (const raw of value) {
    const record = validateRecord(raw);
    if (!record) throw new Error('Есть некорректная запись. Модель, услуга и хотя бы одна цена обязательны.');
    const key = recordKey(record);
    if (keys.has(key)) throw new Error(`Повторяется модель и услуга: ${record.model} / ${record.service}.`);
    keys.add(key);
    result.push(record);
  }
  return sortRecords(result);
}

export function sortRecords(records) {
  return [...records].sort((a, b) => a.model.localeCompare(b.model, 'ru') || a.service.localeCompare(b.service, 'ru'));
}

export function searchRecord(records, model, service) {
  if (!normalize(model) || !normalize(service)) return null;
  return records.find(record => normalize(record.model) === normalize(model) && normalize(record.service) === normalize(service)) ?? null;
}

export function toExportJSON(records) {
  return JSON.stringify(sortRecords(records).map(({ model, service, medium, good, original }) => ({ model, service, medium, good, original })), null, 2);
}
