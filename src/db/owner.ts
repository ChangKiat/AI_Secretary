import { AsyncLocalStorage } from 'node:async_hooks';
import { eq, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * Whose data the current request, bot message or job works on: the immutable users.id, never the
 * Telegram ID (unlinking Telegram must not move data). Every query on an owned table filters with
 * ownedBy(table) and every insert sets userId: currentUserId(); scripts/check-ownership.mjs checks it.
 */
const context = new AsyncLocalStorage<number>();

export function runAsUser<T>(userId: number, fn: () => T): T {
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('Invalid user id');
    return context.run(userId, fn);
}

/** Throws outside runAsUser, so a forgotten context fails instead of reading everyone's rows. */
export function currentUserId(): number {
    const userId = context.getStore();
    if (userId === undefined) throw new Error('No current user: run this inside runAsUser()');
    return userId;
}

export function ownedBy(table: { userId: AnyPgColumn }): SQL {
    return eq(table.userId, currentUserId());
}

/**
 * In-memory state kept apart for each user. Outside runAsUser it is a separate, never loaded state
 * (for self-checks); no real data can end up there, because loading needs a current user.
 */
export function perUser<T>(create: () => T): () => T {
    const states = new Map<number, T>();
    return () => {
        const key = context.getStore() ?? 0;
        let state = states.get(key);
        if (state === undefined) {
            state = create();
            states.set(key, state);
        }
        return state;
    };
}
