(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  async function createExpense({ envelopeId, amountPaise, date, description }) {
    const cleanDesc = String(description || '').trim();
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new Error('Enter an amount greater than ₹0.');
    }
    if (!cleanDesc) throw new Error('Add a short description.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
      throw new Error('Enter a valid expense date.');
    }

    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('expenses')
      .insert({
        envelope_id: envelopeId,
        amount_paise: amountPaise,
        date,
        description: cleanDesc
      })
      .select('id, envelope_id, amount_paise, date, description')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      env: data.envelope_id,
      amt: Number(data.amount_paise),
      date: String(data.date).slice(0, 10),
      desc: data.description
    };
  }

  async function updateExpense({ id, envelopeId, amountPaise, date, description }) {
    const cleanDesc = String(description || '').trim();
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new Error('Enter an amount greater than ₹0.');
    }
    if (!cleanDesc) throw new Error('Add a short description.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
      throw new Error('Enter a valid expense date.');
    }

    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb
      .from('expenses')
      .update({
        envelope_id: envelopeId,
        amount_paise: amountPaise,
        date,
        description: cleanDesc
      })
      .eq('id', id)
      .select('id, envelope_id, amount_paise, date, description')
      .single();

    if (error) throw error;
    return {
      id: data.id,
      env: data.envelope_id,
      amt: Number(data.amount_paise),
      date: String(data.date).slice(0, 10),
      desc: data.description
    };
  }

  async function deleteExpense({ id }) {
    const sb = PW.supabaseClient.requireClient();
    const { error } = await sb
      .from('expenses')
      .delete()
      .eq('id', id);

    if (error) throw error;
  }

  PW.expenseService = {
    createExpense,
    updateExpense,
    deleteExpense
  };
})(window);
