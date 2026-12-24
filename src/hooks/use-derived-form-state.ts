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

  const [state, setState] = useState<T>(() => selectorRef.current(form.getValues()));

  useEffect(() => {
    let rafId: number | null = null;

    const evaluate = () => {
      rafId = null;
      const next = selectorRef.current(form.getValues());
      setState((prev) => (shallowEqualRecord(prev, next) ? prev : next));
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(evaluate);
    };

    const sub = form.watch(() => {
      schedule();
    });

    window.addEventListener("drafto-table-reload", schedule);
    window.addEventListener("drafto-reset-history", schedule);

    return () => {
      sub.unsubscribe();
      window.removeEventListener("drafto-table-reload", schedule);
      window.removeEventListener("drafto-reset-history", schedule);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [form]);

  return state;
}
