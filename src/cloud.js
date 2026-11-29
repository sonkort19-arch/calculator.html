import { MAX_ITEMS, sortRecords, validateRecord } from './pricebook.js';

// A specific SDK release is pinned. Loaded only when a separate Supabase project is configured.
const SUPABASE_SDK_URL = 'https://esm.sh/@supabase/supabase-js@2.49.10?bundle&target=es2022';

export function getCloudConfig(globalScope = window) {
  const config = globalScope.PRICEBOOK_CONFIG ?? {};
  const url = String(config.supabaseUrl ?? '').trim().replace(/\/$/, '');
  const key = String(config.supabasePublishableKey ?? '').trim();
  if (!url && !key) return null;
  if (!/^https:\/\/[a-z\d-]+\.supabase\.co$/.test(url) || !(key.startsWith('sb_publishable_') || key.startsWith('eyJ'))) {
    throw new Error('В config.js неверно указан URL Supabase или публичный ключ.');
  }
  return { url, key };
}

export async function createCloudClient(config) {
  const { createClient } = await import(SUPABASE_SDK_URL);
  return createClient(config.url, config.key, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
  });
}

export async function getCurrentUser(client) {
  const { data, error } = await client.auth.getUser();
  if (error) return null;
  return data.user ?? null;
}

export async function getMemberRole(client, userId) {
  const { data, error } = await client.from('pricebook_members').select('role').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Ошибка проверки роли: ${error.message}`);
  return data?.role === 'admin' || data?.role === 'manager' ? data.role : null;
}

export async function fetchCloudPrices(client) {
  const all = [];
  const PAGE = 500;
  while (all.length < MAX_ITEMS) {
    const { data, error } = await client.from('pricebook_items')
      .select('id,model,service,medium,good,original,version,updated_at')
      .order('id', { ascending: true }).range(all.length, all.length + PAGE - 1);
    if (error) throw new Error(`Ошибка загрузки прайса: ${error.message}`);
    const page = data ?? [];
    all.push(...page);
    if (page.length < PAGE) break;
  }
  return sortRecords(all);
}

export async function createCloudPrice(client, record) {
  const validated = validateRecord(record);
  if (!validated) throw new Error('Некорректная запись.');
  const { error } = await client.from('pricebook_items').insert(validated);
  if (error) throw new Error(error.code === '23505' ? 'Эта модель и услуга уже есть в прайсе.' : error.message);
}

export async function updateCloudPrice(client, record, oldRecord) {
  const validated = validateRecord(record);
  if (!validated) throw new Error('Некорректная запись.');
  const { data, error } = await client.from('pricebook_items').update(validated)
    .eq('id', oldRecord.id).eq('version', oldRecord.version).select('id').maybeSingle();
  if (error) throw new Error(error.code === '23505' ? 'Такая модель и услуга уже существуют.' : error.message);
  if (!data) throw new Error('Запись уже изменил другой сотрудник. Обновите прайс и повторите изменение.');
}

export async function deleteCloudPrice(client, oldRecord) {
  const { data, error } = await client.from('pricebook_items').delete()
    .eq('id', oldRecord.id).eq('version', oldRecord.version).select('id').maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Запись уже изменена или удалена. Обновите прайс.');
}

/** Import is additive/upsert, never silently replaces the whole shared pricebook. */
export async function importCloudPrices(client, records) {
  const PAGE = 100;
  let done = 0;
  for (let offset = 0; offset < records.length; offset += PAGE) {
    const { error } = await client.from('pricebook_items').upsert(records.slice(offset, offset + PAGE), {
      onConflict: 'model_key,service_key'
    });
    if (error) throw new Error(`Загружено ${done} из ${records.length}. Остальная загрузка прервана: ${error.message}`);
    done += Math.min(PAGE, records.length - offset);
  }
  return done;
}

export async function fetchAudit(client) {
  const { data, error } = await client.from('pricebook_audit')
    .select('id,operation,old_row,new_row,changed_at').order('id', { ascending: false }).limit(25);
  if (error) throw new Error(error.message);
  return data ?? [];
}
