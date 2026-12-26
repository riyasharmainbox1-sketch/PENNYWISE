#!/usr/bin/env node
/**
 * Generates js/config.js from environment variables (or a local .env file)
 * for static deployment on Vercel, Netlify, or local testing.
 *
 * Reads:
 *   VITE_SUPABASE_URL  or SUPABASE_URL
 *   VITE_SUPABASE_ANON_KEY or SUPABASE_ANON_KEY
 *
 * Never pass a Supabase service_role key to this script.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const OUT_PATH = path.join(ROOT, 'js', 'config.js');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const fileEnv = loadDotEnv(ENV_PATH);
const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || fileEnv.VITE_SUPABASE_URL || fileEnv.SUPABASE_URL || '').trim();
const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || fileEnv.VITE_SUPABASE_ANON_KEY || fileEnv.SUPABASE_ANON_KEY || '').trim();

if (!url || !anonKey) {
  console.log('PennyWise build: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set; keeping existing js/config.js placeholders.');
  process.exit(0);
}

// Guard against accidentally exposing a secret / service_role key
if (anonKey.startsWith('sb_secret_')) {
  console.error('SECURITY ERROR: Refusing to write Supabase secret key into frontend js/config.js! Use the public publishable/anon key instead.');
  process.exit(1);
}
if (anonKey.split('.').length === 3) {
  try {
    const payload = JSON.parse(Buffer.from(anonKey.split('.')[1], 'base64url').toString('utf8'));
    if (payload && payload.role === 'service_role') {
      console.error('SECURITY ERROR: Refusing to write service_role key into frontend js/config.js! Use the public anon/publishable key instead.');
      process.exit(1);
    }
  } catch (_) {}
}

const content = `// Auto-generated at build time by scripts/generate-config.js (public client config only)
window.PENNYWISE_CONFIG = {
  SUPABASE_URL: ${JSON.stringify(url)},
  SUPABASE_ANON_KEY: ${JSON.stringify(anonKey)}
};
`;

fs.writeFileSync(OUT_PATH, content, 'utf8');
console.log('PennyWise build: generated js/config.js for', url);
