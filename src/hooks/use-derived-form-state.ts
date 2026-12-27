import { useEffect, useRef, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import type { DraftoProject } from "@/lib/schema";

function shallowEqualRecord<T extends Record<string, any>>(a: T, b: T): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.is(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Derives a compact primitive summary object (booleans, counts, short strings)
 * from react-hook-form state without re-rendering the consuming component on
 * every keystroke. Checks are coalesced to one per animation frame and only
 * trigger a React state update when a derived value actually changes.
 */
export function useDerivedFormState<T extends Record<string, any>>(
  form: UseFormReturn<DraftoProject>,
  selector: (values: DraftoProject) => T
): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const formRef = useRef(form);
  formRef.current = form;

  const [state, setState] = useState<T>(() => selectorRef.current(form.getValues()));

  // Depend on `form.control` (a permanent stable object reference across renders)
  // rather than `form` itself, which react-hook-form recreates when `formState`
  // flags like `isDirty` flip on the first edit — otherwise cleanup cancels the
  // pending animation frame before `evaluate()` runs and drops the update.
  const control = form.control;

  useEffect(() => {
    let rafId: number | null = null;

    const evaluate = () => {
      rafId = null;
      const next = selectorRef.current(formRef.current.getValues());
      setState((prev) => (shallowEqualRecord(prev, next) ? prev : next));
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(evaluate);
    };

    const sub = formRef.current.watch(() => {
      schedule();
    });

    const evaluateNow = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      evaluate();
    };

    // Sync once on mount in case form values changed synchronously before effect setup
    evaluate();

    window.addEventListener("drafto-table-reload", schedule);
    window.addEventListener("drafto-reset-history", evaluateNow);
    window.addEventListener("drafto-project-loaded", evaluateNow);

    return () => {
      sub.unsubscribe();
      window.removeEventListener("drafto-table-reload", schedule);
      window.removeEventListener("drafto-reset-history", evaluateNow);
      window.removeEventListener("drafto-project-loaded", evaluateNow);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [control]);

  return state;
}
