import type { SupabaseClient } from '@supabase/supabase-js';
import { netDelta } from './net-delta.service.js';
import { enrichDeltaGeometry } from './geometry.service.js';
import { firstCheckpointNote, scopeNote } from './scope.service.js';
import { framesToRender } from './frames.service.js';
import { downloadSnapshot } from './versioning.service.js';
import { listAll } from './purge.service.js';
import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';

const SNAPSHOTS_BUCKET = 'snapshots';
type StorageApi = SupabaseClient['storage'];

/** Diff d'une version contre sa précédente. `needsAi` = delta à faire résumer par l'IA (sinon texte calculé). */
export interface Analysis { analysisJson: DeltaJSON | null; aiSummary: string | null; needsAi: DeltaJSON | null }

/** `versionNumber` : numéro de l'itération analysée (cité par le texte de la première). */
export function analyzeSnapshot(prev: FigmaSnapshot | null, snap: FigmaSnapshot, versionNumber = 1): Analysis {
  if (!prev) {
    // 1re version d'une page : pas de diff, mais le résumé des frames (toutes « initial ») —
    // sans lui, l'historique d'une frame ne connaîtrait pas son point de départ.
    if (snap.root.type !== 'PAGE') return { analysisJson: null, aiSummary: null, needsAi: null };
    const base: DeltaJSON = {
      modified: [], added: [], removed: [], totalChanges: 0,
      metadata: { v1CapturedAt: snap.capturedAt, v2CapturedAt: snap.capturedAt, epsilon: 0.01, processingTimeMs: 0 },
    };
    return { analysisJson: enrichDeltaGeometry(base, snap, null), aiSummary: firstCheckpointNote(snap.root.children ?? [], versionNumber), needsAi: null };
  }
  const delta = netDelta(prev, snap);
  if (delta.totalChanges > 0) return { analysisJson: delta, aiSummary: null, needsAi: delta };
  return { analysisJson: delta, aiSummary: scopeNote(delta) ?? 'Rien n’a changé.', needsAi: null };
}

/** Capture où rien n'a bougé (jamais la 1re). Une frame retirée du suivi n'est pas un changement :
 *  seules comptent une frame ajoutée au suivi pour la 1re fois et une frame supprimée de la page. */
export function isEmptyCapture(prev: FigmaSnapshot | null, a: Analysis): boolean {
  const d = a.analysisJson;
  return !!prev && !!d && d.totalChanges === 0 && !d.scopeIn?.length && !d.scopeOut?.some(f => f.deleted);
}

/** Méta d'une capture, ou `skip` si elle est vide et que le client demande de ne pas l'enregistrer
 *  (`skip_unchanged` : le plugin publié ne l'envoie pas et garde l'ancien comportement). */
export function captureMeta(prev: FigmaSnapshot | null, snap: FigmaSnapshot, skipUnchanged: boolean, restoredFrom?: number): Analysis | { skip: true } {
  const a = analyzeSnapshot(prev, snap);
  if (skipUnchanged && isEmptyCapture(prev, a)) return { skip: true };
  // Capture qui suit une restauration : un texte qui dit le geste (le diff détaille ce qu'il a changé).
  if (!restoredFrom) return a;
  return { analysisJson: a.analysisJson && { ...a.analysisJson, restoredFrom }, aiSummary: `Restauration de #${restoredFrom}`, needsAi: null };
}

/** Fichiers Storage d'une version : son snapshot `vN.json` et ses rendus `vN_render*` (pas ceux de v1N). */
export function versionFiles(names: string[], n: number): string[] {
  return names.filter(f => f === `v${n}.json` || f.startsWith(`v${n}_render`));
}

export interface DeletedVersion {
  id: string; asset_id: string; branch_name: string; parent_id: string | null; version_number: number; storage_path: string | null;
}

export interface RewiredChild { versionId: string; renderFrames: Array<{ key: string; id: string }>; needsAi: DeltaJSON | null }

/**
 * Supprime une version (Gold comprise). Les versions qui la suivaient sont rattachées à la
 * précédente et leur diff est recalculé contre elle ; le plugin doit rendre les frames qui y
 * apparaissent désormais changées (`renderFrames`). Base d'abord, Storage ensuite : un échec
 * en base ne laisse jamais une version sans son snapshot.
 */
export async function deleteVersion(db: SupabaseClient, storage: StorageApi, v: DeletedVersion): Promise<{ children: RewiredChild[] }> {
  const { data: kids } = await db.from('versions').select('id, storage_path, version_number').eq('parent_id', v.id);
  const parent = v.parent_id
    ? (await db.from('versions').select('storage_path').eq('id', v.parent_id).maybeSingle()).data as { storage_path: string | null } | null
    : null;
  const prevSnap = parent?.storage_path ? await downloadSnapshot(storage, parent.storage_path) : null;

  const children: RewiredChild[] = [];
  for (const k of (kids ?? []) as Array<{ id: string; storage_path: string | null; version_number: number }>) {
    const snap = k.storage_path ? await downloadSnapshot(storage, k.storage_path) : null;
    const a = snap ? analyzeSnapshot(prevSnap, snap, k.version_number) : { analysisJson: null, aiSummary: null, needsAi: null };
    const { error } = await db.from('versions')
      .update({ parent_id: v.parent_id, analysis_json: a.analysisJson, ai_summary: a.aiSummary }).eq('id', k.id);
    if (error) throw new Error(error.message);
    children.push({ versionId: k.id, renderFrames: framesToRender(a.analysisJson?.frames ?? []), needsAi: a.needsAi });
  }

  const { error: delErr } = await db.from('versions').delete().eq('id', v.id);
  if (delErr) throw new Error(delErr.message);

  if (v.storage_path) {
    const dir = v.storage_path.slice(0, v.storage_path.lastIndexOf('/'));
    const files = versionFiles((await listAll(storage, dir)).map(f => f.name), v.version_number).map(f => `${dir}/${f}`);
    if (files.length) {
      const { error } = await storage.from(SNAPSHOTS_BUCKET).remove(files);
      if (error) console.warn('[versions] fichiers de la version supprimée non effacés', error.message);
    }
  }
  return { children };
}
