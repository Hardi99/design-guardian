import type { DeltaJSON, FigmaSnapshot, NodeSnapshot } from '../types/figma.js';
import { viewportRootMap } from './tree.service.js';

/**
 * Sépare les changements de PÉRIMÈTRE des changements de DESIGN.
 *
 * Cocher ou décocher une frame entre deux checkpoints la ferait apparaître comme ajoutée
 * ou supprimée, avec tous ses descendants — alors que rien n'a bougé dans le design. Une
 * frame de 500 calques décochée produirait 500 fausses suppressions : le changelog
 * mentirait, et massivement.
 *
 * Les frames suivies sont exactement les enfants de la racine synthétique : comparer les
 * deux listes (par dg_id, repli id Figma) donne les entrées et sorties de périmètre, et
 * les nœuds qui en dépendent sont retirés de `added`/`removed`.
 *
 * Non-mutant. Sans effet hors page-centric (racine non-PAGE) ou sans version précédente.
 */
export function classifyScopeChanges(
  delta: DeltaJSON,
  currentSnap: FigmaSnapshot,
  prevSnap: FigmaSnapshot | null,
): DeltaJSON {
  if (!prevSnap || currentSnap.root.type !== 'PAGE' || prevSnap.root.type !== 'PAGE') return delta;

  // Même frame d'une version à l'autre : même dg_id si les deux en portent un (il survit au
  // couper-coller, qui change l'id Figma), sinon même id Figma.
  const same = (a: NodeSnapshot, b: NodeSnapshot): boolean =>
    a.dg_id && b.dg_id ? a.dg_id === b.dg_id : a.id === b.id;
  const cur  = currentSnap.root.children ?? [];
  const prev = prevSnap.root.children ?? [];

  const scopeIn  = cur.filter(c => !prev.some(p => same(c, p))).map(({ id, name }) => ({ id, name }));
  const scopeOut = prev.filter(p => !cur.some(c => same(c, p))).map(({ id, name }) => ({ id, name }));
  if (scopeIn.length === 0 && scopeOut.length === 0) return delta;

  const inIds  = new Set(scopeIn.map(f => f.id));
  const outIds = new Set(scopeOut.map(f => f.id));
  const curVp  = viewportRootMap(currentSnap.root);
  const prevVp = viewportRootMap(prevSnap.root);

  const added   = delta.added.filter(n   => !inIds.has(curVp.get(n.nodeId)?.id   ?? ''));
  const removed = delta.removed.filter(n => !outIds.has(prevVp.get(n.nodeId)?.id ?? ''));
  return {
    ...delta,
    added,
    removed,
    // Le total suit les listes purgées : sinon un diff vide garde un compteur > 0 et l'IA résume du vide.
    totalChanges: delta.modified.length + added.length + removed.length,
    ...(scopeIn.length  > 0 ? { scopeIn }  : {}),
    ...(scopeOut.length > 0 ? { scopeOut } : {}),
  };
}

// Textes de périmètre, calculés sans IA : une capture qui ne fait qu'ajouter des frames au
// suivi n'est ni vide (« Aucune modification ») ni un changement de design.
type Named = { name: string };
const list = (f: Named[]) => f.slice(0, 3).map(x => x.name).join(', ') + (f.length > 3 ? ` + ${f.length - 3} autres` : '');

export function firstCheckpointNote(frames: Named[]): string {
  return `Première itération · ${frames.length} frame${frames.length > 1 ? 's suivies' : ' suivie'} : ${list(frames)}`;
}

// Une frame sortie du suivi (décochée, coupée, supprimée) disparaît des diffs suivants : sans
// ce texte, le designer ne sait pas qu'elle n'est plus protégée.
type Scope = { scopeIn?: Named[]; scopeOut?: Named[] };
const s = (f: Named[]) => (f.length > 1 ? 's' : '');

export function scopeNote({ scopeIn = [], scopeOut = [] }: Scope): string | null {
  const parts = [
    scopeIn.length  ? `${scopeIn.length > 1 ? 'Nouvelles frames suivies' : 'Nouvelle frame suivie'} : ${list(scopeIn)}` : '',
    scopeOut.length ? `Frame${s(scopeOut)} plus suivie${s(scopeOut)} : ${list(scopeOut)}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export function withScopeNote(summary: string, { scopeIn = [], scopeOut = [] }: Scope): string {
  return [
    summary,
    scopeIn.length  ? `+ ${list(scopeIn)} suivie${s(scopeIn)}` : '',
    scopeOut.length ? `− ${list(scopeOut)} plus suivie${s(scopeOut)}` : '',
  ].filter(Boolean).join(' · ');
}
