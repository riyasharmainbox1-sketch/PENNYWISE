(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  const DEMO_KEY = 'pennywise.demo.v1';

  function getMonthPrefKey(userId) {
    return 'pennywise.ui.month.' + String(userId || 'anon');
  }

  function getSavedMonthPref(userId) {
    try {
      const m = global.localStorage.getItem(getMonthPrefKey(userId));
      return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : null;
    } catch (_) {
      return null;
    }
  }

  function saveMonthPref(userId, month) {
    try {
      if (userId && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        global.localStorage.setItem(getMonthPrefKey(userId), month);
      }
    } catch (_) {}
  }

  function loadDemoState(seedFn) {
    try {
      const raw = global.localStorage.getItem(DEMO_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.budgets) return parsed;
      }
    } catch (_) {}
    const fresh = seedFn();
    saveDemoState(fresh);
    return fresh;
  }

  function saveDemoState(state) {
    try {
      global.localStorage.setItem(DEMO_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function resetDemoState(seedFn) {
    const fresh = seedFn();
    saveDemoState(fresh);
    return fresh;
  }

  function clearDemoState() {
    try {
      global.localStorage.removeItem(DEMO_KEY);
    } catch (_) {}
  }

  // Unified data-service Store used by index.html.
  // Authenticated users ALWAYS use Supabase ('supabase' mode) — never localStorage financial fallback.
  // Demo users use strictly isolated browser-local sample data ('demo' mode).
  const Store = {
    mode: null, // 'supabase' | 'demo' | null
    user: null,

    async loadUserData(user) {
      this.mode = 'supabase';
      this.user = user;

      const { budgets, prev } = await PW.budgetService.loadAllBudgets(user.id);
      const months = Object.keys(budgets).sort();
      const prefMonth = getSavedMonthPref(user.id);
      const currentMonth = new Date().toISOString().slice(0, 7);
      const month =
        (prefMonth && (budgets[prefMonth] || prefMonth === currentMonth) ? prefMonth : null) ||
        (budgets[currentMonth] ? currentMonth : null) ||
        (months.length ? months[months.length - 1] : currentMonth);

      return { month, prev, budgets };
    },

    openDemo(seedFn) {
      this.mode = 'demo';
      this.user = { id: 'demo', email: 'demo@pennywise.local', isDemo: true };
      return loadDemoState(seedFn);
    },

    saveDemo(state) {
      if (this.mode === 'demo') saveDemoState(state);
    },

    resetDemo(seedFn) {
      if (this.mode === 'demo') return resetDemoState(seedFn);
      return null;
    },

    setMonthPref(month) {
      if (this.mode === 'supabase' && this.user) {
        saveMonthPref(this.user.id, month);
      }
    },

    clear() {
      this.mode = null;
      this.user = null;
    }
  };

  PW.Store = Store;
  PW.demoStorage = { loadDemoState, saveDemoState, resetDemoState, clearDemoState };
})(window);
