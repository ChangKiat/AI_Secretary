-- Last step of the ownership migrations: the database itself refuses a row without an owner, and a
-- link to another account's row (an expense in someone else's trip, a lot of someone else's holding).
-- Run after migrate-data-ownership.sql, migrate-per-user-names.sql, migrate-health-owner.sql,
-- migrate-per-user-jobs.sql and, where used, the Dashboard's and mobile server's own scripts, with
-- every app stopped. Older builds can no longer add rows afterwards. Safe to run twice; run it again
-- after adding one of the optional tables. If it stops it lists the rows to fix; no rule was added.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whose photo a receipt is. It was found by Telegram ID only, so it would have followed the Telegram
-- account to another user. Committed on its own: if the checks below stop on a receipt, the column
-- must still be there to fill in by hand.
ALTER TABLE telegram_receipts ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS telegram_receipts_user_id_idx ON telegram_receipts (user_id);
-- First the owner of what was logged from it (Telegram may have been relinked since), then the Telegram ID.
UPDATE telegram_receipts r SET user_id = x.user_id
FROM (
    SELECT receipt_id, min(user_id) AS user_id
    FROM (SELECT receipt_id, user_id FROM expenses UNION ALL SELECT receipt_id, user_id FROM meals) logged
    WHERE receipt_id IS NOT NULL AND user_id IS NOT NULL
    GROUP BY receipt_id HAVING count(DISTINCT user_id) = 1
) x WHERE r.user_id IS NULL AND r.id = x.receipt_id;
UPDATE telegram_receipts r SET user_id = u.id
FROM users u WHERE r.user_id IS NULL AND r.telegram_user_id = u.telegram_user_id;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    owned CONSTANT text[] := ARRAY[
        'trips', 'expenses', 'incomes', 'budgets', 'fixed_expenses', 'loan_payments',
        'interest_schedules', 'payment_accounts', 'investment_instruments', 'investment_events',
        'investment_lots', 'car_service_visits', 'car_service_items', 'workouts', 'meals',
        'user_settings', 'body_weight_logs', 'daily_activity_logs', 'telegram_receipts',
        'tax_relief_claims', 'tax_relief_receipts', 'tax_relief_documents',
        'assets', 'bill_splits', 'bill_split_shares'
    ];
    link record;
    old_link record;
    tbl text;
    found bigint;
    problems text := '';
BEGIN
    -- ON DELETE SET NULL (column) below needs it.
    IF current_setting('server_version_num')::int < 150000 THEN
        RAISE EXCEPTION 'This migration needs PostgreSQL 15 or newer';
    END IF;

    CREATE TEMP TABLE owner_links ON COMMIT DROP AS
    SELECT * FROM (VALUES
        ('expenses', 'trip_id', 'trips', ''),
        ('expenses', 'recurring_id', 'fixed_expenses', ''),
        ('expenses', 'receipt_id', 'telegram_receipts', ''),
        ('meals', 'receipt_id', 'telegram_receipts', ''),
        ('incomes', 'expense_id', 'expenses', ''),
        ('incomes', 'rebate_account_id', 'payment_accounts', ''),
        ('fixed_expenses', 'instrument_id', 'investment_instruments', 'ON DELETE SET NULL (instrument_id)'),
        ('loan_payments', 'fixed_expense_id', 'fixed_expenses', ''),
        ('loan_payments', 'expense_id', 'expenses', ''),
        ('investment_instruments', 'payment_account_id', 'payment_accounts', ''),
        ('investment_events', 'instrument_id', 'investment_instruments', ''),
        ('investment_events', 'linked_income_id', 'incomes', ''),
        ('investment_events', 'linked_expense_id', 'expenses', ''),
        ('investment_lots', 'instrument_id', 'investment_instruments', ''),
        ('investment_lots', 'buy_event_id', 'investment_events', ''),
        ('car_service_items', 'visit_id', 'car_service_visits', 'ON DELETE CASCADE'),
        ('tax_relief_receipts', 'claim_id', 'tax_relief_claims', 'ON DELETE CASCADE'),
        ('bill_splits', 'expense_id', 'expenses', 'ON DELETE CASCADE'),
        ('bill_split_shares', 'split_id', 'bill_splits', 'ON DELETE CASCADE'),
        ('bill_split_shares', 'income_id', 'incomes', 'ON DELETE SET NULL (income_id)')
    ) AS v(child, col, parent, on_delete);

    -- 1. Look for everything that stands in the way and report it at once. Nobody is guessed as owner.
    FOREACH tbl IN ARRAY owned LOOP
        IF to_regclass(tbl) IS NULL THEN
            RAISE NOTICE 'Skipped % (not installed). Rerun this file after creating it', tbl;
            CONTINUE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(tbl) AND attname = 'user_id' AND NOT attisdropped) THEN
            RAISE EXCEPTION 'Table % has no user_id: run the earlier ownership migrations first', tbl;
        END IF;
        EXECUTE format('SELECT count(*) FROM %I WHERE user_id IS NULL', tbl) INTO found;
        IF found > 0 THEN
            problems := problems || format(E'\n%s: %s row(s) without an owner', tbl, found);
        END IF;
    END LOOP;
    DELETE FROM owner_links l WHERE to_regclass(l.parent) IS NULL OR NOT EXISTS (
        SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(l.child) AND attname = l.col AND NOT attisdropped
    );
    FOR link IN SELECT * FROM owner_links LOOP
        EXECUTE format('SELECT count(*) FROM %I c JOIN %I p ON p.id = c.%I WHERE c.user_id <> p.user_id',
            link.child, link.parent, link.col) INTO found;
        IF found > 0 THEN
            problems := problems || format(E'\n%s.%s: %s row(s) linked to another account''s %s',
                link.child, link.col, found, link.parent);
        END IF;
    END LOOP;
    IF problems <> '' THEN
        RAISE EXCEPTION 'No rule was added. Fix these rows, then run this again:%', problems;
    END IF;

    -- 2. Every row needs an owner.
    FOREACH tbl IN ARRAY owned LOOP
        IF to_regclass(tbl) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE %I ALTER COLUMN user_id SET NOT NULL', tbl);
        END IF;
    END LOOP;
    -- They only covered rows without an owner.
    DROP INDEX IF EXISTS payment_accounts_user_name_unowned;
    DROP INDEX IF EXISTS budgets_user_category_unowned;

    -- 3. A link is the pair (id, owner), so both rows must have the same owner.
    FOR tbl IN SELECT DISTINCT parent FROM owner_links LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(tbl) AND conname = tbl || '_id_owner') THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (id, user_id)', tbl, tbl || '_id_owner');
        END IF;
    END LOOP;
    FOR link IN SELECT * FROM owner_links LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conrelid = to_regclass(link.child) AND conname = format('%s_%s_owner', link.child, link.col)
        ) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I, user_id) REFERENCES %I (id, user_id) %s',
                link.child, format('%s_%s_owner', link.child, link.col), link.col, link.parent, link.on_delete);
        END IF;
        -- The old link on the id alone, whatever it is called: the new one covers it.
        FOR old_link IN
            SELECT c.conname FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = link.col
            WHERE c.conrelid = to_regclass(link.child) AND c.contype = 'f' AND c.conkey = ARRAY[a.attnum]
        LOOP
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', link.child, old_link.conname);
        END LOOP;
    END LOOP;
END $$;

COMMIT;
