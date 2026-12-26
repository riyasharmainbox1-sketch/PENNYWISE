// In-memory Supabase JS v2 simulator enforcing PennyWise RLS policies,
// PostgreSQL triggers, constraints, and atomic RPCs for deterministic JSDOM testing.
const crypto = require('crypto');

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
}

function createMockBackend() {
  const db = {
    users: new Map(), // email -> { id, email, password, user_metadata }
    budgets: [],
    envelopes: [],
    expenses: [],
    rollover_previews: []
  };

  let networkDown = false;
  let lastResetEmail = null;

  function makeClient(initialSession = null) {
    let currentSession = initialSession;
    const listeners = new Set();

    function emit(event, session) {
      for (const fn of listeners) {
        try { fn(event, session); } catch (_) {}
      }
    }

    function checkNet() {
      if (networkDown) {
        return { message: 'TypeError: Failed to fetch' };
      }
      return null;
    }

    function requireUid() {
      return currentSession && currentSession.user ? currentSession.user.id : null;
    }

    function clone(v) {
      return JSON.parse(JSON.stringify(v));
    }

    function addOneMonth(m) {
      let [y, o] = m.split('-').map(Number);
      o += 1;
      if (o > 12) { o = 1; y += 1; }
      return y + '-' + String(o).padStart(2, '0');
    }

    function canAccessBudget(uid, budgetId) {
      return Boolean(uid && db.budgets.some((b) => b.id === budgetId && b.user_id === uid));
    }

    function canAccessEnvelope(uid, envId) {
      const env = db.envelopes.find((e) => e.id === envId);
      return Boolean(env && canAccessBudget(uid, env.budget_id));
    }

    function hydrateBudgets(rows) {
      return rows.map((b) => {
        const envs = db.envelopes
          .filter((e) => e.budget_id === b.id)
          .map((e) => ({
            ...clone(e),
            expenses: db.expenses.filter((x) => x.envelope_id === e.id).map(clone)
          }));
        const rps = db.rollover_previews.filter((r) => r.budget_id === b.id).map(clone);
        return { ...clone(b), envelopes: envs, rollover_previews: rps };
      });
    }

    function queryBuilder(table) {
      const state = {
        op: 'select',
        payload: null,
        filters: [],
        orderBy: null,
        singleRow: false,
        upsertConflict: null
      };

      const api = {
        select(cols) {
          if (state.op === 'select') state.selectCols = cols;
          return api;
        },
        insert(payload) {
          state.op = 'insert';
          state.payload = clone(payload);
          return api;
        },
        update(payload) {
          state.op = 'update';
          state.payload = clone(payload);
          return api;
        },
        upsert(payload, opts) {
          state.op = 'upsert';
          state.payload = clone(payload);
          state.upsertConflict = opts && opts.onConflict ? opts.onConflict : null;
          return api;
        },
        delete() {
          state.op = 'delete';
          return api;
        },
        eq(col, val) {
          state.filters.push({ col, val });
          return api;
        },
        order(col, opts) {
          state.orderBy = { col, asc: !opts || opts.ascending !== false };
          return api;
        },
        single() {
          state.singleRow = true;
          return api;
        },
        then(resolve, reject) {
          return execute().then(resolve, reject);
        }
      };

      async function execute() {
        const netErr = checkNet();
        if (netErr) return { data: null, error: netErr };

        const uid = requireUid();
        if (!uid) {
          return { data: null, error: { message: 'new row violates row-level security policy / permission denied' } };
        }

        const applyFilters = (rows) =>
          rows.filter((r) => state.filters.every((f) => r[f.col] === f.val));

        try {
          if (state.op === 'select') {
            let rows = [];
            if (table === 'budgets') {
              rows = hydrateBudgets(applyFilters(db.budgets.filter((b) => b.user_id === uid)));
            } else if (table === 'envelopes') {
              rows = applyFilters(db.envelopes.filter((e) => canAccessBudget(uid, e.budget_id))).map(clone);
            } else if (table === 'expenses') {
              rows = applyFilters(db.expenses.filter((x) => canAccessEnvelope(uid, x.envelope_id))).map(clone);
            } else if (table === 'rollover_previews') {
              rows = applyFilters(db.rollover_previews.filter((r) => canAccessBudget(uid, r.budget_id))).map(clone);
            }
            if (state.orderBy) {
              const { col, asc } = state.orderBy;
              rows.sort((a, b) => (a[col] < b[col] ? (asc ? -1 : 1) : a[col] > b[col] ? (asc ? 1 : -1) : 0));
            }
            if (state.singleRow) {
              if (!rows.length) return { data: null, error: { message: 'Row not found' } };
              return { data: rows[0], error: null };
            }
            return { data: rows, error: null };
          }

          if (state.op === 'insert') {
            const p = state.payload;
            if (table === 'budgets') {
              const targetUid = p.user_id || uid;
              if (targetUid !== uid) throw new Error('new row violates row-level security policy for table "budgets"');
              if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.month || '')) throw new Error('Invalid month format');
              if (!Number.isSafeInteger(p.allowance_paise) || p.allowance_paise <= 0) throw new Error('Allowance must be positive');
              const prot = p.protect_paise || 0;
              if (prot < 0 || prot > p.allowance_paise) throw new Error('protect_paise invalid');
              if (db.budgets.some((b) => b.user_id === uid && b.month === p.month)) {
                const err = new Error('duplicate key value violates unique constraint "budgets_user_id_month_key"');
                err.code = '23505';
                throw err;
              }
              const row = {
                id: uuid(),
                user_id: uid,
                month: p.month,
                allowance_paise: p.allowance_paise,
                protect_paise: prot,
                rollover_in_paise: p.rollover_in_paise || 0,
                created_at: new Date().toISOString()
              };
              db.budgets.push(row);
              return { data: state.singleRow ? clone(row) : [clone(row)], error: null };
            }

            if (table === 'envelopes') {
              if (!canAccessBudget(uid, p.budget_id)) {
                throw new Error('new row violates row-level security policy for table "envelopes"');
              }
              const b = db.budgets.find((x) => x.id === p.budget_id);
              const cat = String(p.category || '').trim();
              if (!cat) throw new Error('Category required');
              if (!Number.isSafeInteger(p.limit_paise) || p.limit_paise <= 0) throw new Error('Envelope limit must be positive');
              if (db.envelopes.some((e) => e.budget_id === b.id && e.category.toLowerCase() === cat.toLowerCase())) {
                const err = new Error('duplicate key value violates unique constraint "envelopes_budget_cat_lower_idx"');
                err.code = '23505';
                throw err;
              }
              const usedAlloc = db.envelopes.filter((e) => e.budget_id === b.id).reduce((s, e) => s + e.limit_paise, 0);
              if (usedAlloc + p.limit_paise + b.protect_paise > b.allowance_paise) {
                throw new Error(`Allocation exceeds allowance by ${usedAlloc + p.limit_paise + b.protect_paise - b.allowance_paise} paise`);
              }
              const row = {
                id: uuid(),
                budget_id: b.id,
                category: cat,
                limit_paise: p.limit_paise,
                is_essential: Boolean(p.is_essential)
              };
              db.envelopes.push(row);
              return { data: state.singleRow ? clone(row) : [clone(row)], error: null };
            }

            if (table === 'expenses') {
              if (!canAccessEnvelope(uid, p.envelope_id)) {
                throw new Error('new row violates row-level security policy for table "expenses"');
              }
              const env = db.envelopes.find((e) => e.id === p.envelope_id);
              const b = db.budgets.find((x) => x.id === env.budget_id);
              if (!Number.isSafeInteger(p.amount_paise) || p.amount_paise <= 0) throw new Error('Amount must be positive');
              const desc = String(p.description || '').trim();
              if (!desc) throw new Error('Description required');
              if (!String(p.date || '').startsWith(b.month)) throw new Error(`Expense date ${p.date} must fall in budget month ${b.month}`);
              const used = db.expenses.filter((x) => x.envelope_id === env.id).reduce((s, x) => s + x.amount_paise, 0);
              if (used + p.amount_paise > env.limit_paise) {
                throw new Error(`Only ${Math.max(0, env.limit_paise - used)} paise available in this envelope`);
              }
              const totalSpent = db.expenses
                .filter((x) => db.envelopes.some((e) => e.budget_id === b.id && e.id === x.envelope_id))
                .reduce((s, x) => s + x.amount_paise, 0);
              if (totalSpent + p.amount_paise > b.allowance_paise - b.protect_paise) {
                throw new Error('Expense exceeds available spendable allowance after protected emergency fund');
              }
              const row = {
                id: uuid(),
                envelope_id: env.id,
                amount_paise: p.amount_paise,
                date: String(p.date).slice(0, 10),
                description: desc,
                created_at: new Date().toISOString()
              };
              db.expenses.push(row);
              return { data: state.singleRow ? clone(row) : [clone(row)], error: null };
            }
          }

          if (state.op === 'upsert' && table === 'rollover_previews') {
            const p = state.payload;
            if (!canAccessBudget(uid, p.budget_id)) {
              throw new Error('new row violates row-level security policy for table "rollover_previews"');
            }
            const b = db.budgets.find((x) => x.id === p.budget_id);
            if (p.next_month !== addOneMonth(b.month)) throw new Error('Invalid next_month');
            const existing = db.rollover_previews.find((r) => r.budget_id === b.id && r.next_month === p.next_month);
            if (existing) {
              if (existing.status === 'confirmed') throw new Error('Confirmed rollover record cannot be modified');
              existing.amount_paise = p.amount_paise;
              existing.status = p.status || 'preview';
              return { data: state.singleRow ? clone(existing) : [clone(existing)], error: null };
            }
            const row = {
              id: uuid(),
              budget_id: b.id,
              amount_paise: p.amount_paise,
              next_month: p.next_month,
              status: p.status || 'preview'
            };
            db.rollover_previews.push(row);
            return { data: state.singleRow ? clone(row) : [clone(row)], error: null };
          }

          if (state.op === 'update') {
            const p = state.payload;
            if (table === 'budgets') {
              const targets = applyFilters(db.budgets.filter((b) => b.user_id === uid));
              if (!targets.length) throw new Error('Row not found or access denied');
              for (const b of targets) {
                const nextAllow = p.allowance_paise !== undefined ? p.allowance_paise : b.allowance_paise;
                const nextProt = p.protect_paise !== undefined ? p.protect_paise : b.protect_paise;
                const totAlloc = db.envelopes.filter((e) => e.budget_id === b.id).reduce((s, e) => s + e.limit_paise, 0);
                if (nextAllow <= 0 || nextProt < 0 || totAlloc + nextProt > nextAllow) {
                  throw new Error(`Allowance (${nextAllow} paise) is below allocated envelopes (${totAlloc} paise) plus protected fund (${nextProt} paise)`);
                }
                b.allowance_paise = nextAllow;
                b.protect_paise = nextProt;
              }
              return { data: state.singleRow ? clone(targets[0]) : clone(targets), error: null };
            }

            if (table === 'envelopes') {
              const targets = applyFilters(db.envelopes.filter((e) => canAccessBudget(uid, e.budget_id)));
              if (!targets.length) throw new Error('Row not found or access denied');
              for (const env of targets) {
                const b = db.budgets.find((x) => x.id === env.budget_id);
                const nextCat = p.category !== undefined ? String(p.category).trim() : env.category;
                const nextLim = p.limit_paise !== undefined ? p.limit_paise : env.limit_paise;
                const nextEss = p.is_essential !== undefined ? Boolean(p.is_essential) : env.is_essential;
                const otherAlloc = db.envelopes.filter((e) => e.budget_id === b.id && e.id !== env.id).reduce((s, e) => s + e.limit_paise, 0);
                if (otherAlloc + nextLim + b.protect_paise > b.allowance_paise) {
                  throw new Error(`Allocation exceeds allowance by ${otherAlloc + nextLim + b.protect_paise - b.allowance_paise} paise`);
                }
                const spent = db.expenses.filter((x) => x.envelope_id === env.id).reduce((s, x) => s + x.amount_paise, 0);
                if (nextLim < spent) {
                  throw new Error(`Envelope already has ${spent} paise spent; limit cannot go below spent`);
                }
                env.category = nextCat;
                env.limit_paise = nextLim;
                env.is_essential = nextEss;
              }
              return { data: state.singleRow ? clone(targets[0]) : clone(targets), error: null };
            }

            if (table === 'expenses') {
              const targets = applyFilters(db.expenses.filter((x) => canAccessEnvelope(uid, x.envelope_id)));
              if (!targets.length) throw new Error('Row not found or access denied');
              for (const exp of targets) {
                const nextEnvId = p.envelope_id !== undefined ? p.envelope_id : exp.envelope_id;
                if (!canAccessEnvelope(uid, nextEnvId)) throw new Error('row-level security policy violation');
                const env = db.envelopes.find((e) => e.id === nextEnvId);
                const b = db.budgets.find((x) => x.id === env.budget_id);
                const nextAmt = p.amount_paise !== undefined ? p.amount_paise : exp.amount_paise;
                const nextDate = p.date !== undefined ? String(p.date).slice(0, 10) : exp.date;
                const nextDesc = p.description !== undefined ? String(p.description).trim() : exp.description;
                if (nextAmt <= 0 || !nextDesc || !nextDate.startsWith(b.month)) throw new Error('Invalid expense fields');
                const used = db.expenses.filter((x) => x.envelope_id === env.id && x.id !== exp.id).reduce((s, x) => s + x.amount_paise, 0);
                if (used + nextAmt > env.limit_paise) {
                  throw new Error(`Only ${Math.max(0, env.limit_paise - used)} paise available in this envelope`);
                }
                exp.envelope_id = nextEnvId;
                exp.amount_paise = nextAmt;
                exp.date = nextDate;
                exp.description = nextDesc;
              }
              return { data: state.singleRow ? clone(targets[0]) : clone(targets), error: null };
            }
          }

          if (state.op === 'delete') {
            if (table === 'envelopes') {
              const targets = applyFilters(db.envelopes.filter((e) => canAccessBudget(uid, e.budget_id)));
              if (!targets.length) return { data: [], error: null };
              for (const env of targets) {
                if (db.expenses.some((x) => x.envelope_id === env.id)) {
                  throw new Error('Cannot delete an envelope that has expenses');
                }
              }
              const ids = new Set(targets.map((t) => t.id));
              db.envelopes = db.envelopes.filter((e) => !ids.has(e.id));
              return { data: targets, error: null };
            }

            if (table === 'expenses') {
              const targets = applyFilters(db.expenses.filter((x) => canAccessEnvelope(uid, x.envelope_id)));
              const ids = new Set(targets.map((t) => t.id));
              db.expenses = db.expenses.filter((x) => !ids.has(x.id));
              return { data: targets, error: null };
            }
          }

          throw new Error(`Unsupported operation ${state.op} on ${table}`);
        } catch (err) {
          return { data: null, error: { message: err.message, code: err.code } };
        }
      }

      return api;
    }

    async function rpc(name, params) {
      const netErr = checkNet();
      if (netErr) return { data: null, error: netErr };

      const uid = requireUid();
      if (!uid) return { data: null, error: { message: 'Authentication required' } };

      try {
        if (name === 'confirm_next_month_plan') {
          const src = db.budgets.find((b) => b.id === params.p_source_budget_id && b.user_id === uid);
          if (!src) throw new Error('Source budget not found');
          const expectedNext = addOneMonth(src.month);
          if (params.p_next_month !== expectedNext) throw new Error('Invalid next_month');
          if (db.budgets.some((b) => b.user_id === uid && b.month === params.p_next_month)) {
            throw new Error(`Budget for ${params.p_next_month} already exists`);
          }
          if (db.rollover_previews.some((r) => r.budget_id === src.id && r.next_month === params.p_next_month && r.status === 'confirmed')) {
            throw new Error(`Rollover for ${params.p_next_month} has already been confirmed`);
          }

          const srcEnvIds = new Set(db.envelopes.filter((e) => e.budget_id === src.id).map((e) => e.id));
          const spent = db.expenses.filter((x) => srcEnvIds.has(x.envelope_id)).reduce((s, x) => s + x.amount_paise, 0);
          const rollover = params.p_include_rollover ? Math.max(0, src.allowance_paise - spent) : 0;
          const starting = params.p_next_allowance_paise + rollover;

          const envs = params.p_envelopes || [];
          const envSum = envs.reduce((s, e) => s + e.limit_paise, 0);
          if (envSum > starting) throw new Error(`Allocation exceeds allowance by ${envSum - starting} paise`);

          const newBudgetId = uuid();
          db.budgets.push({
            id: newBudgetId,
            user_id: uid,
            month: params.p_next_month,
            allowance_paise: starting,
            protect_paise: 0,
            rollover_in_paise: rollover,
            created_at: new Date().toISOString()
          });
          for (const e of envs) {
            db.envelopes.push({
              id: uuid(),
              budget_id: newBudgetId,
              category: String(e.category).trim(),
              limit_paise: e.limit_paise,
              is_essential: Boolean(e.is_essential)
            });
          }
          const rp = db.rollover_previews.find((r) => r.budget_id === src.id && r.next_month === params.p_next_month);
          if (rp) {
            rp.amount_paise = rollover;
            rp.status = 'confirmed';
          } else {
            db.rollover_previews.push({
              id: uuid(),
              budget_id: src.id,
              amount_paise: rollover,
              next_month: params.p_next_month,
              status: 'confirmed'
            });
          }
          return {
            data: {
              budget_id: newBudgetId,
              month: params.p_next_month,
              allowance_paise: starting,
              rollover_in_paise: rollover
            },
            error: null
          };
        }

        if (name === 'import_legacy_budgets') {
          const imported = [];
          const skipped = [];
          for (const item of params.p_budgets || []) {
            if (db.budgets.some((b) => b.user_id === uid && b.month === item.month)) {
              skipped.push(item.month);
              continue;
            }
            const bid = uuid();
            db.budgets.push({
              id: bid,
              user_id: uid,
              month: item.month,
              allowance_paise: item.allowance_paise,
              protect_paise: item.protect_paise || 0,
              rollover_in_paise: item.rollover_in_paise || 0,
              created_at: new Date().toISOString()
            });
            const envMap = {};
            for (const e of item.envelopes || []) {
              const eid = uuid();
              db.envelopes.push({
                id: eid,
                budget_id: bid,
                category: e.category,
                limit_paise: e.limit_paise,
                is_essential: Boolean(e.is_essential)
              });
              envMap[e.legacy_id] = eid;
            }
            for (const x of item.expenses || []) {
              db.expenses.push({
                id: uuid(),
                envelope_id: envMap[x.legacy_envelope_id],
                amount_paise: x.amount_paise,
                date: x.date,
                description: x.description,
                created_at: new Date().toISOString()
              });
            }
            imported.push(item.month);
          }
          return { data: { imported_months: imported, skipped_months: skipped }, error: null };
        }

        throw new Error(`Unknown RPC ${name}`);
      } catch (err) {
        return { data: null, error: { message: err.message } };
      }
    }

    const auth = {
      async signUp({ email, password, options }) {
        const netErr = checkNet();
        if (netErr) return { data: { user: null, session: null }, error: netErr };
        const clean = String(email).trim().toLowerCase();
        if (db.users.has(clean)) {
          return { data: { user: null, session: null }, error: { message: 'User already registered' } };
        }
        const user = {
          id: uuid(),
          email: clean,
          password,
          user_metadata: (options && options.data) || {}
        };
        db.users.set(clean, user);
        const pubUser = { id: user.id, email: user.email, user_metadata: user.user_metadata };
        currentSession = { access_token: 'mock-jwt-' + user.id, user: pubUser };
        emit('SIGNED_IN', currentSession);
        return { data: { user: pubUser, session: currentSession }, error: null };
      },

      async signInWithPassword({ email, password }) {
        const netErr = checkNet();
        if (netErr) return { data: { user: null, session: null }, error: netErr };
        const clean = String(email).trim().toLowerCase();
        const u = db.users.get(clean);
        if (!u || u.password !== password) {
          return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
        }
        const pubUser = { id: u.id, email: u.email, user_metadata: u.user_metadata };
        currentSession = { access_token: 'mock-jwt-' + u.id, user: pubUser };
        emit('SIGNED_IN', currentSession);
        return { data: { user: pubUser, session: currentSession }, error: null };
      },

      async signOut() {
        currentSession = null;
        emit('SIGNED_OUT', null);
        return { error: null };
      },

      async getSession() {
        return { data: { session: currentSession }, error: null };
      },

      async resetPasswordForEmail(email) {
        const netErr = checkNet();
        if (netErr) return { data: null, error: netErr };
        lastResetEmail = email;
        return { data: {}, error: null };
      },

      async updateUser({ password }) {
        const netErr = checkNet();
        if (netErr) return { data: { user: null }, error: netErr };
        if (!currentSession || !currentSession.user) {
          return { data: { user: null }, error: { message: 'Auth session missing!' } };
        }
        const u = db.users.get(currentSession.user.email);
        if (u && password) u.password = password;
        return { data: { user: currentSession.user }, error: null };
      },

      onAuthStateChange(fn) {
        listeners.add(fn);
        return {
          data: {
            subscription: {
              unsubscribe() { listeners.delete(fn); }
            }
          }
        };
      },

      _triggerRecovery(email) {
        const u = db.users.get(email);
        if (!u) return;
        const pubUser = { id: u.id, email: u.email, user_metadata: u.user_metadata };
        currentSession = { access_token: 'recovery-jwt-' + u.id, user: pubUser };
        emit('PASSWORD_RECOVERY', currentSession);
      },

      _getSessionSync() {
        return currentSession;
      }
    };

    return { auth, from: queryBuilder, rpc };
  }

  return {
    db,
    makeClient,
    setNetworkDown(v) { networkDown = Boolean(v); },
    getLastResetEmail() { return lastResetEmail; }
  };
}

module.exports = { createMockBackend };
