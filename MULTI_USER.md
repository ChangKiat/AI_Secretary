# Multi-user rollout

Current stage: Google sign-up and Telegram linking exist. Data access and normal
bot messages remain owner-only. Do not remove those gates yet.

## Ownership foundation

`scripts/migrate-data-ownership.sql` adds nullable `user_id` foreign keys and
indexes. The corresponding Drizzle fields are present in both repositories.

1. Back up, then stop the bot, the Dashboard and the mobile server.
2. Run `migrate-users.sql`.
3. Create the owner's row, using their Google email in lowercase:
   `INSERT INTO users (email, telegram_user_id) VALUES ('owner@example.com', 123456789);`
4. On the same connection as step 5, run
   `SELECT set_config('app.legacy_owner_email', 'owner@example.com', false);`
5. Run `migrate-data-ownership.sql`. If it stops on a lock timeout, nothing was
   changed; find what is still connected and run it again.
6. Run `migrate-per-user-names.sql`.
7. Deploy the `multi-user` branches. Not earlier: their code reads `user_id`, so
   pages fail without the column.

The migration is transactional,
rerunnable, and preserves rows with an existing owner assignment.

Legacy finance/car/tax claims belong to the explicitly selected original owner.
Health rows are matched by Telegram ID; tax documents are matched by email.
A bill split takes its expense's owner, and each share its split's owner.
Unmatched health/documents remain unassigned for manual review, never silently
assigned to another person. Optional tax, asset and bill
split tables are skipped with a notice if absent. Rerun the migration after
creating a bill split table later; the Dashboard's own scripts add the column.

Not covered on purpose: `telegram_receipts` is already keyed by Telegram ID, and
`scheduled_job_runs` / `scheduler_settings` are global until jobs run per user.

This is a transition schema: old writes still leave `user_id` null. Re-run the
backfill under a write freeze before the final cutover. Do not run this backfill
after enabling multiple writers. Do not add a default that assigns new rows to
the original owner.

## Whose data a query touches

Requests, bot messages and jobs run inside `runAsUser(users.id, ...)` (`db/owner.ts`).
Queries on owned tables use `ownedBy(table)`, inserts set `userId: currentUserId()`,
and both throw when there is no current user. Account and category caches, and the
bot's AI models, are kept per user. `npm run check:ownership` fails on a query that
forgets its owner; extend its `OWNED` list table by table.

Done: `expenses`, `payment_accounts`, `budgets`, `incomes`, `trips`,
`fixed_expenses`, `loan_payments`, `interest_schedules`, `investment_instruments`,
`investment_events`, `investment_lots` (bot and Dashboard). Linked records must be
the user's own: an expense's trip, an income's or holding buy's expense, and a
bill's holding.

Not yet: car, tax, assets,
health, and ownership checks on IDs that point at them. The mobile server is not
scoped at all: rows it adds have no owner, so scoped apps do not show them. Update
it before using it with this version. The daily jobs work on the owner's data only.

`user_settings` counts as health but also holds the salary, which the Dashboard's
`/api/expenses/overview` and the expenses sync status read by `TELEGRAM_USER_ID`:
scope those two as well, or another user would see the owner's salary.

Known issue for a new user: two first requests at the same moment can both try to
create their `user_settings` row, and one fails once. Fix it with the health tables.

## Remaining before enabling other users

1. Pass the immutable `users.id` through Dashboard requests, bot tools and jobs.
   Telegram linking is an identity connection; unlinking must not transfer data.
2. Scope every read/update/delete and supply `user_id` on every insert, including
   finance caches, account balance queries, receipts, exports and background jobs.
   Check ownership of referenced IDs (trip, account, holding, claim, etc.).
3. Add composite foreign keys to prevent cross-user relationships.
4. Backfill under a write freeze, resolve unassigned rows, enforce NOT NULL, and
   test two users with identical account/category names and concurrent requests.
5. Only then enable new users in Dashboard and the bot, with per-user finance
   models/caches and per-user scheduled billing and notification destinations.

Local migration regression test (requires the existing local Postgres on 5433):
`node scripts/test-data-ownership.mjs`. It uses an isolated schema and synthetic
data; it does not connect to the production database.
