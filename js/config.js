// PennyWise runtime configuration (public client settings only).
// NEVER put a Supabase service_role / sb_secret_ key in this file.
// During Vercel/Netlify deployment, `npm run build` populates these from
// VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (or SUPABASE_URL / SUPABASE_ANON_KEY).
window.PENNYWISE_CONFIG = {
  SUPABASE_URL: 'https://oncprplckzgjbwonqofb.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_AfC_hzAPZofReb8wzi681g_VxZOif8e'
};
