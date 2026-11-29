-- Lipadoh recipient directory: run in Supabase SQL Editor.
-- Uses the existing public.recipients table and preserves the app's recipient_name field.

create table if not exists public.recipients (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  recipient_name text,
  name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.recipients add column if not exists recipient_name text;
alter table public.recipients add column if not exists name text;
alter table public.recipients add column if not exists created_at timestamptz not null default now();
alter table public.recipients add column if not exists updated_at timestamptz not null default now();
alter table public.recipients add column if not exists transaction_cost numeric(12,2) not null default 0;
alter table public.recipients drop constraint if exists recipients_transaction_cost_nonnegative;
alter table public.recipients add constraint recipients_transaction_cost_nonnegative check (transaction_cost >= 0) not valid;

-- Backfill both name columns, including rows created by earlier test SQL.
update public.recipients
set recipient_name = coalesce(nullif(trim(recipient_name), ''), nullif(trim(name), '')),
    name = coalesce(nullif(trim(name), ''), nullif(trim(recipient_name), ''))
where nullif(trim(recipient_name), '') is null
   or nullif(trim(name), '') is null;

-- Keep the two name columns synchronized for compatibility with earlier versions.
create or replace function public.sync_recipient_names()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if TG_OP = 'INSERT' then
    new.recipient_name := coalesce(nullif(trim(new.recipient_name), ''), nullif(trim(new.name), ''));
    new.name := coalesce(nullif(trim(new.name), ''), nullif(trim(new.recipient_name), ''));
  elsif new.recipient_name is distinct from old.recipient_name then
    new.name := new.recipient_name;
  elsif new.name is distinct from old.name then
    new.recipient_name := new.name;
  end if;
  if new.recipient_name is null or length(trim(new.recipient_name)) = 0 then
    raise exception 'Recipient name is required';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists recipients_sync_names on public.recipients;
create trigger recipients_sync_names
before insert or update on public.recipients
for each row execute function public.sync_recipient_names();

-- Only Kenyan 10-digit mobile numbers used by the app.
alter table public.recipients drop constraint if exists recipients_phone_format;
alter table public.recipients add constraint recipients_phone_format
check (phone ~ '^0[17][0-9]{8}$') not valid;

alter table public.recipients enable row level security;

-- Public app can look up one matching number; it cannot list or write the directory.
drop function if exists public.lookup_recipient(text);
create function public.lookup_recipient(phone_number text)
returns table(recipient_name text)
language sql
security definer
set search_path = ''
stable
as $$
  select r.recipient_name
  from public.recipients as r
  where r.phone = phone_number
    and phone_number ~ '^0[17][0-9]{8}$'
  limit 1;
$$;

revoke all on function public.lookup_recipient(text) from public;
grant execute on function public.lookup_recipient(text) to anon, authenticated;

-- Admin CRUD is performed by /api/admin-recipients using the Vercel-only
-- SUPABASE_SERVICE_ROLE_KEY. Do not expose that key in browser code.
