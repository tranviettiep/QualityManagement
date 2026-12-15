import { useCallback, useEffect, useMemo, useState } from 'react';

export interface ColumnVisibilityDef<TKey extends string = string> {
  key: TKey;
  label: string;
  defaultVisible?: boolean;
  locked?: boolean;
}

export function buildDefaultVisibilityMap<TKey extends string>(
  columns: readonly ColumnVisibilityDef<TKey>[],
): Record<TKey, boolean> {
  const map = {} as Record<TKey, boolean>;
  for (const col of columns) {
    map[col.key] = col.locked ? true : col.defaultVisible ?? true;
  }
  return map;
}

export function mergeStoredVisibilityMap<TKey extends string>(
  columns: readonly ColumnVisibilityDef<TKey>[],
  rawStored: unknown,
): Record<TKey, boolean> {
  const base = buildDefaultVisibilityMap(columns);
  if (!rawStored || typeof rawStored !== 'object') return base;
  const record = rawStored as Record<string, unknown>;
  for (const col of columns) {
    if (col.locked) {
      base[col.key] = true;
    } else if (typeof record[col.key] === 'boolean') {
      base[col.key] = record[col.key] as boolean;
    }
  }
  return base;
}

export function useColumnVisibility<TKey extends string>(
  storageKey: string,
  columns: readonly ColumnVisibilityDef<TKey>[],
) {
  const [visibleCols, setVisibleCols] = useState<Record<TKey, boolean>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        return mergeStoredVisibilityMap(columns, JSON.parse(saved));
      }
    } catch {
      // ignore storage errors
    }
    return buildDefaultVisibilityMap(columns);
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(visibleCols));
    } catch {
      // ignore storage errors
    }
  }, [storageKey, visibleCols]);

  const toggleCol = useCallback(
    (key: TKey) => {
      const colDef = columns.find((c) => c.key === key);
      if (colDef?.locked) return;
      setVisibleCols((prev) => ({
        ...prev,
        [key]: !prev[key],
      }));
    },
    [columns],
  );

  const setColVisible = useCallback(
    (key: TKey, visible: boolean) => {
      const colDef = columns.find((c) => c.key === key);
      if (colDef?.locked && !visible) return;
      setVisibleCols((prev) => ({
        ...prev,
        [key]: visible,
      }));
    },
    [columns],
  );

  const resetCols = useCallback(() => {
    setVisibleCols(buildDefaultVisibilityMap(columns));
  }, [columns]);

  const isVisible = useCallback(
    (key: TKey) => Boolean(visibleCols[key]),
    [visibleCols],
  );

  const visibleCount = useMemo(
    () => columns.filter((c) => visibleCols[c.key]).length,
    [columns, visibleCols],
  );

  return {
    visibleCols,
    isVisible,
    toggleCol,
    setColVisible,
    resetCols,
    visibleCount,
    totalCount: columns.length,
  };
}
