# Supabase Connection Check — "Renter profile not found"

The backend must use the **same Supabase project** as the app. If they differ, `auth.admin.getUserById` fails and you get "Renter profile not found."

## 1. Verify backend env vars (Vercel)

In Vercel → Project → Settings → Environment Variables, ensure:

| Variable | Required | Must match |
|----------|----------|------------|
| `SUPABASE_URL` | Yes | Same as `EXPO_PUBLIC_SUPABASE_URL` in app `.env` |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | From Supabase Dashboard → Settings → API → `service_role` (secret) |

**Important:** Do not use the anon key. The backend needs the service role key to read `auth.users`.

## 2. Quick test

1. **App URL:** In `.env`, `EXPO_PUBLIC_SUPABASE_URL` = `https://xxxx.supabase.co`
2. **Backend URL:** In Vercel, `SUPABASE_URL` must be exactly the same `https://xxxx.supabase.co`
3. **Service role:** In Vercel, `SUPABASE_SERVICE_ROLE_KEY` = the long `eyJ...` key from Supabase Dashboard → API → service_role

## 3. Get service role key

1. Supabase Dashboard → your project
2. Settings → API
3. Under "Project API keys", copy **service_role** (not anon)
4. Add to Vercel as `SUPABASE_SERVICE_ROLE_KEY`
5. Redeploy backend

## 4. Frontend change

The checkout flow now upserts the renter into `user_profiles` before payment. If the backend still returns 404, the backend’s Supabase config is almost certainly wrong (different project or missing service role key).
