# Database: apply, seed, test and reset

The schema is described in [schema-freeze.md](schema-freeze.md). All SQL lives in `supabase/` and is reviewed in PRs.

## Which database

* **Test project** (isolated, synthetic data only): Rand's Supabase project `hbolsyvtgvhknyfilcmb`, used for PC-S2-01 development and the SQL tests. Never real customer data.
* **Demo project**: owned and deployed by Reem (PC-S3-08). Migrations reach it only after review. Never run the seed or the reset script there.
* Local Supabase (Docker) works the same way (`supabase db reset` runs the migrations and `seed.sql`), but needs Docker and a large download.

Keys and passwords never go into the repo. The app reads `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from `.env.local` (see `.env.example`). The service-role key is server-only and only when explicitly needed.

## Apply to a fresh test project (SQL editor)

In the Supabase dashboard, open **SQL Editor**, paste each file in full and press **Run**, in this order:

1. `supabase/migrations/20261204101518_core_schema.sql`
2. `supabase/migrations/20261204101542_rls_and_storage.sql`
3. `supabase/migrations/20261204101603_functions.sql`
4. `supabase/seed.sql`: first replace `CHANGE-ME` with a demo password of 12+ characters **in the editor only**. All demo accounts use it.
5. `supabase/tests/rls_and_constraints.sql`: must end with `ALL CHECKS PASSED (every change was rolled back)`. A failure stops with a message starting `FAILED`.

With the Supabase CLI instead: `supabase link --project-ref <ref>` then `supabase db push` applies the migrations in order.

## Demo accounts (from the seed)

| Email | Role |
| --- | --- |
| maya.coordinator@example.com | coordinator |
| omar.technician@example.com | technician |
| hadi.technician@example.com | technician |
| rami.former@example.com | technician (inactive, cannot be assigned) |

To give a real teammate a role: create the user in **Authentication → Users**, then in the SQL editor run
`select private.assign_role('their@email', 'coordinator', 'Their Name');` (only the database owner can run it).

## Reset the test data

`supabase/reset_test_data.sql` empties all business tables (keeps the schema, Auth users, profiles and checklist templates). It refuses to run until its confirmation line is edited, and must never be run on the demo project. Then run `seed.sql` again.

## Rolling back a migration

Before the PR is merged: on the test project, run a reset and drop what the migration created, or create a new test project. After merge, never edit an applied migration: add a new migration (and a CR if it changes the frozen schema).
