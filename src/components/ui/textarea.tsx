import * as React from 'react';

import {cn} from '@/lib/utils';

export interface TextareaProps extends React.ComponentProps<'textarea'> {
  /** Auto-expand height to fit contents (and re-measure on pane width resize). Defaults to true. */
  autoGrow?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({className, autoGrow = true, onInput, value, defaultValue, ...props}, forwardedRef) => {
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);

    const setRefs = React.useCallback(
      (el: HTMLTextAreaElement | null) => {
        innerRef.current = el;
        if (typeof forwardedRef === 'function') {
          forwardedRef(el);
        } else if (forwardedRef) {
          (forwardedRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
        }
      },
      [forwardedRef]
    );

    const syncHeight = React.useCallback(() => {
      if (!autoGrow) return;
      const el = innerRef.current;
      if (!el || el.offsetParent === null) return;
      el.style.height = 'auto';
      const sh = el.scrollHeight;
      if (sh > 0) {
        // +2px accounts for 1px top + 1px bottom border so content never clips
        el.style.height = `${sh + 2}px`;
      }
    }, [autoGrow]);

    // Sync whenever controlled value changes or component mounts
    React.useLayoutEffect(() => {
      syncHeight();
    }, [syncHeight, value, defaultValue]);

    // Re-sync whenever width changes (splitter drag, tab reveal, window resize)
    React.useEffect(() => {
      if (!autoGrow) return;
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      let lastWidth = el.clientWidth;
      const ro = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (w > 0 && w !== lastWidth) {
          lastWidth = w;
          syncHeight();
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, [autoGrow, syncHeight]);

    return (
      <textarea
        className={cn(
          'flex min-h-[28px] w-full rounded-md border border-input bg-background px-2 py-1 text-xs ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
          autoGrow && 'overflow-hidden resize-none',
          className
        )}
        ref={setRefs}
        value={value}
        defaultValue={defaultValue}
        onInput={(e) => {
          syncHeight();
          onInput?.(e);
        }}
        {...props}
      />
    );
  }
);
Textarea.displayName = 'Textarea';

export {Textarea};
