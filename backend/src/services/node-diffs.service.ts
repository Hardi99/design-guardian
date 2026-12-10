import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';
import { derivedMoveIds, rankDelta } from './significance.service.js';
import { formatNodeChanges, type ReadableChange } from './change-format.service.js';
import { buildTreeMaps } from './tree.service.js';
import { nodeBboxRelative } from './geometry.service.js';

type Bbox = { x: number; y: number; w: number; h: number };

export interface NodeDiff {
  nodeId: string; nodeName: string; nodeType: string;
  changes: unknown[]; kind: 'modified' | 'added' | 'removed';
  readable: ReadableChange[];
  significance: 'notable' | 'minor';
  before_bbox: Bbox | null;
  after_bbox:  Bbox | null;
  // Regroupement icône/composant : les nœuds internes d'une INSTANCE partagent le même
  // instance_root → le plugin les replie en 1 seul élément (boîte = instance_*_bbox).
  instance_root: string | null;
  instance_name: string | null;
  instance_before_bbox: Bbox | null;
  instance_after_bbox:  Bbox | null;
  // Page-centric : viewport (enfant de premier niveau) auquel ce nœud appartient.
  // C'est l'unité de rendu ET le repère de before_bbox/after_bbox.
  viewport: string | null;
}

/**
 * Changements par calque d'une itération (écran « Avant / après »).
 * Chemin nominal : géométrie et significativité stockées à la capture, aucun snapshot.
 * `currentSnap` / `prevSnap` ne sont fournis qu'en repli legacy (géométrie absente en base).
 */
export function buildNodeDiffs(
  delta: DeltaJSON | null,
  currentSnap: FigmaSnapshot | null,
  prevSnap: FigmaSnapshot | null,
): NodeDiff[] {
  if (!delta) return [];
  const nodeDiffs: NodeDiff[] = [];

  // Significativité PAR NŒUD : stockée à la capture (stampSignificance, cf. significance.service)
  // en priorité — l'arbre complet (nécessaire à la détection des moves « portés » en cascade)
  // n'existe qu'au moment de la capture, donc on ne le reconstruit PAS ici sur le chemin
  // nominal. En repli legacy, déduite de l'arbre reconstruit depuis currentSnap.
  const hasStoredSig = delta.modified.some(n => n.significance !== undefined);
  let notableModIds = new Set<string>();
  if (hasStoredSig) {
    notableModIds = new Set(delta.modified.filter(n => n.significance === 'notable').map(n => n.nodeId));
  } else if (currentSnap) {
    const tree = buildTreeMaps(currentSnap.root);
    const derived = derivedMoveIds(delta, tree.parent);
    notableModIds = new Set(rankDelta(delta, derived).notableModified.map(n => n.nodeId));
  }

  // Bbox par-nœud (position, 4 nombres) : stockée à la capture (enrichDeltaGeometry) pour
  // TOUS les nœuds → on la renvoie systématiquement, **dérivés inclus**. Sans ça, le toggle
  // « dérivés » ne pouvait rien surligner et les déplacements portés étaient invisibles ;
  // et les highlights dépendaient du chargement des vignettes (disparition à la nav ◀▶).
  // Les IMAGES (crops) restent composées côté client à partir de la frame + bbox — aucune
  // génération serveur ici. Repli nodeBboxRelative(snapshot) seulement pour les versions legacy.
  for (const nd of delta.modified) {
    nodeDiffs.push({
      nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
      changes: nd.changes, kind: 'modified',
      readable: formatNodeChanges(nd),
      significance: nd.significance ?? (notableModIds.has(nd.nodeId) ? 'notable' : 'minor'),
      // Le delta courant ne porte pas de bbox « avant » pour les modified : repli
      // prevSnap seulement si téléchargé (legacy) ; sinon null (crop avant = secondaire).
      before_bbox: prevSnap ? nodeBboxRelative(prevSnap, nd.nodeId) : null,
      after_bbox:  nd.bbox ?? (currentSnap ? nodeBboxRelative(currentSnap, nd.nodeId) : null),
      instance_root: nd.instanceRoot ?? null,
      instance_name: nd.instanceName ?? null,
      instance_before_bbox: null, // avant = null sur le chemin nominal (comme before_bbox)
      instance_after_bbox:  nd.instanceBbox ?? null,
      viewport: nd.viewport ?? null,
    });
  }
  for (const nd of delta.added) {
    nodeDiffs.push({
      nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
      changes: [], kind: 'added', readable: [], significance: 'notable',
      before_bbox: null,
      after_bbox:  nd.bbox ?? (currentSnap ? nodeBboxRelative(currentSnap, nd.nodeId) : null),
      instance_root: nd.instanceRoot ?? null,
      instance_name: nd.instanceName ?? null,
      instance_before_bbox: null,
      instance_after_bbox:  nd.instanceBbox ?? null,
      viewport: nd.viewport ?? null,
    });
  }
  for (const nd of delta.removed) {
    nodeDiffs.push({
      nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
      changes: [], kind: 'removed', readable: [], significance: 'notable',
      before_bbox: nd.bbox ?? (prevSnap ? nodeBboxRelative(prevSnap, nd.nodeId) : null),
      after_bbox:  null,
      instance_root: nd.instanceRoot ?? null,
      instance_name: nd.instanceName ?? null,
      instance_before_bbox: nd.instanceBbox ?? null,
      instance_after_bbox:  null,
      viewport: nd.viewport ?? null,
    });
  }
  return nodeDiffs;
}
