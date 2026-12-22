-- Health data belongs to users.id instead of a Telegram ID, so an account without Telegram can
-- have it too: telegram_user_id becomes optional, and each user has one settings row and one
-- weight and one step count per day.
-- Run after migrate-data-ownership.sql, with the bot, Dashboard and mobile server stopped, and
-- start only builds that know about users afterwards: older builds do not see the health rows
-- newer ones add. Safe to run twice. Fails, changing nothing, if a user already has a duplicate.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    target record;
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'telegram_user_id'
        WHERE c.conrelid = to_regclass('user_settings') AND c.contype = 'p' AND c.conkey = ARRAY[a.attnum]
    ) THEN
        ALTER TABLE user_settings DROP CONSTRAINT user_settings_pkey;
    END IF;
    FOR target IN SELECT * FROM (VALUES
        ('user_settings', 'user_settings_telegram_user', 'telegram_user_id'),
        ('user_settings', 'user_settings_user', 'user_id'),
        ('body_weight_logs', 'body_weight_logs_owner_date', 'user_id, date'),
        ('daily_activity_logs', 'daily_activity_logs_owner_date', 'user_id, date')
    ) AS v(tbl, new_name, cols) LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(target.tbl) AND conname = target.new_name
        ) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (%s)', target.tbl, target.new_name, target.cols);
        END IF;
    END LOOP;
END $$;
ALTER TABLE workouts ALTER COLUMN telegram_user_id DROP NOT NULL;
ALTER TABLE meals ALTER COLUMN telegram_user_id DROP NOT NULL;
ALTER TABLE user_settings ALTER COLUMN telegram_user_id DROP NOT NULL;
ALTER TABLE body_weight_logs ALTER COLUMN telegram_user_id DROP NOT NULL;
ALTER TABLE daily_activity_logs ALTER COLUMN telegram_user_id DROP NOT NULL;

COMMIT;
