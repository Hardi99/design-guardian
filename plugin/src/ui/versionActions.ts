import { api, send } from './api.js';
import { clearDiffCache } from './diff/DiffScreen.js';
import type { Version } from '../store.js';

/** Supprime une version : serveur, puis copies d'historique et rendus en attente dans Figma.
 *  Les versions suivantes, comparées désormais à la précédente, sont re-rendues depuis leurs copies. */
export async function deleteVersion(apiKey: string, versionId: string): Promise<void> {
  const d = await api<{ rerender: Array<{ version_id: string; frames: Array<{ key: string; id: string }> }> }>(
    apiKey, `/api/checkpoints/${versionId}`, { method: 'DELETE' });
  send({ type: 'DELETE_VERSION', versionId });
  for (const r of d.rerender) if (r.frames.length) send({ type: 'RENDER_FRAMES', versionId: r.version_id, frames: r.frames, fromCopies: true });
  clearDiffCache();
}

/** Marque une itération validée (ou retire la validation) ; une itération validée garde ses copies d'historique. */
export async function setValidated(apiKey: string, versionId: string, next: Version['status']): Promise<void> {
  await api(apiKey, `/api/versions/versions/${versionId}/status`, { method: 'PUT', body: JSON.stringify({ status: next }) });
  send({ type: 'PROTECT_HISTORY', versionId, gold: next === 'approved' });
}
