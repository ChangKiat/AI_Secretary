CREATE TABLE IF NOT EXISTS trips (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    start_date TEXT,
    end_date TEXT,
    trip_currency TEXT NOT NULL DEFAULT 'USD',
    notes TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Expenses table (clean)
CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    date TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    currency TEXT NOT NULL DEFAULT 'MYR',
    category TEXT NOT NULL DEFAULT 'Other',
    description TEXT NOT NULL,
    payment_method TEXT,
    trip_id INTEGER REFERENCES trips(id),
    trip_leg TEXT,
    fx_amount NUMERIC(12, 2),
    fx_currency TEXT,
    fx_rate NUMERIC(20, 12),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Per-category monthly budgets (keep seed in sync with DEFAULT_EXPENSE_CATEGORIES in src/config/expenseCategories.ts)
CREATE TABLE IF NOT EXISTS budgets (
    id SERIAL PRIMARY KEY,
    category TEXT NOT NULL UNIQUE,
    monthly_budget NUMERIC(12, 2) NOT NULL,
    currency TEXT NOT NULL DEFAULT 'MYR'
);

INSERT INTO budgets (category, monthly_budget) VALUES
    ('Drink', 200),
    ('Entertainment', 300),
    ('Food', 800),
    ('Shopping', 500),
    ('Transport', 370),
    ('Loan', 1000),
    ('Investment', 1000),
    ('Insurance', 1000),
    ('Utility', 1000),
    ('Travel', 1000),
    ('Bank charges', 50),
    ('Other', 1000)
ON CONFLICT (category) DO NOTHING;

CREATE TABLE IF NOT EXISTS incomes (
    id SERIAL PRIMARY KEY,
    date TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    currency TEXT NOT NULL DEFAULT 'MYR',
    category TEXT NOT NULL DEFAULT 'Other',
    description TEXT NOT NULL,
    source TEXT,
    expense_id INTEGER REFERENCES expenses(id),
    payment_method TEXT,
    from_payment_method TEXT,
    transfer_fee NUMERIC(12, 2),
    rebate_period_month TEXT,
    rebate_category TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fixed_expenses (
    id SERIAL PRIMARY KEY,
    day_of_month INTEGER NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    frequency_months INTEGER NOT NULL DEFAULT 1,
    currency TEXT NOT NULL DEFAULT 'MYR',
    category TEXT NOT NULL DEFAULT 'Other',
    description TEXT NOT NULL,
    start_month INTEGER NOT NULL,
    interval_days INTEGER,
    interval_start_date TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    payment_method TEXT,
    to_investment_account TEXT,
    loan_method TEXT,
    original_principal NUMERIC(12, 2),
    remaining_principal NUMERIC(12, 2),
    annual_rate_pct NUMERIC(8, 4),
    tenure_months INTEGER,
    loan_start_date TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loan_payments (
    id SERIAL PRIMARY KEY,
    fixed_expense_id INTEGER NOT NULL REFERENCES fixed_expenses(id),
    expense_id INTEGER REFERENCES expenses(id),
    date TEXT NOT NULL,
    installment NUMERIC(12, 2) NOT NULL,
    interest_amount NUMERIC(12, 2) NOT NULL,
    principal_amount NUMERIC(12, 2) NOT NULL,
    remaining_after NUMERIC(12, 2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS loan_payments_fixed_expense_date
    ON loan_payments (fixed_expense_id, date);

CREATE TABLE IF NOT EXISTS interest_schedules (
    id SERIAL PRIMARY KEY,
    payment_method TEXT NOT NULL,
    frequency TEXT NOT NULL,
    day_of_month INTEGER,
    annual_rate_pct NUMERIC(8, 4),
    fixed_amount NUMERIC(12, 2),
    currency TEXT NOT NULL DEFAULT 'MYR',
    description TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_accounts (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    account_type TEXT NOT NULL DEFAULT 'account',
    initial_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
    balance_baseline_date TEXT NOT NULL DEFAULT TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD'),
    credit_limit NUMERIC(12, 2),
    statement_day INTEGER,
    rebate_config JSONB,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO payment_accounts (name, account_type) VALUES
    ('TnG', 'account'),
    ('CIMB', 'account'),
    ('GrabPay', 'account'),
    ('ShopeePay', 'account'),
    ('Cash', 'account'),
    ('Maybank', 'account'),
    ('Public Bank', 'account'),
    ('UOB', 'account'),
    ('Credit Card', 'credit')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS workouts (
    id SERIAL PRIMARY KEY,
    telegram_user_id BIGINT NOT NULL,
    date TEXT NOT NULL,
    exercise TEXT NOT NULL,
    sets INTEGER,
    reps INTEGER,
    weight_kg NUMERIC(8, 2),
    weights_kg TEXT,
    duration_min NUMERIC(8, 2),
    notes TEXT,
    calories_burned NUMERIC(8, 2),
    fat_burned_g NUMERIC(8, 2),
    session_id TEXT,
    session_label TEXT,
    superset_group INTEGER,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS meals (
    id SERIAL PRIMARY KEY,
    telegram_user_id BIGINT NOT NULL,
    date TEXT NOT NULL,
    meal_type TEXT,
    description TEXT NOT NULL,
    protein_g NUMERIC(8, 2) NOT NULL,
    carbs_g NUMERIC(8, 2),
    fat_g NUMERIC(8, 2),
    calories NUMERIC(8, 2),
    photo_path TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_settings (
    telegram_user_id BIGINT PRIMARY KEY,
    daily_protein_target_g NUMERIC(8, 2) NOT NULL DEFAULT 150,
    daily_calorie_target NUMERIC(8, 2) NOT NULL DEFAULT 2200,
    daily_carbs_target_g NUMERIC(8, 2) NOT NULL DEFAULT 250,
    daily_fat_target_g NUMERIC(8, 2) NOT NULL DEFAULT 70,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
    salary_after_tax NUMERIC(12, 2) NOT NULL DEFAULT 0,
    body_weight_kg NUMERIC(6, 2),
    height_cm NUMERIC(6, 2),
    age INTEGER,
    sex TEXT
);

CREATE TABLE IF NOT EXISTS investment_instruments (
    id SERIAL PRIMARY KEY,
    payment_account_id INTEGER NOT NULL REFERENCES payment_accounts(id),
    kind TEXT NOT NULL,
    symbol TEXT,
    name TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'MYR',
    last_price NUMERIC(12, 6),
    last_price_at TEXT,
    principal NUMERIC(12, 2),
    annual_rate_pct NUMERIC(8, 4),
    start_date TEXT,
    maturity_date TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS investment_events (
    id SERIAL PRIMARY KEY,
    instrument_id INTEGER NOT NULL REFERENCES investment_instruments(id),
    event_type TEXT NOT NULL,
    date TEXT NOT NULL,
    quantity NUMERIC(18, 8),
    unit_price NUMERIC(12, 6),
    amount NUMERIC(12, 2),
    realized_gain NUMERIC(12, 2),
    notes TEXT,
    linked_income_id INTEGER REFERENCES incomes(id),
    linked_expense_id INTEGER REFERENCES expenses(id),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS investment_lots (
    id SERIAL PRIMARY KEY,
    instrument_id INTEGER NOT NULL REFERENCES investment_instruments(id),
    opened_at TEXT NOT NULL,
    quantity NUMERIC(18, 8) NOT NULL,
    remaining_qty NUMERIC(18, 8) NOT NULL,
    unit_cost NUMERIC(12, 6) NOT NULL,
    buy_event_id INTEGER REFERENCES investment_events(id),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_investment_instruments_account
    ON investment_instruments(payment_account_id);
CREATE INDEX IF NOT EXISTS idx_investment_events_instrument
    ON investment_events(instrument_id);
CREATE INDEX IF NOT EXISTS idx_investment_lots_instrument
    ON investment_lots(instrument_id);

-- Columns that reference tables created above, so they cannot sit inline in
-- incomes / fixed_expenses (those tables are created before payment_accounts
-- and investment_instruments).
ALTER TABLE incomes
    ADD COLUMN IF NOT EXISTS rebate_account_id INTEGER REFERENCES payment_accounts(id);

CREATE UNIQUE INDEX IF NOT EXISTS incomes_rebate_unique
    ON incomes (rebate_account_id, rebate_period_month, rebate_category)
    WHERE rebate_account_id IS NOT NULL;

ALTER TABLE fixed_expenses
    ADD COLUMN IF NOT EXISTS instrument_id INTEGER REFERENCES investment_instruments(id) ON DELETE SET NULL;

-- Health: weigh-ins and daily steps (one row per user per day)
CREATE TABLE IF NOT EXISTS body_weight_logs (
    id SERIAL PRIMARY KEY,
    telegram_user_id BIGINT NOT NULL,
    date TEXT NOT NULL,
    weight_kg NUMERIC(6, 2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    CONSTRAINT body_weight_logs_user_date UNIQUE (telegram_user_id, date)
);

CREATE TABLE IF NOT EXISTS daily_activity_logs (
    id SERIAL PRIMARY KEY,
    telegram_user_id BIGINT NOT NULL,
    date TEXT NOT NULL,
    steps INTEGER NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    CONSTRAINT daily_activity_logs_user_date UNIQUE (telegram_user_id, date)
);

-- Car service log (Dashboard Car tab)
CREATE TABLE IF NOT EXISTS car_service_visits (
    id SERIAL PRIMARY KEY,
    visit_type TEXT NOT NULL DEFAULT 'Normal service' CHECK (visit_type IN ('Normal service', 'Accessory repair')),
    date TEXT NOT NULL,
    odometer_km INTEGER,
    CONSTRAINT car_service_requires_odometer CHECK (visit_type = 'Accessory repair' OR odometer_km IS NOT NULL),
    notes TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS car_service_items (
    id SERIAL PRIMARY KEY,
    visit_id INTEGER NOT NULL REFERENCES car_service_visits(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'Material',
    description TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS car_service_items_visit_id_idx
    ON car_service_items(visit_id);
CREATE INDEX IF NOT EXISTS car_service_visits_date_idx
    ON car_service_visits(date);

-- Daily job ledger (Dashboard scheduler, server/dailyJobs.ts)
CREATE TABLE IF NOT EXISTS scheduled_job_runs (
    job TEXT NOT NULL,
    run_date TEXT NOT NULL,
    status TEXT NOT NULL,
    triggered_by TEXT,
    attempts INTEGER NOT NULL DEFAULT 1,
    summary TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    PRIMARY KEY (job, run_date)
);

ALTER TABLE scheduled_job_runs ENABLE ROW LEVEL SECURITY;
-- Run before deploying the bot. Claims deliberately have no automatic expiry:
-- a crashed handler may already have committed part of a message.
CREATE TABLE IF NOT EXISTS telegram_message_claims (
    bot_id BIGINT NOT NULL,
    chat_id BIGINT NOT NULL,
    message_id BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'handled', 'failed')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    PRIMARY KEY (bot_id, chat_id, message_id)
);

-- Server connection only; no receipt content or credentials are stored.
ALTER TABLE telegram_message_claims ENABLE ROW LEVEL SECURITY;

-- Persistent uploaded receipt context. Run before deploying the bot; safe to rerun.
CREATE TABLE IF NOT EXISTS telegram_receipts (
    id SERIAL PRIMARY KEY,
    bot_id BIGINT NOT NULL,
    chat_id BIGINT NOT NULL,
    telegram_user_id BIGINT NOT NULL,
    message_id BIGINT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    file_id TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    UNIQUE (bot_id, chat_id, message_id)
);
CREATE TABLE IF NOT EXISTS telegram_receipt_messages (
    bot_id BIGINT NOT NULL,
    chat_id BIGINT NOT NULL,
    message_id BIGINT NOT NULL,
    receipt_id INTEGER NOT NULL REFERENCES telegram_receipts(id),
    PRIMARY KEY (bot_id, chat_id, message_id)
);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_id INTEGER REFERENCES telegram_receipts(id);
ALTER TABLE meals ADD COLUMN IF NOT EXISTS receipt_id INTEGER REFERENCES telegram_receipts(id);
CREATE INDEX IF NOT EXISTS expenses_receipt_id_idx ON expenses(receipt_id);
CREATE INDEX IF NOT EXISTS meals_receipt_id_idx ON meals(receipt_id);
ALTER TABLE telegram_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_receipt_messages ENABLE ROW LEVEL SECURITY;

-- Multi-user accounts and row owners (migrate-users.sql, migrate-data-ownership.sql).
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    telegram_user_id BIGINT UNIQUE,
    telegram_link_code TEXT UNIQUE,
    telegram_link_code_expires_at TIMESTAMPTZ,
    created_at TIMESTAMP DEFAULT now() NOT NULL
);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'trips', 'expenses', 'incomes', 'budgets', 'fixed_expenses', 'loan_payments',
        'interest_schedules', 'payment_accounts', 'investment_instruments', 'investment_events',
        'investment_lots', 'car_service_visits', 'car_service_items', 'workouts', 'meals',
        'user_settings', 'body_weight_logs', 'daily_activity_logs'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)', t);
        EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (user_id)', t || '_user_id_idx', t);
    END LOOP;
END $$;
