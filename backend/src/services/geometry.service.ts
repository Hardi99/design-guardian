import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';
import { findNodeById } from './svg-generator.service.js';
import { instanceRootMap, viewportRootMap } from './tree.service.js';
import { frameKey, summarizeFrames } from './frames.service.js';

export type Bbox = { x: number; y: number; w: number; h: number };

/**
 * Bbox du nœud relative à une ORIGINE choisie (AABB visuelle si présente, sinon x/y/w/h bruts).
 * En page-centric l'origine est le viewport du nœud, la racine (PageNode) n'ayant pas de géométrie.
 */
export function nodeBboxIn(snapshot: FigmaSnapshot, nodeId: string, originId: string): Bbox | null {
  const node = findNodeById(snapshot.root, nodeId);
  const origin = findNodeById(snapshot.root, originId);
  if (!node || !origin) return null;
  const ob = origin.aabb;
  const ox = ob ? ob.x : origin.x;
  const oy = ob ? ob.y : origin.y;
  if (node.aabb) return { x: node.aabb.x - ox, y: node.aabb.y - oy, w: node.aabb.w, h: node.aabb.h };
  return { x: node.x - ox, y: node.y - oy, w: node.width, h: node.height };
}

/** Bbox relative à la racine du snapshot. Conservée pour le mode frame (lecture seule). */
export function nodeBboxRelative(snapshot: FigmaSnapshot, nodeId: string): Bbox | null {
  return nodeBboxIn(snapshot, nodeId, snapshot.root.id);
}

/**
 * Dimensions de l'image de rendu (repère du viewer). En page-centric la racine est une PAGE
 * sans géométrie (0×0 volontaire) et le rendu provisoire est celui de la PREMIÈRE frame suivie
 * (cf. plugin handleSnapshot) : ce sont ses dimensions. null plutôt que 0×0 (échelle nulle).
 */
export function renderFrame(snap: FigmaSnapshot): { w: number; h: number } | null {
  const n = snap.root.type === 'PAGE' ? snap.root.children?.[0] : snap.root;
  if (!n) return null;
  const ab = n.aabb;
  const f = { w: ab ? ab.w : n.width, h: ab ? ab.h : n.height };
  return f.w > 0 && f.h > 0 ? f : null;
}

/**
 * Ajoute `frame` (dims root) + `bbox` par-nœud au delta, pour éviter de retélécharger le
 * snapshot au GET. Attache aussi `instanceRoot`/`instanceName`/`instanceBbox` aux nœuds internes
 * d'icônes/composants (INSTANCE) → le plugin replie leurs changements en UN SEUL élément
 * (une boîte = l'icône), au lieu d'un encadré par sous-vecteur. Géométrie mesurée dans le
 * snapshot d'origine du nœud : courant pour modified/added, précédent pour removed (cf. `bbox`).
 */
export function enrichDeltaGeometry(delta: DeltaJSON, currentSnap: FigmaSnapshot, prevSnap: FigmaSnapshot | null): DeltaJSON {
  const frame = renderFrame(currentSnap) ?? undefined;
  const curInst = instanceRootMap(currentSnap.root);
  const prevInst = prevSnap ? instanceRootMap(prevSnap.root) : null;

  // Page-centric : le repère devient le viewport. En mode frame (racine non-PAGE) les maps
  // restent nulles → origine = la racine, comportement d'origine strictement préservé.
  const curVp  = currentSnap.root.type === 'PAGE' ? viewportRootMap(currentSnap.root) : null;
  const prevVp = prevSnap?.root.type === 'PAGE'   ? viewportRootMap(prevSnap.root)    : null;

  // Clé de frame (dg_id, repli id Figma) par id Figma de frame, pour chaque snapshot : le
  // `viewport` d'un nœud est cette clé, stable d'une version à l'autre (couper-coller).
  const keysOf = (s: FigmaSnapshot | null) =>
    new Map((s?.root.type === 'PAGE' ? s.root.children ?? [] : []).map(t => [t.id, frameKey(t)]));

  const put = (
    arr: DeltaJSON['modified'],
    snap: FigmaSnapshot | null,
    inst: ReturnType<typeof instanceRootMap> | null,
    vp: ReturnType<typeof viewportRootMap> | null,
    keys: Map<string, string>,
  ) =>
    arr.map(nd => {
      const root = inst?.get(nd.nodeId);
      const viewport = vp?.get(nd.nodeId);
      const origin = viewport?.id ?? snap?.root.id;
      return {
        ...nd,
        bbox: snap && origin ? (nodeBboxIn(snap, nd.nodeId, origin) ?? undefined) : undefined,
        instanceRoot: root?.id,
        instanceName: root?.name,
        instanceBbox: root && snap && origin ? (nodeBboxIn(snap, root.id, origin) ?? undefined) : undefined,
        viewport: viewport ? keys.get(viewport.id) : undefined,
      };
    });

  const curKeys = keysOf(currentSnap);
  const prevKeys = keysOf(prevSnap);
  // « Avant » d'un calque modifié : mêmes cadres, lus dans la version précédente. Venu d'une autre
  // frame → aucun : l'image « avant » affichée est celle de sa frame actuelle.
  const before = put(delta.modified.map(nd => ({ ...nd, nodeId: nd.prevNodeId ?? nd.nodeId })), prevSnap, prevInst, prevVp, prevKeys);
  const modified = put(delta.modified, currentSnap, curInst, curVp, curKeys).map((nd, i) =>
    before[i]?.viewport === nd.viewport
      ? { ...nd, beforeBbox: before[i]?.bbox, beforeInstanceBbox: before[i]?.instanceBbox }
      : nd);
  const added    = put(delta.added,    currentSnap, curInst, curVp, curKeys);
  const removed  = put(delta.removed,  prevSnap,    prevInst, prevVp, prevKeys);

  const viewports = buildViewports([...modified, ...added, ...removed], currentSnap);
  const changesByKey = new Map((viewports ?? []).map(v => [v.key, v.changes]));
  return {
    ...delta, frame, modified, added, removed, viewports,
    frames: summarizeFrames(changesByKey, currentSnap, prevSnap),
  };
}

/**
 * Un cadre navigable par viewport touché. `changes` compte les GROUPES (clé = instanceRoot
 * ?? nodeId) : les nœuds internes d'une même icône comptent pour 1, sinon la liste des
 * frames afficherait un nombre que le viewer contredirait (cf. regroupement d'icônes).
 * Ordre = celui des enfants dans le snapshot, pour un affichage stable.
 */
function buildViewports(nodes: DeltaJSON['modified'], snap: FigmaSnapshot): DeltaJSON['viewports'] {
  if (snap.root.type !== 'PAGE') return undefined;
  const groups = new Map<string, Set<string>>();
  for (const nd of nodes) {
    if (!nd.viewport) continue;
    const set = groups.get(nd.viewport) ?? new Set<string>();
    set.add(nd.instanceRoot ?? nd.nodeId);
    groups.set(nd.viewport, set);
  }
  const out: NonNullable<DeltaJSON['viewports']> = [];
  for (const top of snap.root.children ?? []) {
    const key = frameKey(top);
    const set = groups.get(key);
    if (!set) continue;
    const ab = top.aabb;
    out.push({
      id: top.id, key, name: top.name,
      frame: { w: ab ? ab.w : top.width, h: ab ? ab.h : top.height },
      changes: set.size,
    });
  }
  return out;
}
