-- The name and second phone a customer writes about themself.
-- Separate table on purpose: sb_accounts (name, phone, code) is the company's data and is never touched.
begin;
create table if not exists public.sb_customer_profiles(
 code text primary key references public.sb_accounts(code) on update cascade on delete cascade,
 display_name text check(char_length(display_name)<=60),
 phone2 text check(phone2 ~ '^\+?[0-9]{6,20}$'),
 updated_at timestamptz not null default now()
);
alter table public.sb_customer_profiles enable row level security;
revoke all on public.sb_customer_profiles from public,anon,authenticated;
grant select,insert,update on public.sb_customer_profiles to service_role;
create trigger sb_customer_profile_audit after insert or update or delete on public.sb_customer_profiles for each row execute function public.sb_audit_change();
commit;
