# AI Secretary Telegram Bot

A proactive personal assistant built with Node.js and TypeScript. Uses Claude or Google Gemini function calling to manage finances, Google Calendar, gym workouts, and nutrition tracking—all stored in Supabase PostgreSQL.

## Features

- **Conversational UI** via Telegram (text, voice, photos, PDFs)
- **Two AI providers**: `AI_PROVIDER=claude` runs Claude Haiku 5.5; `AI_PROVIDER=gemini` (the default) runs `gemini-3.5-flash-lite`, with `gemini-3.5-flash` for heavy PDF extraction. See [Switching between Claude and Gemini](#switching-between-claude-and-gemini)
- **Finances**: Log expenses, recurring bills, spending summaries (Supabase)
- **Trips**: Expenses dated inside a trip (created in the Dashboard) land on its trip board. Trip-currency amounts (`32k`, `1.2m`) are converted to MYR at the trip's latest exchange rate: cash is logged as spending from exchanged trip cash, a card or e-wallet as a card charge. RM items the model marks as trip spending are grouped into the trip. A dated list (`26/09/2026` lines followed by items) is logged in one go, with a per-day breakdown and possible-duplicate warnings.
- **Calendar**: Create events and check schedule (Google Calendar)
- **Gym**: Log workouts, view history, get suggestions
- **Nutrition**: Log meals from photos with protein estimates, daily summaries, meal suggestions
- **Weight and steps buttons**: Send `/start` once to show ⚖️ Weight and 👣 Steps under the message box. Tap one, then send the number (`85.5`, `9800`, `9.8k`, add `yesterday` for yesterday's); it's saved straight to the database without Gemini (`src/quickLog.ts`)
- **Suggest workout button**: 💪 Suggest workout, also under the message box, asks the AI for your next session, based on your last 14 days of workouts and the weights you last used in the past 90 days. You can also type a request, such as `suggest a leg day` or `plan my training week`
- **Automated billing and check-in**: Fixed expenses and interest accrual at 9:00 AM, and a 9:30 PM check-in on the day's meals, spending, workout and steps (Asia/Kuala_Lumpur). These run on the Dashboard server (`Dashboard/server/dailyJobs.ts`) and report here through this bot; the bot itself no longer schedules anything.

## Prerequisites

- Node.js v18+
- Telegram Bot Token ([@BotFather](https://t.me/botfather))
- Anthropic API key (for `AI_PROVIDER=claude`) and/or Google Gemini API key (for `AI_PROVIDER=gemini`, and for voice notes either way)
- Supabase project (Postgres + optional Storage bucket)
- Google Cloud service account with **Calendar API** enabled

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Environment variables

Copy `env.example` to `.env` and fill in your values.

For `DATABASE_URL`, open Supabase → **Project Settings → Database** and copy the **Session pooler** or **Transaction pooler** connection string (IPv4-friendly). Avoid the direct `db.<project-ref>.supabase.co:5432` URI on home networks without working IPv6.

### 3. Create database tables

The bot and the Dashboard share one database, and all of its SQL lives in `scripts/` in this repo. Run it in the Supabase SQL Editor.

- **New database:** run [`scripts/init-db.sql`](scripts/init-db.sql). It creates the shared tables, columns and indexes, and is safe to run twice. For the Dashboard, then run these from `Dashboard/scripts`, in this order: `migrate-assets.sql`, `migrate-tax-relief.sql`, `migrate-tax-relief-documents.sql`, `migrate-recurring-fx.sql`, `migrate-scheduler-settings.sql`; for the mobile server, `MobileApp/server/sql/migrate-bill-splits.sql`. **Last, always run [`scripts/migrate-owner-required.sql`](scripts/migrate-owner-required.sql)**, and again whenever you add one of these tables later: it makes the database refuse rows without an owner. Default accounts and categories are added for each user on first use. Then sign in to the Dashboard with an `AUTH_ALLOWED_EMAILS` account: that creates the owner's account, which the bot and the scripts need.
- **Upgrading an existing database:** run only the `scripts/migrate-*.sql` files you are missing, in the order below.
- **Never run `drizzle-kit push` against the shared database.** It drops columns, tables and indexes that the Dashboard relies on (the Agent and Dashboard share one DB).

#### Upgrading an existing database

Back up first (Supabase → Database → Backups, or `pg_dump`). Check which columns and tables already exist, then run only the missing scripts, top to bottom. Most use `IF NOT EXISTS` and are harmless to repeat; the notes in bold mark the ones that are not.

1. `migrate-nutrition-targets.sql`: calorie, carb and fat targets on `user_settings`.
2. `migrate-duration-min.sql`: fractional `workouts.duration_min`. **No guard:** run it only if `duration_min` is still `integer`.
3. `migrate-budgets-categories.sql`: **LEGACY / DESTRUCTIVE.** Drops and recreates `budgets`, resetting every budget. Only for a DB whose `budgets` table still has `month/amount` columns; the script does nothing otherwise. Must run before 17 and 24.
4. `migrate-salary-after-tax.sql`: `user_settings.salary_after_tax`.
5. `migrate-workout-burn.sql`: workout calories and fat burned, `user_settings.body_weight_kg`.
6. `migrate-incomes.sql`: `incomes` table.
7. `migrate-workout-sessions.sql`: workout session columns.
8. `migrate-payment-method.sql`: `expenses.payment_method`.
9. `migrate-fixed-expense-payment-method.sql`: `fixed_expenses.payment_method`.
10. `migrate-income-payment-accounts.sql`: payment accounts on `incomes`. Needs 6.
11. `migrate-payment-accounts.sql`: `payment_accounts` table. **Not repeatable:** it seeds 9 default accounts, so a re-run re-adds any default you renamed or deleted.
12. `migrate-account-balances.sql`: opening balance, credit limit, baseline date. Needs 11.
13. `migrate-fixed-expense-to-investment.sql`: `fixed_expenses.to_investment_account`.
14. `migrate-workout-progressive.sql`: per-set weights and superset groups.
15. `migrate-statement-day.sql`: credit card statement day. Needs 11.
16. `migrate-rebate.sql`: cashback config and rebate income columns. Needs 6 and 11.
17. `migrate-trips.sql`: `trips` table and FX columns on `expenses`. Needs the per-category `budgets` (3). **Not repeatable:** it re-adds the Travel budget if you deleted or renamed it.
18. `migrate-investment-portfolio.sql`: investment instruments, events and lots. Needs 6 and 11.
19. `migrate-interest-schedules.sql`: `interest_schedules` table.
20. `migrate-loan-installments.sql`: loan columns on `fixed_expenses`, `loan_payments` and its unique index.
21. `migrate-fixed-expense-instrument.sql`: `fixed_expenses.instrument_id` (read by the 9am fixed-bill cron). Needs 18.
22. `migrate-body-weight-logs.sql`: `body_weight_logs` (used by `log_body_weight`). Needs 5. **Not repeatable:** it inserts today's weigh-in from `user_settings.body_weight_kg` unless today already has one.
23. `migrate-car-service.sql`: `car_service_visits` and `car_service_items` (Dashboard Car tab).
24. `migrate-transfer-fee.sql`: `incomes.transfer_fee`. Needs 3. **Not repeatable:** it re-adds the Bank charges budget if no budget of that name exists (in any letter case).
25. `migrate-daily-activity.sql`: `user_settings.height_cm/age/sex` and `daily_activity_logs`.
26. `migrate-fx-rate-precision.sql`: widens `expenses.fx_rate` to `numeric(20,12)`. Needs 17. **Run it manually before deploying** any build whose `schema.ts` declares the wider `fx_rate`.
27. `migrate-scheduled-job-runs.sql`: `scheduled_job_runs`, the Dashboard scheduler's record of which days each daily job ran. Run it before deploying a Dashboard with `SCHEDULER_ENABLED=1`.
28. `migrate-telegram-message-claims.sql`: persistent Telegram message admission claims. **Run before deploying the bot**; startup checks for this table. Safe to run twice.
29. `migrate-telegram-receipts.sql`: persistent upload/reply mappings and `receipt_id` links on expenses/meals. **Run before deploying the bot**; safe to rerun. Existing records are not guessed or backfilled.

30. `migrate-car-service-visit-type.sql` adds the visit type used by the Dashboard Car tab. Existing visits default to normal service. Requires migration 23.
31. `migrate-car-repair-odometer.sql` allows accessory repairs without a mileage reading. Requires migration 30.
32. `migrate-users.sql` adds the accounts table. Safe to run twice.
33. `migrate-data-ownership.sql` adds an owner to every data table. **Run before deploying the `multi-user` branch of the bot or the Dashboard**, with the apps stopped, and follow [`MULTI_USER.md`](MULTI_USER.md): it needs the owner's `users` row and a session setting. Requires migration 32.
34. `migrate-per-user-names.sql` makes account names and budget categories unique per user. Run it together with 33, never while an older build is running: older builds can no longer create accounts after it. Requires migration 33. Safe to run twice.
35. `migrate-health-owner.sql` makes health rows and settings belong to the account instead of the Telegram ID, so an account without Telegram can have them. Run it together with 33 and 34, with the apps stopped: older builds do not see the health rows newer ones add. Requires migration 33. Safe to run twice.
36. `migrate-per-user-jobs.sql` gives each account its own daily-job record, job times and bot calendar. Run it together with 33 to 35, with the apps stopped and the same session setting as 33: older Dashboards cannot run the daily jobs after it. Requires migration 33. Safe to run twice.
37. `migrate-owner-required.sql` makes the database refuse a row without an owner, or linked to another account's row. Run it last, together with 33 to 36 and after the Dashboard's and mobile server's own scripts, with the apps stopped. On an upgraded database the bot does not start without it, and it warns at startup when a table is missing the rule. Older builds cannot add rows afterwards. If rows are in the way it lists them and adds no rule. Needs PostgreSQL 15 or newer. Safe to run twice.

Receipt follow-ups: reply to the original upload or any of the bot's responses for that upload. The bot reloads linked expense/meal rows and the original image/PDF after restart. Meal-selection replies to an expense confirmation go to meal; payment edits still go to expense. Links are scoped to bot, chat, and sender. New uploads create new receipt contexts; unrelated messages without an explicit reply do not guess a receipt. Original Telegram file references and captions are stored server-side (including non-receipt media, since classification happens later). Edits/deletions are reflected on the next follow-up. No duplicate expense is created by a follow-up when an expense is already linked. If the original file cannot be downloaded, the bot uses saved rows and asks when the requested item cannot be identified.

Run `npm run check:receipts` against local development PostgreSQL on port 5433 to check durable receipt links, owner isolation, current record state, and concurrent request contexts. Production data is never used.

Telegram duplicate protection uses `(bot_id, chat_id, message_id)`, not purchase text, amounts, or image hashes. Concurrent deliveries and deliveries after restart execute at most once. A new message is a separate request even if its content is identical. It does not deduplicate manually re-sent receipts; explicit replies use the receipt links described above.

Claims never expire automatically. `handled` means the message handler finished (including a handled error), not that every operation succeeded. A `processing` or `failed` claim can represent an interrupted, partially saved message: do not delete it or replay it automatically. Check confirmations and Dashboard records, then send only missing items as a new message. Model fallback is allowed before tool execution, but blocked once a tool has started because its write may already have committed. This is at-most-once execution, not an atomic transaction across every action in a message.

Run `npm run check:message-dedup` with the local development PostgreSQL on port 5433. The test uses an isolated temporary schema, never `DATABASE_URL` or production data.

The Dashboard repo keeps one optional personal seed, `Dashboard/scripts/seed-car-service-visits.sql`. Run it once, after 33, and first name the account it is for (see the top of the file); a re-run skips visits that already exist.

If a script inserted rows (accounts or budgets), restart the bot and the Dashboard, because they load accounts and categories at startup.

### 4. Supabase Storage (optional, for meal photos)

1. Create a public bucket named `meal-photos` (or match `SUPABASE_STORAGE_BUCKET`)
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`

Without Storage, meal photos are stored as Telegram `file_id` references.

### 5. Google credentials

Place `google-credentials.json` in the project root, or set `GOOGLE_CREDENTIALS_JSON` (stringified JSON) for cloud hosting.

**Calendar events land in the wrong place if you skip this:** the service account has its own private calendar — `calendarId: 'primary'` in `calendarService.ts` points to *that*, not your Google Calendar. To make events show up where you can see them:

1. In Google Calendar, share the calendar you want the bot to use with the service account's email (`...@<project>.iam.gserviceaccount.com`), permission **"Make changes to events"**.
2. Get that calendar's ID: **Settings → [calendar name] → Integrate calendar → Calendar ID** (looks like `xxxx@group.calendar.google.com`).
3. Set `GOOGLE_CALENDAR_ID` in `.env` to that ID.

That calendar is only for the bot's owner (`MY_TELEGRAM_CHAT_ID`). Everyone else connects their own by sending the bot `/calendar <calendar ID>`: they share the calendar with the service account and put the code the bot gives them in its description. The code is needed because calendar IDs are often just email addresses, so an ID alone must not open someone's calendar. The owner can use `/calendar` too, instead of the setting.

### 6. Migrate from Google Sheets (one-time)

If you have existing data in Google Sheets:

```bash
# Temporarily re-enable Sheets read scope on service account
# Set SPREADSHEET_ID in .env
npm run migrate:sheets
```

Compare row counts in Supabase before removing `SPREADSHEET_ID`.

## Running

**Development:**

```bash
npm run dev
```

**Production:**

```bash
npm run build
npm start
```

## Commands

| Command | Description |
|---------|-------------|
| `/setprotein 180` | Set daily protein target (grams) |

## Photo captions

Send photos with captions to route intent:

- **Receipt** (default): expense logging
- **food / lunch / protein / meal**: nutrition + `log_meal`
- **gym / workout / bench**: workout logging

## Project structure

```
src/
  config/       # System prompt; ai.ts picks the provider, claude.ts / gemini.ts build the models
  db/           # Drizzle schema + Postgres client
  services/     # expense, gym, nutrition, calendar
  tools/        # Gemini function declarations + handlers
  index.ts      # Telegram bot entry point
scripts/
  init-db.sql               # Full schema for a new DB (bot + Dashboard)
  migrate-*.sql             # Upgrades for an existing DB (full list and run order in step 3)
  migrate-sheets-to-db.ts   # One-time Google Sheets import
```

## Cloud deployment

Deploy to Render/Koyeb with:

- Build: `npm install && npm run build`
- Start: `npm start`
- Env vars: all values from `env.example` (use `GOOGLE_CREDENTIALS_JSON` instead of a file)

## Switching between Claude and Gemini

Set `AI_PROVIDER` in `.env` and restart the bot. The startup log prints the provider and both model names.

- **`AI_PROVIDER=claude`**: needs `ANTHROPIC_API_KEY` (create it in the Claude Console under API keys; usage is billed to that organization's API credits, separately from a Claude.ai subscription). Both models default to `claude-haiku-5-5`. The heavy model is the same Haiku at more thinking effort (`CLAUDE_EFFORT_HEAVY`, default `medium`, vs `CLAUDE_EFFORT_DEFAULT`, default `low`); it reads PDF statements and takes over when a call times out or Claude is overloaded. Override with `CLAUDE_MODEL_DEFAULT` / `CLAUDE_MODEL_HEAVY`.
- **`AI_PROVIDER=gemini`** (or unset): the original Gemini setup, unchanged.
- **Voice notes with Claude**: Claude can't take audio, so the bot asks Gemini (`GEMINI_MODEL_DEFAULT`) for a transcript and sends that text to Claude. Without `GEMINI_API_KEY` the bot asks you to type instead.
- The tools stay declared once, in Gemini's format (`src/tools/tools.ts`); `src/config/claude.ts` converts them to JSON Schema and gives Claude a chat session that behaves like Gemini's, so the tool handlers work with either provider.
- Claude requests cache the system prompt and tool list, so the second call of a turn (after a tool runs) reads them at a tenth of the input price.

## Model cost tips

- Gemini's default model is Flash-Lite (~6x cheaper output than full Flash)
- PDF bank statements use the heavy model automatically
- Adjust via `GEMINI_MODEL_DEFAULT` and `GEMINI_MODEL_HEAVY`
- **Image tokens**: photos are downscaled to `GEMINI_IMAGE_MAX_PX` (default 768) before Gemini — typically **258 tokens/image** vs thousands for full phone photos. Meal photos stored in Supabase stay full resolution. Raise `GEMINI_IMAGE_MAX_PX` (e.g. 1024) if receipt OCR misses small text.

## Troubleshooting

### `403 CONSUMER_SUSPENDED` on every Gemini call
The API key (or its whole Google Cloud project) got suspended — not a code bug. Check [Google Cloud Billing](https://console.cloud.google.com/billing) for that project for a suspension notice. Fastest fix: create a fresh key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) choosing **"Create API key in new project"** (avoids inheriting the same suspension), then update `GEMINI_API_KEY` in `.env` and restart. Gemini's free tier doesn't require billing to be set up.

### `404 ... no longer available to new users`
Google deprecates model names over time. The error message tells you the replacement model name — update `GEMINI_MODEL_DEFAULT` / `GEMINI_MODEL_HEAVY` in `.env` (and the fallback defaults in `src/config/gemini.ts`) to match. Note: `ListModels` (`GET /v1beta/models`) can still *list* a deprecated model as available even though calling it 404s for new keys — don't trust the listing, test the actual model name with a real `generateContent` call.

New model generations can also be much slower per-call (extended "thinking" by default) — if requests start taking 20–90+ seconds, try the `-lite` variant of the newest generation, or compare a few candidate model names with a quick timed test script before committing.

### `400 Bad Request: Role 'function' is not supported`
The installed SDK (`@google/generative-ai`, deprecated by Google) hardcodes `role: "function"` when sending tool/function results back to the model. Newer model generations reject that role. This is patched via `patch-package` (see `patches/@google+generative-ai+*.patch`, changes the role to `"user"`) — the patch reapplies automatically on `npm install` via the `postinstall` script. If you ever run `npm install` and this error comes back, check that `patches/` still exists and `postinstall` ran (look for "patch-package" output during install).

### The bot replies "Not on your calendar"
The event was created on the service account's own invisible calendar, not yours. Do the calendar sharing + `GOOGLE_CALENDAR_ID` setup under **Google credentials** above on whichever host runs the bot, then restart it. The bot also logs a warning at startup when the variable is missing.

### Rotating a leaked credential
If a service account key or `GOOGLE_CREDENTIALS_JSON` ever gets exposed (e.g. pasted somewhere it shouldn't be): delete the key (not necessarily the whole service account — deleting the account itself requires recreating it and re-sharing your calendar with the new email, since Cloud Console doesn't offer an easy "undelete" without the account's numeric unique ID from audit logs). Prefer **Service Accounts → [account] → Keys → delete key → add new key** over deleting the account.
