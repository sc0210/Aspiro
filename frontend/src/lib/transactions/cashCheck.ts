/** What the user says they really have, against the cash on the books (TWD). */

export interface CashAccount {
    id: string;
    name: string;
    /** A bare amount as typed; '' until filled in. */
    amount: string;
    /** card: an unpaid bill. Its purchases are already on the books, the bank has not paid them yet. */
    kind: 'cash' | 'card';
}

export interface CashCheckPrefs {
    accounts: CashAccount[];
    /** The last day the books and the accounts agreed (YYYY-MM-DD). */
    matchedOn?: string;
}

/** Stored text is not trusted: whatever does not fit is dropped. */
export function coerceCashCheckPrefs(raw: unknown): CashCheckPrefs {
    const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const accounts = (Array.isArray(p.accounts) ? p.accounts : []).filter((a): a is CashAccount =>
        !!a && typeof a.id === 'string' && typeof a.name === 'string' && typeof a.amount === 'string'
        && Number.isFinite(Number(a.amount)) && (a.kind === 'cash' || a.kind === 'card'));
    const matchedOn = typeof p.matchedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.matchedOn)
        && !Number.isNaN(Date.parse(p.matchedOn)) ? p.matchedOn : undefined;
    return { accounts, ...(matchedOn ? { matchedOn } : {}) };
}

export interface CashComparison {
    /** Every account, less the card bills still to be paid. */
    actual: number;
    /** What the accounts should hold: the books, less what partners still owe (their share left your bank, not your books). */
    expected: number;
    /** actual − expected, in whole dollars. */
    gap: number;
}

export function compareCash(
    accounts: CashAccount[],
    book: { life: number; emergency: number; held: number },
    /** > 0 partners owe the user, < 0 the user owes them. */
    partners: number,
): CashComparison {
    const actual = accounts.reduce((sum, a) => sum + (a.kind === 'card' ? -1 : 1) * (Number(a.amount) || 0), 0);
    const expected = book.life + book.emergency + book.held - partners;
    // `|| 0`: a rounded −0.4 is −0, which reads as "−0".
    return { actual, expected, gap: Math.round(actual - expected) || 0 };
}
