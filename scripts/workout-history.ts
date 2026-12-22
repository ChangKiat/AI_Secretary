import 'dotenv/config';
import { getWorkoutHistoryGrouped } from '../src/services/gymService';
import { runAsOwner } from '../src/services/userService';
import { closeDb } from '../src/db/client';

async function main() {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 21);
    const grouped = await getWorkoutHistoryGrouped(
        start.toISOString().slice(0, 10),
        end.toISOString().slice(0, 10)
    );
    console.log(JSON.stringify(grouped, null, 2));
    await closeDb();
    process.exit(0);
}

runAsOwner(main).catch(async (err) => {
    console.error('Workout history failed:', err);
    await closeDb();
    process.exit(1);
});
