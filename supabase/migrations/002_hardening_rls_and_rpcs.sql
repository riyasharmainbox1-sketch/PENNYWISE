-- PennyWise: Migration 002 - Security, Constraints, Concurrency Locks, Triggers, Indexes & Atomic RPCs
-- All money is stored as integer paise (₹1 = 100 paise). Never use floating-point for money.

-- 1. Timestamps & structural hardening
alter table budgets add column if not exists updated_at timestamptz not null default now();
alter table envelopes add column if not exists created_at timestamptz not null default now();
alter table envelopes add column if not exists updated_at timestamptz not null default now();
alter table expenses add column if not exists updated_at timestamptz not null default now();
alter table rollover_previews add column if not exists created_at timestamptz not null default now();
alter table rollover_previews add column if not exists updated_at timestamptz not null default now();

-- Clean up / tighten constraints idempotently
alter table budgets drop constraint if exists budgets_month_valid_check;
alter table budgets add constraint budgets_month_valid_check check (month ~ '^\d{4}-(0[1-9]|1[0-2])$');
alter table budgets drop constraint if exists budgets_protect_lte_allowance_check;
alter table budgets add constraint budgets_protect_lte_allowance_check check (protect_paise <= allowance_paise);

alter table envelopes drop constraint if exists envelopes_category_nonempty_check;
alter table envelopes add constraint envelopes_category_nonempty_check check (length(trim(category)) between 1 and 60);

alter table expenses alter column description set not null;
alter table expenses drop constraint if exists expenses_description_nonempty_check;
alter table expenses add constraint expenses_description_nonempty_check check (length(trim(description)) between 1 and 120);

alter table rollover_previews alter column next_month set not null;
alter table rollover_previews drop constraint if exists rollover_previews_next_month_check;
alter table rollover_previews add constraint rollover_previews_next_month_check check (next_month ~ '^\d{4}-(0[1-9]|1[0-2])$');
alter table rollover_previews drop constraint if exists rollover_previews_budget_next_unique;
alter table rollover_previews add constraint rollover_previews_budget_next_unique unique (budget_id, next_month);

-- 2. Indexes for fast user/month/envelope queries & case-insensitive category uniqueness
create index if not exists budgets_user_id_idx on budgets(user_id);
create index if not exists envelopes_budget_id_idx on envelopes(budget_id);
create unique index if not exists envelopes_budget_cat_lower_idx on envelopes(budget_id, lower(trim(category)));
create index if not exists expenses_envelope_date_idx on expenses(envelope_id, date desc);
create index if not exists rollover_previews_budget_id_idx on rollover_previews(budget_id);

-- 3. Strict Row Level Security (drop & recreate cleanly with explicit auth.uid() is not null)
alter table budgets enable row level security;
alter table envelopes enable row level security;
alter table expenses enable row level security;
alter table rollover_previews enable row level security;

drop policy if exists own_budgets on budgets;
create policy own_budgets on budgets for all
  using (auth.uid() is not null and user_id = auth.uid())
  with check (auth.uid() is not null and user_id = auth.uid());

drop policy if exists own_envelopes on envelopes;
create policy own_envelopes on envelopes for all
  using (auth.uid() is not null and exists (select 1 from budgets b where b.id = budget_id and b.user_id = auth.uid()))
  with check (auth.uid() is not null and exists (select 1 from budgets b where b.id = budget_id and b.user_id = auth.uid()));

drop policy if exists own_expenses on expenses;
create policy own_expenses on expenses for all
  using (auth.uid() is not null and exists (
    select 1 from envelopes e join budgets b on b.id = e.budget_id
    where e.id = envelope_id and b.user_id = auth.uid()
  ))
  with check (auth.uid() is not null and exists (
    select 1 from envelopes e join budgets b on b.id = e.budget_id
    where e.id = envelope_id and b.user_id = auth.uid()
  ));

drop policy if exists own_rollovers on rollover_previews;
create policy own_rollovers on rollover_previews for all
  using (auth.uid() is not null and exists (select 1 from budgets b where b.id = budget_id and b.user_id = auth.uid()))
  with check (auth.uid() is not null and exists (select 1 from budgets b where b.id = budget_id and b.user_id = auth.uid()));

-- Revoke anon table access; grant only to authenticated role (RLS still enforces row ownership)
revoke all on budgets, envelopes, expenses, rollover_previews from anon;
grant select, insert, update, delete on budgets, envelopes, expenses, rollover_previews to authenticated;

-- 4. Updated_at trigger helper
create or replace function touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_budgets_updated_at on budgets;
create trigger trg_budgets_updated_at before update on budgets for each row execute function touch_updated_at();
drop trigger if exists trg_envelopes_updated_at on envelopes;
create trigger trg_envelopes_updated_at before update on envelopes for each row execute function touch_updated_at();
drop trigger if exists trg_expenses_updated_at on expenses;
create trigger trg_expenses_updated_at before update on expenses for each row execute function touch_updated_at();
drop trigger if exists trg_rollovers_updated_at on rollover_previews;
create trigger trg_rollovers_updated_at before update on rollover_previews for each row execute function touch_updated_at();

-- 5. Server-side guard on budgets: protect + allocations <= allowance, and protect <= allowance - spent
create or replace function check_budget_rules()
returns trigger language plpgsql set search_path = public as $$
declare
  tot_alloc bigint;
  tot_spent bigint;
begin
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id then
      raise exception 'Cannot transfer budget ownership';
    end if;
    if new.month <> old.month then
      raise exception 'Cannot change the month of an existing budget';
    end if;

    select coalesce(sum(limit_paise), 0) into tot_alloc
    from envelopes where budget_id = new.id;

    if tot_alloc + new.protect_paise > new.allowance_paise then
      raise exception 'Allowance (% paise) is below allocated envelopes (% paise) plus protected fund (% paise)',
        new.allowance_paise, tot_alloc, new.protect_paise;
    end if;

    select coalesce(sum(x.amount_paise), 0) into tot_spent
    from expenses x
    join envelopes e on e.id = x.envelope_id
    where e.budget_id = new.id;

    if tot_spent + new.protect_paise > new.allowance_paise then
      raise exception 'Existing spending (% paise) plus protected fund (% paise) exceeds allowance (% paise)',
        tot_spent, new.protect_paise, new.allowance_paise;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists budget_rules_guard on budgets;
create trigger budget_rules_guard before insert or update on budgets for each row execute function check_budget_rules();

-- 6. Server-side guard on envelopes: row lock on parent budget, allocation <= allowance - protect, limit >= spent
create or replace function check_allocation()
returns trigger language plpgsql set search_path = public as $$
declare
  allow bigint;
  prot bigint;
  tot bigint;
  spent bigint;
begin
  new.category := trim(new.category);

  if tg_op = 'UPDATE' and new.budget_id <> old.budget_id then
    raise exception 'Cannot move an envelope to another budget';
  end if;

  -- Lock parent budget row to serialize concurrent envelope changes
  select allowance_paise, protect_paise into allow, prot
  from budgets where id = new.budget_id for update;

  if not found then
    raise exception 'Budget not found';
  end if;

  select coalesce(sum(limit_paise), 0) into tot
  from envelopes where budget_id = new.budget_id and id is distinct from new.id;

  if tot + new.limit_paise + prot > allow then
    raise exception 'Allocation exceeds allowance by % paise', tot + new.limit_paise + prot - allow;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(sum(amount_paise), 0) into spent
    from expenses where envelope_id = new.id;

    if new.limit_paise < spent then
      raise exception 'Envelope already has % paise spent; limit cannot go below spent', spent;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists envelope_allocation on envelopes;
create trigger envelope_allocation before insert or update on envelopes for each row execute function check_allocation();

-- Block direct deletion of an envelope that still has expenses (allows cascading delete when budget/user is deleted)
create or replace function check_envelope_delete()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from budgets where id = old.budget_id)
     and exists (select 1 from expenses where envelope_id = old.id) then
    raise exception 'Cannot delete an envelope that has expenses';
  end if;
  return old;
end;
$$;

drop trigger if exists envelope_delete_guard on envelopes;
create trigger envelope_delete_guard before delete on envelopes for each row execute function check_envelope_delete();

-- 7. Server-side guard on expenses: row lock, month match, envelope balance, protected emergency fund
create or replace function check_expense()
returns trigger language plpgsql set search_path = public as $$
declare
  lim bigint;
  bid uuid;
  bmonth text;
  allow bigint;
  prot bigint;
  used bigint;
  total_spent bigint;
begin
  new.description := trim(new.description);

  -- Lock parent envelope and budget to prevent concurrent overspending
  select e.limit_paise, e.budget_id, b.month, b.allowance_paise, b.protect_paise
  into lim, bid, bmonth, allow, prot
  from envelopes e
  join budgets b on b.id = e.budget_id
  where e.id = new.envelope_id
  for update;

  if not found then
    raise exception 'Envelope not found';
  end if;

  if to_char(new.date, 'YYYY-MM') <> bmonth then
    raise exception 'Expense date % must fall in budget month %', new.date, bmonth;
  end if;

  select coalesce(sum(amount_paise), 0) into used
  from expenses where envelope_id = new.envelope_id and id is distinct from new.id;

  if used + new.amount_paise > lim then
    raise exception 'Only % paise available in this envelope', greatest(0::bigint, lim - used);
  end if;

  select coalesce(sum(x.amount_paise), 0) into total_spent
  from expenses x
  join envelopes e on e.id = x.envelope_id
  where e.budget_id = bid and x.id is distinct from new.id;

  if total_spent + new.amount_paise > allow - prot then
    raise exception 'Expense exceeds available spendable allowance after protected emergency fund';
  end if;

  return new;
end;
$$;

drop trigger if exists expense_limit on expenses;
create trigger expense_limit before insert or update on expenses for each row execute function check_expense();

-- 8. Server-side guard on rollover_previews: validate next_month and prevent re-confirming/tampering
create or replace function check_rollover_preview()
returns trigger language plpgsql set search_path = public as $$
declare
  src_month text;
  expected_next text;
begin
  select month into src_month from budgets where id = new.budget_id for update;
  if not found then
    raise exception 'Source budget not found';
  end if;

  expected_next := to_char((to_date(src_month || '-01', 'YYYY-MM-DD') + interval '1 month')::date, 'YYYY-MM');
  if new.next_month <> expected_next then
    raise exception 'Invalid next_month % for source budget month %', new.next_month, src_month;
  end if;

  if tg_op = 'UPDATE' and old.status = 'confirmed' then
    raise exception 'Confirmed rollover record cannot be modified';
  end if;

  return new;
end;
$$;

drop trigger if exists rollover_preview_guard on rollover_previews;
create trigger rollover_preview_guard before insert or update on rollover_previews for each row execute function check_rollover_preview();

-- 9. Atomic RPC: confirm next month plan & rollover without race conditions or duplicate funds
create or replace function confirm_next_month_plan(
  p_source_budget_id uuid,
  p_next_month text,
  p_next_allowance_paise bigint,
  p_include_rollover boolean,
  p_envelopes jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_src budgets%rowtype;
  v_expected_next text;
  v_spent bigint;
  v_rollover bigint;
  v_starting bigint;
  v_new_budget_id uuid;
  v_env jsonb;
  v_cat text;
  v_lim bigint;
  v_ess boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_next_allowance_paise is null or p_next_allowance_paise <= 0 then
    raise exception 'Next month allowance must be greater than 0 paise';
  end if;

  -- Lock source budget and verify ownership
  select * into v_src from budgets where id = p_source_budget_id and user_id = v_uid for update;
  if not found then
    raise exception 'Source budget not found';
  end if;

  v_expected_next := to_char((to_date(v_src.month || '-01', 'YYYY-MM-DD') + interval '1 month')::date, 'YYYY-MM');
  if p_next_month <> v_expected_next then
    raise exception 'Next month % does not follow %', p_next_month, v_src.month;
  end if;

  if exists (select 1 from budgets where user_id = v_uid and month = p_next_month) then
    raise exception 'Budget for % already exists', p_next_month;
  end if;

  if exists (select 1 from rollover_previews where budget_id = p_source_budget_id and next_month = p_next_month and status = 'confirmed') then
    raise exception 'Rollover for % has already been confirmed', p_next_month;
  end if;

  -- Compute unspent rollover server-side in integer paise
  select coalesce(sum(x.amount_paise), 0) into v_spent
  from expenses x
  join envelopes e on e.id = x.envelope_id
  where e.budget_id = p_source_budget_id;

  v_rollover := case
    when coalesce(p_include_rollover, false) then greatest(0::bigint, v_src.allowance_paise - v_spent)
    else 0::bigint
  end;

  v_starting := p_next_allowance_paise + v_rollover;

  insert into budgets (user_id, month, allowance_paise, protect_paise, rollover_in_paise)
  values (v_uid, p_next_month, v_starting, 0, v_rollover)
  returning id into v_new_budget_id;

  if p_envelopes is not null and jsonb_typeof(p_envelopes) = 'array' then
    for v_env in select * from jsonb_array_elements(p_envelopes)
    loop
      v_cat := trim(coalesce(v_env->>'cat', v_env->>'category', ''));
      v_lim := (v_env->>'limit_paise')::bigint;
      v_ess := coalesce((v_env->>'is_essential')::boolean, false);
      if v_cat = '' or v_lim is null or v_lim <= 0 then
        raise exception 'Every envelope requires a non-empty category and positive integer paise limit';
      end if;
      insert into envelopes (budget_id, category, limit_paise, is_essential)
      values (v_new_budget_id, v_cat, v_lim, v_ess);
    end loop;
  end if;

  insert into rollover_previews (budget_id, amount_paise, next_month, status)
  values (p_source_budget_id, v_rollover, p_next_month, 'confirmed')
  on conflict (budget_id, next_month) do update
    set amount_paise = excluded.amount_paise,
        status = 'confirmed';

  return jsonb_build_object(
    'budget_id', v_new_budget_id,
    'month', p_next_month,
    'allowance_paise', v_starting,
    'rollover_in_paise', v_rollover
  );
end;
$$;

-- 10. Atomic RPC: safe legacy localStorage migration (skips existing months, validates all records)
create or replace function import_legacy_budgets(p_budgets jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_month text;
  v_allow bigint;
  v_prot bigint;
  v_roll bigint;
  v_budget_id uuid;
  v_env jsonb;
  v_old_env_id text;
  v_env_id uuid;
  v_env_map jsonb;
  v_exp jsonb;
  v_imported text[] := '{}';
  v_skipped text[] := '{}';
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_budgets is null or jsonb_typeof(p_budgets) <> 'array' then
    raise exception 'Invalid migration payload';
  end if;

  for v_item in select * from jsonb_array_elements(p_budgets)
  loop
    v_month := trim(coalesce(v_item->>'month', ''));
    if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'Invalid legacy month: %', v_month;
    end if;

    -- Skip duplicates rather than overwriting existing cloud budgets
    if exists (select 1 from budgets where user_id = v_uid and month = v_month) then
      v_skipped := array_append(v_skipped, v_month);
      continue;
    end if;

    v_allow := (v_item->>'allowance_paise')::bigint;
    v_prot := coalesce((v_item->>'protect_paise')::bigint, 0);
    v_roll := coalesce((v_item->>'rollover_in_paise')::bigint, 0);

    insert into budgets (user_id, month, allowance_paise, protect_paise, rollover_in_paise)
    values (v_uid, v_month, v_allow, v_prot, v_roll)
    returning id into v_budget_id;

    v_env_map := '{}'::jsonb;
    if jsonb_typeof(v_item->'envelopes') = 'array' then
      for v_env in select * from jsonb_array_elements(v_item->'envelopes')
      loop
        v_old_env_id := coalesce(v_env->>'legacy_id', '');
        insert into envelopes (budget_id, category, limit_paise, is_essential)
        values (
          v_budget_id,
          trim(v_env->>'category'),
          (v_env->>'limit_paise')::bigint,
          coalesce((v_env->>'is_essential')::boolean, false)
        )
        returning id into v_env_id;

        if v_old_env_id <> '' then
          v_env_map := jsonb_set(v_env_map, array[v_old_env_id], to_jsonb(v_env_id::text));
        end if;
      end loop;
    end if;

    if jsonb_typeof(v_item->'expenses') = 'array' then
      for v_exp in select * from jsonb_array_elements(v_item->'expenses')
      loop
        v_old_env_id := coalesce(v_exp->>'legacy_envelope_id', '');
        if not (v_env_map ? v_old_env_id) then
          raise exception 'Legacy expense references unknown envelope % in %', v_old_env_id, v_month;
        end if;
        insert into expenses (envelope_id, amount_paise, date, description)
        values (
          (v_env_map->>v_old_env_id)::uuid,
          (v_exp->>'amount_paise')::bigint,
          (v_exp->>'date')::date,
          trim(v_exp->>'description')
        );
      end loop;
    end if;

    v_imported := array_append(v_imported, v_month);
  end loop;

  return jsonb_build_object(
    'imported_months', to_jsonb(v_imported),
    'skipped_months', to_jsonb(v_skipped)
  );
end;
$$;

revoke all on function confirm_next_month_plan(uuid, text, bigint, boolean, jsonb) from anon, public;
grant execute on function confirm_next_month_plan(uuid, text, bigint, boolean, jsonb) to authenticated;

revoke all on function import_legacy_budgets(jsonb) from anon, public;
grant execute on function import_legacy_budgets(jsonb) to authenticated;
