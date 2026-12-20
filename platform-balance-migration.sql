-- Shared demo-platform balance and transaction-fee schedule.
-- Run once in the Supabase SQL Editor before deploying the updated API files.

create table if not exists public.gweno_platform_balance (
  id integer primary key default 1 check (id = 1),
  balance numeric(14,2) not null check (balance >= 0),
  currency text not null default 'KES',
  updated_at timestamptz not null default now()
);

-- The initial balance is seeded only when the singleton row does not exist.
insert into public.gweno_platform_balance (id, balance, currency)
values (1, 456233.00, 'KES')
on conflict (id) do nothing;

alter table public.gweno_transactions
  add column if not exists balance_after numeric(14,2);

create table if not exists public.gweno_platform_balance_ledger (
  id bigint generated always as identity primary key,
  action text not null check (action in ('opening','add','set','transaction')),
  amount numeric(14,2) not null,
  balance_before numeric(14,2) not null,
  balance_after numeric(14,2) not null,
  transaction_id uuid references public.gweno_transactions(id),
  created_at timestamptz not null default now()
);

alter table public.gweno_platform_balance enable row level security;
alter table public.gweno_platform_balance_ledger enable row level security;
revoke all on public.gweno_platform_balance from anon, authenticated;
revoke all on public.gweno_platform_balance_ledger from anon, authenticated;

-- Add a one-time opening ledger record if this is a fresh installation.
insert into public.gweno_platform_balance_ledger(action, amount, balance_before, balance_after)
select 'opening', 456233.00, 0, 456233.00
where not exists (select 1 from public.gweno_platform_balance_ledger);

create or replace function public.admin_adjust_platform_balance(p_action text, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before numeric(14,2);
  v_after numeric(14,2);
begin
  if p_action not in ('add','set') or p_amount is null or p_amount <= 0 then
    raise exception 'Choose Add or Set and enter a positive amount.';
  end if;
  select balance into v_before from public.gweno_platform_balance where id = 1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  if p_action = 'add' then v_after := v_before + p_amount;
  else v_after := p_amount;
  end if;
  update public.gweno_platform_balance set balance = v_after, updated_at = now() where id = 1;
  insert into public.gweno_platform_balance_ledger(action, amount, balance_before, balance_after)
  values (p_action, p_amount, v_before, v_after);
  return jsonb_build_object('balance', v_after, 'balance_before', v_before, 'action', p_action);
end;
$$;

create or replace function public.create_platform_transaction(
  p_service text,
  p_identifier_label text,
  p_identifier text,
  p_account_number text,
  p_recipient_name text,
  p_amount numeric,
  p_transaction_cost numeric,
  p_transaction_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance numeric(14,2);
  v_after numeric(14,2);
  v_total numeric(14,2);
  v_fee numeric(14,2);
  v_tx public.gweno_transactions%rowtype;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 250000 then
    raise exception 'Transaction amount must be greater than zero and not exceed KSh 250,000.';
  end if;
  -- Enforce the agreed fee table on the server, never trusting a browser-supplied fee.
  v_fee := case
    when p_amount <= 200 then 0
    when p_amount <= 500 then 7
    when p_amount <= 1000 then 13
    when p_amount <= 1500 then 23
    when p_amount <= 2500 then 33
    else 50
  end;
  v_total := p_amount + v_fee;
  select balance into v_balance from public.gweno_platform_balance where id = 1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  if v_balance < v_total then
    raise exception 'Insufficient platform balance. Available KSh %, required KSh % (including KSh % fee).', v_balance, v_total, v_fee;
  end if;
  insert into public.gweno_transactions(
    service, identifier_label, identifier, account_number, recipient_name,
    amount, transaction_cost, currency, status, transaction_reference
  ) values (
    p_service, coalesce(p_identifier_label,''), p_identifier, p_account_number, p_recipient_name,
    p_amount, v_fee, 'KES', 'completed', p_transaction_reference
  ) returning * into v_tx;
  v_after := v_balance - v_total;
  update public.gweno_platform_balance set balance = v_after, updated_at = now() where id = 1;
  update public.gweno_transactions set balance_after = v_after where id = v_tx.id returning * into v_tx;
  insert into public.gweno_platform_balance_ledger(action, amount, balance_before, balance_after, transaction_id)
  values ('transaction', v_total, v_balance, v_after, v_tx.id);
  return jsonb_build_object('id',v_tx.id,'transaction_reference',v_tx.transaction_reference,'balance_after',v_after);
end;
$$;

-- These RPCs are callable only by the server's Supabase service-role key.
revoke all on function public.admin_adjust_platform_balance(text,numeric) from public, anon, authenticated;
revoke all on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) from public, anon, authenticated;
grant execute on function public.admin_adjust_platform_balance(text,numeric) to service_role;
grant execute on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) to service_role;
