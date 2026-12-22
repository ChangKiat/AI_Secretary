// Fails when a query on an owned table does not say whose rows it means.
//   node scripts/check-ownership.mjs [folder ...]     (default: src)
// Each Drizzle select / join / update / delete on a table in OWNED needs ownedBy(<table>) in the
// same query, and each insert needs a userId. For a select, update or delete it must be in
// where(): in a left join's condition it would not limit the rows. Raw SQL needs `user_id = `.
// Every table with a user_id belongs in OWNED.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const OWNED = {
    expenses: 'expenses',
    paymentAccounts: 'payment_accounts',
    budgets: 'budgets',
    incomes: 'incomes',
    trips: 'trips',
    fixedExpenses: 'fixed_expenses',
    loanPayments: 'loan_payments',
    interestSchedules: 'interest_schedules',
    investmentInstruments: 'investment_instruments',
    investmentEvents: 'investment_events',
    investmentLots: 'investment_lots',
    carServiceVisits: 'car_service_visits',
    carServiceItems: 'car_service_items',
    taxReliefClaims: 'tax_relief_claims',
    taxReliefReceipts: 'tax_relief_receipts',
    taxReliefDocuments: 'tax_relief_documents',
    assets: 'assets',
    workouts: 'workouts',
    meals: 'meals',
    userSettings: 'user_settings',
    bodyWeightLogs: 'body_weight_logs',
    dailyActivityLogs: 'daily_activity_logs',
    scheduledJobRuns: 'scheduled_job_runs',
    schedulerSettings: 'scheduler_settings',
    telegramReceipts: 'telegram_receipts',
};
const READS = new Set(['from', 'innerJoin', 'leftJoin', 'rightJoin', 'fullJoin', 'update', 'delete']);

const folders = process.argv.slice(2);
if (folders.length === 0) folders.push('src');
const files = folders.flatMap((folder) =>
    readdirSync(folder, { recursive: true })
        .map((name) => join(folder, String(name)))
        .filter((name) => name.endsWith('.ts') && !name.endsWith('_check.ts') && !name.includes('node_modules'))
);

/** Goes up from `x.from(table)` to the end of its call chain: `x.from(table).where(...).limit(1)`. */
function wholeQuery(node) {
    let top = node;
    while (
        (ts.isPropertyAccessExpression(top.parent) && top.parent.expression === top) ||
        (ts.isCallExpression(top.parent) && top.parent.expression === top)
    ) top = top.parent;
    return top;
}

/** The arguments of every where() in the query's own call chain. */
function whereText(node, source) {
    let text = '';
    for (let call = wholeQuery(node); call; call = call.expression) {
        if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'where') {
            text += `.where(${call.arguments.map((arg) => arg.getText(source)).join()})`;
        }
    }
    return text;
}

/** `text`, plus the initialiser of any plain variable passed to where(), such as `dateRange`. */
function withVariables(text, node, source) {
    let scope = node;
    while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent;
    for (const [, name] of text.matchAll(/\.where\(\s*(\w+)\s*\)/g)) {
        const visit = (child) => {
            if (ts.isVariableDeclaration(child) && child.name.getText(source) === name && child.initializer) {
                text += child.initializer.getText(source);
            }
            ts.forEachChild(child, visit);
        };
        visit(scope);
    }
    return text;
}

const problems = [];
let checked = 0;
for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const report = (node, message) => {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        problems.push(`${file}:${line + 1} ${message}`);
    };
    const visit = (node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments[0]) {
            const method = node.expression.name.text;
            const table = node.arguments[0].getText(source);
            if (Object.hasOwn(OWNED, table)) {
                if (READS.has(method)) {
                    checked++;
                    const text = method.endsWith('Join') ? wholeQuery(node).getText(source) : whereText(node, source);
                    if (!withVariables(text, node, source).includes(`ownedBy(${table})`)) report(node, `${method}(${table}) without ownedBy(${table})`);
                } else if (method === 'insert') {
                    checked++;
                    if (!/userId:\s*currentUserId\(\)/.test(wholeQuery(node).getText(source))) report(node, `insert(${table}) without userId: currentUserId()`);
                }
            }
        }
        if (ts.isTaggedTemplateExpression(node)) {
            const text = node.template.getText(source);
            const readsNothing = /\blimit 0\s*`$/i.test(text); // a schema check
            for (const [table, name] of Object.entries(OWNED)) {
                if (!new RegExp(`\\b(from|join|update|into)\\s+(${name}\\b|\\$\\{${table}\\})`, 'i').test(text) || readsNothing) continue;
                checked++;
                if (!/(?<![a-z_])user_id\s*=/.test(text) && !text.includes(`ownedBy(${table})`)) report(node, `raw SQL on ${name} without user_id = ...`);
            }
        }
        // db.query.<table>.findFirst() has no where() to inspect: use select().
        if (ts.isPropertyAccessExpression(node) && Object.hasOwn(OWNED, node.name.text) && /\bquery$/.test(node.expression.getText(source))) {
            checked++;
            report(node, `query.${node.name.text}: use select() with ownedBy(${node.name.text})`);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
}
if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`${problems.length} of ${checked} queries are not limited to the current user.`);
    process.exit(1);
}
console.log(`Ownership check passed: ${checked} queries on ${Object.keys(OWNED).join(', ')}.`);
