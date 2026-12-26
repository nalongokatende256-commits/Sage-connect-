# Switching Sage Connect to Supabase (Global + East Africa Ready)

Sage Connect includes a complete, production-ready Supabase PostgreSQL + Realtime + Row Level Security (RLS) backend layer.

## Best Supabase Regions for Uganda, Africa & Global Users
- **`eu-west-2` (London)** — Strongest low-latency balance across Uganda/East Africa, Europe, and North America.
- **`af-south-1` (Cape Town)** — Lowest latency for Southern & East Africa.
- **`eu-central-1` (Frankfurt)** — Fast European hub connected to major East African submarine fiber routes (EASSy/SEACOM).

## 3-Step Activation
1. **Create a free Supabase project** at https://supabase.com and pick one of the regions above.
2. **Apply the database schema**: Open **SQL Editor → New Query**, paste the full contents of `supabase/schema.sql`, and click **Run**. This creates all relational tables, performance indexes, strict per-company Row Level Security (RLS), and Realtime subscriptions.
3. **Add your 4 Supabase Secrets** in AI Studio **Secrets** (never paste keys into app UI):
   - `SUPABASE_URL` — Project URL (`https://<project-ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` — Server-only secret key (Settings → API)
   - `VITE_SUPABASE_URL` — Same Project URL
   - `VITE_SUPABASE_ANON_KEY` — Public anon key (Settings → API)

Once those secrets are set and the server restarts, Sage Connect's Supabase client (`src/supabaseClient.ts`), server API (`server.ts` `/api/supabase/*`), and adapter (`src/services/supabaseAdapter.ts`) connect directly to your Supabase project.
