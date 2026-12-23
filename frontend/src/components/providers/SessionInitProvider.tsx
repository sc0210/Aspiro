'use client';

import { ReactNode } from 'react';
import { useAuthContext } from '@/contexts/AuthContext';
import { LoadingOverlay } from '@/components/ui/LoadingOverlay';

/**
 * Holds the tree behind a loading overlay until the session status is known,
 * so nothing renders as signed-out for a frame before it resolves.
 */
export function SessionInitProvider({ children }: { children: ReactNode }) {
  const { status } = useAuthContext();

  if (status === 'loading') {
    return <LoadingOverlay isLoading={true} message="Loading..." />;
  }

  return <>{children}</>;
}
