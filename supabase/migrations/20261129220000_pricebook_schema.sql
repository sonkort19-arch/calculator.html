-- Run in a NEW, dedicated Supabase project. Do not run against existing CRM databases.
-- Only authenticated, explicitly assigned staff can view prices. Only admins can edit.
begin;

create schema if not exists pricebook_private;
revoke all on schema pricebook_private from public, anon, authenticated;

create table if not exists public.pricebook_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'manager')),
  joined_at timestamptz not null default now()
);

create table if not exists public.pricebook_items (
  id uuid primary key default gen_random_uuid(),
  model text not null check (length(btrim(model)) between 1 and 150),
  service text not null check (length(btrim(service)) between 1 and 150),
  model_key text generated always as (lower(btrim(regexp_replace(model, '\s+', ' ', 'g')))) stored,
  service_key text generated always as (lower(btrim(regexp_replace(service, '\s+', ' ', 'g')))) stored,
  medium integer check (medium between 0 and 100000000),
  good integer check (good between 0 and 100000000),
  original integer check (original between 0 and 100000000),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint pricebook_some_quality check (medium is not null or good is not null or original is not null),
  constraint pricebook_unique_combo unique (model_key, service_key)
);

create table if not exists public.pricebook_audit (
  id bigint generated always as identity primary key,
  price_id uuid not null,
  operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
  actor_id uuid references auth.users(id) on delete set null,
  old_row jsonb,
  new_row jsonb,
  changed_at timestamptz not null default now()
);

create index if not exists pricebook_audit_latest_idx on public.pricebook_audit (changed_at desc);

create or replace function pricebook_private.stamp_price()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

create or replace function pricebook_private.audit_price()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.pricebook_audit (price_id, operation, actor_id, old_row, new_row)
  values (coalesce(new.id, old.id), tg_op, auth.uid(),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end);
  return coalesce(new, old);
end;
$$;

revoke all on function pricebook_private.stamp_price() from public, anon, authenticated;
revoke all on function pricebook_private.audit_price() from public, anon, authenticated;

drop trigger if exists pricebook_stamp_price on public.pricebook_items;
create trigger pricebook_stamp_price
before insert or update on public.pricebook_items
for each row execute function pricebook_private.stamp_price();

drop trigger if exists pricebook_audit_price on public.pricebook_items;
create trigger pricebook_audit_price
after insert or update or delete on public.pricebook_items
for each row execute function pricebook_private.audit_price();

alter table public.pricebook_members enable row level security;
alter table public.pricebook_items enable row level security;
alter table public.pricebook_audit enable row level security;

revoke all on table public.pricebook_members from anon, authenticated;
revoke all on table public.pricebook_items from anon, authenticated;
revoke all on table public.pricebook_audit from anon, authenticated;

grant select on public.pricebook_members to authenticated;
grant select, insert, update, delete on public.pricebook_items to authenticated;
grant select on public.pricebook_audit to authenticated;

-- Employees may only inspect their own membership, never create or change roles.
create policy pricebook_members_read_own on public.pricebook_members
for select to authenticated using (user_id = (select auth.uid()));

create policy pricebook_items_read_staff on public.pricebook_items
for select to authenticated using (
  exists (select 1 from public.pricebook_members m
          where m.user_id = (select auth.uid()) and m.role in ('admin','manager'))
);

create policy pricebook_items_insert_admin on public.pricebook_items
for insert to authenticated with check (
  exists (select 1 from public.pricebook_members m
          where m.user_id = (select auth.uid()) and m.role = 'admin')
);

create policy pricebook_items_update_admin on public.pricebook_items
for update to authenticated
using (exists (select 1 from public.pricebook_members m
              where m.user_id = (select auth.uid()) and m.role = 'admin'))
with check (exists (select 1 from public.pricebook_members m
                   where m.user_id = (select auth.uid()) and m.role = 'admin'));

create policy pricebook_items_delete_admin on public.pricebook_items
for delete to authenticated using (
  exists (select 1 from public.pricebook_members m
          where m.user_id = (select auth.uid()) and m.role = 'admin')
);

create policy pricebook_audit_read_admin on public.pricebook_audit
for select to authenticated using (
  exists (select 1 from public.pricebook_members m
          where m.user_id = (select auth.uid()) and m.role = 'admin')
);

commit;
