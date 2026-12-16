/** YYYY-MM-DD in Malaysia time, `offsetDays` from today. */
export function klIsoDate(offsetDays = 0): string {
    return klIsoDateOf(new Date(Date.now() + offsetDays * 86_400_000));
}

/** YYYY-MM-DD in Malaysia time for a given moment. */
export function klIsoDateOf(date: Date): string {
    return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
}
