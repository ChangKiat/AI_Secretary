import { and, asc, eq } from 'drizzle-orm';
import { requireDb } from '../db/client';
import { currentUserId, ownedBy, perUser } from '../db/owner';
import { budgets } from '../db/schema';

export interface ExpenseCategory {
    category: string;
    monthlyBudget: number;
}

/** Added for each user on first use. */
export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategory[] = [
    { category: 'Drink', monthlyBudget: 200 },
    { category: 'Entertainment', monthlyBudget: 300 },
    { category: 'Food', monthlyBudget: 800 },
    { category: 'Shopping', monthlyBudget: 500 },
    { category: 'Transport', monthlyBudget: 370 },
    { category: 'Loan', monthlyBudget: 1000 },
    { category: 'Investment', monthlyBudget: 1000 },
    { category: 'Insurance', monthlyBudget: 1000 },
    { category: 'Utility', monthlyBudget: 1000 },
    { category: 'Travel', monthlyBudget: 1000 },
    { category: 'Bank charges', monthlyBudget: 50 },
    { category: 'Other', monthlyBudget: 1000 },
];

const ALIAS_MAP: Record<string, string> = {
    general: 'Other',
    others: 'Other',
    'fixed expense': 'Other',
    housing: 'Utility',
    rent: 'Utility',
    utilities: 'Utility',
    subscription: 'Entertainment',
    subscriptions: 'Entertainment',
};

const cache = perUser(() => ({
    categories: [] as ExpenseCategory[],
    byLower: new Map<string, string>(),
    description: '',
}));

function applyCache(categories: ExpenseCategory[]): ExpenseCategory[] {
    const state = cache();
    state.categories = categories;
    state.byLower = new Map(categories.map((c) => [c.category.toLowerCase(), c.category]));
    state.description = `Must be one of: ${categories.map((c) => c.category).join(', ')}. Default to Other if unclear.`;
    return categories;
}

export async function loadExpenseCategories(): Promise<ExpenseCategory[]> {
    const db = requireDb();
    let rows = await db.select().from(budgets).where(ownedBy(budgets)).orderBy(asc(budgets.category));

    if (rows.length === 0) {
        await db.insert(budgets).values(
            DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
                userId: currentUserId(),
                category: c.category,
                monthlyBudget: String(c.monthlyBudget),
                currency: 'MYR',
            }))
        ).onConflictDoNothing();
        rows = await db.select().from(budgets).where(ownedBy(budgets)).orderBy(asc(budgets.category));
    }

    return applyCache(
        rows.map((row) => ({
            category: row.category,
            monthlyBudget: parseFloat(row.monthlyBudget),
        }))
    );
}

export function getExpenseCategories(): ExpenseCategory[] {
    return cache().categories;
}

export function getExpenseCategoryNames(): string[] {
    return cache().categories.map((c) => c.category);
}

export function getExpenseCategoryDescription(): string {
    return cache().description || 'Use a valid expense category.';
}

export function resolveCategory(input?: string): string {
    const { byLower } = cache();
    const fallback = byLower.get('other') ?? 'Other';
    const trimmed = input?.trim();
    if (!trimmed) return fallback;

    const lower = trimmed.toLowerCase();
    // The user's own category first: someone with a "Rent" budget means that one, not Utility.
    const own = byLower.get(lower);
    if (own) return own;
    const alias = ALIAS_MAP[lower];
    if (alias) return byLower.get(alias.toLowerCase()) ?? alias;
    return fallback;
}

function titleCaseCategory(name: string): string {
    return name
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}

export async function upsertBudget(
    category: string,
    monthlyBudget: number
): Promise<{ category: string; monthlyBudget: number; created: boolean }> {
    if (!(monthlyBudget > 0)) {
        throw new Error('monthlyBudget must be greater than 0');
    }

    const trimmed = category.trim();
    if (!trimmed) throw new Error('category is required');

    const existingCanonical = cache().byLower.get(trimmed.toLowerCase());
    const canonical = existingCanonical ?? titleCaseCategory(trimmed);
    const created = !existingCanonical;

    const db = requireDb();
    if (created) {
        await db.insert(budgets).values({
            userId: currentUserId(),
            category: canonical,
            monthlyBudget: String(monthlyBudget),
            currency: 'MYR',
        });
    } else {
        await db
            .update(budgets)
            .set({ monthlyBudget: String(monthlyBudget) })
            .where(and(ownedBy(budgets), eq(budgets.category, canonical)));
    }

    await loadExpenseCategories();
    return { category: canonical, monthlyBudget, created };
}

export function getBudgets(): ExpenseCategory[] {
    return getExpenseCategories();
}

// ponytail self-check: validation without DB
if (require.main === module) {
    (async () => {
        let rejected = false;
        try {
            await upsertBudget('Food', 0);
        } catch {
            rejected = true;
        }
        if (!rejected) throw new Error('expected invalid amount rejection');
        if (titleCaseCategory('health care') !== 'Health Care') {
            throw new Error('titleCaseCategory failed');
        }
        applyCache([]);
        if (resolveCategory('rent') !== 'Utility') throw new Error('alias without an own category');
        applyCache(['Other', 'Rent', 'Utility'].map((category) => ({ category, monthlyBudget: 1 })));
        if (resolveCategory('rent') !== 'Rent' || resolveCategory('housing') !== 'Utility' || resolveCategory('x') !== 'Other') {
            throw new Error('own category must win over an alias');
        }
        console.log('expenseCategories budget self-check ok');
    })().catch((e) => {
        console.error(e);
        process.exit(1);
    });
}
