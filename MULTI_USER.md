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
6. Run `migrate-per-user-names.sql`, then `migrate-health-owner.sql`. For the mobile
   server, also run `MobileApp/server/sql/migrate-bill-splits.sql`.
7. Deploy the `multi-user` branches and the mobile server. Not earlier: their code
   reads `user_id`, so pages fail without the column.

The migration is transactional,
rerunnable, and preserves rows with an existing owner assignment.

Legacy finance/car/tax claims belong to the explicitly selected original owner.
Health rows are matched by Telegram ID; tax documents are matched by email.
A bill split takes its expense's owner, and each share its split's owner.
Unmatched health/documents remain unassigned for manual review, never silently
assigned to another person. Optional tax, asset and bill
split tables are skipped with a notice if absent. If they are
created later, the Dashboard's and mobile server's own scripts add the column.

Not covered on purpose: `telegram_receipts` is already keyed by Telegram ID, and
`scheduled_job_runs` / `scheduler_settings` are global until jobs run per user.

This is a transition schema: old writes still leave `user_id` null. Re-run the
backfill under a write freeze before the final cutover. If it then stops on a
`..._owner_date` or `user_settings_user` constraint, an older app added a second row
for the same person and day (or second settings): nothing was changed, so keep one of
the two rows and run it again. Do not run this backfill
after enabling multiple writers. Do not add a default that assigns new rows to
the original owner.

## Whose data a query touches

Requests, bot messages and jobs run inside `runAsUser(users.id, ...)` (`db/owner.ts`).
Queries on owned tables use `ownedBy(table)`, inserts set `userId: currentUserId()`,
and both throw when there is no current user. Account and category caches, and the
bot's AI models, are kept per user. `npm run check:ownership` fails on a query that
forgets its owner; extend its `OWNED` list table by table.

Done: every table with a `user_id`, in the bot, the Dashboard and the mobile server
(`MobileApp/server`, its own copy of the shared code), including the
salary in `user_settings`. Linked records must be the user's own: an expense's trip,
an income's or holding buy's expense, a bill's holding, a service item's visit and a
receipt's tax claim.

Health rows used to be found by `telegram_user_id`. The bot and the Dashboard now use
`user_id` only and leave `telegram_user_id` empty on new rows, so unlinking or
changing Telegram does not touch the data, and an account without Telegram can have
health data. Anything that still reads by Telegram ID misses the new rows.

Not yet:
- The mobile server has one access token, which opens the account linked to
  `TELEGRAM_USER_ID`. More people need their own sign-in there.
- 3DOffice reads the shared database directly and is not scoped either.
- The daily jobs work on the owner's data only.
- The bot's Google Calendar (`GOOGLE_CALENDAR_ID`) is one calendar for everyone.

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
