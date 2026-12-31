'use client';

import dynamic from 'next/dynamic';
import type { PortfolioModalsState } from '@/hooks/portfolio/usePortfolioModals';

// All modals are heavy (400-800 lines each, pull in form libraries + Recharts).
// Lazy-loading them means their JS is only fetched when the user first opens a modal,
// saving ~120 KB from the portfolio page's initial bundle.
const ImportExportModal = dynamic(
  () => import('@/components/portfolio/ImportExportModal').then(m => ({ default: m.ImportExportModal })),
  { ssr: false }
);
const EditGoalModal = dynamic(
  () => import('@/components/goals/EditGoalModal').then(m => ({ default: m.EditGoalModal })),
  { ssr: false }
);
const ContributeModal = dynamic(
  () => import('@/components/goals/ContributeModal').then(m => ({ default: m.ContributeModal })),
  { ssr: false }
);

interface PortfolioModalsContainerProps {
  /** Modals state from usePortfolioModals */
  modals: PortfolioModalsState;
  /** Callback when portfolio data needs to be refreshed */
  onRefreshPortfolio: () => void;
  /** Raw holdings list passed to ImportExportModal for export */
  rawHoldings?: unknown[];
}

/**
 * Portfolio modals container component
 *
 * Centralized container for all portfolio-related modals.
 * This component conditionally renders modals based on the modal state
 * from usePortfolioModals hook.
 */
export function PortfolioModalsContainer({
  modals,
  onRefreshPortfolio,
  rawHoldings = [],
}: PortfolioModalsContainerProps) {
  return (
    <>
      {/* Import/Export Modal */}
      {modals.modals.importExport && (
        <ImportExportModal
          holdings={rawHoldings as never[]}
          onClose={() => modals.closeModal('importExport')}
          onImportSuccess={() => {
            modals.closeModal('importExport');
            onRefreshPortfolio();
          }}
          onPartialImport={onRefreshPortfolio}
        />
      )}

      {/* Edit Goal Modal */}
      {modals.modalData.editingGoal && (
        <EditGoalModal
          goal={modals.modalData.editingGoal as never}
          isOpen={!!modals.modalData.editingGoal}
          onClose={() => {
            modals.closeModal('editGoal');
            onRefreshPortfolio();
          }}
        />
      )}

      {/* Contribute to Goal Modal */}
      {modals.modalData.contributeGoal && (
        <ContributeModal
          isOpen={!!modals.modalData.contributeGoal}
          onClose={() => {
            modals.closeModal('contributeGoal');
            onRefreshPortfolio();
          }}
          goalId={modals.modalData.contributeGoal?.id || ''}
          goalTitle={modals.modalData.contributeGoal?.title || ''}
          currentAmount={modals.modalData.contributeGoal?.currentAmount || 0}
          targetAmount={modals.modalData.contributeGoal?.targetAmount || 0}
          currency={modals.modalData.contributeGoal?.currency || 'TWD'}
          reservedAmount={Number(modals.modalData.contributeGoal?.reservedAmount ?? 0)}
        />
      )}
    </>
  );
}
