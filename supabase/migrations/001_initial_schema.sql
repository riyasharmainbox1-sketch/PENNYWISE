-- PennyWise: Migration 001 - Initial Schema (baseline tables & RLS)
-- All money is stored as integer paise (₹1 = 100 paise).

create table if not exists budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  allowance_paise bigint not null check (allowance_paise > 0),
  protect_paise bigint not null default 0 check (protect_paise >= 0),
  rollover_in_paise bigint not null default 0 check (rollover_in_paise >= 0),
  created_at timestamptz not null default now(),
  unique(user_id, month)
);

create table if not exists envelopes (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references budgets(id) on delete cascade,
  category text not null,
  limit_paise bigint not null check (limit_paise > 0),
  is_essential boolean not null default false,
  unique(budget_id, category)
);

create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  envelope_id uuid not null references envelopes(id) on delete cascade,
  amount_paise bigint not null check (amount_paise > 0),
  date date not null,
  description text not null,
  created_at timestamptz not null default now()
);

create table if not exists rollover_previews (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references budgets(id) on delete cascade,
  amount_paise bigint not null check (amount_paise >= 0),
  next_month text not null,
  status text not null default 'preview' check (status in ('preview', 'confirmed'))
);

alter table budgets enable row level security;
alter table envelopes enable row level security;
alter table expenses enable row level security;
alter table rollover_previews enable row level security;
