// Copy to js/config.js for local static testing without a build step,
// or set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env and run `npm run build`.
// NEVER put a service_role key here — only the public Project URL and anon/publishable key.
window.PENNYWISE_CONFIG = {
  SUPABASE_URL: 'https://your-project-ref.supabase.co',
  SUPABASE_ANON_KEY: 'your-public-anon-key'
};
