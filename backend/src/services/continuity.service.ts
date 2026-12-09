// Continuité du suivi : ne plus suivre une frame n'efface rien. Quand elle revient, la capture
// précédente est complétée par son DERNIER ÉTAT CONNU avant la comparaison : elle apparaît
// modifiée ou inchangée, jamais « nouvelle », et aucun repère n'est créé. La greffe ne sert
// qu'au diff : le snapshot enregistré reste celui du plugin (la restauration n'est pas touchée).
import type { SupabaseClient } from '@supabase/supabase-js';
import type { FigmaSnapshot, NodeSnapshot } from '../types/figma.js';
import { frameKey } from './frames.service.js';
import { downloadSnapshot } from './versioning.service.js';

type StorageApi = SupabaseClient['storage'];

/** Combien de versions on remonte pour retrouver une frame : au-delà, elle repart de zéro. */
export const LOOKBACK_VERSIONS = 50;

/** Clés des frames de `cur` absentes de `prev` (nouvelles, ou revenues dans le suivi). */
export function returningKeys(prev: FigmaSnapshot, cur: FigmaSnapshot): string[] {
  if (prev.root.type !== 'PAGE' || cur.root.type !== 'PAGE') return [];
  const before = new Set((prev.root.children ?? []).map(frameKey));
  return (cur.root.children ?? []).map(frameKey).filter(k => !before.has(k));
}

/** `prev` complétée par des frames (dernier état connu). Non mutant. */
export function graftFrames(prev: FigmaSnapshot, frames: readonly NodeSnapshot[]): FigmaSnapshot {
  if (frames.length === 0) return prev;
  return { ...prev, root: { ...prev.root, children: [...(prev.root.children ?? []), ...frames] } };
}

/** Pour chaque clé, la version la plus récente (liste récent → ancien) qui suivait cette frame. */
export function sourcesFor(
  versions: ReadonlyArray<{ storage_path: string | null; frames: ReadonlyArray<{ key: string }> | null }>,
  keys: readonly string[],
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const key of keys) {
    const v = versions.find(x => x.storage_path && x.frames?.some(f => f.key === key));
    if (v?.storage_path) out.set(v.storage_path, [...(out.get(v.storage_path) ?? []), key]);
  }
  return out;
}

/** Capture précédente complétée par le dernier état connu des frames qui reviennent. */
export async function withReturningFrames(
  db: SupabaseClient, storage: StorageApi,
  where: { assetId: string; branchName: string }, prev: FigmaSnapshot, cur: FigmaSnapshot,
): Promise<FigmaSnapshot> {
  const keys = returningKeys(prev, cur);
  if (keys.length === 0) return prev;
  const { data } = await db.from('versions').select('storage_path, frames:analysis_json->frames')
    .eq('asset_id', where.assetId).eq('branch_name', where.branchName)
    .order('version_number', { ascending: false }).limit(LOOKBACK_VERSIONS);
  const sources = sourcesFor((data ?? []) as Array<{ storage_path: string | null; frames: Array<{ key: string }> | null }>, keys);
  const found: NodeSnapshot[] = [];
  for (const [path, wanted] of sources) {
    const snap = await downloadSnapshot(storage, path);
    found.push(...(snap?.root.children ?? []).filter(c => wanted.includes(frameKey(c))));
  }
  return graftFrames(prev, found);
}
