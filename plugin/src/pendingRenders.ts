// Logique PURE des rendus en attente, testable sans Figma.
//
// Le rendu d'une frame est fabriqué APRÈS la sauvegarde (5 à 46 s). Si le plugin se ferme
// entre-temps, il était perdu pour toujours. La liste est donc notée dès la sauvegarde
// (clientStorage) et vidée rendu par rendu, une fois l'envoi réussi ; ce qui reste est
// relancé à la réouverture.

export interface PendingRender {
  versionId: string;
  key: string;   // clé de la frame (dg_id, sinon id) — celle des copies d'historique
  id: string;    // id Figma de la frame à la capture
  hash?: string; // empreinte du snapshot de la frame à la capture
  at: number;    // heure de la sauvegarde (ms)
}

export const PENDING_RENDER_MAX_AGE_MS = 7 * 24 * 3_600_000;

const same = (a: { versionId: string; key: string }, b: { versionId: string; key: string }) =>
  a.versionId === b.versionId && a.key === b.key;

export function addPending(list: PendingRender[], items: Omit<PendingRender, 'at'>[], now: number): PendingRender[] {
  const fresh = items.filter(i => !list.some(p => same(p, i))).map(i => ({ ...i, at: now }));
  return [...list, ...fresh];
}

export function removePending(list: PendingRender[], versionId: string, key: string): PendingRender[] {
  return list.filter(p => !same(p, { versionId, key }));
}

export function freshPending(list: PendingRender[], now: number, maxAgeMs: number): PendingRender[] {
  return list.filter(p => now - p.at <= maxAgeMs);
}

export type RenderSource = { kind: 'copy' | 'live'; nodeId: string } | { kind: 'skip' };

/** Quoi rendre : la copie d'historique de la version (état exact), sinon la frame actuelle si
 *  elle n'a pas changé depuis la capture, sinon rien — jamais un visuel qui ment. */
export function renderSource(p: PendingRender, copyId: string | undefined, liveHash: string | undefined): RenderSource {
  if (copyId) return { kind: 'copy', nodeId: copyId };
  if (p.hash && liveHash === p.hash) return { kind: 'live', nodeId: p.id };
  return { kind: 'skip' };
}
