/**
 * Pure Quick App Launcher helpers: display name cleanup, filtering,
 * deduplication, reordering, and monogram initials.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export interface PinnedApp {
  id: string;
  name: string;
  path: string;
  iconDataUrl: string | null;
  addedAt: number;
}

export function cleanAppDisplayName(rawName: string): string {
  const trimmed = rawName.trim();
  const stripped = trimmed.replace(/\.(lnk|exe|bat|cmd)$/i, "");
  return (stripped || trimmed).trim();
}

export function filterAppsByQuery<T extends { name: string; path: string }>(
  apps: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...apps];
  return apps.filter(
    (a) =>
      a.name.toLowerCase().includes(q) || a.path.toLowerCase().includes(q),
  );
}

export function dedupePinnedApps(
  existing: readonly PinnedApp[],
  incoming: PinnedApp,
): PinnedApp[] {
  const key = incoming.path.trim().toLowerCase();
  if (!key) return [...existing];
  const exists = existing.some((a) => a.path.trim().toLowerCase() === key);
  if (exists) {
    return existing.map((a) =>
      a.path.trim().toLowerCase() === key ? { ...a, ...incoming, id: a.id } : a,
    );
  }
  return [...existing, incoming];
}

export function reorderPinnedApp(
  apps: readonly PinnedApp[],
  id: string,
  direction: -1 | 1,
): PinnedApp[] {
  const idx = apps.findIndex((a) => a.id === id);
  if (idx < 0) return [...apps];
  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= apps.length) return [...apps];
  const copy = [...apps];
  const current = copy[idx];
  const target = copy[nextIdx];
  if (!current || !target) return copy;
  copy[idx] = target;
  copy[nextIdx] = current;
  return copy;
}

export function getAppMonogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "AP";
  if (parts.length === 1) {
    return (parts[0] ?? "A").slice(0, 2).toUpperCase();
  }
  return `${(parts[0] ?? "A")[0] ?? "A"}${(parts[1] ?? "P")[0] ?? "P"}`.toUpperCase();
}
