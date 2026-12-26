(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  let client = null;
  let lastConfigKey = '';

  function getConfig() {
    const cfg = global.PENNYWISE_CONFIG || {};
    const url = String(cfg.SUPABASE_URL || '').trim();
    const anonKey = String(cfg.SUPABASE_ANON_KEY || '').trim();
    return { url, anonKey };
  }

  function isConfigured() {
    const { url, anonKey } = getConfig();
    return Boolean(
      url &&
      anonKey &&
      /^https?:\/\/.+/.test(url) &&
      !url.includes('your-project-ref') &&
      !anonKey.includes('your-public-anon-key') &&
      !anonKey.startsWith('sb_secret_')
    );
  }

  function createSafeStorage() {
    const mem = Object.create(null);
    try {
      const probe = '__pw_storage_test__';
      global.localStorage.setItem(probe, '1');
      global.localStorage.removeItem(probe);
      return global.localStorage;
    } catch (_) {
      return {
        getItem(k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
        setItem(k, v) { mem[k] = String(v); },
        removeItem(k) { delete mem[k]; }
      };
    }
  }

  function isSdkLoaded() {
    return Boolean(global.supabase && typeof global.supabase.createClient === 'function');
  }

  function getClient() {
    // Allow tests to inject a mock Supabase client via window.__PW_TEST_SUPABASE__
    if (global.__PW_TEST_SUPABASE__) return global.__PW_TEST_SUPABASE__;
    if (!isConfigured() || !isSdkLoaded()) return null;

    const { url, anonKey } = getConfig();
    const key = url + '|' + anonKey;
    if (client && lastConfigKey === key) return client;

    client = global.supabase.createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: createSafeStorage()
      }
    });
    lastConfigKey = key;
    return client;
  }

  function requireClient() {
    if (!global.__PW_TEST_SUPABASE__ && isConfigured() && !isSdkLoaded()) {
      const err = new Error('Supabase JS SDK failed to load. Check your internet connection and reload.');
      err.code = 'SUPABASE_SDK_MISSING';
      throw err;
    }
    const c = getClient();
    if (!c) {
      const err = new Error(
        'Supabase is not configured yet. Add your public SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js (or set environment variables and run npm run build).'
      );
      err.code = 'SUPABASE_NOT_CONFIGURED';
      throw err;
    }
    return c;
  }

  function isNetworkError(err) {
    if (!err) return false;
    const msg = String(err.message || err).toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('err_internet_disconnected') ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
    );
  }

  function normalizeError(err, fallback) {
    if (!err) return fallback || 'An unexpected error occurred.';
    if (err.code === 'SUPABASE_NOT_CONFIGURED') return err.message;
    if (isNetworkError(err)) {
      return 'Unable to reach the database. Check your internet connection and try again.';
    }
    const raw = String(err.message || err.error_description || err.details || fallback || 'Request failed.');
    const lower = raw.toLowerCase();

    if (lower.includes('invalid login credentials')) return 'Incorrect email or password.';
    if (lower.includes('email not confirmed')) return 'Please verify your email address before logging in. Check your inbox for the confirmation link.';
    if (lower.includes('user already registered')) return 'An account with this email already exists.';
    if (lower.includes('password should be at least')) return 'Password must be at least 6 characters.';
    if (lower.includes('jwt expired') || lower.includes('refresh_token_not_found') || lower.includes('invalid jwt')) {
      return 'Your session has expired. Please log in again.';
    }
    if (lower.includes('row-level security') || lower.includes('permission denied')) {
      return 'Access denied: you do not have permission to perform this action.';
    }
    if (lower.includes('duplicate key') || err.code === '23505') {
      if (lower.includes('budgets_user_id_month') || lower.includes('month')) return 'A budget for this month already exists.';
      if (lower.includes('envelopes')) return 'An envelope with this category name already exists for this month.';
      if (lower.includes('rollover')) return 'Next month rollover has already been confirmed.';
      return 'This record already exists.';
    }
    if (lower.includes('allocation exceeds allowance')) {
      return raw.replace(/(\d+)\s*paise/gi, (_, p) => '₹' + (Number(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    }
    if (lower.includes('only ') && lower.includes('paise available')) {
      return raw.replace(/(\d+)\s*paise/gi, (_, p) => '₹' + (Number(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    }
    if (lower.includes('paise')) {
      return raw.replace(/(\d+)\s*paise/gi, (_, p) => '₹' + (Number(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    }
    return raw;
  }

  function resetClientForTests() {
    client = null;
    lastConfigKey = '';
  }

  PW.supabaseClient = {
    getConfig,
    isConfigured,
    isSdkLoaded,
    getClient,
    requireClient,
    isNetworkError,
    normalizeError,
    resetClientForTests
  };
})(window);
