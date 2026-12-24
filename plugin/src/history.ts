// Historique en itérations : une itération = une capture où le design a changé ; frames entrées ou
// sorties du suivi = repères ; capture vide = masquée. Pur, testable.
import type { Version } from './store.js';
import type { FrameSummary } from './frameNav.js';

export type HistoryEntry =
  | { kind: 'iteration'; version: Version; frames: FrameSummary[] }
  | { kind: 'marker'; version: Version; text: string };

export interface FrameFilter { key: string; id: string }

const isFirst = (v: Version) => v.parent_id === null;
const part = (xs: Array<{ name: string }>, one: string, many: string, rest: string) =>
  xs.length ? `${xs.length > 1 ? many : one} ${rest} : ${xs.map(x => x.name).join(', ')}` : '';

// Entrée d'une frame dans le suivi (statut `initial`) : sa 1re capture, avec la page ou plus tard.
const entered = (v: Version) => (v.frames ?? []).some(x => x.status === 'initial');

/** Itération : 1re capture (de la page ou d'une frame), design modifié, ou version ancienne sans analyse (dans le doute, on montre). */
export function isIteration(v: Version): boolean {
  return isFirst(v) || entered(v) || v.total_changes == null || v.total_changes > 0;
}

/** Frames touchées par une itération (toutes à la 1re ; sinon modifiées ou entrées dans le suivi), restreintes au filtre. */
function touched(v: Version, f: FrameFilter | null): FrameSummary[] {
  const fs = (v.frames ?? []).filter(x => (isFirst(v) ? true : x.status === 'modified' || x.status === 'initial'));
  return f ? fs.filter(x => x.key === f.key) : fs;
}

function markers(v: Version, f: FrameFilter | null): HistoryEntry[] {
  if (isFirst(v)) return [];
  // Par clé (survit au couper-coller) ; par id pour les repères enregistrés avant la clé.
  const outF = (v.scope_out ?? []).filter(x => !f || (x.key ? x.key === f.key : x.id === f.id));
  // Seule la suppression de la page est un repère : l'entrée dans le suivi est une itération (la 1re de la frame),
  // et ne plus suivre est un réglage (noté sur la frame).
  const text = part(outF.filter(x => x.deleted), 'Supprimée', 'Supprimées', 'de la page');
  return text ? [{ kind: 'marker', version: v, text }] : [];
}

function keep(v: Version, f: FrameFilter | null): boolean {
  if (!isIteration(v)) return false;
  return !f || touched(v, f).length > 0;
}

/** Entrées affichées, récent en haut : chaque itération suivie de ses repères. */
export function historyEntries(versions: readonly Version[], f: FrameFilter | null): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const v of [...versions].reverse()) {
    if (keep(v, f)) out.push({ kind: 'iteration', version: v, frames: touched(v, f) });
    out.push(...markers(v, f));
  }
  return out;
}

/** Itérations dans l'ordre ancien → récent (navigation ◀▶ du diff). */
export function iterationsOf(versions: readonly Version[], f: FrameFilter | null): Version[] {
  return versions.filter(v => keep(v, f));
}

/** Versions de la page avec celle qu'on vient de capturer, ancien → récent (◀▶ de Comparer juste après une capture). */
export function afterCapture(versions: readonly Version[], saved: Version): Version[] {
  return [...versions.filter(v => v.id !== saved.id && v.branch_name === saved.branch_name), saved];
}

/** Filtre appliqué : seulement si sa puce est affichée (≥ 2 frames suivies). Liste pas encore reçue (null) : gardé. */
export function activeFilter<F extends FrameFilter>(filter: F | null, trackedKeys: readonly string[] | null): F | null {
  if (!filter) return null;
  if (trackedKeys === null) return filter;
  return trackedKeys.length > 1 && trackedKeys.includes(filter.key) ? filter : null;
}

/** Puce choisie tant que le designer n'en a pas cliqué une (plus de vue mélangée) : la dernière
 *  frame qui a changé, sinon la 1re. La sélection sur le canvas n'y touche pas. Moins de 2 puces : aucune. */
export function defaultChip<F extends FrameFilter>(chips: readonly F[], versions: readonly Version[]): F | null {
  if (chips.length < 2) return null;
  const recent = [...versions].sort((a, b) => b.version_number - a.version_number);
  for (const v of recent) {
    const hit = (v.frames ?? []).filter(f => f.status !== 'unchanged').map(f => chips.find(c => c.key === f.key)).find(c => c !== undefined);
    if (hit) return hit;
  }
  return chips[0];
}

/** Dernière vraie itération (une capture vide ou un simple changement de suivi n'en est pas une). */
export function latestIteration(versions: readonly Version[]): Version | null {
  const its = iterationsOf(versions, null);
  return its.length > 0 ? its[its.length - 1] : null;
}
