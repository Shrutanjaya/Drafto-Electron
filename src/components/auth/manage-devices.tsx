import { useState } from 'react';
import { Laptop, LogOut, Loader2 } from 'lucide-react';
import { useAuthContext } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';

function when(ts?: { seconds: number } | null): string {
  if (!ts?.seconds) return '';
  try {
    return new Date(ts.seconds * 1000).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return '';
  }
}

/**
 * List of the account's active devices, each with a sign-out button. Shared by
 * the device-limit blocked screen and the Settings dialog.
 */
export function ManageDevices({ compact = false }: { compact?: boolean }) {
  const { devices, currentDeviceId, deviceLimit, signOutDevice } = useAuthContext();
  const [busy, setBusy] = useState<string | null>(null);

  const handleSignOut = async (deviceId: string) => {
    setBusy(deviceId);
    try {
      await signOutDevice(deviceId);
    } finally {
      setBusy(null);
    }
  };

  const sorted = [...devices].sort((a, b) =>
    a.deviceId === currentDeviceId ? -1 : b.deviceId === currentDeviceId ? 1 : 0,
  );

  return (
    <div className={compact ? "w-full space-y-1.5" : "space-y-2"}>
      <div className={compact ? "flex items-center justify-between text-[11px] text-muted-foreground" : "flex items-center justify-between text-xs text-muted-foreground"}>
        <span>{compact ? `${devices.length} of ${deviceLimit} seats in use` : "Active devices"}</span>
        {!compact && (
          <span>
            {devices.length} / {deviceLimit} seats in use
          </span>
        )}
      </div>
      <ul className={compact ? "space-y-1" : "space-y-2"}>
        {sorted.map((d) => {
          const isCurrent = d.deviceId === currentDeviceId;
          const rawOs = d.deviceInfo?.os || '';
          const friendlyOs =
            /^win32$/i.test(rawOs) ? 'Windows'
            : /^macintel$/i.test(rawOs) ? 'macOS'
            : rawOs;
          const rawHost = (d.deviceInfo?.hostname || '').trim();
          const cleanHost = rawHost && rawHost !== 'localhost' && rawHost !== '127.0.0.1' ? rawHost : '';
          const primaryLabel = cleanHost || friendlyOs || 'Unknown device';
          const secondaryOs = cleanHost && friendlyOs ? friendlyOs : (!cleanHost ? '' : friendlyOs);
          return (
            <li
              key={d.deviceId}
              className={compact
                ? "flex items-center justify-between gap-2 rounded border bg-muted/20 px-2.5 py-1 text-[12px]"
                : "flex items-center justify-between gap-3 rounded-md border p-2.5"
              }
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Laptop className={compact ? "h-3.5 w-3.5 shrink-0 text-muted-foreground" : "h-4 w-4 shrink-0 text-muted-foreground"} />
                {compact ? (
                  <div className="min-w-0 flex items-center gap-1.5">
                    <p className="truncate text-[12px] font-medium">
                      {primaryLabel}
                    </p>
                    {isCurrent && (
                      <span className="rounded bg-primary/10 px-1.5 py-0.2 text-[10px] font-semibold text-primary shrink-0">
                        This device
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="min-w-0 flex flex-col">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="truncate text-sm font-medium leading-tight">
                        {primaryLabel}
                      </p>
                      {isCurrent && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.2 text-[10px] font-semibold text-primary shrink-0">
                          This device
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-muted-foreground leading-tight mt-0.5">
                      {[secondaryOs, when(d.lastHeartbeat) ? `last active ${when(d.lastHeartbeat)}` : ''].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant={isCurrent ? 'ghost' : 'outline'}
                className={compact ? "h-6 px-2 text-[11px] shrink-0" : undefined}
                disabled={busy === d.deviceId}
                onClick={() => handleSignOut(d.deviceId)}
              >
                {busy === d.deviceId ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <>
                    <LogOut className="mr-1 h-3 w-3" />
                    {isCurrent ? 'Sign out' : 'Remove'}
                  </>
                )}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
