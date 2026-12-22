-- Daily jobs and the bot's calendar per account: every account gets its own job ledger and its own
-- job times, and can connect its own Google Calendar. What is there now goes to the original owner.
-- Run after migrate-data-ownership.sql, with the Dashboard and the bot stopped, on a connection where
--   SELECT set_config('app.legacy_owner_email', 'owner@example.com', false);
-- has been run. Safe to run twice. Afterwards older Dashboard builds can no longer run the daily
-- jobs or save job times.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS google_calendar_id TEXT;

DO $$
DECLARE
    target record;
    has_unowned boolean;
    owner_id integer;
    old_key text;
BEGIN
    FOR target IN SELECT * FROM (VALUES
        ('scheduled_job_runs', 'user_id, job, run_date'),
        ('scheduler_settings', 'user_id, name')
    ) AS v(tbl, cols) LOOP
        IF to_regclass(target.tbl) IS NULL THEN
            RAISE NOTICE 'Skipped % (not installed). Rerun this file if an older script creates it', target.tbl;
            CONTINUE;
        END IF;
        EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)', target.tbl);
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE user_id IS NULL)', target.tbl) INTO has_unowned;
        IF has_unowned THEN
            SELECT id INTO owner_id FROM users
            WHERE email = lower(trim(current_setting('app.legacy_owner_email', true)));
            IF owner_id IS NULL THEN
                RAISE EXCEPTION 'Set app.legacy_owner_email to an existing account before migrating';
            END IF;
            EXECUTE format('UPDATE %I SET user_id = $1 WHERE user_id IS NULL', target.tbl) USING owner_id;
        END IF;
        -- The key is the lock that stops a job from running twice, so it must be one per account.
        SELECT c.conname INTO old_key FROM pg_constraint c
        WHERE c.conrelid = to_regclass(target.tbl) AND c.contype = 'p'
          AND NOT EXISTS (
              SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = c.conrelid AND a.attname = 'user_id' AND a.attnum = ANY (c.conkey)
          );
        IF old_key IS NOT NULL THEN
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', target.tbl, old_key);
            EXECUTE format('ALTER TABLE %I ADD PRIMARY KEY (%s)', target.tbl, target.cols);
        END IF;
    END LOOP;
END $$;

COMMIT;
