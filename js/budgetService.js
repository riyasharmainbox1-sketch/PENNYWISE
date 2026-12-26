(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  function toIntPaise(v) {
    const n = Number(v);
    if (!Number.isSafeInteger(n)) {
      throw new Error('Invalid integer paise amount returned from database.');
    }
    return n;
  }

  function mapDbState(rows) {
    const budgets = {};
    const prev = {};

    (rows || []).forEach((b) => {
      const envs = (b.envelopes || []).map((e) => ({
        id: e.id,
        cat: e.category,
        limit: toIntPaise(e.limit_paise),
        ess: Boolean(e.is_essential)
      }));

      const exp = [];
      (b.envelopes || []).forEach((e) => {
        (e.expenses || []).forEach((x) => {
          exp.push({
            id: x.id,
            env: x.envelope_id || e.id,
            amt: toIntPaise(x.amount_paise),
            date: String(x.date).slice(0, 10),
            desc: x.description || ''
          });
        });
      });

      budgets[b.month] = {
        id: b.id,
        month: b.month,
        allowance: toIntPaise(b.allowance_paise),
        protect: toIntPaise(b.protect_paise || 0),
        rolloverIn: toIntPaise(b.rollover_in_paise || 0),
        envs,
        exp
      };

      (b.rollover_previews || []).forEach((rp) => {
        prev[rp.next_month] = {
          id: rp.id,
          from: b.month,
          amt: toIntPaise(rp.amount_paise),
          status: rp.status
        };
      });
    });

    return { budgets, prev };
  }

  async function loadAllBudgets(userId) {
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('budgets')
      .select(
        'id, user_id, month, allowance_paise, protect_paise, rollover_in_paise, created_at, ' +
          'envelopes(id, budget_id, category, limit_paise, is_essential, ' +
          'expenses(id, envelope_id, amount_paise, date, description, created_at)), ' +
          'rollover_previews(id, budget_id, amount_paise, next_month, status)'
      )
      .eq('user_id', userId)
      .order('month', { ascending: true });

    if (error) throw error;
    return mapDbState(data);
  }

  async function createBudget({ userId, month, allowancePaise }) {
    if (!Number.isSafeInteger(allowancePaise) || allowancePaise <= 0) {
      throw new Error('Allowance must be a positive integer paise amount.');
    }
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('budgets')
      .insert({
        user_id: userId,
        month,
        allowance_paise: allowancePaise,
        protect_paise: 0,
        rollover_in_paise: 0
      })
      .select('id, month, allowance_paise, protect_paise, rollover_in_paise')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      month: data.month,
      allowance: toIntPaise(data.allowance_paise),
      protect: toIntPaise(data.protect_paise || 0),
      rolloverIn: toIntPaise(data.rollover_in_paise || 0),
      envs: [],
      exp: []
    };
  }

  async function updateAllowance({ budgetId, allowancePaise }) {
    if (!Number.isSafeInteger(allowancePaise) || allowancePaise <= 0) {
      throw new Error('Allowance must be greater than ₹0.');
    }
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('budgets')
      .update({ allowance_paise: allowancePaise })
      .eq('id', budgetId)
      .select('id, allowance_paise, protect_paise')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      allowance: toIntPaise(data.allowance_paise),
      protect: toIntPaise(data.protect_paise || 0)
    };
  }

  async function updateProtect({ budgetId, protectPaise }) {
    if (!Number.isSafeInteger(protectPaise) || protectPaise < 0) {
      throw new Error('Protected amount cannot be negative.');
    }
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('budgets')
      .update({ protect_paise: protectPaise })
      .eq('id', budgetId)
      .select('id, allowance_paise, protect_paise')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      allowance: toIntPaise(data.allowance_paise),
      protect: toIntPaise(data.protect_paise || 0)
    };
  }

  PW.budgetService = {
    loadAllBudgets,
    createBudget,
    updateAllowance,
    updateProtect,
    mapDbState
  };
})(window);
