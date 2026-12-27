"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import { UseFormReturn } from 'react-hook-form';
import type { DraftoProject } from '@/lib/schema';
import { isEqual, cloneDeepWith } from 'lodash-es';

const MAX_HISTORY = 50;
const STRUCTURAL_DEBOUNCE_MS = 250;
const TEXT_DEBOUNCE_MS = 950;
const DEEP_DIFF_KEYS = new Set(['wp', 'oa', 'standardIas', 'filing']);
const ALL_TABLE_RELOAD_PATHS = [
  'listOfDates',
  'questionsOfLaw',
  'grounds',
  'interimReliefGrounds',
  'interimReliefPrayers',
  'wp.factsRows',
  'wp.reliefs',
  'oa.factsRows',
  'oa.reliefs',
  'filing.bodyRows',
  'filing.paraWiseRows',
  'filing.prayers',
];

function isSingleTextEditPath(name?: string): boolean {
  if (!name) return false;
  if (name === 'synopsis' || name === 'wp.facts' || name === 'oa.facts') return true;
  return /\.(event|particulars|date|heading|title|name|address|customText|para2|firstPrayer)$/.test(name);
}

function cloneValue<T>(val: T): T {
  return cloneDeepWith(val, (v) => {
    if (typeof File !== 'undefined' && v instanceof File) return v;
    if (typeof Blob !== 'undefined' && v instanceof Blob) return v;
    return undefined;
  });
}

function cloneProjectState(state: DraftoProject): DraftoProject {
  return cloneValue(state);
}

/**
 * Collect the minimal set of changed paths between two project snapshots.
 * Returns `null` if more than `limit` paths differ (signals full reset).
 */
function diffSnapshotPaths(
  from: Record<string, any>,
  to: Record<string, any>,
  limit = 5
): Array<{ path: string; value: any }> | null {
  const changes: Array<{ path: string; value: any }> = [];
  const keys = new Set([...Object.keys(from || {}), ...Object.keys(to || {})]);

  for (const key of keys) {
    const a = from?.[key];
    const b = to?.[key];
    if (isEqual(a, b)) continue;

    if (
      DEEP_DIFF_KEYS.has(key) &&
      a && b &&
      typeof a === 'object' && typeof b === 'object' &&
      !Array.isArray(a) && !Array.isArray(b)
    ) {
      const subKeys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const sub of subKeys) {
        if (!isEqual(a[sub], b[sub])) {
          changes.push({ path: `${key}.${sub}`, value: b[sub] });
          if (changes.length > limit) return null;
        }
      }
    } else {
      changes.push({ path: key, value: b });
      if (changes.length > limit) return null;
    }
  }
  return changes;
}

export function useUndoRedo(form: UseFormReturn<DraftoProject>) {
  const { watch, reset } = form;
  const historyRef = useRef<DraftoProject[]>([cloneProjectState(form.getValues())]);
  const indexRef = useRef<number>(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const isUndoRedoRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncFlags = useCallback(() => {
    setCanUndo(indexRef.current > 0);
    setCanRedo(indexRef.current < historyRef.current.length - 1);
  }, []);

  const commitCurrentSnapshot = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const currentValues = form.getValues();
    const lastStateInHistory = historyRef.current[indexRef.current];
    if (!isEqual(currentValues, lastStateInHistory)) {
      const nextHistory = historyRef.current.slice(0, indexRef.current + 1);
      nextHistory.push(cloneProjectState(currentValues));
      if (nextHistory.length > MAX_HISTORY) {
        nextHistory.shift();
      }
      historyRef.current = nextHistory;
      indexRef.current = nextHistory.length - 1;
      syncFlags();
    }
  }, [form, syncFlags]);

  useEffect(() => {
    const subscription = watch((_values, info) => {
      if (isUndoRedoRef.current) return;

      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }

      const delay = isSingleTextEditPath(info?.name) ? TEXT_DEBOUNCE_MS : STRUCTURAL_DEBOUNCE_MS;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        commitCurrentSnapshot();
      }, delay);
    });

    const handleResetHistory = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      isUndoRedoRef.current = false;
      historyRef.current = [cloneProjectState(form.getValues())];
      indexRef.current = 0;
      syncFlags();
    };
    window.addEventListener('drafto-new-project', handleResetHistory);
    window.addEventListener('drafto-reset-history', handleResetHistory);
    window.addEventListener('drafto-commit-undo-snapshot', commitCurrentSnapshot);

    return () => {
      subscription.unsubscribe();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      window.removeEventListener('drafto-new-project', handleResetHistory);
      window.removeEventListener('drafto-reset-history', handleResetHistory);
      window.removeEventListener('drafto-commit-undo-snapshot', commitCurrentSnapshot);
    };
  }, [watch, form, syncFlags, commitCurrentSnapshot]);

  const applySnapshot = useCallback(
    (fromIndex: number, toIndex: number) => {
      const fromSnap = historyRef.current[fromIndex];
      const toSnap = historyRef.current[toIndex];
      indexRef.current = toIndex;
      isUndoRedoRef.current = true;

      try {
        const changes = diffSnapshotPaths(fromSnap as any, toSnap as any, 5);
        if (changes && changes.length > 0) {
          for (const { path, value } of changes) {
            form.setValue(path as any, cloneValue(value), { shouldDirty: toIndex > 0 });
            if (Array.isArray(value)) {
              window.dispatchEvent(new CustomEvent('drafto-table-reload', { detail: { path } }));
            }
          }
        } else if (changes === null) {
          reset(cloneProjectState(toSnap), { keepDirty: toIndex > 0 });
          for (const tablePath of ALL_TABLE_RELOAD_PATHS) {
            window.dispatchEvent(new CustomEvent('drafto-table-reload', { detail: { path: tablePath } }));
          }
        }
      } finally {
        // Release guard after synchronous watch() notifications settle
        queueMicrotask(() => {
          isUndoRedoRef.current = false;
        });
      }
      syncFlags();
    },
    [form, reset, syncFlags]
  );

  const undo = useCallback(() => {
    // Flush any pending debounced edit (e.g. a row deletion < 250ms ago) before stepping back
    if (timerRef.current) {
      commitCurrentSnapshot();
    }
    if (indexRef.current > 0) {
      applySnapshot(indexRef.current, indexRef.current - 1);
    }
  }, [commitCurrentSnapshot, applySnapshot]);

  const redo = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (indexRef.current < historyRef.current.length - 1) {
      applySnapshot(indexRef.current, indexRef.current + 1);
    }
  }, [applySnapshot]);

  // Global Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z / Ctrl+Y for project-level undo/redo
  // (e.g. after deleting a table row or IA). Skips when focus is inside a text
  // input, textarea, or rich-text contentEditable editor so native/TipTap undo
  // keeps working normally there.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const isUndo = key === 'z' && !e.shiftKey;
      const isRedo = (key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey);
      if (!isUndo && !isRedo) return;

      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          active.isContentEditable ||
          Boolean(active.closest('[contenteditable="true"]'))
        ) {
          return;
        }
      }

      if (isUndo && (indexRef.current > 0 || timerRef.current !== null)) {
        e.preventDefault();
        undo();
      } else if (isRedo && indexRef.current < historyRef.current.length - 1) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  return { undo, redo, canUndo, canRedo };
}
