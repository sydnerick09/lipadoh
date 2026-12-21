-- GWENO speed migration. Run ONCE in the Supabase SQL Editor (safe to re-run).
-- Run it after platform-balance-migration.sql and gateway-and-incoming-migration.sql.
--
-- What it changes:
--  1. create_platform_transaction now writes the transaction ONCE (balance_after
--     included) instead of INSERT + UPDATE, and returns created_at and today's
--     spending, so the API needs no extra queries to build the receipt.
--     Business rules are unchanged: same fee table, same limits, same balance
--     check and the same row lock that prevents two payments overspending.
--  2. The daily limit now resets at midnight Nairobi time.
--  3. Adds indexes for the "today's spending" and "latest transaction" queries.

create index if not exists gweno_transactions_service_created_idx
  on public.gweno_transactions (service, created_at desc);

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
  v_day_start timestamptz;
  v_spent numeric(14,2);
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

  -- Row lock: payments queue here one at a time, so keep everything below short.
  select balance into v_balance from public.gweno_platform_balance where id = 1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  if v_balance < v_total then
    raise exception 'Insufficient platform balance. Available KSh %, required KSh % (including KSh % fee).', v_balance, v_total, v_fee;
  end if;

  v_after := v_balance - v_total;

  insert into public.gweno_transactions(
    service, identifier_label, identifier, account_number, recipient_name,
    amount, transaction_cost, currency, status, transaction_reference, balance_after
  ) values (
    p_service, coalesce(p_identifier_label,''), p_identifier, p_account_number, p_recipient_name,
    p_amount, v_fee, 'KES', 'completed', p_transaction_reference, v_after
  ) returning * into v_tx;

  update public.gweno_platform_balance set balance = v_after, updated_at = now() where id = 1;

  insert into public.gweno_platform_balance_ledger(action, amount, balance_before, balance_after, transaction_id)
  values ('transaction', v_total, v_balance, v_after, v_tx.id);

  -- Today's spending (Nairobi day), including this payment.
  v_day_start := date_trunc('day', v_tx.created_at at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
  select coalesce(sum(amount + transaction_cost), 0) into v_spent
  from public.gweno_transactions
  where service <> 'Money Received'
    and created_at >= v_day_start
    and created_at <= v_tx.created_at;

  return jsonb_build_object(
    'id', v_tx.id,
    'transaction_reference', v_tx.transaction_reference,
    'balance_after', v_after,
    'created_at', v_tx.created_at,
    'daily_spent', v_spent
  );
end;
$$;

revoke all on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) from public, anon, authenticated;
grant execute on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) to service_role;
