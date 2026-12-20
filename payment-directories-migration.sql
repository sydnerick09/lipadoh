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


-- Ensure the directory schema matches the app's exact lookup keys and admin upserts.
alter table public.buy_goods add column if not exists business_name text;
alter table public.buy_goods add column if not exists transaction_cost numeric(12,2) not null default 0;
alter table public.pay_bills add column if not exists business_name text;
alter table public.pay_bills add column if not exists account_number text not null default '';
alter table public.pay_bills add column if not exists transaction_cost numeric(12,2) not null default 0;
create unique index if not exists buy_goods_till_number_unique_idx on public.buy_goods(till_number);
create unique index if not exists pay_bills_number_account_unique on public.pay_bills(paybill_number, account_number);
-- The lookup endpoint uses these columns and the API performs the exact-number/account match.


-- Dedicated Pochi la Biashara directory used by the admin panel.
create table if not exists public.pochi_recipients (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  recipient_name text not null,
  transaction_cost numeric(12,2) not null default 0 check (transaction_cost >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (phone ~ '^0[17][0-9]{8}$')
);
alter table public.pochi_recipients enable row level security;
revoke all on public.pochi_recipients from anon, authenticated;
