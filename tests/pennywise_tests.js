const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const { createMockBackend } = require('./mock_supabase');

const ROOT = path.join(__dirname, '..');
const rawHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
// Strip external CDN / relative script tags when loading inside JSDOM without network,
// and inject the exact local js/*.js service modules synchronously before inline app init.
const html = rawHtml
  .replace(/<script\s+src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/g, '')
  .replace(/<script\s+src="js\/[^"]*"><\/script>/g, '');

const MODULE_FILES = [
  'js/config.js',
  'js/supabaseClient.js',
  'js/authService.js',
  'js/budgetService.js',
  'js/envelopeService.js',
  'js/expenseService.js',
  'js/rolloverService.js',
  'js/migrationService.js',
  'js/store.js'
];
const moduleScripts = MODULE_FILES.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'));

const errs = [];
const R = [];
const t = (n, ok, info) => {
  R.push(Boolean(ok));
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (info ? ' → ' + info : ''));
};
const $ = (w, s) => w.document.querySelector(s);
const set = (w, id, v, ev = 'input') => {
  const e = w.document.getElementById(id);
  e.value = v;
  e.dispatchEvent(new w.Event(ev, { bubbles: true }));
};
const nav = (w, p) => {
  w.location.hash = '#' + p;
  w.dispatchEvent(new w.HashChangeEvent('hashchange'));
};
const ev = (w, c) => w.eval(c);

function boot(store = {}, demoMode = true, mockClient = null) {
  const d = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://t.test/',
    pretendToBeVisual: true,
    beforeParse(w) {
      for (const k in store) w.localStorage.setItem(k, store[k]);
      w.addEventListener('error', (e) => errs.push(e.message));
      w.scrollTo = () => {};
      if (mockClient) w.__PW_TEST_SUPABASE__ = mockClient;
      for (const code of moduleScripts) w.eval(code);
    }
  });
  const w = d.window;
  if (demoMode && !mockClient) w.demo();
  return w;
}

(async () => {
  // =========================================================================
  // PART 1: ORIGINAL 28+ PENNYWISE BUSINESS LOGIC & UI REGRESSION TESTS
  // =========================================================================
  let w = boot();
  for (const p of ['dash', 'plan', 'log', 'prog', 'next']) {
    nav(w, p);
    t(
      'Page loads with sidebar & top bar: ' + p,
      !w.document.body.classList.contains('auth') &&
        w.document.querySelectorAll('#nav a').length === 5 &&
        !!$(w, '#top .chip') &&
        $(w, '#main h1') &&
        !$(w, '#main').textContent.includes('undefined') &&
        !$(w, '#main').textContent.includes('NaN')
    );
  }
  const c = ev(w, 'JSON.stringify(calc(B()))');
  const cc = JSON.parse(c);
  t(
    'Dashboard reconciles (Dec): spent 3140, remaining 4860, alloc 7500, unalloc 500',
    cc.spent === 314000 && cc.rem === 486000 && cc.alloc === 750000 && cc.unalloc === 50000,
    `spent ${cc.spent / 100}, rem ${cc.rem / 100}, ess ${cc.ess / 100}`
  );
  t('Sum of envelope spent = total spent', cc.rows.reduce((a, r) => a + r.spent, 0) === cc.spent);
  t('Essential reserve ≤ remaining allowance (not double-counted)', cc.ess <= cc.rem);

  // Test 1 & 2: new month Mar 2027
  w = boot();
  ev(w, "setMonth('2027-03')");
  nav(w, 'plan');
  set(w, 'na', '8000');
  await w.mkB();
  set(w, 'ec', 'Food', 'change');
  set(w, 'ea', '7000');
  t('Test 1: valid ₹7,000 allocation enabled', !$(w, '#esv').disabled && $(w, '#eer').textContent.trim() === '');
  await w.saveEnv();
  t('Test 1: saved', ev(w, 'B().envs.length') === 1 && ev(w, 'B().envs[0].limit') === 700000);
  set(w, 'ec', 'Transport', 'change');
  set(w, 'ea', '1500');
  t('Test 2: ₹8,500 total → Save disabled', $(w, '#esv').disabled);
  t('Test 2: error shows ₹500 over', $(w, '#eer').textContent.includes('₹500'), $(w, '#eer').textContent);
  await w.saveEnv();
  t('Test 2: not saved', ev(w, 'B().envs.length') === 1);
  set(w, 'ea', '1000');
  t('Allocation exactly = allowance (₹8,000) allowed', !$(w, '#esv').disabled);
  set(w, 'ea', '500');
  await w.saveEnv();

  // Tests 3 & 4: envelope with ₹300 remaining
  w = boot();
  ev(w, "setMonth('2027-04')");
  nav(w, 'plan');
  set(w, 'na', '8000');
  await w.mkB();
  set(w, 'ec', 'Stationery', 'change');
  set(w, 'ea', '300');
  await w.saveEnv();
  nav(w, 'log');
  set(w, 'xa', '200');
  set(w, 'xd', 'Notebooks');
  set(w, 'xt', '2027-04-05');
  t('Log shows remaining', $(w, '#xrem').textContent.includes('₹300'), $(w, '#xrem').textContent);
  await w.addX();
  let cx = JSON.parse(ev(w, 'JSON.stringify(calc(B()))'));
  t(
    'Test 3: ₹200 expense saved, remaining ₹100',
    cx.rows[0].spent === 20000 && cx.rows[0].rem === 10000 && cx.spent === 20000 && cx.rem === 780000,
    `spent ${cx.spent / 100}, rem ${cx.rem / 100}`
  );
  set(w, 'xa', '150');
  set(w, 'xd', 'Pens');
  set(w, 'xt', '2027-04-06');
  await w.addX();
  cx = JSON.parse(ev(w, 'JSON.stringify(calc(B()))'));
  t(
    'Test 4: ₹150 > ₹100 rejected, not saved',
    cx.spent === 20000 && ev(w, 'B().exp.length') === 1 && $(w, '#xe').textContent.includes('₹100'),
    $(w, '#xe').textContent
  );
  set(w, 'xa', '-5');
  await w.addX();
  t('Negative expense rejected', ev(w, 'B().exp.length') === 1);

  // edit limit below spent
  nav(w, 'plan');
  w.eval('UI.edit=B().envs[0].id;render()');
  set(w, 'ea', '150');
  t('Cannot reduce envelope below spent', $(w, '#esv').disabled, $(w, '#eer').textContent);
  // delete with expenses blocked
  await w.eval('delEnv(B().envs[0].id)');
  t('Envelope with expenses cannot be deleted', ev(w, 'B().envs.length') === 1);
  // allowance below allocated
  w.eval('UI={};render()');
  set(w, 'pa', '100');
  t('Allowance below allocated blocked', $(w, '#psv').disabled, $(w, '#pae').textContent);

  // Test 5: rollover
  w = boot();
  ev(w, "setMonth('2026-11')");
  nav(w, 'next');
  const txt = $(w, '#main').textContent;
  t(
    'Test 5: Nov allowance ₹8,000, expenses ₹7,200, rollover ₹800',
    txt.includes('₹8,000') && txt.includes('₹7,200') && txt.includes('Rollover preview₹800'),
    (txt.match(/max\(0[^.]*\./) || [''])[0]
  );
  t('Rollover is a preview: no new budget created yet', ev(w, 'Object.keys(S.budgets).length') === 2);

  // confirm rollover from Dec -> Jan, check no double count
  w = boot();
  nav(w, 'next');
  const r = ev(w, 'UI.d.r');
  set(w, 'nal', '8000');
  t('Next month: start = allowance + rollover', $(w, '#nsum').textContent.includes('₹' + (8000 + r / 100).toLocaleString('en-IN')));
  await w.confirmNext();
  const nb = JSON.parse(ev(w, "JSON.stringify(S.budgets['2027-01'])"));
  t('Confirm creates Jan plan once; rollover counted once', nb.allowance === 800000 + r && nb.rolloverIn === r && nb.exp.length === 0);

  // Test 6: demo persistence
  w = boot();
  ev(w, "setMonth('2026-12')");
  nav(w, 'log');
  set(w, 'xa', '50');
  set(w, 'xd', 'Persist test');
  set(w, 'xt', '2026-12-09');
  await w.addX();
  const savedDemo = w.localStorage.getItem('pennywise.demo.v1');
  const w2 = boot({ 'pennywise.demo.v1': savedDemo });
  nav(w2, 'dash');
  t('Test 6: demo expense persists after reload', $(w2, '#main').textContent.includes('Persist test') && ev(w2, 'calc(B()).spent') === 319000);
  nav(w2, 'prog');
  t('Progress page reflects persisted data', $(w2, '#main').textContent.includes('₹3,190'));

  // ---- enhancement tests ----
  {
    const x = boot();
    x.eval("setMonth('2026-12')");
    nav(x, 'log');
    const n = () => x.document.querySelectorAll('#txl .row').length;
    t('Txns: list shows all 9 Dec expenses', n() === 9);
    set(x, 'fq', 'groceries');
    t('Txns: search', n() === 1);
    set(x, 'fq', '');
    set(x, 'fc', 'e4', 'change');
    t('Txns: category filter', n() === 1);
    set(x, 'fc', 'all', 'change');
    set(x, 'ff', '2026-12-06', 'change');
    t('Txns: date filter', n() === 4);
    set(x, 'ff', '');
    set(x, 'fs', 'ahi', 'change');
    t('Txns: sort by highest amount', x.document.querySelector('#txl .row b').textContent.includes('Hostel'));
    x.eval("UI.xe=B().exp.find(e=>e.desc==='Weekly groceries').id;render()");
    t('Txns: edit form prefilled', x.document.getElementById('xa').value === '300');
    set(x, 'xa', '2000');
    await x.addX();
    t('Txns: edit beyond envelope balance rejected', $(x, '#xe').textContent.includes('Rejected'));
    set(x, 'xa', '250');
    await x.addX();
    const c1 = JSON.parse(ev(x, 'JSON.stringify(calc(B()))'));
    t('Txns: edit updates envelope + totals', c1.rows[0].spent === 37000 && c1.spent === 309000);
    nav(x, 'log');
    x.eval('UI.xd=B().exp[0].id;txu()');
    t('Txns: delete asks for confirmation first', ev(x, 'B().exp.length') === 9 && $(x, '#txl').textContent.includes('Confirm delete'));
    await x.eval('delX(UI.xd)');
    t('Txns: confirmed delete removes expense', ev(x, 'B().exp.length') === 8);
    nav(x, 'plan');
    set(x, 'ef', '600');
    t('Emergency: fund + envelopes over allowance blocked', $(x, '#efb').disabled && $(x, '#efe').textContent.includes('exceed'));
    set(x, 'ef', '500');
    t('Emergency: ₹500 fits exactly', !$(x, '#efb').disabled);
    await x.saveProt();
    const c2 = JSON.parse(ev(x, 'JSON.stringify(calc(B()))'));
    const s2 = JSON.parse(ev(x, 'JSON.stringify(sts(calc(B())))'));
    t('Emergency: unallocated shrinks, protected excluded from safe-to-spend', c2.prot === 50000 && c2.unalloc === 0 && s2.pool === c2.rem - c2.ess - 50000);
    nav(x, 'dash');
    t('Dashboard: protected + available + health + trend shown', ['Emergency fund', 'Available funds', 'Budget health', 'Monthly spending trend'].every((k) => $(x, '#main').textContent.includes(k)));
    t('Health: Dec demo = Needs Attention', ev(x, 'health(B(),calc(B())).txt') === 'Needs Attention');
    x.eval("B().exp.push({id:'zz',env:'e0',amt:300000,date:'2026-12-09',desc:'over'})");
    t('Health: envelope over limit = Overspending', ev(x, 'health(B(),calc(B())).txt') === 'Overspending');
    x.eval("setMonth('2027-05');S.budgets['2027-05']={allowance:800000,rolloverIn:0,protect:0,envs:[],exp:[]}");
    t('Health: new month with no spending = Healthy', ev(x, 'health(B(),calc(B())).txt') === 'Healthy');
    x.eval("setMonth('2026-12')");
    nav(x, 'prog');
    t('Progress: compare with previous month + history', $(x, '#main').textContent.includes('versus November 2026') && $(x, '#main').textContent.includes('Monthly history'));
    t('Insights: previous-month comparison present', ev(x, 'ins(calc(B())).map(i=>i[1]).join(" ")').includes('than November 2026'));
    $(x, '.mn button').click();
    t('Month navigation: ‹ moves to November', ev(x, 'S.month') === '2026-11');
    nav(x, 'next');
    t('Next Month: rollover rule explained', $(x, '#main').textContent.includes('Rollover rule'));
  }

  // Branding on every page + logged-out state
  {
    const b = boot();
    for (const p of ['dash', 'plan', 'log', 'prog', 'next']) {
      nav(b, p);
      t('Brand “PennyWise” shown on ' + p, $(b, '#nav .brand').textContent.includes('PennyWise') && $(b, '#top .mbrand').textContent.includes('PennyWise'));
    }
    await b.logout();
    t('Login page shows brand + logged-out message', $(b, '.au-l .bw').textContent.includes('PennyWise') && $(b, '.okb').textContent.includes('logged out'));
  }

  // Unique feature: Safe-to-spend + impact preview
  {
    const u = boot();
    const cc2 = JSON.parse(ev(u, 'JSON.stringify(calc(B()))'));
    const s = JSON.parse(ev(u, 'JSON.stringify(sts(calc(B())))'));
    t('Unique: Safe-to-spend pool = remaining − essential shield', s.pool === cc2.rem - cc2.ess && s.pool === 165000);
    nav(u, 'dash');
    t('Unique: dashboard shows Safe-to-spend card', $(u, '#main').textContent.includes('Safe to spend'));
    nav(u, 'log');
    set(u, 'xa', '100');
    set(u, 'xc', 'e0', 'change');
    t('Unique: log page shows live impact preview', $(u, '#ximp').textContent.includes('Impact'));
    set(u, 'xc', 'e3', 'change');
    t('Unique: non-essential spend lowers safe-to-spend, shield unchanged', $(u, '#ximp').textContent.includes('Shield stays'));
  }

  // =========================================================================
  // PART 2: SUPABASE AUTH, DATABASE CRUD, PERSISTENCE, RLS & MIGRATION TESTS
  // =========================================================================
  const backend = createMockBackend();
  const clientA = backend.makeClient();
  const a = boot({}, false, clientA);
  await a.__PW_READY;

  t('Auth: logged-out user sees login form, not the app', !!$(a, '#ae') && !$(a, '#nav a'));
  set(a, 'ae', 'x@y.com');
  set(a, 'ap', '123');
  await a.doAuth();
  t('Auth: short password rejected', $(a, '#aer').textContent.includes('6 characters') && !!$(a, '#ae'));

  // Sign up Riya via Supabase Auth
  a.eval('UI.signup=true;render()');
  set(a, 'an', 'Riya Sharma');
  set(a, 'ae', 'riya@test.com');
  set(a, 'ap', 'secret1');
  await a.doAuth();
  t('Auth: Supabase sign-up logs in and shows dashboard', $(a, '#main').textContent.includes('Welcome back, Riya') && !!$(a, '.chip button'));
  t('Auth: password & users table NOT stored in localStorage', a.localStorage.getItem('pennywise.users') === null);
  t('Auth: new real user starts with empty database (no fake seeded data)', ev(a, 'Object.keys(S.budgets).length') === 0);

  // Create budget, envelopes, expenses in Supabase as Riya
  const curMonth = ev(a, 'S.month');
  nav(a, 'plan');
  set(a, 'na', '8000');
  await a.mkB();
  t('DB: monthly budget created in Supabase with integer paise', backend.db.budgets.length === 1 && backend.db.budgets[0].allowance_paise === 800000);

  set(a, 'ec', 'Food', 'change');
  set(a, 'ea', '3000');
  ev(a, "$('#ee').checked = true");
  await a.saveEnv();
  set(a, 'ec', 'Personal', 'change');
  set(a, 'ea', '1500');
  ev(a, "$('#ee').checked = false");
  await a.saveEnv();
  t('DB: envelopes persisted in Supabase', backend.db.envelopes.length === 2);

  // Emergency fund + allowance server validation
  set(a, 'ef', '500');
  await a.saveProt();
  t('DB: emergency fund saved in Supabase', backend.db.budgets[0].protect_paise === 50000);

  // Add expense, edit expense, delete confirmation
  nav(a, 'log');
  set(a, 'xa', '450');
  set(a, 'xd', 'Hostel mess');
  set(a, 'xt', curMonth + '-04');
  await a.addX();
  t('DB: expense inserted in Supabase', backend.db.expenses.length === 1 && backend.db.expenses[0].amount_paise === 45000);

  const expId = backend.db.expenses[0].id;
  a.eval(`UI.xe='${expId}';render()`);
  set(a, 'xa', '500');
  await a.addX();
  t('DB: expense updated in Supabase', backend.db.expenses[0].amount_paise === 50000);

  // Logout & wrong password & login again + persistence across page refresh
  await a.logout();
  t('Auth: log out returns to login', !!$(a, '#ae') && clientA.auth._getSessionSync() === null);

  set(a, 'ae', 'riya@test.com');
  set(a, 'ap', 'wrongpw');
  await a.doAuth();
  t('Auth: wrong password rejected', $(a, '#aer').textContent.includes('Incorrect'));

  set(a, 'ap', 'secret1');
  await a.doAuth();
  t('Auth: login again restores persisted Supabase data', $(a, '#main').textContent.includes('Welcome back, Riya') && ev(a, 'calc(B()).spent') === 50000);

  // Page refresh simulation with existing authenticated session
  const aRefreshed = boot({}, false, backend.makeClient(clientA.auth._getSessionSync()));
  await aRefreshed.__PW_READY;
  t('Auth & DB: session + data restored after page refresh', $(aRefreshed, '#main').textContent.includes('Welcome back, Riya') && ev(aRefreshed, 'calc(B()).spent') === 50000);

  // Forgot password & PASSWORD_RECOVERY flow
  await aRefreshed.logout();
  aRefreshed.eval('UI={forgot:true};render()');
  set(aRefreshed, 'ae', 'riya@test.com');
  await aRefreshed.doForgot();
  t('Auth: forgot password sends reset email', backend.getLastResetEmail() === 'riya@test.com' && $(aRefreshed, '.okb').textContent.includes('reset link'));

  // Simulate clicking recovery link
  const recClient = backend.makeClient();
  const aRec = boot({}, false, recClient);
  await aRec.__PW_READY;
  recClient.auth._triggerRecovery('riya@test.com');
  t('Auth: PASSWORD_RECOVERY renders new password form', !!$(aRec, '#np1') && !!$(aRec, '#np2'));
  set(aRec, 'np1', 'newpass99');
  set(aRec, 'np2', 'newpass99');
  await aRec.doResetPassword();
  t('Auth: password reset updates password and enters dashboard', $(aRec, '#main').textContent.includes('Welcome back, Riya') && backend.db.users.get('riya@test.com').password === 'newpass99');

  // Rollover preview & atomic confirmation via RPC
  nav(aRec, 'next');
  set(aRec, 'nal', '8000');
  await aRec.confirmNext();
  const nextM = ev(aRec, 'S.month');
  t('DB: atomic confirm_next_month_plan created next month with rollover once', Object.keys(aRec.eval('S.budgets')).length === 2 && backend.db.rollover_previews.some((r) => r.next_month === nextM && r.status === 'confirmed'));

  // Re-confirming rollover for the same month must fail server-side
  const dupRoll = await recClient.rpc('confirm_next_month_plan', {
    p_source_budget_id: backend.db.budgets[0].id,
    p_next_month: nextM,
    p_next_allowance_paise: 800000,
    p_include_rollover: true,
    p_envelopes: []
  });
  t('Security/Logic: duplicate rollover confirmation rejected server-side', Boolean(dupRoll.error));

  // =========================================================================
  // PART 3: SECURITY & RLS ISOLATION TESTS (User A vs User B + Unauth)
  // =========================================================================
  const clientB = backend.makeClient();
  const bWin = boot({}, false, clientB);
  await bWin.__PW_READY;
  bWin.eval('UI.signup=true;render()');
  set(bWin, 'an', 'Arjun Mehta');
  set(bWin, 'ae', 'arjun@test.com');
  set(bWin, 'ap', 'arjunpw1');
  await bWin.doAuth();
  t('Security: User B starts isolated with 0 budgets', ev(bWin, 'Object.keys(S.budgets).length') === 0);

  const riyaBudgetId = backend.db.budgets[0].id;
  const riyaEnvId = backend.db.envelopes[0].id;
  const riyaExpId = backend.db.expenses[0].id;

  const r1 = await clientB.from('budgets').select('*').eq('id', riyaBudgetId);
  t('RLS: User B cannot SELECT User A budget', (r1.data || []).length === 0);

  const r2 = await clientB.from('budgets').update({ allowance_paise: 100 }).eq('id', riyaBudgetId);
  t('RLS: User B cannot UPDATE User A budget', Boolean(r2.error));

  const r3 = await clientB.from('expenses').insert({
    envelope_id: riyaEnvId,
    amount_paise: 100,
    date: curMonth + '-05',
    description: 'Cross-user injection'
  });
  t('RLS: User B cannot INSERT expense into User A envelope', Boolean(r3.error));

  const r4 = await clientB.from('expenses').delete().eq('id', riyaExpId);
  t('RLS: User B cannot DELETE User A expense', backend.db.expenses.some((x) => x.id === riyaExpId));

  const anonClient = backend.makeClient(null);
  const r5 = await anonClient.from('budgets').select('*');
  t('RLS: Unauthenticated request rejected', Boolean(r5.error));

  // Server-side financial trigger tests directly against DB
  const badBudgetUpd = await recClient.from('budgets').update({ allowance_paise: 100000 }).eq('id', riyaBudgetId);
  t('Trigger: lowering allowance below allocated + protected rejected server-side', Boolean(badBudgetUpd.error));

  const badExpDate = await recClient.from('expenses').insert({
    envelope_id: riyaEnvId,
    amount_paise: 100,
    date: '1999-01-01',
    description: 'Wrong month'
  });
  t('Trigger: expense with wrong-month date rejected server-side', Boolean(badExpDate.error));

  const badEnvDel = await recClient.from('envelopes').delete().eq('id', riyaEnvId);
  t('Trigger: deleting envelope with expenses rejected server-side', Boolean(badEnvDel.error));

  // =========================================================================
  // PART 4: NETWORK FAILURE & LEGACY LOCALSTORAGE MIGRATION TESTS
  // =========================================================================
  backend.setNetworkDown(true);
  const netFailWin = boot({}, false, backend.makeClient(recClient.auth._getSessionSync()));
  await netFailWin.__PW_READY;
  t('Network failure: shows clear error + Retry instead of localStorage fallback', $(netFailWin, '#main').textContent.includes('Unable to load your data') && $(netFailWin, '#main').textContent.includes('Unable to reach the database'));
  backend.setNetworkDown(false);

  // Legacy data migration test
  const legacyForArjun = JSON.stringify({
    month: '2026-10',
    prev: {},
    budgets: {
      '2026-10': {
        allowance: 500000,
        protect: 50000,
        rolloverIn: 0,
        envs: [{ id: 'old1', cat: 'Books', limit: 200000, ess: 1 }],
        exp: [{ id: 'x1', env: 'old1', amt: 45000, date: '2026-10-10', desc: 'Legacy textbook' }]
      }
    }
  });
  const legacyForOther = JSON.stringify({
    month: '2026-10',
    budgets: { '2026-09': { allowance: 900000, protect: 0, rolloverIn: 0, envs: [], exp: [] } }
  });
  const migWin = boot(
    {
      'pennywise.v1.arjun@test.com': legacyForArjun,
      'pennywise.v1.stranger@test.com': legacyForOther
    },
    false,
    backend.makeClient(clientB.auth._getSessionSync())
  );
  await migWin.__PW_READY;
  t('Migration: detects own legacy email data and ignores other users', $(migWin, '#main').textContent.includes('Legacy browser data detected') && !$(migWin, '#main').textContent.includes('stranger'));
  await migWin.runMigration();
  t('Migration: imports legacy budget in integer paise without auto-deleting localStorage', ev(migWin, "S.budgets['2026-10'].allowance") === 500000 && ev(migWin, "S.budgets['2026-10'].exp[0].amt") === 45000 && migWin.localStorage.getItem('pennywise.v1.arjun@test.com') !== null);

  // Re-running migration skips already-imported month (no duplicates)
  const dupMig = await migWin.PW.migrationService.migrateLegacyForUser('arjun@test.com', migWin.eval('S.budgets'));
  t('Migration: avoids duplicate imports for existing months', dupMig.importedMonths.length === 0 && dupMig.skippedMonths.includes('2026-10'));

  t('No runtime errors', errs.length === 0, errs.join('; '));
  console.log(`\n${R.filter(Boolean).length}/${R.length} passed`);
  if (R.some((ok) => !ok)) process.exitCode = 1;
})();
