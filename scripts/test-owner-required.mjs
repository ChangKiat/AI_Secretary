// migrate-owner-required.sql on synthetic data, in a disposable schema of the local dev database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';

// Deliberately fixed to local development: never use DATABASE_URL for this test.
const sql = postgres('postgresql://postgres:devpassword@localhost:5433/tracking_dev', {
    max: 1, connect_timeout: 3, onnotice: () => {},
});
const schema = `owner_required_test_${process.pid}_${Date.now()}`;
const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const migration = await read('./migrate-owner-required.sql');

/** A valid row of each table, parents first. A function gives the ids of that user's own parent rows. */
const ROWS = {
    telegram_receipts: (own, user) => ({ bot_id: 1, chat_id: user, telegram_user_id: user * 111, message_id: 1, file_id: 'f', mime_type: 'm', sent_at: 's' }),
    trips: () => ({ name: 'Trip' }),
    payment_accounts: () => ({ name: 'Cash' }),
    investment_instruments: (own) => ({ payment_account_id: own.payment_accounts, kind: 'fund', name: 'Fund' }),
    fixed_expenses: (own) => ({ day_of_month: 1, amount: 1, description: 'Bill', start_month: 1, instrument_id: own.investment_instruments }),
    expenses: (own) => ({ date: '2026-01-01', amount: 1, description: 'x', trip_id: own.trips, receipt_id: own.telegram_receipts, recurring_id: own.fixed_expenses }),
    incomes: (own) => ({ date: '2026-01-01', amount: 1, description: 'x', expense_id: own.expenses, rebate_account_id: own.payment_accounts }),
    budgets: () => ({ category: 'Food', monthly_budget: 1 }),
    loan_payments: (own, user) => ({ fixed_expense_id: own.fixed_expenses, expense_id: own.expenses, date: `2026-01-0${user}`, installment: 1, interest_amount: 1, principal_amount: 1, remaining_after: 1 }),
    interest_schedules: () => ({ payment_method: 'Cash', frequency: 'daily', description: 'x' }),
    investment_events: (own) => ({ instrument_id: own.investment_instruments, event_type: 'buy', date: '2026-01-01', linked_income_id: own.incomes, linked_expense_id: own.expenses }),
    investment_lots: (own) => ({ instrument_id: own.investment_instruments, opened_at: '2026-01-01', quantity: 1, remaining_qty: 1, unit_cost: 1, buy_event_id: own.investment_events }),
    car_service_visits: () => ({ date: '2026-01-01', odometer_km: 1 }),
    car_service_items: (own) => ({ visit_id: own.car_service_visits, description: 'x', amount: 1 }),
    workouts: () => ({ date: '2026-01-01', exercise: 'x' }),
    meals: (own) => ({ date: '2026-01-01', description: 'x', protein_g: 1, receipt_id: own.telegram_receipts }),
    user_settings: () => ({}),
    body_weight_logs: () => ({ date: '2026-01-01', weight_kg: 1 }),
    daily_activity_logs: () => ({ date: '2026-01-01', steps: 1 }),
    tax_relief_claims: () => ({}),
    tax_relief_receipts: (own) => ({ claim_id: own.tax_relief_claims }),
    tax_relief_documents: () => ({}),
    assets: () => ({}),
    bill_splits: (own) => ({ expense_id: own.expenses }),
    bill_split_shares: (own) => ({ split_id: own.bill_splits, income_id: own.incomes }),
};
// The Dashboard's and the mobile server's own scripts create these; only the links matter here.
const optional = `
    CREATE TABLE tax_relief_claims (id serial PRIMARY KEY, user_id integer REFERENCES users(id));
    CREATE TABLE tax_relief_receipts (id serial PRIMARY KEY, user_id integer REFERENCES users(id), claim_id integer NOT NULL REFERENCES tax_relief_claims(id) ON DELETE CASCADE);
    CREATE TABLE tax_relief_documents (id serial PRIMARY KEY, user_id integer REFERENCES users(id));
    CREATE TABLE assets (id serial PRIMARY KEY, user_id integer REFERENCES users(id));
    CREATE TABLE bill_splits (id serial PRIMARY KEY, user_id integer REFERENCES users(id), expense_id integer NOT NULL REFERENCES expenses(id) ON DELETE CASCADE);
    CREATE TABLE bill_split_shares (id serial PRIMARY KEY, user_id integer REFERENCES users(id), split_id integer NOT NULL REFERENCES bill_splits(id) ON DELETE CASCADE, income_id integer REFERENCES incomes(id) ON DELETE SET NULL);
    ALTER TABLE expenses ADD COLUMN recurring_id integer REFERENCES fixed_expenses(id);`;

const insert = async (table, row) => (await sql`INSERT INTO ${sql(table)} ${sql(row)} RETURNING *`)[0];
const refused = (query, code, label) => assert.rejects(query, (e) => e.code === code || assert.fail(`${label}: ${e.message}`), label);
/** Undoes what `fn` did. */
const trial = async (fn) => {
    await sql.unsafe('BEGIN');
    try { await fn(); } finally { await sql.unsafe('ROLLBACK'); }
};
const nullable = async () => (await sql`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = ${schema} AND column_name = 'user_id' AND is_nullable = 'YES'`).map((r) => r.table_name);

try {
    await sql.unsafe(`CREATE SCHEMA ${schema}`);
    await sql.unsafe(`SET search_path TO ${schema}`);
    await sql.unsafe(await read('./init-db.sql'));
    await sql`INSERT INTO users (email, telegram_user_id) VALUES ('one@example.com', 111), ('two@example.com', 222)`;

    // A database upgraded from before receipts had an owner. Receipt 1: Telegram ID only. 2: logged by
    // user 2 before Telegram moved to user 1. 3: nobody's, so it stops, and can be fixed by hand.
    await sql`ALTER TABLE telegram_receipts DROP COLUMN user_id`;
    for (const [message_id, telegram_user_id] of [[1, 111], [2, 111], [3, 999]]) {
        const { id } = await insert('telegram_receipts', { ...ROWS.telegram_receipts({}, 1), message_id, telegram_user_id });
        await insert('telegram_receipt_messages', { bot_id: 1, chat_id: 1, message_id, receipt_id: id });
    }
    await insert('meals', { user_id: 2, date: '2026-01-01', description: 'x', protein_g: 1, receipt_id: 2 });
    await assert.rejects(sql.unsafe(migration), /telegram_receipts: 1 row/);
    await sql.unsafe('ROLLBACK');
    assert.deepEqual((await sql`SELECT user_id FROM telegram_receipts ORDER BY message_id`).map((r) => r.user_id), [1, 2, null]);
    await sql`UPDATE telegram_receipts SET user_id = 2 WHERE user_id IS NULL`;
    await sql.unsafe(migration);
    await sql`TRUNCATE meals, telegram_receipt_messages, telegram_receipts CASCADE`;

    // Without the optional tables, then again once they exist.
    await sql.unsafe(migration);
    assert.deepEqual(await nullable(), []);
    await sql.unsafe(optional);
    assert.equal((await nullable()).length, 6);
    await sql.unsafe(migration);
    await sql.unsafe(migration);
    assert.deepEqual(await nullable(), []);
    await sql.unsafe(await read('./init-db.sql'));
    await sql.unsafe(await read('./migrate-telegram-receipts.sql'));
    assert.deepEqual(await nullable(), [], 'rerunning the setup script loosens nothing');

    const own = { 1: {}, 2: {} };
    for (const [table, row] of Object.entries(ROWS)) {
        for (const user of [1, 2]) own[user][table] = (await insert(table, { ...row(own[user], user), user_id: user })).id;
    }
    // Every table with an owner is in ROWS, and every link between two of them is a pair with the owner.
    const tables = (await sql`SELECT table_name FROM information_schema.columns
        WHERE table_schema = ${schema} AND column_name = 'user_id' AND table_name <> 'scheduled_job_runs'`).map((r) => r.table_name);
    assert.deepEqual(tables.sort(), Object.keys(ROWS).sort());
    const links = await sql`
        SELECT c.conrelid::regclass::text child, c.confrelid::regclass::text parent, c.conname,
            (SELECT array_agg(a.attname::text) FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) cols
        FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = ${schema}::regnamespace`;
    const between = links.filter((l) => tables.includes(l.child) && tables.includes(l.parent));
    assert.equal(between.length, 20);

    for (const [table, row] of Object.entries(ROWS)) {
        await trial(() => refused(insert(table, { ...row(own[1], 9), user_id: null }), '23502', `${table} without an owner`));
        if (table !== 'user_settings') {
            await trial(() => refused(sql`UPDATE ${sql(table)} SET user_id = NULL WHERE id = ${own[1][table]}`, '23502', `${table} losing its owner`));
        }
    }
    for (const { child, parent, cols } of between) {
        assert(cols.includes('user_id') && cols.length === 2, `${child} -> ${parent} is a pair`);
        const col = cols.find((c) => c !== 'user_id');
        await trial(() => refused(
            sql`UPDATE ${sql(child)} SET ${sql(col)} = ${own[2][parent]} WHERE id = ${own[1][child]}`, '23503', `${child}.${col} to another account`));
    }

    // Deleting still does what it did.
    await trial(async () => {
        await sql`UPDATE investment_events SET instrument_id = (SELECT id FROM investment_instruments WHERE user_id = 1 LIMIT 1) WHERE user_id = 1`;
        await sql`DELETE FROM investment_lots`;
        await sql`DELETE FROM investment_events`;
        await sql`DELETE FROM investment_instruments WHERE id = ${own[1].investment_instruments}`;
        const [bill] = await sql`SELECT user_id, instrument_id FROM fixed_expenses WHERE id = ${own[1].fixed_expenses}`;
        assert.deepEqual({ ...bill }, { user_id: 1, instrument_id: null }, 'the bill keeps its owner');
        await sql`DELETE FROM incomes WHERE id = ${own[1].incomes}`;
        const [share] = await sql`SELECT user_id, income_id FROM bill_split_shares WHERE id = ${own[1].bill_split_shares}`;
        assert.deepEqual({ ...share }, { user_id: 1, income_id: null }, 'the share keeps its owner');
        await sql`DELETE FROM loan_payments`;
        await sql`DELETE FROM expenses WHERE id = ${own[1].expenses}`;
        await sql`DELETE FROM car_service_visits WHERE id = ${own[1].car_service_visits}`;
        await sql`DELETE FROM tax_relief_claims WHERE id = ${own[1].tax_relief_claims}`;
        for (const table of ['bill_splits', 'bill_split_shares', 'car_service_items', 'tax_relief_receipts']) {
            assert.deepEqual((await sql`SELECT user_id FROM ${sql(table)}`).map((r) => r.user_id), [2], `${table} cascades`);
        }
    });
    await trial(() => refused(sql`DELETE FROM trips WHERE id = ${own[1].trips}`, '23503', 'a trip in use'));

    // Bad rows from before: all listed at once, and nothing is changed.
    await sql.unsafe(`
        ALTER TABLE expenses DROP CONSTRAINT expenses_trip_id_owner, ALTER COLUMN user_id DROP NOT NULL;
        ALTER TABLE workouts ALTER COLUMN user_id DROP NOT NULL;
        ALTER TABLE telegram_receipts ALTER COLUMN user_id DROP NOT NULL`);
    await sql`UPDATE expenses SET trip_id = ${own[2].trips} WHERE id = ${own[1].expenses}`;
    await insert('workouts', { date: '2026-01-02', exercise: 'old' });
    await insert('telegram_receipts', { ...ROWS.telegram_receipts({}, 1), message_id: 2 });
    await insert('telegram_receipts', { ...ROWS.telegram_receipts({}, 1), message_id: 3, telegram_user_id: 999 });
    await assert.rejects(sql.unsafe(migration), (e) => {
        for (const text of ['workouts: 1 row', 'telegram_receipts: 1 row', "expenses.trip_id: 1 row(s) linked to another account's trips"]) assert(e.message.includes(text), e.message);
        return true;
    });
    await sql.unsafe('ROLLBACK');
    assert.deepEqual((await nullable()).sort(), ['expenses', 'telegram_receipts', 'workouts']);
    await sql`DELETE FROM workouts WHERE user_id IS NULL`;
    await sql`DELETE FROM telegram_receipts WHERE telegram_user_id = 999`;
    await sql`UPDATE expenses SET trip_id = NULL WHERE id = ${own[1].expenses}`;
    await sql.unsafe(migration);
    assert.deepEqual(await nullable(), []);
    assert.equal((await sql`SELECT user_id FROM telegram_receipts WHERE message_id = 2`)[0].user_id, 1);
    console.log(`PASS: owner required on ${tables.length} tables, ${between.length} links refuse another account's row, deletes, reruns, optional tables and the report of bad rows`);
} finally {
    await sql.unsafe('ROLLBACK').catch(() => {});
    await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await sql.end();
}
