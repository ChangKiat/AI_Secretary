-- Account names and budget categories become unique per user instead of across everyone.
-- Run after migrate-data-ownership.sql, with the bot, Dashboard and mobile server stopped, and
-- start only builds that know about users afterwards: older builds can no longer create accounts.
-- Safe to run twice. Fails, changing nothing, if a user somehow already has a duplicate.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    target record;
    old_constraint text;
BEGIN
    FOR target IN SELECT * FROM (VALUES
        ('payment_accounts', 'name', 'payment_accounts_user_name'),
        ('budgets', 'category', 'budgets_user_category')
    ) AS v(tbl, col, new_name) LOOP
        -- Whatever it is called, drop the unique constraint on exactly that one column.
        FOR old_constraint IN
            SELECT c.conname FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = target.col
            WHERE c.conrelid = to_regclass(target.tbl) AND c.contype = 'u' AND c.conkey = ARRAY[a.attnum]
        LOOP
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', target.tbl, old_constraint);
        END LOOP;
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(target.tbl) AND conname = target.new_name
        ) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (user_id, %I)', target.tbl, target.new_name, target.col);
        END IF;
        -- Rows without an owner yet count as one group (NULLs never clash in the constraint above).
        EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (%I) WHERE user_id IS NULL',
            target.new_name || '_unowned', target.tbl, target.col);
    END LOOP;
END $$;

COMMIT;
