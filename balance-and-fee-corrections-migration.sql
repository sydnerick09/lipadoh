-- Gweno balance and transaction-fee corrections.
-- Run after platform-balance-migration.sql. This is additive and preserves
-- the existing M-Pesa balance and any previously configured Fuliza amount.

alter table public.gweno_platform_balance
  add column if not exists fuliza_limit numeric(14,2) not null default 983.61
  check (fuliza_limit >= 0);

-- If the earlier (incorrectly named) available_for_lease column exists and
-- contains a configured non-zero amount, carry it forward without data loss.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='gweno_platform_balance'
      and column_name='available_for_lease'
  ) then
    execute 'update public.gweno_platform_balance
             set fuliza_limit = available_for_lease
             where fuliza_limit = 983.61 and available_for_lease > 0';
  end if;
end $$;

create or replace function public.admin_adjust_platform_balance(p_action text, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance numeric(14,2);
  v_fuliza numeric(14,2);
  v_after numeric(14,2);
begin
  if p_action not in ('add','set','fuliza_add','fuliza_set') or p_amount is null or p_amount < 0
     or (p_action in ('add','fuliza_add') and p_amount = 0) then
    raise exception 'Choose a valid balance action and enter a valid non-negative amount.';
  end if;
  select balance, fuliza_limit into v_balance, v_fuliza
  from public.gweno_platform_balance where id = 1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  if p_action = 'add' then
    v_after := v_balance + p_amount;
    update public.gweno_platform_balance set balance=v_after,updated_at=now() where id=1;
  elsif p_action = 'set' then
    v_after := p_amount;
    update public.gweno_platform_balance set balance=v_after,updated_at=now() where id=1;
  elsif p_action = 'fuliza_add' then
    v_fuliza := v_fuliza + p_amount;
    update public.gweno_platform_balance set fuliza_limit=v_fuliza,updated_at=now() where id=1;
  else
    v_fuliza := p_amount;
    update public.gweno_platform_balance set fuliza_limit=v_fuliza,updated_at=now() where id=1;
  end if;
  return jsonb_build_object('balance',v_balance,'fuliza_limit',v_fuliza,'action',p_action);
end;
$$;

-- The API resolves each directory's admin-configured transaction_cost. The
-- database still performs the charge and balance deduction atomically.
create or replace function public.create_platform_transaction(
  p_service text, p_identifier_label text, p_identifier text,
  p_account_number text, p_recipient_name text, p_amount numeric,
  p_transaction_cost numeric, p_transaction_reference text
)
returns jsonb language plpgsql security definer set search_path = ''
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
  if p_transaction_cost is null or p_transaction_cost < 0 then
    raise exception 'Invalid configured transaction charge.';
  end if;
  v_fee := p_transaction_cost;
  v_total := p_amount + v_fee;
  select balance into v_balance from public.gweno_platform_balance where id=1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  if v_balance < v_total then
    raise exception 'Insufficient platform balance. Available KSh %, required KSh % (including KSh % fee).',v_balance,v_total,v_fee;
  end if;
  insert into public.gweno_transactions(service,identifier_label,identifier,account_number,recipient_name,amount,transaction_cost,currency,status,transaction_reference)
  values(p_service,coalesce(p_identifier_label,''),p_identifier,p_account_number,p_recipient_name,p_amount,v_fee,'KES','completed',p_transaction_reference)
  returning * into v_tx;
  v_after := v_balance-v_total;
  update public.gweno_platform_balance set balance=v_after,updated_at=now() where id=1;
  update public.gweno_transactions set balance_after=v_after where id=v_tx.id returning * into v_tx;
  insert into public.gweno_platform_balance_ledger(action,amount,balance_before,balance_after,transaction_id)
  values('transaction',v_total,v_balance,v_after,v_tx.id);
  return jsonb_build_object('id',v_tx.id,'transaction_reference',v_tx.transaction_reference,'balance_after',v_after);
end;
$$;
revoke all on function public.admin_adjust_platform_balance(text,numeric) from public,anon,authenticated;
revoke all on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) from public,anon,authenticated;
grant execute on function public.admin_adjust_platform_balance(text,numeric) to service_role;
grant execute on function public.create_platform_transaction(text,text,text,text,text,numeric,numeric,text) to service_role;
