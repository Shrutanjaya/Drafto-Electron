"use client"

import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"
import { getSettings } from "@/components/dialogs/settings-dialog"

export function Toaster() {
  const { toasts } = useToast()
  const { toastDuration } = getSettings()
  // Upgrade legacy 1-second default to a readable 5 seconds, while respecting
  // explicit user values >= 2s. Destructive / actionable toasts stay visible
  // at least 8 seconds so errors and Undo buttons are never missed.
  const baseDurationMs = (toastDuration && toastDuration > 1 ? toastDuration : 5) * 1000

  return (
    <ToastProvider duration={baseDurationMs}>
      {toasts.map(function ({ id, title, description, action, duration, ...props }) {
        const isHighPriority = (props as any).variant === "destructive" || Boolean(action)
        const resolvedDuration = duration ?? (isHighPriority ? Math.max(baseDurationMs, 8000) : baseDurationMs)
        return (
          <Toast key={id} duration={resolvedDuration} {...props}>
            <div className="grid gap-0.5 w-full text-left pr-4">
              {title && <ToastTitle className={(props as any).variant === 'success' ? 'font-normal' : ''}>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
