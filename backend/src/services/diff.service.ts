import type {
  FigmaSnapshot,
  NodeSnapshot,
  FigmaColor,
  FigmaFill,
  FigmaStroke,
  NodeDelta,
  PropertyChange,
  DeltaJSON,
} from '../types/figma.js';

// Types sans repère propre dans Figma : leurs bornes suivent leurs enfants, qui se mesurent
// donc dans le cadre qui les contient (sinon un enfant qui élargit le groupe « déplace » ses frères).
const COORD_TRANSPARENT = new Set(['GROUP', 'BOOLEAN_OPERATION']);

interface FlatEntry {
  node: NodeSnapshot;               // tel que capturé (coordonnées absolues)
  local: { x: number; y: number };  // position dans le cadre de référence
  frame: NodeSnapshot | null;        // cadre de référence
  parent: NodeSnapshot | null;
  parentKey: string | null;         // clé d'appariement du parent (changement de parent)
  frameKey: string | null;          // clé d'appariement du cadre de référence
}

export class DiffService {
  private readonly EPSILON = 0.01; // px tolerance for geometric comparisons

  compareSnapshots(v1: FigmaSnapshot, v2: FigmaSnapshot): DeltaJSON {
    const startTime = performance.now();

    // Matcher en couches, NŒUD PAR NŒUD : dg_id quand les deux versions le portent (stable —
    // survit clone/rename/réordre/cross-branch) → id Figma (same-branch) → chemin d'arbre
    // (legacy sans dg_id, cross-branch cloné). Ne dépend pas de la racine : un nœud non
    // stampé (viewer read-only) retombe seul sur l'id, sans entraîner le reste.
    const dg1 = this.dgIds(v1.root);
    const dg2 = this.dgIds(v2.root);
    const sameBranch = v1.root.id === v2.root.id;
    const keyer = (other: Set<string>) => (node: NodeSnapshot, path: string): string => {
      if (node.dg_id && other.has(node.dg_id)) return `dg:${node.dg_id}`;
      return sameBranch ? `id:${node.id}` : `path:${path}`;
    };
    const v1Map = this.flatten(v1.root, keyer(dg2));
    const v2Map = this.flatten(v2.root, keyer(dg1));

    const modified: NodeDelta[] = [];
    const added: NodeDelta[] = [];
    const removed: NodeDelta[] = [];

    // Instance échangée (autre composant ou variante) : Figma recrée ses calques internes avec
    // de nouveaux ids. Ils font partie de l'échange (signalé sur l'instance), pas des ajouts/suppressions.
    const swapped = new Set([...v1Map].filter(([k, e]) => {
      const b = v2Map.get(k)?.node.component;
      return !!e.node.component && !!b && e.node.component.key !== b.key;
    }).map(([k]) => k));
    const inSwap = (map: Map<string, FlatEntry>, key: string): boolean => {
      for (let p = map.get(key)?.parentKey ?? null; p; p = map.get(p)?.parentKey ?? null) if (swapped.has(p)) return true;
      return false;
    };

    // Removed: in v1 but not in v2. nodeId = raw Figma id (downstream lookups key on it).
    for (const [key, { node }] of v1Map) {
      if (!v2Map.has(key) && !inSwap(v1Map, key)) {
        removed.push({ nodeId: node.id, nodeName: node.name, nodeType: node.type, changes: [] });
      }
    }

    // Added: in v2 but not in v1.
    for (const [key, { node }] of v2Map) {
      if (!v1Map.has(key) && !inSwap(v2Map, key)) {
        added.push({ nodeId: node.id, nodeName: node.name, nodeType: node.type, changes: [] });
      }
    }

    // Modified: in both, compare properties.
    for (const [key, e1] of v1Map) {
      const e2 = v2Map.get(key);
      if (!e2) continue;

      // Position comparée dans un repère COMMUN aux deux versions : le cadre de référence
      // s'il n'a pas changé ; sinon le parent s'il n'a pas changé (enfant d'un groupe
      // déplacé en bloc : il a suivi) ; sinon la position visuelle absolue.
      const sameFrame = e1.frameKey === e2.frameKey;
      const sameParent = e1.parentKey === e2.parentKey;
      // Rotation : toujours lue dans le parent (groupe compris). Un calque contenu suit la rotation
      // de son conteneur sans avoir été touché ; s'il est dans un groupe tourné, sa position aussi.
      const angle = (e: FlatEntry) => {
        const ref = sameParent ? e.parent : sameFrame ? e.frame : null;
        return e.node.rotation === undefined ? undefined : e.node.rotation - (ref?.rotation ?? 0);
      };
      const parentTurned = sameParent && Math.abs(this.turn(e1.parent?.rotation ?? 0, e2.parent?.rotation ?? 0)) > this.EPSILON;
      const refOf = (e: FlatEntry) => (sameFrame && !parentTurned ? e.frame : sameParent ? e.parent : null);
      const posOf = (n: NodeSnapshot, ref: NodeSnapshot | null) => (ref ? this.localPosition(n, ref) : { x: n.x, y: n.y });
      // Frame de premier niveau (enfant direct de la page, hors élément flottant) : la ranger
      // ailleurs sur le canvas n'est pas un changement de design → sa position n'est pas comparée.
      const onCanvas = (e: FlatEntry) => e.parent?.type === 'PAGE' && !e.node.floating;
      const p1 = posOf(e1.node, refOf(e1));
      const p2 = onCanvas(e1) && onCanvas(e2) ? p1 : this.movedFrom(p1, e1.node, refOf(e1), e2.node, refOf(e2));
      const v2Node = e2.node;
      const changes = this.compareNodes({ ...e1.node, ...p1, rotation: angle(e1) }, { ...v2Node, ...p2, rotation: angle(e2) });
      if (!sameParent) {
        const from = e1.parent?.name ?? '—';
        const to = e2.parent?.name ?? '—';
        changes.unshift({ property: 'parent', oldValue: from, newValue: to, delta: `${from} → ${to}` });
      }
      if (changes.length > 0) {
        modified.push({
          nodeId: v2Node.id, nodeName: v2Node.name, nodeType: v2Node.type, changes,
          ...(e1.node.id !== v2Node.id ? { prevNodeId: e1.node.id } : {}),
          layoutSizingHorizontal: v2Node.layoutSizingHorizontal,
          layoutSizingVertical: v2Node.layoutSizingVertical,
          layoutPositioning: v2Node.layoutPositioning,
          inAutoLayout: e2.parent?.layoutMode === undefined ? undefined : e2.parent.layoutMode !== 'NONE',
        });
      }
    }

    const endTime = performance.now();

    return {
      modified,
      added,
      removed,
      totalChanges: modified.length + added.length + removed.length,
      metadata: {
        v1CapturedAt: v1.capturedAt,
        v2CapturedAt: v2.capturedAt,
        epsilon: this.EPSILON,
        processingTimeMs: Math.round(endTime - startTime),
      },
    };
  }

  // Aplatit l'arbre en map clé→entrée. La clé est fournie par `keyOf` (matcher en couches).
  // `local` = position dans le cadre de référence (comme le panneau Figma) : les snapshots
  // portent des coordonnées absolues, et comparer l'absolu signalerait tout le contenu
  // d'un cadre déplacé. Parent et cadre sont identifiés par leur clé d'appariement, pour
  // détecter un changement de parent entre versions. La racine garde ses coordonnées.
  private flatten(root: NodeSnapshot, keyOf: (node: NodeSnapshot, path: string) => string): Map<string, FlatEntry> {
    const map = new Map<string, FlatEntry>();
    type Ref = { node: NodeSnapshot; key: string } | null;
    let rootRef: Ref = null;
    const traverse = (node: NodeSnapshot, path: string, parent: Ref, frame: Ref): void => {
      const key = keyOf(node, path);
      map.set(key, {
        node,
        frame: frame?.node ?? null,
        local: frame ? this.localPosition(node, frame.node) : { x: node.x, y: node.y },
        parent: parent?.node ?? null, parentKey: parent?.key ?? null, frameKey: frame?.key ?? null,
      });
      const self = { node, key };
      rootRef ??= self;
      const childFrame = frame && COORD_TRANSPARENT.has(node.type) ? frame : self;
      // Élément flottant : rangé sous la frame qu'il recouvre, mais son vrai parent est la page.
      node.children?.forEach((child, i) => {
        const childPath = `${path}/${i}:${child.type}:${child.name}`;
        if (child.floating) traverse(child, childPath, rootRef, rootRef);
        else traverse(child, childPath, self, childFrame);
      });
    };
    traverse(root, `${root.type}:${root.name}`, null, null);
    return map;
  }

  private dgIds(root: NodeSnapshot): Set<string> {
    const ids = new Set<string>();
    const visit = (n: NodeSnapshot): void => {
      if (n.dg_id) ids.add(n.dg_id);
      n.children?.forEach(visit);
    };
    visit(root);
    return ids;
  }

  // Position de `node` dans le repère de `frame`. `rotation` suit la convention de capture
  // (extractRotation du plugin) : la matrice absolue du repère vaut [[cos r, -sin r], [sin r, cos r]].
  private localPosition(node: NodeSnapshot, frame: NodeSnapshot): { x: number; y: number } {
    const dx = node.x - frame.x;
    const dy = node.y - frame.y;
    const r = ((frame.rotation ?? 0) * Math.PI) / 180;
    if (r === 0) return { x: dx, y: dy };
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    return { x: cos * dx + sin * dy, y: -sin * dx + cos * dy };
  }

  // Position d'arrivée de `b`, comparable à `p1` (position de `a`). x/y = coin d'ORIGINE du calque :
  // il tourne avec lui, donc un calque tourné ou retourné sur place semblerait déplacé de sa propre
  // taille. Dans ce cas on compare les positions « remis droit », déduites du centre (immobile).
  private movedFrom(
    p1: { x: number; y: number }, a: NodeSnapshot, refA: NodeSnapshot | null, b: NodeSnapshot, refB: NodeSnapshot | null,
  ): { x: number; y: number } {
    const p2 = refB ? this.localPosition(b, refB) : { x: b.x, y: b.y };
    const useBox = !!a.aabb && !!b.aabb;
    const upright = (n: NodeSnapshot, ref: NodeSnapshot | null) => {
      const r = ((n.rotation ?? 0) * Math.PI) / 180;
      const cos = Math.cos(r), sin = Math.sin(r), hw = n.width / 2, hh = n.height / 2;
      const c = useBox && n.aabb
        ? { x: n.aabb.x + n.aabb.w / 2, y: n.aabb.y + n.aabb.h / 2 }
        : { x: n.x + cos * hw - sin * hh, y: n.y + sin * hw + cos * hh };
      const l = ref ? this.localPosition({ ...n, ...c }, ref) : c;
      return { x: l.x - hw, y: l.y - hh };
    };
    const ua = upright(a, refA), ub = upright(b, refB);
    const dx = ub.x - ua.x, dy = ub.y - ua.y;
    const angle = (n: NodeSnapshot, ref: NodeSnapshot | null) => (n.rotation ?? 0) - (ref?.rotation ?? 0);
    const turned = Math.abs(this.turn(angle(a, refA), angle(b, refB))) > this.EPSILON;
    const still = Math.abs(dx) <= this.EPSILON && Math.abs(dy) <= this.EPSILON; // miroir : l'angle peut ne pas changer
    return turned || still ? { x: p1.x + dx, y: p1.y + dy } : p2;
  }

  // Plus court chemin entre deux angles, dans ]−180, 180] : Figma rend un demi-tour tantôt 180, tantôt −180.
  private turn(from: number, to: number): number {
    const d = (((to - from) % 360) + 360) % 360;
    return d > 180 ? d - 360 : d;
  }

  private compareNodes(v1: NodeSnapshot, v2: NodeSnapshot): PropertyChange[] {
    const changes: PropertyChange[] = [];

    // Position (dans un repère commun — cf. compareSnapshots)
    this.compareNumeric(changes, 'x', v1.x, v2.x, 'px');
    this.compareNumeric(changes, 'y', v1.y, v2.y, 'px');

    // Dimensions
    this.compareNumeric(changes, 'width', v1.width, v2.width, 'px');
    this.compareNumeric(changes, 'height', v1.height, v2.height, 'px');

    // Opacity
    if (Math.abs(v2.opacity - v1.opacity) > 0.001) {
      changes.push({
        property: 'opacity',
        oldValue: v1.opacity,
        newValue: v2.opacity,
        delta: `${Math.round(v1.opacity * 100)}% -> ${Math.round(v2.opacity * 100)}%`,
      });
    }

    // Corner radius — uniforme ET par-coin. Si les deux côtés sont uniformes, on garde
    // EXACTEMENT le comportement scalaire historique (+X.XXpx). Dès qu'un côté est par-coin
    // (cornerRadii), on normalise en 4-uplet [TL,TR,BR,BL] et on compare coin par coin à ε.
    if (!v1.cornerRadii && !v2.cornerRadii) {
      if (v1.cornerRadius !== undefined && v2.cornerRadius !== undefined) {
        this.compareNumeric(changes, 'cornerRadius', v1.cornerRadius, v2.cornerRadius, 'px');
      }
    } else {
      const r1 = this.cornerTuple(v1);
      const r2 = this.cornerTuple(v2);
      if (r1 && r2) {
        // coin le plus modifié → oldValue/newValue numériques (significance garde son seuil 1px)
        let maxI = -1, maxD = 0;
        for (let i = 0; i < 4; i++) {
          const d = Math.abs((r1[i] ?? 0) - (r2[i] ?? 0));
          if (d > maxD) { maxD = d; maxI = i; }
        }
        if (maxD > this.EPSILON && maxI >= 0) {
          const fmt = (t: number[]) => t.map(n => Number(n.toFixed(2))).join('/');
          changes.push({
            property: 'cornerRadius',
            oldValue: r1[maxI],
            newValue: r2[maxI],
            delta: `${fmt(r1)} → ${fmt(r2)} px`,
          });
        }
      }
    }

    // Stroke weight
    if (v1.strokeWeight !== undefined && v2.strokeWeight !== undefined) {
      this.compareNumeric(changes, 'strokeWeight', v1.strokeWeight, v2.strokeWeight, 'px');
    }

    // Peintures : remplissages ET contours, par le même comparateur (tous, pas seulement le premier).
    this.comparePaints(changes, 'fill', v1.fills, v2.fills);
    this.comparePaints(changes, 'stroke', v1.strokes, v2.strokes);

    // Vector paths (for VECTOR nodes)
    if (v1.vectorPaths && v2.vectorPaths) {
      const v1Data = v1.vectorPaths.map(p => p.data).join('|');
      const v2Data = v2.vectorPaths.map(p => p.data).join('|');
      if (v1Data !== v2Data) {
        changes.push({ property: 'vectorPaths', oldValue: 'previous', newValue: 'modified', delta: 'Path geometry modified' });
      }
    }

    // Visibility change
    if (v1.visible !== undefined && v2.visible !== undefined && v1.visible !== v2.visible) {
      changes.push({
        property: 'visible',
        oldValue: v1.visible,
        newValue: v2.visible,
        delta: v2.visible ? 'hidden → visible' : 'visible → hidden',
      });
    }

    // Rotation
    if (v1.rotation !== undefined && v2.rotation !== undefined) {
      this.compareNumeric(changes, 'rotation', v1.rotation, v1.rotation + this.turn(v1.rotation, v2.rotation), '°');
    }

    // Text content
    if (v1.characters !== undefined && v2.characters !== undefined && v1.characters !== v2.characters) {
      changes.push({ property: 'characters', oldValue: v1.characters, newValue: v2.characters, delta: 'Texte modifié' });
    }

    // Font size
    if (v1.fontSize !== undefined && v2.fontSize !== undefined) {
      this.compareNumeric(changes, 'fontSize', v1.fontSize, v2.fontSize, 'px');
    }

    // Font family
    if (v1.fontFamily !== undefined && v2.fontFamily !== undefined && v1.fontFamily !== v2.fontFamily) {
      changes.push({ property: 'fontFamily', oldValue: v1.fontFamily, newValue: v2.fontFamily, delta: `${v1.fontFamily} → ${v2.fontFamily}` });
    }

    // Font weight
    if (v1.fontWeight !== undefined && v2.fontWeight !== undefined && v1.fontWeight !== v2.fontWeight) {
      changes.push({ property: 'fontWeight', oldValue: v1.fontWeight, newValue: v2.fontWeight, delta: `${v1.fontWeight} → ${v2.fontWeight}` });
    }

    // Font style (italic / normal)
    if (v1.fontStyle !== undefined && v2.fontStyle !== undefined && v1.fontStyle !== v2.fontStyle) {
      changes.push({ property: 'fontStyle', oldValue: v1.fontStyle, newValue: v2.fontStyle, delta: `${v1.fontStyle} → ${v2.fontStyle}` });
    }

    // Micro-typographie (px uniquement — cf. capture plugin)
    if (v1.letterSpacing !== undefined && v2.letterSpacing !== undefined) {
      this.compareNumeric(changes, 'letterSpacing', v1.letterSpacing, v2.letterSpacing, 'px');
    }
    if (v1.lineHeight !== undefined && v2.lineHeight !== undefined) {
      this.compareNumeric(changes, 'lineHeight', v1.lineHeight, v2.lineHeight, 'px');
    }

    // Effects — compare count + per-effect values (not just count)
    const v1Effects = v1.effects ?? [];
    const v2Effects = v2.effects ?? [];
    if (v1Effects.length !== v2Effects.length) {
      changes.push({ property: 'effects', oldValue: `${v1Effects.length} effet(s)`, newValue: `${v2Effects.length} effet(s)`, delta: `${v1Effects.length} → ${v2Effects.length}` });
    } else {
      for (let i = 0; i < v1Effects.length; i++) {
        const e1 = v1Effects[i];
        const e2 = v2Effects[i];
        if (!e1 || !e2) continue;
        const label = v1Effects.length > 1 ? `effect[${i}]` : 'effect';
        if (e1.type !== e2.type) {
          changes.push({ property: `${label}.type`, oldValue: e1.type, newValue: e2.type, delta: `${e1.type} → ${e2.type}` });
          continue;
        }
        if (e1.offset && e2.offset && (Math.abs(e1.offset.x - e2.offset.x) > this.EPSILON || Math.abs(e1.offset.y - e2.offset.y) > this.EPSILON)) {
          const fmt = (o: { x: number; y: number }) => `(${o.x}, ${o.y})`;
          changes.push({ property: `${label}.offset`, oldValue: fmt(e1.offset), newValue: fmt(e2.offset), delta: `${fmt(e1.offset)} → ${fmt(e2.offset)}` });
        }
        if (e1.spread !== undefined && e2.spread !== undefined) this.compareNumeric(changes, `${label}.spread`, e1.spread, e2.spread, 'px');
        if (e1.visible !== e2.visible)
          changes.push({ property: `${label}.visible`, oldValue: e1.visible, newValue: e2.visible, delta: e2.visible ? 'caché → visible' : 'visible → caché' });
        if (Math.abs(e1.radius - e2.radius) > this.EPSILON)
          changes.push({ property: `${label}.radius`, oldValue: e1.radius, newValue: e2.radius, delta: `${e1.radius}px → ${e2.radius}px` });
        if (e1.color && e2.color && !this.colorsEqual(e1.color, e2.color)) {
          const oldHex = this.colorToHex(e1.color);
          const newHex = this.colorToHex(e2.color);
          changes.push({ property: `${label}.color`, oldValue: oldHex, newValue: newHex, delta: `${oldHex} → ${newHex}` });
        }
      }
    }

    this.compareAutoLayout(changes, v1, v2);
    this.compareComponent(changes, v1, v2);

    return changes;
  }

  /**
   * Compare deux listes de peintures (remplissages ou contours). Propriétés émises : `<p>s`
   * (nombre), `<p>` / `<p>[i]` (type ou couleur unie), `.gradient` (étapes, angle), `.image`,
   * `.scaleMode`, `.visible`. Un champ absent d'un côté (capture ancienne) n'est pas comparé.
   */
  private comparePaints(
    changes: PropertyChange[],
    p: 'fill' | 'stroke',
    a: readonly (FigmaFill | FigmaStroke)[],
    b: readonly (FigmaFill | FigmaStroke)[],
  ): void {
    if (a.length !== b.length) {
      changes.push({ property: `${p}s`, oldValue: `${a.length} ${p}(s)`, newValue: `${b.length} ${p}(s)`, delta: `${a.length} → ${b.length}` });
    }
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const p1 = a[i] as FigmaFill;
      const p2 = b[i] as FigmaFill;
      const label = a.length > 1 ? `${p}[${i}]` : p;
      if (p1.type !== p2.type) {
        changes.push({ property: label, oldValue: p1.type, newValue: p2.type, delta: `${p1.type} → ${p2.type}` });
        continue;
      }
      if (p1.type === 'SOLID' && p1.color && p2.color && !this.colorsEqual(p1.color, p2.color)) {
        const oldHex = this.colorToHex(p1.color);
        const newHex = this.colorToHex(p2.color);
        changes.push({ property: label, oldValue: oldHex, newValue: newHex, delta: `${oldHex} → ${newHex}` });
      }
      if (p1.gradientStops && p2.gradientStops && this.gradientChanged(p1, p2)) {
        const hexes = (f: FigmaFill) => (f.gradientStops ?? []).map(st => this.colorToHex(st.color)).join(', ');
        const h1 = hexes(p1), h2 = hexes(p2);
        const angleChanged = p1.gradientAngle !== undefined && p2.gradientAngle !== undefined && Math.abs(p1.gradientAngle - p2.gradientAngle) > 1;
        const delta = h1 !== h2 ? `${h1} → ${h2}`
          : angleChanged ? `angle ${Math.round(p1.gradientAngle!)}° → ${Math.round(p2.gradientAngle!)}°`
          : 'positions des couleurs modifiées';
        changes.push({ property: `${label}.gradient`, oldValue: h1, newValue: h2, delta });
      }
      if (p1.imageHash !== undefined && p2.imageHash !== undefined && p1.imageHash !== p2.imageHash) {
        changes.push({ property: `${label}.image`, oldValue: p1.imageHash, newValue: p2.imageHash, delta: 'image remplacée' });
      }
      if (p1.scaleMode !== undefined && p2.scaleMode !== undefined && p1.scaleMode !== p2.scaleMode) {
        changes.push({ property: `${label}.scaleMode`, oldValue: p1.scaleMode, newValue: p2.scaleMode, delta: `${p1.scaleMode} → ${p2.scaleMode}` });
      }
      if (p1.visible !== undefined && p2.visible !== undefined && p1.visible !== p2.visible) {
        changes.push({ property: `${label}.visible`, oldValue: p1.visible, newValue: p2.visible, delta: p2.visible ? 'masqué → visible' : 'visible → masqué' });
      }
    }
  }

  // Auto-layout : direction, espacement, marges (une seule propriété), alignements, retour à la
  // ligne. Comparé seulement si présent des deux côtés (capture ancienne → rien).
  private compareAutoLayout(changes: PropertyChange[], v1: NodeSnapshot, v2: NodeSnapshot): void {
    if (v1.layoutMode !== undefined && v2.layoutMode !== undefined && v1.layoutMode !== v2.layoutMode) {
      changes.push({ property: 'layoutMode', oldValue: v1.layoutMode, newValue: v2.layoutMode, delta: `${v1.layoutMode} → ${v2.layoutMode}` });
    }
    const a = v1.autoLayout, b = v2.autoLayout;
    if (!a || !b) return;
    this.compareNumeric(changes, 'itemSpacing', a.itemSpacing, b.itemSpacing, 'px');
    const pad = (x: typeof a) => [x.paddingTop, x.paddingRight, x.paddingBottom, x.paddingLeft];
    const p1 = pad(a), p2 = pad(b);
    if (p1.some((v, i) => Math.abs(v - (p2[i] ?? v)) > this.EPSILON)) {
      changes.push({ property: 'padding', oldValue: p1.join('/'), newValue: p2.join('/'), delta: `${p1.join('/')} → ${p2.join('/')}` });
    }
    for (const k of ['primaryAxisAlignItems', 'counterAxisAlignItems', 'layoutWrap'] as const) {
      if (a[k] !== b[k]) changes.push({ property: k, oldValue: a[k], newValue: b[k], delta: `${a[k]} → ${b[k]}` });
    }
  }

  // Instance : variantes changées (une propriété chacune) ; « composant échangé » si le composant
  // principal change HORS d'un même jeu de variantes, ou dans le même jeu sans variante changée
  // (dans le doute, on montre). Jeu identifié par sa clé (setKey) — deux bibliothèques peuvent
  // avoir des jeux homonymes — ; repli sur le nom pour les captures antérieures à setKey.
  private compareComponent(changes: PropertyChange[], v1: NodeSnapshot, v2: NodeSnapshot): void {
    const a = v1.component, b = v2.component;
    if (!a || !b) return;
    const sameSet = a.setKey !== undefined && b.setKey !== undefined
      ? a.setKey === b.setKey
      : a.set !== undefined && a.set === b.set;
    const va = a.variant ?? {}, vb = b.variant ?? {};
    const variantChanges: PropertyChange[] = [];
    if (sameSet) {
      for (const k of new Set([...Object.keys(va), ...Object.keys(vb)])) {
        if (va[k] !== vb[k]) {
          variantChanges.push({ property: `variant.${k}`, oldValue: va[k], newValue: vb[k], delta: `${String(va[k] ?? '—')} → ${String(vb[k] ?? '—')}` });
        }
      }
    }
    if (a.key !== b.key && variantChanges.length === 0) {
      const label = (c: typeof a) => (c.set ? `${c.set} (${c.name})` : c.name);
      changes.push({ property: 'component', oldValue: label(a), newValue: label(b), delta: `${label(a)} → ${label(b)}` });
      return;
    }
    changes.push(...variantChanges);
  }

  // Étapes (position ± ε, couleur) ou angle (± 1°) différents.
  private gradientChanged(a: FigmaFill, b: FigmaFill): boolean {
    const s1 = a.gradientStops ?? [], s2 = b.gradientStops ?? [];
    if (s1.length !== s2.length) return true;
    if (a.gradientAngle !== undefined && b.gradientAngle !== undefined && Math.abs(a.gradientAngle - b.gradientAngle) > 1) return true;
    return s1.some((st, i) => {
      const other = s2[i];
      return !other || Math.abs(st.position - other.position) > this.EPSILON || !this.colorsEqual(st.color, other.color);
    });
  }

  private compareNumeric(
    changes: PropertyChange[],
    property: string,
    oldVal: number,
    newVal: number,
    unit: string,
  ): void {
    if (Math.abs(newVal - oldVal) > this.EPSILON) {
      const diff = newVal - oldVal;
      const sign = diff > 0 ? '+' : '';
      changes.push({
        property,
        oldValue: oldVal,
        newValue: newVal,
        delta: `${sign}${diff.toFixed(2)}${unit}`,
      });
    }
  }

  private colorsEqual(a: FigmaColor, b: FigmaColor): boolean {
    return (
      Math.abs(a.r - b.r) < 0.004 &&
      Math.abs(a.g - b.g) < 0.004 &&
      Math.abs(a.b - b.b) < 0.004 &&
      Math.abs(a.a - b.a) < 0.004
    );
  }

  // 4-uplet de rayons [TL,TR,BR,BL] : par-coin si présent, sinon uniforme étalé, sinon null.
  private cornerTuple(n: NodeSnapshot): number[] | null {
    if (n.cornerRadii && n.cornerRadii.length === 4) return n.cornerRadii;
    if (n.cornerRadius !== undefined) return [n.cornerRadius, n.cornerRadius, n.cornerRadius, n.cornerRadius];
    return null;
  }

  private colorToHex(color: FigmaColor): string {
    const r = Math.round(color.r * 255).toString(16).padStart(2, '0');
    const g = Math.round(color.g * 255).toString(16).padStart(2, '0');
    const b = Math.round(color.b * 255).toString(16).padStart(2, '0');
    const hex = `#${r}${g}${b}`.toUpperCase();
    if (color.a < 1) {
      const a = Math.round(color.a * 255).toString(16).padStart(2, '0');
      return `${hex}${a}`;
    }
    return hex;
  }
}
