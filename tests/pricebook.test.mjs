import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, normalize, validateRecord, parsePricebookJSON, searchRecord, toExportJSON, MAX_PRICE } from '../src/pricebook.js';
import { deleteLocalPrice, readLocalPrices, saveLocalPrices, upsertLocalPrice } from '../src/storage.js';

const sample = { model: 'iPhone 15 Pro', service: 'Замена дисплея', medium: 8000, good: 12000, original: null };

test('search ignores lettercase and duplicated spaces', () => {
  assert.equal(searchRecord([sample], ' IPHONE   15 PRO ', '   замена  дисплея '), sample);
});
test('blank input and unavailable quality are not mistaken for zero', () => {
  assert.deepEqual(validateRecord({ ...sample, medium: '', good: '0' }), { ...sample, medium: null, good: 0 });
  assert.equal(validateRecord({ ...sample, medium: '', good: '', original: '' }), null);
});
test('negative, decimals and excessive amounts are rejected', () => {
  for (const medium of [-1, 1.5, 'abc', MAX_PRICE + 1, '1e100', true]) {
    assert.equal(validateRecord({ ...sample, medium, good: null }), null);
  }
});
test('duplicate model and service combinations are rejected during import', () => {
  assert.throws(() => parsePricebookJSON(JSON.stringify([sample, { ...sample, model: ' iphone   15 pro ' }])), /Повторяется/);
});
test('HTML input is escaped, not interpreted as markup', () => {
  assert.equal(escapeHtml('<img src=x onerror="x">'), '&lt;img src=x onerror=&quot;x&quot;&gt;');
  assert.equal(normalize('  IPHONE  15   PRO '), 'iphone 15 pro');
});
test('export roundtrips without exposing internal identifiers', () => {
  const original = [{ ...sample, id: 'secret-id', version: 4 }];
  const roundtrip = parsePricebookJSON(toExportJSON(original));
  assert.equal(roundtrip.length, 1);
  assert.deepEqual(roundtrip[0], sample);
});
test('local storage is backward compatible', () => {
  const values = new Map();
  const store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.deepEqual(readLocalPrices(store), []);
  saveLocalPrices([sample], store);
  assert.deepEqual(readLocalPrices(store), [sample]);
  assert.equal(upsertLocalPrice([sample], { ...sample, good: 13000 }).length, 1);
  assert.deepEqual(deleteLocalPrice([sample], sample), []);
});
