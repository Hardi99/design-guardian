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
  // Sortie du suivi : décochée (encore sur la page) ou supprimée. Sans la liste des frames de
  // la page (plugin ancien), on ne sait pas : « retirée du suivi » par défaut.
  const onPage = currentSnap.pageKeys ? new Set(currentSnap.pageKeys) : null;
  // key = dg_id si présent (survit au couper-coller) : le filtre du plugin retrouve le repère.
  const scopeOut = prev.filter(p => !cur.some(c => same(c, p))).map(({ id, name, dg_id }) => {
    const key = dg_id || id;
    return onPage && !onPage.has(id) && !(dg_id && onPage.has(dg_id)) ? { id, key, name, deleted: true as const } : { id, key, name };
  });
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
// Les noms des frames n'y figurent pas : la ligne d'itération et les pastilles les montrent déjà.
type Named = { name: string };
const frames = (n: number, one: string, many: string) => `${n} frame${n > 1 ? `s ${many}` : ` ${one}`}`;

export function firstCheckpointNote(tracked: Named[], versionNumber: number): string {
  return `Itération #${versionNumber} · ${frames(tracked.length, 'suivie', 'suivies')}`;
}

// Une frame supprimée de la page disparaît des diffs suivants : c'est un changement de design,
// il est dit. Ne plus suivre une frame est un réglage (noté sur la frame dans le plugin) : jamais dit ici.
type Out = Named & { key?: string; deleted?: boolean };
type Scope = { scopeIn?: Named[]; scopeOut?: Out[] };
export function scopeNote({ scopeIn = [], scopeOut = [] }: Scope): string | null {
  const deleted = scopeOut.filter(f => f.deleted);
  const parts = [
    scopeIn.length ? frames(scopeIn.length, 'ajoutée au suivi', 'ajoutées au suivi') : '',
    deleted.length ? frames(deleted.length, 'supprimée de la page', 'supprimées de la page') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
