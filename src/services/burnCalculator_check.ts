import { burnFromReportedCalories, estimateBurn } from './burnCalculator';

function assert(condition: boolean, message: string) {
    if (!condition) throw new Error(message);
}

const reported = burnFromReportedCalories(229);
assert(reported.caloriesBurned === 229, 'reported calories should be kept');
assert(reported.fatBurnG > 0, 'fat burn should derive from reported calories');

const estimated = estimateBurn('plank', 0.75, 3, undefined, undefined, 70);
assert(estimated != null && estimated.caloriesBurned < 229, 'plank estimate should be below machine 229');

const burn = (exercise: string, min?: number, sets?: number, reps?: number, kg?: number) =>
    estimateBurn(exercise, min, sets, reps, kg, 86.2)!.caloriesBurned;
const same = (a: number, b: number, message: string) => assert(a === b, `${message}: ${a} and ${b}`);

// A lift without sets or reps counts as 3 x 10, not as 45 minutes.
same(burn('Leg press', undefined, undefined, undefined, 50), burn('Leg press', undefined, 3, 10, 50), 'usual sets and reps');
same(burn('Barbell row', undefined, 6, undefined, 20), burn('Barbell row', undefined, 6, 10, 20), 'usual reps');
same(burn('Sit up', undefined, undefined, 20), burn('Sit up', undefined, 3, 20), 'usual sets');
assert(burn('Pull up', undefined, undefined, undefined, -73) < 100, 'an assisted lift is still one lift');
const legDay = ['Leg Press', 'Squat', 'Hip Abduction', 'Calf Raise', 'Seated Leg Curl', 'Leg Extension', 'Lunge'];
assert(legDay.reduce((sum, name) => sum + burn(name, undefined, undefined, undefined, 50), 0) < 600, 'a leg day is no marathon');

// Names that only look like cardio.
same(burn('Bicycle Crunches'), burn('Crunches'), 'bicycle crunches are crunches');
same(burn('Crunches', undefined, 4, 12), burn('Leg raise', undefined, 4, 12), 'crunches are not a run');
same(burn('Seated row'), burn('Lat pulldown'), 'a seated row is a lift');
same(burn('Walking lunges'), burn('Lunge'), 'walking lunges are lunges');
same(burn('Pull-ups'), burn('pull up'), 'spelling');

// Cardio keeps its time, or 45 minutes when none was given.
same(burn('Treadmill', 25.9), Math.round((9 * 86.2 * 25.9) / 60), 'timed cardio');
same(burn('Stair climber', 28.13, 3, 10), burn('Stair climber', 28.13), 'time wins over sets');
same(burn('Row', 20), burn('Rowing machine', 20), 'a timed row is the machine');
same(burn('Badminton'), burn('Badminton', 45), 'an activity without a time');
for (const name of ['Cross trainer', 'Spin class', 'Crossfit', 'MMA', 'Golf', 'Parkrun', 'Weightlifting', 'Strength', 'Leg day'])
    same(burn(name), burn(name, 45), 'an activity without a time');
same(burn('Tennis', undefined, 3), burn('Tennis', 45), 'sets of a match');
for (const name of ['Barbell rowing', 'Upright rowing', 'Seated cable rowing', "Farmer's walk", 'Lateral band walk', 'Hammer Strength press', 'Hamstring stretch'])
    assert(burn(name) < 100, `${name} is one exercise`);
same(burn('Gym'), burn('Gym', 45), 'a whole session in one line');
assert(estimateBurn('Squat', undefined, 3, 10, 20, null) === null, 'no estimate without body weight');

console.log('burnCalculator_check: ok');
