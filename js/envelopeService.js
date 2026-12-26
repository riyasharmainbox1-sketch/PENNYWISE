(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  async function createEnvelope({ budgetId, category, limitPaise, isEssential }) {
    const cleanCat = String(category || '').trim();
    if (!cleanCat) throw new Error('Enter a category name.');
    if (!Number.isSafeInteger(limitPaise) || limitPaise <= 0) {
      throw new Error('Amount must be greater than ₹0.');
    }

    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('envelopes')
      .insert({
        budget_id: budgetId,
        category: cleanCat,
        limit_paise: limitPaise,
        is_essential: Boolean(isEssential)
      })
      .select('id, category, limit_paise, is_essential')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      cat: data.category,
      limit: Number(data.limit_paise),
      ess: Boolean(data.is_essential)
    };
  }

  async function updateEnvelope({ id, category, limitPaise, isEssential }) {
    const cleanCat = String(category || '').trim();
    if (!cleanCat) throw new Error('Enter a category name.');
    if (!Number.isSafeInteger(limitPaise) || limitPaise <= 0) {
      throw new Error('Amount must be greater than ₹0.');
    }

    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('envelopes')
      .update({
        category: cleanCat,
        limit_paise: limitPaise,
        is_essential: Boolean(isEssential)
      })
      .eq('id', id)
      .select('id, category, limit_paise, is_essential')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      cat: data.category,
      limit: Number(data.limit_paise),
      ess: Boolean(data.is_essential)
    };
  }

  async function deleteEnvelope({ id }) {
    const sb = PW.supabaseClient.requireClient();
    const { error } = await sb
      .from('envelopes')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  PW.envelopeService = {
    createEnvelope,
    updateEnvelope,
    deleteEnvelope
  };
})(window);
