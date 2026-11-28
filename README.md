# Supabase-backed M-PESA receipt simulator (demo)

This project uses the supplied HTML pages as its UI base and adds a Supabase-backed recipient directory and admin login. Deployment domain: https://rrrrrkkdk.vercel.app/. Admin URL: https://rrrrrkkdk.vercel.app/mpesa.admin. It is a **visual/demo simulator only**: it does not initiate, send, or verify a real M-PESA payment. The receipt is not proof of payment.

## Files
- `index.html` — phone lookup and amount entry.
- `receipt.html` — receipt and simulated notification.
- `admin.html` — password-login admin page to add, edit, and delete directory entries.
- `supabase.sql` — database tables, RLS policies, and name-only lookup RPC.
- `supabase-config.js` — paste your Supabase Project URL and anon/public key here.
- `vercel.json` — static Vercel configuration.
- `.gitignore` — ignores local and deployment files.
- `.env.example` — reference only; this static app reads the settings from `supabase-config.js`.

## Supabase setup
1. Create a Supabase project.
2. Open **SQL Editor** and run the complete contents of `supabase.sql`.
3. In **Authentication → Users**, create an admin user with email and password. Copy its user UUID.
4. In SQL Editor, run the insert statement shown at the bottom of `supabase.sql`, replacing `PASTE-AUTH-USER-UUID-HERE` with that UUID. This grants that login admin access.
5. Open **Project Settings → API** (or **Data API / API Keys**, depending on the dashboard layout). Copy the Project URL and the **anon / publishable public key**. Put them in `supabase-config.js`:
   - `SUPABASE_URL`: your project's URL, like `https://abcxyz.supabase.co`
   - `SUPABASE_ANON_KEY`: the anon/public/publishable key from your project
6. Do **not** use the `service_role` or secret key in any browser file. Do not send it to GitHub or Vercel static frontend.
7. Deploy the folder to Vercel as a static site. Keep the HTML files, `supabase-config.js`, and `vercel.json` in the project root.
8. Open https://rrrrrkkdk.vercel.app/mpesa.admin (or /admin.html), sign in with the admin email/password, and add recipients. Configure or reset the password in Supabase Authentication → Users; do not hard-code a password in frontend files. Customers use the root page to enter the full phone number and amount.

## Phone and receipt behavior
- Only exact 10-digit numbers beginning `07` or `01` are accepted.
- The lookup RPC returns the matching name only, not the full directory.
- The entered phone, matched name, and amount are carried to the receipt.
- The receipt shows the amount as positive; the simulated notification shows it as negative.

## Git / GitHub
From the project folder:
```bash
git init
git add .
git commit -m "Add Supabase receipt demo"
git branch -M main
git remote add origin YOUR_GITHUB_REPOSITORY_URL
git push -u origin main
```
Replace `YOUR_GITHUB_REPOSITORY_URL` with your own repository URL. If the repository already exists and has commits, fetch/pull before pushing.

## Security and privacy
The browser anon/public key is intended to be public; database access is restricted by the included Row Level Security policies. Only explicitly authorized Supabase Auth users can manage recipients. Public lookup is limited to a single exact phone match, but phone numbers and names are personal information. Use only data you have permission to use and consider whether publishing this directory lookup is appropriate.
