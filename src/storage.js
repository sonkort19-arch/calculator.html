import { LEGACY_STORAGE_KEY, parsePricebookJSON, recordKey, sortRecords, validateRecord } from './pricebook.js';

export function readLocalPrices(store = localStorage) {
  try { return parsePricebookJSON(store.getItem(LEGACY_STORAGE_KEY) ?? '[]'); }
  catch (error) { throw new Error(`Не удалось прочитать локальный прайс: ${error.message}`); }
}

export function saveLocalPrices(records, store = localStorage) {
  const valid = parsePricebookJSON(JSON.stringify(records));
  store.setItem(LEGACY_STORAGE_KEY, JSON.stringify(valid));
  return valid;
}

export function upsertLocalPrice(records, next) {
  const validated = validateRecord(next);
  if (!validated) throw new Error('Проверьте модель, услугу и цены.');
  const key = recordKey(validated);
  return sortRecords([...records.filter(record => recordKey(record) !== key), validated]);
}

export function deleteLocalPrice(records, target) {
  return records.filter(record => recordKey(record) !== recordKey(target));
}
