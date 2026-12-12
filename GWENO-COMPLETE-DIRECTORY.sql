-- GWENO COMPLETE DIRECTORY SETUP
-- Run this entire file once in Supabase SQL Editor.
-- It creates the recipient, Buy Goods and Paybill directories used by all payment screens.
-- Server-side Vercel APIs use SUPABASE_SERVICE_ROLE_KEY; never expose that key in browser code.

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

-- Ensure the admin API can safely upsert recipients on phone number.
create unique index if not exists recipients_phone_unique_idx on public.recipients(phone);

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


-- GWENO additional payment directories. Apply in Supabase SQL Editor.
create table if not exists public.buy_goods(id uuid primary key default gen_random_uuid(),till_number text not null unique,business_name text not null,transaction_cost numeric(12,2) not null default 0 check(transaction_cost>=0),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),check(till_number ~ '^[0-9]{5,20}$'));
create table if not exists public.pay_bills(id uuid primary key default gen_random_uuid(),paybill_number text not null unique,business_name text not null,transaction_cost numeric(12,2) not null default 0 check(transaction_cost>=0),created_at timestamptz not null default now(),updated_at timestamptz not null default now(),check(paybill_number ~ '^[0-9]{5,20}$'));
alter table public.buy_goods enable row level security; alter table public.pay_bills enable row level security;
-- No direct anon table access; server-side directory lookup only. Admin CRUD requires service-role key server-side.
revoke all on public.buy_goods from anon,authenticated; revoke all on public.pay_bills from anon,authenticated;

-- Ensure the existing recipient directory has a fixed transaction-cost field.
alter table public.recipients add column if not exists transaction_cost numeric(12,2) not null default 0 check (transaction_cost >= 0);

-- Paybill matching is by BOTH paybill number and account number.
alter table public.pay_bills add column if not exists account_number text not null default '';
alter table public.pay_bills drop constraint if exists pay_bills_paybill_number_key;
create unique index if not exists pay_bills_number_account_unique on public.pay_bills(paybill_number, account_number);


-- Ensure Buy Goods has the exact conflict target used by the admin upsert API.
create unique index if not exists buy_goods_till_number_unique_idx
  on public.buy_goods(till_number);

-- Direct browser access remains disabled. Vercel API routes perform directory reads/writes.
alter table public.recipients enable row level security;
alter table public.buy_goods enable row level security;
alter table public.pay_bills enable row level security;
revoke all on public.recipients from anon, authenticated;
revoke all on public.buy_goods from anon, authenticated;
revoke all on public.pay_bills from anon, authenticated;


-- Transaction/receipt records. These are directory-validated demo transaction records;
-- they do not initiate or confirm an actual Safaricom M-PESA transfer.
create table if not exists public.gweno_transactions (
  id uuid primary key default gen_random_uuid(),
  service text not null check (service in ('Send Money','Buy Goods','Paybill','Pochi la Biashara')),
  identifier_label text not null,
  identifier text not null,
  account_number text,
  recipient_name text not null,
  amount numeric(14,2) not null check (amount > 0),
  transaction_cost numeric(14,2) not null default 0 check (transaction_cost >= 0),
  currency text not null default 'KES',
  status text not null default 'demo' check (status in ('demo','pending','completed','failed')),
  transaction_reference text,
  created_at timestamptz not null default now()
);
create index if not exists gweno_transactions_created_at_idx on public.gweno_transactions(created_at desc);
create index if not exists gweno_transactions_identifier_idx on public.gweno_transactions(identifier);
create index if not exists recipients_phone_idx on public.recipients(phone);
create index if not exists buy_goods_till_idx on public.buy_goods(till_number);
create index if not exists pay_bills_lookup_idx on public.pay_bills(paybill_number, account_number);
alter table public.gweno_transactions enable row level security;
revoke all on public.gweno_transactions from anon, authenticated;


-- Transaction reference storage for the server-generated DEMO + six-letter IDs.
alter table public.gweno_transactions
  add column if not exists transaction_reference text;
create unique index if not exists gweno_transactions_transaction_reference_unique
  on public.gweno_transactions(transaction_reference)
  where transaction_reference is not null;
