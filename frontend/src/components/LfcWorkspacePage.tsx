import React, { useEffect, useState } from 'react';
import { ClipboardList, Flame } from 'lucide-react';
import { AuthSession } from '../types';
import { LfcPlanAndPackingPage } from './LfcPlanAndPackingPage';
import { LfcPouringMobilePage } from './LfcPouringMobilePage';

export interface LfcWorkspacePageProps {
  session: AuthSession;
  initialSubTab?: 'packing' | 'pouring';
  initialFlaskId?: number | null;
  initialDate?: string | null;
  initialShiftCode?: string | null;
  onClearInitialFlask?: () => void;
  onSwitchToBm0402?: (reportDate: string, shiftCode: string) => void;
}

type LfcSubTabKey = 'packing' | 'pouring';

function resolveDefaultSubTab(
  initialSubTab?: LfcSubTabKey,
  initialFlaskId?: number | null,
): LfcSubTabKey {
  if (initialSubTab) return initialSubTab;
  if (initialFlaskId != null) return 'pouring';
  if (typeof window !== 'undefined' && window.innerWidth < 768) return 'pouring';
  return 'packing';
}

export const LfcWorkspacePage: React.FC<LfcWorkspacePageProps> = ({
  session,
  initialSubTab,
  initialFlaskId,
  initialDate,
  initialShiftCode,
  onClearInitialFlask,
  onSwitchToBm0402,
}) => {
  const [subTab, setSubTab] = useState<LfcSubTabKey>(() =>
    resolveDefaultSubTab(initialSubTab, initialFlaskId),
  );
  const [pouringJump, setPouringJump] = useState<{
    flaskId: number | null;
    reportDate: string | null;
    shiftCode: string | null;
  }>(() => ({
    flaskId: initialFlaskId ?? null,
    reportDate: initialDate ?? null,
    shiftCode: initialShiftCode ?? null,
  }));
  const [sharedDate, setSharedDate] = useState<string>(initialDate || '');
  const [sharedShiftCode, setSharedShiftCode] = useState<string>(initialShiftCode || '');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    } else if (initialFlaskId != null) {
      setSubTab('pouring');
    }
  }, [initialSubTab, initialFlaskId]);

  useEffect(() => {
    if (initialDate) setSharedDate(initialDate);
    if (initialShiftCode) setSharedShiftCode(initialShiftCode);
    if (initialFlaskId != null || initialDate || initialShiftCode) {
      setPouringJump({
        flaskId: initialFlaskId ?? null,
        reportDate: initialDate ?? null,
        shiftCode: initialShiftCode ?? null,
      });
    }
  }, [initialFlaskId, initialDate, initialShiftCode]);

  const handleDateShiftChange = (d: string, s: string) => {
    setSharedDate(d);
    setSharedShiftCode(s);
  };

  const handleClearJump = () => {
    setPouringJump((prev) => ({ ...prev, flaskId: null }));
    onClearInitialFlask?.();
  };

  return (
    <div className="space-y-4">
      <div
        className="vico-no-print flex flex-wrap items-center justify-between gap-3 border-b"
        style={{ borderColor: 'var(--vico-border)' }}
      >
        <div
          className="flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Vận hành Bãi rót LFC"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'packing'}
            onClick={() => setSubTab('packing')}
            className="min-h-[44px] flex items-center gap-2 pb-2.5 pt-1 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors"
            style={{
              borderBottomColor: subTab === 'packing' ? 'var(--vico-primary)' : 'transparent',
              color: subTab === 'packing' ? 'var(--vico-primary-text)' : 'var(--vico-text-muted)',
              fontWeight: subTab === 'packing' ? 600 : 500,
            }}
          >
            <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Kế hoạch &amp; Xếp thùng</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'pouring'}
            onClick={() => setSubTab('pouring')}
            className="min-h-[44px] flex items-center gap-2 pb-2.5 pt-1 -mb-px border-b-2 text-[13.5px] whitespace-nowrap transition-colors"
            style={{
              borderBottomColor: subTab === 'pouring' ? 'var(--vico-primary)' : 'transparent',
              color: subTab === 'pouring' ? 'var(--vico-primary-text)' : 'var(--vico-text-muted)',
              fontWeight: subTab === 'pouring' ? 600 : 500,
            }}
          >
            <Flame className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Bãi rót 1 chạm</span>
          </button>
        </div>
      </div>

      {subTab === 'packing' ? (
        <LfcPlanAndPackingPage
          session={session}
          controlledDate={sharedDate || undefined}
          controlledShiftCode={sharedShiftCode || undefined}
          onDateShiftChange={handleDateShiftChange}
          onOpenMobilePouring={(reportDate, shiftCode) => {
            setSharedDate(reportDate);
            setSharedShiftCode(shiftCode);
            setPouringJump({ flaskId: 0, reportDate, shiftCode });
            setSubTab('pouring');
          }}
          onSwitchToBm0402={onSwitchToBm0402}
        />
      ) : (
        <LfcPouringMobilePage
          session={session}
          initialFlaskId={pouringJump.flaskId}
          initialDate={sharedDate || pouringJump.reportDate}
          initialShiftCode={sharedShiftCode || pouringJump.shiftCode}
          onDateShiftChange={handleDateShiftChange}
          onClearInitialFlask={handleClearJump}
        />
      )}
    </div>
  );
};
