(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  async function savePreview({ budgetId, nextMonth, amountPaise }) {
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
      throw new Error('Rollover preview amount must be 0 or greater.');
    }
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('rollover_previews')
      .upsert(
        {
          budget_id: budgetId,
          next_month: nextMonth,
          amount_paise: amountPaise,
          status: 'preview'
        },
        { onConflict: 'budget_id,next_month' }
      )
      .select('id, budget_id, amount_paise, next_month, status')
      .single();

    if (error) throw error;
    return data;
  }

  async function confirmNextMonth({
    sourceBudgetId,
    nextMonth,
    nextAllowancePaise,
    includeRollover,
    envelopes
  }) {
    if (!Number.isSafeInteger(nextAllowancePaise) || nextAllowancePaise <= 0) {
      throw new Error('Enter a next-month allowance above ₹0.');
    }
    const sb = PW.supabaseClient.requireClient();

    const payloadEnvs = (envelopes || []).map((e) => ({
      category: String(e.cat || '').trim(),
      limit_paise: e.limitPaise,
      is_essential: Boolean(e.ess)
    }));

    // Atomic PostgreSQL RPC: verifies ownership, computes rollover server-side,
    // prevents duplicate confirmation, creates next month's budget & envelopes in one transaction.
    const { data, error } = await sb.rpc('confirm_next_month_plan', {
      p_source_budget_id: sourceBudgetId,
      p_next_month: nextMonth,
      p_next_allowance_paise: nextAllowancePaise,
      p_include_rollover: Boolean(includeRollover),
      p_envelopes: payloadEnvs
    });

    if (error) throw error;
    return data;
  }

  PW.rolloverService = {
    savePreview,
    confirmNextMonth
  };
})(window);
