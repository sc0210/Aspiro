'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * SSR-safe media-query hook. Returns `null` on the server and while hydrating (so
 * the two agree), then the live match state; a page opened later has it at once.
 * Callers should treat `null` as "not yet known" and render a neutral state.
 */
function useMediaQuery(query: string): boolean | null {
    const subscribe = useCallback((onChange: () => void) => {
        const mql = window.matchMedia(query);
        mql.addEventListener('change', onChange);
        return () => mql.removeEventListener('change', onChange);
    }, [query]);
    return useSyncExternalStore<boolean | null>(subscribe, () => window.matchMedia(query).matches, () => null);
}

/** True below Tailwind's `md` breakpoint (< 768px) — i.e. phone territory. */
export function useIsMobile(): boolean | null {
    return useMediaQuery('(max-width: 767px)');
}

/** True from Tailwind's `xl` breakpoint: room for two columns beside the sidebar. */
export function useIsWide(): boolean | null {
    return useMediaQuery('(min-width: 1280px)');
}
