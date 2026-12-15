import React from 'react';

export type QuickDatePresetKey = 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'THIS_YEAR';

export interface QuickDatePresetRange {
  key: QuickDatePresetKey;
  label: string;
  from: string;
  to: string;
}

/** Format a Date into YYYY-MM-DD using local calendar components (avoiding UTC shifts). */
export function formatLocalIsoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Compute local calendar ranges for Hôm nay, Tuần này (T2–CN), Tháng này, and Năm nay. */
export function getQuickDatePresetRanges(now: Date = new Date()): QuickDatePresetRange[] {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  const today = formatLocalIsoDate(new Date(year, month, day));

  const dow = now.getDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(year, month, day + diffToMonday);
  const sunday = new Date(year, month, day + diffToMonday + 6);

  const monthStart = new Date(year, month, 1);
  const monthEnd = new Date(year, month + 1, 0);

  return [
    {
      key: 'TODAY',
      label: 'Hôm nay',
      from: today,
      to: today,
    },
    {
      key: 'THIS_WEEK',
      label: 'Tuần này',
      from: formatLocalIsoDate(monday),
      to: formatLocalIsoDate(sunday),
    },
    {
      key: 'THIS_MONTH',
      label: 'Tháng này',
      from: formatLocalIsoDate(monthStart),
      to: formatLocalIsoDate(monthEnd),
    },
    {
      key: 'THIS_YEAR',
      label: 'Năm nay',
      from: `${year}-01-01`,
      to: `${year}-12-31`,
    },
  ];
}

interface QuickDatePresetBarProps {
  dateFrom: string;
  dateTo: string;
  onSelectRange: (from: string, to: string, preset: QuickDatePresetKey | null) => void;
  label?: string;
}

/** Segmented quick-date preset bar (Hôm nay, Tuần này, Tháng này, Năm nay). */
export const QuickDatePresetBar: React.FC<QuickDatePresetBarProps> = ({
  dateFrom,
  dateTo,
  onSelectRange,
  label = 'Lọc nhanh',
}) => {
  const presets = getQuickDatePresetRanges();

  return (
    <div>
      <span className="block text-[11px] font-semibold text-slate-600 mb-1">
        {label}
      </span>
      <div
        role="group"
        aria-label="Bộ lọc nhanh theo thời gian"
        className="flex flex-wrap items-center rounded-lg border border-slate-300 bg-[#F9FAFB] p-0.5 gap-0.5"
      >
        {presets.map((p) => {
          const active = Boolean(
            dateFrom && dateTo && dateFrom === p.from && dateTo === p.to,
          );
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                const live = getQuickDatePresetRanges(new Date()).find(
                  (item) => item.key === p.key,
                )!;
                if (active) {
                  onSelectRange('', '', null);
                } else {
                  onSelectRange(live.from, live.to, live.key);
                }
              }}
              className={`min-h-[44px] sm:min-h-0 px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#4F46E5] text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
