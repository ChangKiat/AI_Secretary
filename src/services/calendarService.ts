import { createHmac } from 'crypto';
import { eq } from 'drizzle-orm';
import { google } from 'googleapis';
import { requireDb } from '../db/client';
import { currentUserId } from '../db/owner';
import { users } from '../db/schema';
import { googleAuth } from './googleClient';

const calendar = google.calendar({ version: 'v3', auth: googleAuth });
const TIMEZONE = 'Asia/Kuala_Lumpur';
/** The calendar of the bot's owner (MY_TELEGRAM_CHAT_ID) until they connect one with /calendar. */
const OWNER_CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID || 'primary';

export type CalendarEventSummary = {
    id: string;
    title: string;
    start?: string | null;
    end?: string | null;
};

export type CreatedCalendarEvent = {
    start: string;
    /** Name of the calendar it landed on, when Google gives one. */
    calendarName?: string | null;
    /** On the service account's own calendar (GOOGLE_CALENDAR_ID missing), which the user can't see. */
    onBotPrivateCalendar: boolean;
};

export class CalendarCreateError extends Error {}

export class CalendarNotConnectedError extends CalendarCreateError {
    constructor() {
        super('Your Google Calendar is not connected yet. Send /calendar to set it up.');
    }
}

/** The calendar the current user connected, "server" for the one the owner set on the server, or null. */
export async function getCalendarConnection(): Promise<{ id: string; from: 'user' | 'server' } | null> {
    const [user] = await requireDb()
        .select({ calendarId: users.googleCalendarId, telegramUserId: users.telegramUserId })
        .from(users)
        .where(eq(users.id, currentUserId()))
        .limit(1);
    if (user?.calendarId) return { id: user.calendarId, from: 'user' };
    if (user?.telegramUserId != null && user.telegramUserId === Number(process.env.MY_TELEGRAM_CHAT_ID)) {
        return { id: OWNER_CALENDAR_ID, from: 'server' };
    }
    return null;
}

/** Never falls back to someone else's calendar: throws when the current user has none. */
async function currentCalendarId(): Promise<string> {
    const connection = await getCalendarConnection();
    if (!connection) throw new CalendarNotConnectedError();
    return connection.id;
}

/**
 * Every calendar is reached through the bot's one service account, so knowing a calendar's ID (often
 * just an email address) must not be enough to use it. The person puts this code in the calendar's
 * description, which only someone who manages the calendar can edit. It is not an event, because
 * anyone can place an event on a calendar by sending an invitation.
 */
function calendarProofCode(calendarId: string): string {
    return createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN!)
        .update(`calendar:${currentUserId()}:${calendarId}`)
        .digest('hex')
        .slice(0, 12);
}

export type CalendarConnectResult =
    | { status: 'connected'; name: string }
    /** Not shared, no code, or read-only. One answer for all three, so it does not tell which calendars exist. */
    | { status: 'not_ready'; code: string; botEmail: string | null }
    | { status: 'invalid_id' };

/** Connects a calendar to the current user once it is shared with the bot and carries their code. */
export async function connectCalendar(input: string): Promise<CalendarConnectResult> {
    const calendarId = input.trim();
    // Needs an "@": "primary" would be the service account's own calendar.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(calendarId) || calendarId.length > 254) return { status: 'invalid_id' };
    const code = calendarProofCode(calendarId);
    try {
        const { data } = await calendar.events.list({ calendarId, maxResults: 1 });
        const canWrite = data.accessRole === 'writer' || data.accessRole === 'owner';
        if (canWrite && data.description?.includes(code)) {
            await requireDb().update(users).set({ googleCalendarId: calendarId }).where(eq(users.id, currentUserId()));
            return { status: 'connected', name: data.summary || calendarId };
        }
    } catch (error) {
        const status = (error as { response?: { status?: number } }).response?.status;
        if (status !== 404 && status !== 403) throw error;
    }
    const { client_email: botEmail } = await googleAuth.getCredentials();
    return { status: 'not_ready', code, botEmail: botEmail ?? null };
}

export async function disconnectCalendar(): Promise<void> {
    await requireDb().update(users).set({ googleCalendarId: null }).where(eq(users.id, currentUserId()));
}

function parseEventTime(value: string, label: string): Date {
    const match = typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
    const time = match ? new Date(match[1] ? value : `${value}+08:00`) : new Date(NaN);
    if (!Number.isFinite(time.getTime())) {
        throw new CalendarCreateError(`I need a valid ${label} date and time for the event.`);
    }
    return time;
}

/** Says where the event really went, so a save the user can't see never reads as a success. */
export function formatCalendarEventReply(title: string, event: CreatedCalendarEvent): string {
    const when = new Date(event.start).toLocaleString('en-MY', {
        timeZone: TIMEZONE,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
    });
    if (event.onBotPrivateCalendar) {
        return (
            `⚠️ Not on your calendar\n\n` +
            `"${title}" (${when}) was saved to the bot's private calendar, which you can't see.\n\n` +
            `To fix it, set GOOGLE_CALENDAR_ID to your calendar's ID where the bot runs, restart the bot, and send this event again.`
        );
    }
    const where = event.calendarName ? `your "${event.calendarName}" calendar` : 'your calendar';
    return `📅 Event Scheduled!\n\nAdded "${title}" to ${where}.\n\n🗓️ ${when}`;
}

/** Only Google's status and reason: the whole error holds the person's event. */
function logCalendarError(label: string, error: any): void {
    console.error(label, {
        status: error?.response?.status,
        message: error?.response?.data?.error?.message ?? error?.message,
    });
}

function dayBounds(dateString: string): { timeMin: string; timeMax: string } {
    const startOfDay = new Date(dateString);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(dateString);
    endOfDay.setHours(23, 59, 59, 999);
    return { timeMin: startOfDay.toISOString(), timeMax: endOfDay.toISOString() };
}

function todayYmd(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: TIMEZONE });
}

export async function createCalendarEvent(
    title: string,
    startDateTime: string,
    endDateTime: string,
    description: string = ''
): Promise<CreatedCalendarEvent> {
    const start = parseEventTime(startDateTime, 'start');
    const end = endDateTime
        ? parseEventTime(endDateTime, 'end')
        : new Date(start.getTime() + 60 * 60 * 1000);
    if (end <= start) {
        throw new CalendarCreateError('The event end time must be after its start time.');
    }
    const connection = await getCalendarConnection();
    if (!connection) throw new CalendarNotConnectedError();
    const calendarId = connection.id;

    try {
        const event = {
            summary: title,
            description: description,
            start: {
                dateTime: start.toISOString(),
                timeZone: TIMEZONE,
            },
            end: {
                dateTime: end.toISOString(),
                timeZone: TIMEZONE,
            },
        };

        const response = await calendar.events.insert({
            calendarId,
            requestBody: event,
        });

        const organizer = response.data.organizer;
        return {
            start: response.data.start?.dateTime || start.toISOString(),
            calendarName: organizer?.displayName,
            onBotPrivateCalendar:
                organizer?.email?.endsWith('.gserviceaccount.com') ?? calendarId === 'primary',
        };
    } catch (error) {
        const failure = error as {
            response?: { status?: number; data?: { error?: { message?: string; errors?: { reason?: string }[] } } };
            message?: string;
            code?: string;
        };
        const status = failure.response?.status;
        const details = failure.response?.data?.error;
        const reason = details?.errors?.[0]?.reason;
        console.error('Calendar event creation failed', {
            status, reason, message: details?.message || failure.message, code: failure.code,
        });
        if (reason === 'accessNotConfigured') {
            throw new CalendarCreateError('Enable the Google Calendar API in the bot’s Google Cloud project.');
        }
        if (status === 401 || failure.code === 'ENOENT') {
            throw new CalendarCreateError('Check the bot’s Google credentials on the deployed service.');
        }
        if (status === 404 || (status === 403 && (reason === 'forbidden' || reason === 'requiredAccessLevel'))) {
            throw new CalendarCreateError(
                connection.from === 'server'
                    ? 'Check GOOGLE_CALENDAR_ID on the deployed bot and give its Google service account permission to make changes to that calendar.'
                    : `The bot can’t change your calendar any more. Send /calendar ${calendarId} for the steps to share it again.`
            );
        }
        if (status === 400) {
            throw new CalendarCreateError('Google Calendar rejected the event details. Check the start and end times and try again.');
        }
        throw new CalendarCreateError('I couldn’t confirm the event was created. Check your calendar before trying again.');
    }
}

export async function getSchedule(dateString: string) {
    const calendarId = await currentCalendarId();
    try {
        const { timeMin, timeMax } = dayBounds(dateString);
        const response = await calendar.events.list({
            calendarId,
            timeMin,
            timeMax,
            singleEvents: true,
            orderBy: 'startTime',
        });

        const events = response.data.items || [];

        if (events.length === 0) {
            return 'No events scheduled for this day.';
        }

        return events.map(
            (e): CalendarEventSummary => ({
                id: e.id!,
                title: e.summary || '(no title)',
                start: e.start?.dateTime || e.start?.date,
                end: e.end?.dateTime || e.end?.date,
            })
        );
    } catch (error: any) {
        logCalendarError('Reading the calendar failed', error);
        throw new Error('Failed to fetch schedule.');
    }
}

export async function findCalendarEvents(opts: {
    title: string;
    date?: string;
}): Promise<CalendarEventSummary[]> {
    const date = opts.date || todayYmd();
    const schedule = await getSchedule(date);
    if (typeof schedule === 'string') return [];

    const needle = opts.title.trim().toLowerCase();
    return schedule.filter((e) => e.title.toLowerCase().includes(needle));
}

export async function rescheduleCalendarEvent(
    eventId: string,
    startDateTime: string,
    endDateTime?: string,
    newTitle?: string
) {
    const calendarId = await currentCalendarId();
    try {
        const existing = await calendar.events.get({
            calendarId,
            eventId,
        });

        let end = endDateTime;
        if (!end) {
            const oldStart = existing.data.start?.dateTime;
            const oldEnd = existing.data.end?.dateTime;
            if (oldStart && oldEnd) {
                const durationMs = new Date(oldEnd).getTime() - new Date(oldStart).getTime();
                end = new Date(new Date(startDateTime).getTime() + durationMs).toISOString();
            } else {
                end = new Date(new Date(startDateTime).getTime() + 60 * 60 * 1000).toISOString();
            }
        }

        const response = await calendar.events.patch({
            calendarId,
            eventId,
            requestBody: {
                ...(newTitle ? { summary: newTitle } : {}),
                start: { dateTime: startDateTime, timeZone: TIMEZONE },
                end: { dateTime: end, timeZone: TIMEZONE },
            },
        });

        return {
            id: response.data.id!,
            title: response.data.summary || '(no title)',
            start: response.data.start?.dateTime || response.data.start?.date,
            end: response.data.end?.dateTime || response.data.end?.date,
        } satisfies CalendarEventSummary;
    } catch (error: any) {
        logCalendarError('Calendar event rescheduling failed', error);
        throw new Error('Failed to reschedule the calendar event.');
    }
}

export async function cancelCalendarEvent(eventId: string) {
    const calendarId = await currentCalendarId();
    try {
        await calendar.events.delete({
            calendarId,
            eventId,
        });
    } catch (error: any) {
        logCalendarError('Calendar event cancelling failed', error);
        throw new Error('Failed to cancel the calendar event.');
    }
}
