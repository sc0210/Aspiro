export function formatMonth(monthStr: string, locale = 'en-US'): string {
    const [year, month] = monthStr.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

export function formatMonthShort(monthStr: string, locale = 'en-US'): string {
    const [year, month] = monthStr.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString(locale, { month: 'short' });
}
