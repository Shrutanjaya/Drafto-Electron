// Lightweight synchronous guard for programmatic form hydration, migrations,
// and mount-time defaults that must NOT flip the header's "Unsaved" indicator
// or trigger background autosave.
let silentDepth = 0;

export function withSilentFormUpdate<T>(fn: () => T): T {
  silentDepth += 1;
  try {
    return fn();
  } finally {
    silentDepth = Math.max(0, silentDepth - 1);
  }
}

export function isSilentFormUpdate(): boolean {
  return silentDepth > 0;
}
