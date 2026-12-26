(function (global) {
  'use strict';
  const PW = (global.PW = global.PW || {});

  function getRedirectUrl() {
    if (global.location && /^https?:/.test(global.location.origin)) {
      return global.location.origin + global.location.pathname;
    }
    return undefined;
  }

  async function signUp({ name, email, password }) {
    const sb = PW.supabaseClient.requireClient();
    const redirectTo = getRedirectUrl();
    const options = {
      data: { full_name: String(name || '').trim() }
    };
    if (redirectTo) options.emailRedirectTo = redirectTo;

    const { data, error } = await sb.auth.signUp({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || ''),
      options
    });
    if (error) throw error;
    return {
      user: data.user || null,
      session: data.session || null,
      needsEmailConfirmation: Boolean(data.user && !data.session)
    };
  }

  async function signIn({ email, password }) {
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || '')
    });
    if (error) throw error;
    return { user: data.user, session: data.session };
  }

  async function signOut() {
    const sb = PW.supabaseClient.getClient();
    if (!sb) return;
    const { error } = await sb.auth.signOut();
    if (error) throw error;
  }

  async function getSession() {
    const sb = PW.supabaseClient.getClient();
    if (!sb) return null;
    const { data, error } = await sb.auth.getSession();
    if (error) throw error;
    return data.session || null;
  }

  async function sendPasswordReset(email) {
    const sb = PW.supabaseClient.requireClient();
    const redirectTo = getRedirectUrl();
    const options = redirectTo ? { redirectTo } : undefined;
    const { error } = await sb.auth.resetPasswordForEmail(
      String(email || '').trim().toLowerCase(),
      options
    );
    if (error) throw error;
  }

  async function updatePassword(newPassword) {
    const sb = PW.supabaseClient.requireClient();
    const { data, error } = await sb.auth.updateUser({
      password: String(newPassword || '')
    });
    if (error) throw error;
    return data.user;
  }

  function onAuthStateChange(handler) {
    const sb = PW.supabaseClient.getClient();
    if (!sb) return { unsubscribe() {} };
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      handler(event, session || null);
    });
    return data.subscription;
  }

  function getDisplayName(user) {
    if (!user) return 'Student';
    const meta = user.user_metadata || {};
    const raw = meta.full_name || meta.name || (user.email ? user.email.split('@')[0] : 'Student');
    return String(raw).trim() || 'Student';
  }

  PW.authService = {
    signUp,
    signIn,
    signOut,
    getSession,
    sendPasswordReset,
    updatePassword,
    onAuthStateChange,
    getDisplayName
  };
})(window);
