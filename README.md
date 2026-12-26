# PennyWise — Student Budget Manager

Your Allowance. Your Control. Your Future.

PennyWise is a student budget manager built with vanilla HTML, CSS, JavaScript, and a **Supabase** backend (Supabase Auth + PostgreSQL + Row Level Security + atomic PL/pgSQL triggers and RPCs).

All monetary values are stored and calculated strictly in **integer paise** (`₹1 = 100 paise`) end-to-end.

---

## Project Structure

```text
pw/
├── index.html                        # App shell, styles, UI views & business rules
├── js/
│   ├── config.js                     # Runtime public Supabase config (populated at build or locally)
│   ├── config.example.js             # Template for js/config.js
│   ├── supabaseClient.js             # Pinned Supabase JS v2 client & error normalizer
│   ├── authService.js                # Sign up, login, logout, session restore, password reset
│   ├── budgetService.js              # Budgets CRUD (allowance, emergency/protected fund)
│   ├── envelopeService.js            # Envelopes CRUD (essential & flexible categories)
│   ├── expenseService.js             # Expenses CRUD (integer paise, date & envelope checks)
│   ├── rolloverService.js            # Rollover preview & atomic confirm_next_month_plan RPC
│   ├── migrationService.js           # Safe, opt-in legacy localStorage -> Supabase importer
│   └── store.js                      # Unified Store adapter (Supabase mode + isolated Demo mode)
├── scripts/
│   └── generate-config.js            # Build script generating js/config.js from env vars / .env
├── supabase/
│   ├── schema.sql                    # Complete fresh-install schema, RLS, triggers & RPCs
│   └── migrations/
│       ├── 001_initial_schema.sql    # Baseline tables
│       └── 002_hardening_rls_and_rpcs.sql # Hardened RLS, locks, triggers & atomic RPCs
├── tests/
│   ├── mock_supabase.js              # Deterministic in-memory Supabase + RLS + trigger simulator
│   ├── pennywise_tests.js            # Regression, UI, auth, RLS, trigger & migration test suite
│   └── supabase_integration_tests.js # Live Supabase integration & RLS test suite
├── .env.example                      # Public env var template
├── .gitignore
├── package.json
├── vercel.json
└── netlify.toml
```

---

## 1. Supabase Project Setup

1. Create a project at [https://supabase.com](https://supabase.com).
2. **Database initialization & RLS**:
   - Open **SQL Editor** in your Supabase dashboard.
   - Paste and run the full contents of [`supabase/schema.sql`](supabase/schema.sql) (or run `001_initial_schema.sql` followed by `002_hardening_rls_and_rpcs.sql` if upgrading an older database).
   - Verify under **Database → Tables** that RLS is **Enabled** on `budgets`, `envelopes`, `expenses`, and `rollover_previews`.
3. **Authentication setup**:
   - Go to **Authentication → Providers → Email** and ensure **Email** is enabled.
   - Decide whether to require email confirmation (**Confirm email** toggle). PennyWise handles both modes automatically.
   - Go to **Authentication → URL Configuration**:
     - Set **Site URL** to your production domain (e.g., `https://pennywise.vercel.app`) or `http://localhost:3000` for local dev.
     - Add **Redirect URLs**:
       - `http://localhost:3000/**`
       - `http://127.0.0.1:3000/**`
       - `https://your-production-domain.vercel.app/**` (or `.netlify.app/**`)
       This ensures email verification links and password reset links redirect back cleanly.
4. **Collect public API credentials**:
   - Go to **Project Settings → API**.
   - Copy **Project URL** (`VITE_SUPABASE_URL`) and **anon / public key** (`VITE_SUPABASE_ANON_KEY`).
   - **Never** copy or expose the `service_role` key in frontend code or `.env` used for client builds.

---

## 2. Configuration (Static HTML + Optional Build Script)

Because PennyWise has no frontend bundler (no Vite/Webpack), `VITE_*` variables are not injected automatically into HTML. Instead, [`scripts/generate-config.js`](scripts/generate-config.js) reads `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (or `SUPABASE_URL` / `SUPABASE_ANON_KEY`) from environment variables or `.env` and writes `js/config.js` at build time (refusing to run if a `service_role` key is detected).

**Option A — Using `.env` + `npm run build` (recommended):**
```bash
cp .env.example .env
# Edit .env with your Project URL and anon key
npm run build
```

**Option B — Direct static edit (no Node build step):**
Copy `js/config.example.js` to `js/config.js` and fill in your public `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

---

## 3. Running Locally

```bash
npm install
npm run build      # if using .env
npm start          # serves the static app via npx serve .
```

Open the printed URL (for example `http://localhost:3000`) in your browser.

---

## 4. Testing

1. **Automated regression, auth, RLS-simulation, financial rules & migration suite:**
   ```bash
   npm install
   npm test
   ```
2. **Live Supabase integration & security suite (against a dedicated test Supabase project):**
   ```bash
   SUPABASE_URL=https://your-test-project.supabase.co \
   SUPABASE_ANON_KEY=your-test-anon-key \
   npm run test:integration
   ```
   > Never run integration tests against production financial data.

---

## 5. GitHub Setup

```bash
git init
git add .
git commit -m "Integrate Supabase Auth, PostgreSQL RLS, and production config"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

Verify `.env` and `node_modules/` are NOT tracked (`git status` should never show `.env`).

---

## 6. Deploying to Vercel

1. Push your repository to GitHub.
2. Import the repository in [https://vercel.com/new](https://vercel.com/new).
3. `vercel.json` automatically configures `Build Command: npm run build` and `Output Directory: .`.
4. Under **Settings → Environment Variables**, add:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase public `anon` key
5. Click **Deploy**.
6. Add your deployed Vercel URL (`https://<project>.vercel.app/**`) to Supabase **Authentication → URL Configuration → Redirect URLs** and update **Site URL**.

---

## 7. Deploying to Netlify

1. Push your repository to GitHub.
2. Import the repository in [https://app.netlify.com](https://app.netlify.com) (**Add new site → Import an existing project**).
3. `netlify.toml` automatically configures `command = "npm run build"` and `publish = "."`.
4. Under **Site configuration → Environment variables**, add:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase public `anon` key
5. Click **Deploy site**.
6. Add your Netlify URL (`https://<site>.netlify.app/**`) to Supabase **Authentication → URL Configuration → Redirect URLs** and update **Site URL**.

---

## 8. Post-Deployment Verification Checklist

1. Open the production URL and confirm the login/sign-up screen renders with zero browser console errors.
2. Register a new account (verify email if enabled) and confirm you land on an empty dashboard (no demo data mixed in).
3. Create a monthly budget, add an emergency fund, create essential and non-essential envelopes, and log expenses.
4. Refresh the page and confirm session and balances persist.
5. Log out, sign up a second user, and confirm the second user has an isolated empty account and cannot view or modify the first user's data.
6. Test **Forgot password** and verify the reset email redirects back to the **Set a new password** screen.
7. Test mobile layout (`<= 900px` and `<= 520px`) for responsive bottom navigation and cards.

---

## Key Features Preserved

- **Shield-first Safe to Spend**: `(remaining allowance − essential reserve − emergency fund) / days left`
- **Budget Health**: `Healthy` / `Needs Attention` / `Overspending`
- **Smart Spending Insights**: Transparent rule-based JavaScript observations (no AI API)
- **Transactions**: Search, category filter, date range filter, sorting, edit, delete with confirmation
- **Monthly History & Rollover**: Month navigation, month-over-month comparison, rollover preview, atomic one-time confirmation
- **Demo Mode**: Isolated browser-only preview (`pennywise.demo.v1`), completely separated from authenticated Supabase accounts
