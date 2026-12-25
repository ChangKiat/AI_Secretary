export interface BurnEstimate {
    caloriesBurned: number;
    fatBurnG: number;
}

type MetEntry = { keywords: string[]; met: number; /** A match has sets too: "3 sets of tennis" are not 3 sets of a lift. */ playedInSets?: boolean };

/** Exercises done in sets. Looked up first, so "walking lunges" are lunges and "bicycle crunches" are crunches. */
const SET_EXERCISES: MetEntry[] = [
    { keywords: ['bench'], met: 6.0 },
    { keywords: ['squat', 'backsquat'], met: 6.0 },
    { keywords: ['deadlift'], met: 6.0 },
    { keywords: ['leg press'], met: 5.5 },
    { keywords: ['shoulder press', 'overhead press', 'ohp'], met: 5.5 },
    { keywords: ['pull up', 'pullup', 'chin up', 'chinup'], met: 8.0 },
    { keywords: ['push up', 'pushup'], met: 8.0 },
    { keywords: ['burpee'], met: 8.0 },
    { keywords: ['plank'], met: 3.5 },
    { keywords: ['crunch', 'ab bike'], met: 5.0 },
    { keywords: ['curl', 'bicep'], met: 3.5 },
    { keywords: ['tricep', 'dip'], met: 4.0 },
    { keywords: ['lunge'], met: 5.0 },
    { keywords: ['leg extension'], met: 4.5 },
    { keywords: ['barbell row', 'dumbbell row', 'cable row', 'upright row', 'bent over row', 't bar row'], met: 5.0 },
    { keywords: ['farmer', 'band walk', 'monster walk', 'crab walk', 'duck walk', 'walkout', 'swimmer', 'hammer strength'], met: 5.0 },
    // One stretch, not "stretching".
    { keywords: ['stretch '], met: 2.5 },
];

/** Things done for a stretch of time, not in sets. */
const ACTIVITIES: MetEntry[] = [
    { keywords: ['run', 'jog', 'parkrun', 'marathon'], met: 9.8 },
    { keywords: ['sprint'], met: 12.5 },
    { keywords: ['walk', 'powerwalk'], met: 3.5 },
    { keywords: ['hike', 'hiking'], met: 6.0 },
    { keywords: ['cycle', 'cycling', 'bike', 'biking', 'bicycle', 'spinning', 'spin class', 'peloton'], met: 7.5 },
    { keywords: ['swim'], met: 8.0 },
    { keywords: ['treadmill'], met: 9.0 },
    { keywords: ['elliptical', 'cross trainer', 'crosstrainer', 'ski erg', 'skierg'], met: 7.0 },
    { keywords: ['rowing', 'rower'], met: 7.0 },
    { keywords: ['stair', 'stepper', 'stepmill'], met: 9.0 },
    { keywords: ['jump rope', 'jumping rope', 'skipping', 'skip rope'], met: 11.0 },
    { keywords: ['hiit', 'interval', 'tabata', 'crossfit'], met: 8.0 },
    { keywords: ['yoga'], met: 3.0 },
    { keywords: ['pilates'], met: 3.5 },
    { keywords: ['stretch'], met: 2.5 },
    { keywords: ['dance', 'dancing', 'zumba', 'aerobic'], met: 6.5 },
    { keywords: ['badminton', 'pickleball', 'padel'], met: 5.5, playedInSets: true },
    { keywords: ['tennis', 'squash'], met: 7.3, playedInSets: true },
    { keywords: ['basketball'], met: 6.5 },
    { keywords: ['football', 'soccer', 'futsal', 'rugby', 'hockey', 'skiing', 'skating'], met: 7.0 },
    { keywords: ['volleyball'], met: 4.0, playedInSets: true },
    { keywords: ['golf', 'cricket', 'kayak'], met: 4.8 },
    { keywords: ['boxing', 'kickboxing', 'muay thai', 'mma', 'bjj', 'jiu jitsu', 'karate', 'judo', 'taekwondo', 'martial arts'], met: 7.5 },
    { keywords: ['climbing', 'bouldering'], met: 7.0 },
    { keywords: ['cardio'], met: 7.0 },
    // A whole session logged as one line.
    {
        keywords: ['gym', 'workout', 'weights', 'lifting', 'weightlifting', 'powerlifting', 'strength', 'weight training', 'resistance training', 'circuit'],
        met: 5.0,
    },
    { keywords: ['leg day', 'push day', 'pull day', 'chest day', 'back day', 'arm day', 'shoulder day'], met: 5.0 },
];

const DEFAULT_TIMED_MET = 4.0;
const DEFAULT_SET_MET = 5.0;
/** For an activity logged without a time. */
const DEFAULT_ACTIVITY_MIN = 45;
/** For an exercise logged without sets or reps, such as "leg press 50kg". */
const DEFAULT_SETS = 3;
const DEFAULT_REPS = 10;
const FAT_OXIDATION_RATIO = 0.35;

/** A keyword counts only at the start of a word: "crunches" has "run" in it. */
function findEntry(entries: MetEntry[], exercise: string): MetEntry | undefined {
    const name = ` ${exercise.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
    return entries.find((entry) => entry.keywords.some((kw) => name.includes(` ${kw}`)));
}

function estimateSetsMin(sets: number, reps: number, weightKg: number): number {
    const restMin = 2;
    const workMinPerSet = 0.5;
    const volumeBonus = Math.min(15, (sets * reps * Math.max(0, weightKg)) / 500);
    return Math.min(90, sets * (workMinPerSet + restMin) + volumeBonus);
}

function caloriesFromMet(met: number, bodyWeightKg: number, durationMin: number): number {
    const hours = durationMin / 60;
    return Math.round(met * bodyWeightKg * hours);
}

function fatGramsFromCalories(caloriesBurned: number): number {
    return Math.round(((caloriesBurned * FAT_OXIDATION_RATIO) / 9) * 10) / 10;
}

/** Prefer machine/app-reported calories over MET estimate. */
export function burnFromReportedCalories(caloriesBurned: number): BurnEstimate {
    const cal = Math.round(caloriesBurned);
    return { caloriesBurned: cal, fatBurnG: fatGramsFromCalories(cal) };
}

export function estimateBurn(
    exercise: string,
    durationMin?: number,
    sets?: number,
    reps?: number,
    weightKg?: number,
    bodyWeightKg?: number | null
): BurnEstimate | null {
    if (bodyWeightKg == null || bodyWeightKg <= 0) return null;

    const timed = durationMin != null && durationMin > 0;
    const setExercise = findEntry(SET_EXERCISES, exercise);
    // A plain "row" is the machine only when it has a time; "barbell row" and "seated row" are done in sets.
    const activity = setExercise
        ? undefined
        : findEntry(ACTIVITIES, exercise) ?? (timed ? findEntry([{ keywords: ['row'], met: 7.0 }], exercise) : undefined);
    const met = (setExercise ?? activity)?.met ?? (timed ? DEFAULT_TIMED_MET : DEFAULT_SET_MET);

    let minutes: number;
    if (timed) {
        minutes = durationMin;
    } else if (activity && !reps && !weightKg && (!sets || activity.playedInSets)) {
        minutes = DEFAULT_ACTIVITY_MIN;
    } else {
        minutes = estimateSetsMin(sets || DEFAULT_SETS, reps || DEFAULT_REPS, weightKg ?? 0);
    }

    const caloriesBurned = caloriesFromMet(met, bodyWeightKg, minutes);
    const fatBurnG = fatGramsFromCalories(caloriesBurned);

    return { caloriesBurned, fatBurnG };
}

export interface WorkoutBurnInput {
    exercise: string;
    durationMin?: number | null;
    sets?: number | null;
    reps?: number | null;
    /** Heaviest load (last of a progressive "10/20/30" list). */
    topWeightKg?: number | null;
    /** Machine/app-reported calories; used as-is when > 0. */
    caloriesBurned?: number | null;
}

/**
 * One burn rule for Telegram and the Dashboard: reported calories win when > 0,
 * otherwise the MET estimate (null when body weight is unknown).
 */
export function resolveWorkoutBurn(
    input: WorkoutBurnInput,
    bodyWeightKg?: number | null
): BurnEstimate | null {
    if (input.caloriesBurned != null && input.caloriesBurned > 0) {
        return burnFromReportedCalories(input.caloriesBurned);
    }
    return estimateBurn(
        input.exercise,
        input.durationMin ?? undefined,
        input.sets ?? undefined,
        input.reps ?? undefined,
        input.topWeightKg ?? undefined,
        bodyWeightKg
    );
}
