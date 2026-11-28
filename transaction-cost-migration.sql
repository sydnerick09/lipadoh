-- Minimal migration: add a per-recipient cost without recreating the existing table.
alter table public.recipients
  add column if not exists transaction_cost numeric(12,2) not null default 0;

alter table public.recipients
  drop constraint if exists recipients_transaction_cost_nonnegative;
alter table public.recipients
  add constraint recipients_transaction_cost_nonnegative
  check (transaction_cost >= 0);

-- Return the saved cost with the recipient name for the payment page.
drop function if exists public.lookup_recipient(text);
create function public.lookup_recipient(phone_number text)
returns table(recipient_name text, transaction_cost numeric)
language sql
security definer
set search_path = ''
stable
as $$
  select r.recipient_name, r.transaction_cost
  from public.recipients as r
  where r.phone = phone_number
    and phone_number ~ '^0[17][0-9]{8}$'
  limit 1;
$$;

revoke all on function public.lookup_recipient(text) from public;
grant execute on function public.lookup_recipient(text) to anon, authenticated;
