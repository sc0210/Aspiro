'use client';

import { Suspense } from 'react';
import { AddTransactionForm } from '@/components/transactions/AddTransactionForm';

// useSearchParams needs a Suspense boundary on a statically rendered route.
export default function AddInvestmentPage() {
  return (
    <Suspense>
      <AddTransactionForm investmentOnly />
    </Suspense>
  );
}
