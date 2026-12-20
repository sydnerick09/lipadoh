-- GWENO gateway directories and incoming-money credit. Run after the existing
-- payment-directories-migration.sql and platform-balance-migration.sql.

create table if not exists public.pochi_recipients (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^0[17][0-9]{8}$'),
  recipient_name text not null,
  transaction_cost numeric(12,2) not null default 0 check (transaction_cost >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.pochi_recipients enable row level security;
revoke all on public.pochi_recipients from anon, authenticated;

-- Allow an incoming-money item to be represented in the same demo transaction feed.
alter table public.gweno_transactions drop constraint if exists gweno_transactions_service_check;
alter table public.gweno_transactions add constraint gweno_transactions_service_check
  check (service in ('Send Money','Buy Goods','Paybill','Pochi la Biashara','Money Received'));

-- Store incoming-credit details in the shared balance ledger.
alter table public.gweno_platform_balance_ledger
  add column if not exists counterparty text,
  add column if not exists external_reference text;
alter table public.gweno_platform_balance_ledger
  drop constraint if exists gweno_platform_balance_ledger_action_check;
alter table public.gweno_platform_balance_ledger
  add constraint gweno_platform_balance_ledger_action_check
  check (action in ('opening','add','set','transaction','receive'));

create or replace function public.record_platform_receipt(
  p_amount numeric, p_sender text, p_reference text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_before numeric(14,2); v_after numeric(14,2);
begin
  if p_amount is null or p_amount <= 0 or p_amount > 100000000000 then
    raise exception 'Enter a valid positive amount received.';
  end if;
  if p_sender is null or length(trim(p_sender)) = 0 or length(trim(p_sender)) > 120 then
    raise exception 'Sender name is required (maximum 120 characters).';
  end if;
  select balance into v_before from public.gweno_platform_balance where id=1 for update;
  if not found then raise exception 'Platform balance has not been initialized.'; end if;
  v_after := v_before + p_amount;
  update public.gweno_platform_balance set balance=v_after, updated_at=now() where id=1;
  insert into public.gweno_transactions(
    service,identifier_label,identifier,account_number,recipient_name,amount,transaction_cost,currency,status,transaction_reference,balance_after
  ) values (
    'Money Received','Sender',trim(p_sender),null,trim(p_sender),p_amount,0,'KES','completed',
    nullif(trim(coalesce(p_reference,'')),''),v_after
  );
  insert into public.gweno_platform_balance_ledger(action,amount,balance_before,balance_after,counterparty,external_reference)
  values ('receive',p_amount,v_before,v_after,trim(p_sender),nullif(trim(coalesce(p_reference,'')),''));
  return jsonb_build_object('balance',v_after,'balance_before',v_before,'amount',p_amount);
end; $$;
revoke all on function public.record_platform_receipt(numeric,text,text) from public, anon, authenticated;
grant execute on function public.record_platform_receipt(numeric,text,text) to service_role;
