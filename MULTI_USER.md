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
6. On the same connection, run `migrate-per-user-names.sql`, `migrate-health-owner.sql`
   and `migrate-per-user-jobs.sql`. For the mobile
   server, also run `MobileApp/server/sql/migrate-bill-splits.sql`.
7. Run `migrate-owner-required.sql` last. From here the database refuses rows without an
   owner and links to another account's rows, so older builds can no longer add anything.
   If it stops, it lists the rows in the way and has added no rule: set their `user_id`
   (or delete them) and run it again. It needs PostgreSQL 15 or newer.
8. Deploy the `multi-user` branches and the mobile server. Not earlier: their code
   reads `user_id`, so pages fail without the column.

The migration is transactional,
rerunnable, and preserves rows with an existing owner assignment.

Legacy finance/car/tax claims belong to the explicitly selected original owner.
Health rows are matched by Telegram ID; tax documents are matched by email.
A bill split takes its expense's owner, and each share its split's owner.
Unmatched health/documents remain unassigned for manual review, never silently
assigned to another person. Optional tax, asset and bill
split tables are skipped with a notice if absent. If they are
created later, the Dashboard's and mobile server's own scripts add the column; then run
`migrate-owner-required.sql` again, or those tables stay without the rules.

Until step 7 this is a transition schema: old writes still leave `user_id` null. Run
steps 5 to 7 in one go, with the apps stopped. If it then stops on a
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

The database enforces the same (`migrate-owner-required.sql`): `user_id` is required on every
table, and each link is a foreign key on the pair (id, `user_id`). A new owned table needs a
`NOT NULL` owner and such links; add it to that file's lists. Accounts and categories are
linked by name, not id: the database cannot check those, but each name is only ever looked up
in the user's own list.

Health rows used to be found by `telegram_user_id`. The bot and the Dashboard now use
`user_id` only and leave `telegram_user_id` empty on new rows, so unlinking or
changing Telegram does not touch the data, and an account without Telegram can have
health data. Anything that still reads by Telegram ID misses the new rows.

Not yet:
- The mobile server has one access token, which opens the account linked to
  `TELEGRAM_USER_ID`. More people need their own sign-in there.
- 3DOffice reads the shared database directly and is not scoped either.

## Daily jobs, reports and calendars

The Dashboard runs the daily jobs for every account that `hasDataAccess` lets in, so only
the owner's until that gate opens. Each account has its own job times, its own rows in
`scheduled_job_runs` (the lock against running twice) and its own Telegram chat. Scheduler
failures go to `TELEGRAM_USER_ID`. `migrate-per-user-jobs.sql` hands the existing history to
the owner; older Dashboards cannot run the jobs afterwards.

`GOOGLE_CALENDAR_ID` is the owner's calendar. Others connect theirs with the bot's
`/calendar`, which asks for proof (a code in the calendar's description), because the bot
reaches every calendar through one service account.

The bot answers in private chats only.

## Before opening the gate

- 3DOffice runs SQL written by the AI on the whole database. Give it its own read-only role
  limited to one account by row-level security, or keep it off any database others use.
- The mobile server needs a token or sign-in per person.
- New accounts: decide on the starter accounts and preset budgets, and add a place to enter
  salary after tax (nothing writes it today). Meal targets start from the server's `DEFAULT_*`.
- One slow AI call holds up everyone: Telegraf polling waits for the current batch.
- AI use, uploads and API requests have no limit per person.
- The `meal-photos` bucket is public: anyone with a link can open a photo.
- Failed database queries are logged with their values, so logs hold personal data.
- The bot's `/link` reply still says it is not open to new accounts.

## Remaining before enabling other users

1. Pass the immutable `users.id` through Dashboard requests, bot tools and jobs.
   Telegram linking is an identity connection; unlinking must not transfer data.
2. Scope every read/update/delete and supply `user_id` on every insert, including
   finance caches, account balance queries, receipts, exports and background jobs.
   Check ownership of referenced IDs (trip, account, holding, claim, etc.).
3. Done in `migrate-owner-required.sql`: composite foreign keys prevent cross-user
   relationships, and `user_id` is NOT NULL.
4. Backfill under a write freeze, resolve unassigned rows, and
   test two users with identical account/category names and concurrent requests.
5. Only then enable new users in Dashboard and the bot, with per-user finance
   models/caches and per-user scheduled billing and notification destinations.

Local migration regression test (requires the existing local Postgres on 5433):
`node scripts/test-data-ownership.mjs` and `node scripts/test-owner-required.mjs`. They use an
isolated schema and synthetic data; they do not connect to the production database.
