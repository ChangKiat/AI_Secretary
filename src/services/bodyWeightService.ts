import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { requireDb } from '../db/client';
import { currentUserId, ownedBy } from '../db/owner';
import { bodyWeightLogs, userSettings } from '../db/schema';
import { getOrCreateUserSettings } from './nutritionService';

export interface BodyWeightLogEntry {
    id: number;
    date: string;
    weightKg: number;
}

function parseLog(row: typeof bodyWeightLogs.$inferSelect): BodyWeightLogEntry {
    return {
        id: row.id,
        date: row.date,
        weightKg: parseFloat(row.weightKg),
    };
}

async function syncLatestBodyWeight(): Promise<number | null> {
    const db = requireDb();
    const latest = await db
        .select()
        .from(bodyWeightLogs)
        .where(ownedBy(bodyWeightLogs))
        .orderBy(desc(bodyWeightLogs.date), desc(bodyWeightLogs.id))
        .limit(1);

    const weightKg = latest[0] ? parseFloat(latest[0].weightKg) : null;
    await getOrCreateUserSettings();
    await db
        .update(userSettings)
        .set({ bodyWeightKg: weightKg != null ? String(weightKg) : null })
        .where(ownedBy(userSettings));
    return weightKg;
}

export async function listBodyWeightLogs(
    start?: string,
    end?: string
): Promise<BodyWeightLogEntry[]> {
    const db = requireDb();
    const rows = await db
        .select()
        .from(bodyWeightLogs)
        .where(
            and(
                ownedBy(bodyWeightLogs),
                start ? gte(bodyWeightLogs.date, start) : undefined,
                end ? lte(bodyWeightLogs.date, end) : undefined
            )
        )
        .orderBy(asc(bodyWeightLogs.date));

    return rows.map(parseLog);
}

export async function getRecentBodyWeightLogs(
    limit = 2
): Promise<BodyWeightLogEntry[]> {
    const db = requireDb();
    const rows = await db
        .select()
        .from(bodyWeightLogs)
        .where(ownedBy(bodyWeightLogs))
        .orderBy(desc(bodyWeightLogs.date), desc(bodyWeightLogs.id))
        .limit(limit);
    return rows.map(parseLog);
}

export async function upsertBodyWeightLog(
    date: string,
    weightKg: number
): Promise<BodyWeightLogEntry> {
    const db = requireDb();
    const existing = await db
        .select()
        .from(bodyWeightLogs)
        .where(
            and(
                ownedBy(bodyWeightLogs),
                eq(bodyWeightLogs.date, date)
            )
        )
        .limit(1);

    let row: typeof bodyWeightLogs.$inferSelect;
    if (existing[0]) {
        const updated = await db
            .update(bodyWeightLogs)
            .set({ weightKg: String(weightKg) })
            .where(and(ownedBy(bodyWeightLogs), eq(bodyWeightLogs.id, existing[0].id)))
            .returning();
        row = updated[0];
    } else {
        const inserted = await db
            .insert(bodyWeightLogs)
            .values({
                userId: currentUserId(),
                date,
                weightKg: String(weightKg),
            })
            .returning();
        row = inserted[0];
    }

    await syncLatestBodyWeight();
    return parseLog(row);
}

export async function deleteBodyWeightLog(
    id: number
): Promise<boolean> {
    const db = requireDb();
    const result = await db
        .delete(bodyWeightLogs)
        .where(
            and(eq(bodyWeightLogs.id, id), ownedBy(bodyWeightLogs))
        )
        .returning({ id: bodyWeightLogs.id });

    if (result.length === 0) return false;
    await syncLatestBodyWeight();
    return true;
}
