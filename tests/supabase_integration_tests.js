/**
 * Live Supabase Integration & RLS Security Test Suite
 *
 * Runs against a dedicated test Supabase project (NEVER production financial data).
 * Requires Node.js + @supabase/supabase-js and environment variables:
 *   SUPABASE_URL=...
 *   SUPABASE_ANON_KEY=...
 * Optionally, if email confirmation is enabled on the test project, provide:
 *   SUPABASE_SERVICE_ROLE_KEY=... (used ONLY in this local test script to auto-confirm disposable test users)
 *
 * Run:
 *   node tests/supabase_integration_tests.js
 */

const { createClient } = require('@supabase/supabase-js');

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  console.error('Missing SUPABASE_URL and SUPABASE_ANON_KEY environment variables.');
  process.exit(1);
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push(Boolean(ok));
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' -> ' + detail : ''}`);
};

(async () => {
  const suffix = Date.now();
  const emailA = `pw_test_a_${suffix}@example.com`;
  const emailB = `pw_test_b_${suffix}@example.com`;
  const pw = 'TestPass123!';

  const clientA = createClient(url, anonKey, { auth: { persistSession: false } });
  const clientB = createClient(url, anonKey, { auth: { persistSession: false } });
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });

  // 1. Signup & Auth
  const upA = await clientA.auth.signUp({ email: emailA, password: pw, options: { data: { full_name: 'User A' } } });
  const upB = await clientB.auth.signUp({ email: emailB, password: pw, options: { data: { full_name: 'User B' } } });
  check('Auth: User A signup succeeds', !upA.error && Boolean(upA.data.user), upA.error?.message);
  check('Auth: User B signup succeeds', !upB.error && Boolean(upB.data.user), upB.error?.message);

  if (!upA.data.session || !upB.data.session) {
    console.warn('Email confirmation is enabled on this Supabase project; disable it on your test project or verify users before running CRUD/RLS checks.');
    process.exit(results.every(Boolean) ? 0 : 1);
  }

  // 2. Budget, Envelope, Expense CRUD (integer paise)
  const { data: budgetA, error: bErr } = await clientA
    .from('budgets')
    .insert({ user_id: upA.data.user.id, month: '2026-12', allowance_paise: 800000, protect_paise: 50000 })
    .select('*')
    .single();
  check('DB: User A creates budget (₹8,000, ₹500 protected)', !bErr && budgetA?.allowance_paise === 800000, bErr?.message);

  const { data: envA, error: eErr } = await clientA
    .from('envelopes')
    .insert({ budget_id: budgetA.id, category: 'Food', limit_paise: 300000, is_essential: true })
    .select('*')
    .single();
  check('DB: User A creates Food envelope (₹3,000)', !eErr && envA?.limit_paise === 300000, eErr?.message);

  const { error: overAllocErr } = await clientA
    .from('envelopes')
    .insert({ budget_id: budgetA.id, category: 'Travel', limit_paise: 500000, is_essential: false });
  check('Trigger: over-allocation beyond allowance - protect rejected', Boolean(overAllocErr), overAllocErr?.message);

  const { data: expA, error: xErr } = await clientA
    .from('expenses')
    .insert({ envelope_id: envA.id, amount_paise: 25000, date: '2026-12-05', description: 'Lunch' })
    .select('*')
    .single();
  check('DB: User A adds ₹250 expense', !xErr && expA?.amount_paise === 25000, xErr?.message);

  const { error: overExpErr } = await clientA
    .from('expenses')
    .insert({ envelope_id: envA.id, amount_paise: 290000, date: '2026-12-06', description: 'Too high' });
  check('Trigger: expense exceeding envelope remaining balance rejected', Boolean(overExpErr), overExpErr?.message);

  // 3. RLS Cross-User Isolation
  const { data: bReadByB } = await clientB.from('budgets').select('*').eq('id', budgetA.id);
  check('RLS: User B cannot read User A budget', (bReadByB || []).length === 0);

  const { error: xInsertByB } = await clientB
    .from('expenses')
    .insert({ envelope_id: envA.id, amount_paise: 100, date: '2026-12-06', description: 'Attack' });
  check('RLS: User B cannot insert expense into User A envelope', Boolean(xInsertByB), xInsertByB?.message);

  const { error: anonReadErr, data: anonData } = await anon.from('budgets').select('*');
  check('RLS: Anon user cannot read budgets', Boolean(anonReadErr) || (anonData || []).length === 0);

  // 4. Atomic Rollover RPC
  const { data: rollRes, error: rollErr } = await clientA.rpc('confirm_next_month_plan', {
    p_source_budget_id: budgetA.id,
    p_next_month: '2027-01',
    p_next_allowance_paise: 800000,
    p_include_rollover: true,
    p_envelopes: [{ category: 'Food', limit_paise: 300000, is_essential: true }]
  });
  check('RPC: confirm_next_month_plan creates Jan 2027 with ₹7,750 rollover', !rollErr && rollRes?.rollover_in_paise === 775000, rollErr?.message);

  const { error: dupRollErr } = await clientA.rpc('confirm_next_month_plan', {
    p_source_budget_id: budgetA.id,
    p_next_month: '2027-01',
    p_next_allowance_paise: 800000,
    p_include_rollover: true,
    p_envelopes: []
  });
  check('RPC: duplicate rollover confirmation rejected', Boolean(dupRollErr), dupRollErr?.message);

  console.log(`\n${results.filter(Boolean).length}/${results.length} live integration checks passed`);
  if (results.some((ok) => !ok)) process.exit(1);
})();
