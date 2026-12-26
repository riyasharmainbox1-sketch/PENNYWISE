(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  function safeParse(raw) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function legacyKeyForEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || clean === 'demo@pennywise.local') return null;
    return 'pennywise.v1.' + clean;
  }

  function detectLegacyData(userEmail) {
    const key = legacyKeyForEmail(userEmail);
    if (!key || !global.localStorage) return null;

    const raw = global.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = safeParse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.budgets || typeof parsed.budgets !== 'object') {
      return null;
    }

    const months = Object.keys(parsed.budgets).filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m));
    if (!months.length) return null;

    let envelopeCount = 0;
    let expenseCount = 0;
    months.forEach((m) => {
      const b = parsed.budgets[m] || {};
      envelopeCount += Array.isArray(b.envs) ? b.envs.length : 0;
      expenseCount += Array.isArray(b.exp) ? b.exp.length : 0;
    });

    return {
      key,
      email: String(userEmail).trim().toLowerCase(),
      months,
      envelopeCount,
      expenseCount,
      rawState: parsed
    };
  }

  function buildValidatedPayload(rawState, existingMonthsSet) {
    const payload = [];
    const skippedLocally = [];
    const budgets = (rawState && rawState.budgets) || {};

    for (const month of Object.keys(budgets).sort()) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new Error(`Invalid month "${month}" in legacy data.`);
      }
      if (existingMonthsSet && existingMonthsSet.has(month)) {
        skippedLocally.push(month);
        continue;
      }

      const b = budgets[month];
      if (!b || typeof b !== 'object') continue;

      const allowance = Number(b.allowance);
      const protect = Number(b.protect || 0);
      const rolloverIn = Number(b.rolloverIn || 0);

      if (!Number.isSafeInteger(allowance) || allowance <= 0) {
        throw new Error(`Invalid allowance in legacy budget ${month}.`);
      }
      if (!Number.isSafeInteger(protect) || protect < 0 || protect > allowance) {
        throw new Error(`Invalid protected amount in legacy budget ${month}.`);
      }
      if (!Number.isSafeInteger(rolloverIn) || rolloverIn < 0) {
        throw new Error(`Invalid rollover amount in legacy budget ${month}.`);
      }

      const envs = Array.isArray(b.envs) ? b.envs : [];
      const seenCats = new Set();
      const envIds = new Set();
      let totalAlloc = 0;

      const cleanEnvs = envs.map((e) => {
        const cat = String(e.cat || '').trim();
        const limit = Number(e.limit);
        if (!cat) throw new Error(`Legacy envelope in ${month} is missing a category name.`);
        if (seenCats.has(cat.toLowerCase())) {
          throw new Error(`Duplicate legacy category "${cat}" in ${month}.`);
        }
        seenCats.add(cat.toLowerCase());
        if (!Number.isSafeInteger(limit) || limit <= 0) {
          throw new Error(`Invalid envelope limit for "${cat}" in ${month}.`);
        }
        totalAlloc += limit;
        envIds.add(String(e.id));
        return {
          legacy_id: String(e.id),
          category: cat,
          limit_paise: limit,
          is_essential: Boolean(e.ess)
        };
      });

      if (totalAlloc + protect > allowance) {
        throw new Error(`Legacy allocations + protected fund exceed allowance in ${month}.`);
      }

      const exps = Array.isArray(b.exp) ? b.exp : [];
      const envSpent = {};
      const cleanExps = exps.map((x) => {
        const amt = Number(x.amt);
        const date = String(x.date || '').slice(0, 10);
        const desc = String(x.desc || '').trim();
        const envId = String(x.env || '');
        if (!envIds.has(envId)) {
          throw new Error(`Legacy expense "${desc || 'item'}" in ${month} references a missing envelope.`);
        }
        if (!Number.isSafeInteger(amt) || amt <= 0) {
          throw new Error(`Invalid expense amount in ${month}.`);
        }
        if (!date.startsWith(month)) {
          throw new Error(`Legacy expense date "${date}" does not match ${month}.`);
        }
        if (!desc) {
          throw new Error(`Legacy expense in ${month} is missing a description.`);
        }
        envSpent[envId] = (envSpent[envId] || 0) + amt;
        return {
          legacy_envelope_id: envId,
          amount_paise: amt,
          date,
          description: desc
        };
      });

      for (const e of cleanEnvs) {
        if ((envSpent[e.legacy_id] || 0) > e.limit_paise) {
          throw new Error(`Legacy expenses exceed limit for "${e.category}" in ${month}.`);
        }
      }

      payload.push({
        month,
        allowance_paise: allowance,
        protect_paise: protect,
        rollover_in_paise: rolloverIn,
        envelopes: cleanEnvs,
        expenses: cleanExps
      });
    }

    return { payload, skippedLocally };
  }

  async function migrateLegacyForUser(userEmail, existingBudgets) {
    const detected = detectLegacyData(userEmail);
    if (!detected) {
      throw new Error('No legacy localStorage data found for your account email.');
    }

    const existingMonths = new Set(Object.keys(existingBudgets || {}));
    const { payload, skippedLocally } = buildValidatedPayload(detected.rawState, existingMonths);

    if (!payload.length) {
      return {
        importedMonths: [],
        skippedMonths: skippedLocally,
        legacyKey: detected.key
      };
    }

    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb.rpc('import_legacy_budgets', {
      p_budgets: payload
    });
    if (error) throw error;

    return {
      importedMonths: (data && data.imported_months) || [],
      skippedMonths: [...skippedLocally, ...((data && data.skipped_months) || [])],
      legacyKey: detected.key
    };
  }

  function clearLegacyData(userEmail) {
    const key = legacyKeyForEmail(userEmail);
    if (key && global.localStorage) {
      global.localStorage.removeItem(key);
    }
  }

  PW.migrationService = {
    detectLegacyData,
    buildValidatedPayload,
    migrateLegacyForUser,
    clearLegacyData
  };
})(window);
