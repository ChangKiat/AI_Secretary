import { requireDb } from '../db/client';
import { ownedBy } from '../db/owner';
import { userSettings } from '../db/schema';
import { getOrCreateUserSettings } from './nutritionService';

export async function getSalaryAfterTax(): Promise<number> {
    const db = requireDb();
    const existing = await db
        .select({ salaryAfterTax: userSettings.salaryAfterTax })
        .from(userSettings)
        .where(ownedBy(userSettings));

    if (existing.length > 0) {
        return parseFloat(existing[0].salaryAfterTax);
    }

    await getOrCreateUserSettings();
    return 0;
}
