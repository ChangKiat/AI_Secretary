import { resolveLogDate } from './toolHandler';

function assertDate(actual: string, expected: string, message: string) {
    if (actual !== expected) throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

const today = '2027-01-01';
const photo = { photoFileId: 'file', photoBuffer: Buffer.from('x') };

assertDate(
    resolveLogDate('2026-12-31', { ...photo, isRepliedPhoto: true, userCaption: 'log this' }, today),
    '2026-12-31',
    "a reply to last year's photo keeps its date"
);
assertDate(
    resolveLogDate('2026-12-31', { ...photo, isRepliedPhoto: true, userCaption: 'log this for today' }, today),
    today,
    'a reply that says today still logs today'
);
assertDate(
    resolveLogDate('2025-01-01', { ...photo, userCaption: 'lunch' }, today),
    today,
    'a new photo with an earlier year is still treated as a misread date'
);
assertDate(
    resolveLogDate('2026-12-31', { isVoiceInput: true }, today),
    today,
    'a voice note with an earlier year is still treated as a misread date'
);

console.log('resolveLogDate_check: ok');
