-- Run this in Supabase SQL Editor.
create table if not exists public.recipients (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^0[17][0-9]{8}$'),
  recipient_name text not null check (length(trim(recipient_name)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.recipients enable row level security;
alter table public.admin_users enable row level security;

-- Admin users may read/change directory. Ordinary users cannot select the table.
create policy "Admins manage recipients" on public.recipients
  for all to authenticated
  using (exists (select 1 from public.admin_users a where a.user_id = auth.uid()))
  with check (exists (select 1 from public.admin_users a where a.user_id = auth.uid()));

create policy "Admins can read own admin record" on public.admin_users
  for select to authenticated using (user_id = auth.uid());

-- Public lookup returns only the matching name, never the whole phone directory.
create or replace function public.lookup_recipient(phone_number text)
returns table(recipient_name text)
language sql
security definer
set search_path = ''
stable
as $$
  select r.recipient_name
  from public.recipients r
  where r.phone = phone_number
    and phone_number ~ '^0[17][0-9]{8}$'
  limit 1;
$$;

revoke all on function public.lookup_recipient(text) from public;
grant execute on function public.lookup_recipient(text) to anon, authenticated;

-- After creating your admin user in Supabase Authentication > Users,
-- copy that user's UUID and run:
-- insert into public.admin_users (user_id) values ('PASTE-AUTH-USER-UUID-HERE');
