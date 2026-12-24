// Restauration par réapplication des valeurs du snapshot (repli quand aucune copie n'existe).
import type { NodeSnapshot } from '../types';
import { changedProps, pickMatch, planResize } from '../restoreDiff.js';
import { readDgId } from '../figmaIdentity.js';
import { gradientAngleOf } from './extract';
import { placementFor, relativeTo, type Matrix } from '../placement.js';

// ─── Delta-based restore helpers ─────────────────────────────────────────────

// Reconstruct the Figma font style string from stored weight + italic flag.
export function weightToStyle(weight?: number, italic = false): string {
  const w = weight ?? 400;
  const base =
    w <= 100 ? 'Thin'       : w <= 200 ? 'ExtraLight' :
    w <= 300 ? 'Light'      : w <= 400 ? 'Regular'    :
    w <= 500 ? 'Medium'     : w <= 600 ? 'SemiBold'   :
    w <= 700 ? 'Bold'       : w <= 800 ? 'ExtraBold'  : 'Black';
  return italic ? (base === 'Regular' ? 'Italic' : `${base} Italic`) : base;
}

// Load + apply font for a text node. Tries the exact stored style string first
// (source of truth), then the weight-derived approximation, then Regular/Italic.
export async function restoreFont(t: TextNode, snap: NodeSnapshot): Promise<void> {
  const family = snap.fontFamily
    ?? (typeof t.fontName !== 'symbol' && !Array.isArray(t.fontName) ? (t.fontName as FontName).family : 'Inter');
  const candidates = [
    snap.fontStyleName,                                          // exact round-trip
    weightToStyle(snap.fontWeight, snap.fontStyle === 'italic'), // approximation (old checkpoints)
    snap.fontStyle === 'italic' ? 'Italic' : 'Regular',          // last-resort fallback
  ].filter((s): s is string => !!s);
  for (const style of candidates) {
    try {
      await figma.loadFontAsync({ family, style });
      t.fontName = { family, style };
      return;
    } catch { /* try next candidate */ }
  }
}

// Charge TOUTES les polices présentes dans un nœud texte. Figma exige que chaque
// police soit chargée avant de muter characters/fontName/fontSize — sinon "unloaded
// font" → throw (W4 : restore multi-police). Résilient aux polices indisponibles.
export async function loadNodeFonts(t: TextNode): Promise<void> {
  const len = t.characters.length;
  const fonts: FontName[] = len > 0
    ? t.getRangeAllFontNames(0, len)
    : [typeof t.fontName !== 'symbol' && !Array.isArray(t.fontName) ? t.fontName as FontName : { family: 'Inter', style: 'Regular' }];
  await Promise.all(fonts.map(f => figma.loadFontAsync(f).catch(() => { /* police indisponible — on ignore */ })));
}

function parentHasAutoLayout(node: SceneNode): boolean {
  const p = node.parent;
  return !!(p && 'layoutMode' in p && (p as FrameNode).layoutMode !== 'NONE');
}

// Conteneur auquel Figma rapporte la position : le 1er parent qui n'est ni un groupe ni une
// opération booléenne. Directement sur la page : null (absolu = relatif).
function containerTransform(node: SceneNode): Matrix | null {
  let p: BaseNode | null = node.parent;
  while (p && (p.type === 'GROUP' || p.type === 'BOOLEAN_OPERATION')) p = p.parent;
  return p && 'absoluteTransform' in p ? p.absoluteTransform as Matrix : null;
}

// Position + rotation, comparées à l'état du calque MAINTENANT : son cadre vient d'être remis en
// place et l'a emmené avec lui. Renvoie true si le calque a bougé.
function placeNode(node: SceneNode, snap: NodeSnapshot): boolean {
  if (!('relativeTransform' in node)) return false;
  const inFlow = parentHasAutoLayout(node) && (node as FrameNode).layoutPositioning !== 'ABSOLUTE';
  const target = placementFor(node.absoluteTransform as Matrix, snap, inFlow);
  if (!target) return false;
  const container = containerTransform(node);
  (node as FrameNode).relativeTransform = container ? relativeTo(container, target) : target; // auto-layout : Figma ignore la position
  return true;
}

// Single source of truth for applying a node's stored properties (position et rotation : placeNode).
// Restore passes the full set; every property the snapshot holds is covered here.
export async function applyDeltaProps(node: SceneNode, snap: NodeSnapshot, props: Set<string>): Promise<void> {
  const inAutoLayout = parentHasAutoLayout(node);

  if ((props.has('width') || props.has('height')) && 'resize' in node) {
    // En auto-layout, la taille dépend du mode de l'enfant (FIXED/HUG/FILL) : on restaure
    // le mode puis on resize (Figma applique aux axes FIXED, ignore HUG/FILL). Hors auto-layout,
    // resize absolu classique. Chaque écriture est guardée (modes parfois non assignables).
    const plan = planResize(snap, inAutoLayout);
    const n = node as unknown as Record<string, unknown>;
    if (plan.hSizing && 'layoutSizingHorizontal' in node) { try { n.layoutSizingHorizontal = plan.hSizing; } catch { /* non assignable */ } }
    if (plan.vSizing && 'layoutSizingVertical' in node)   { try { n.layoutSizingVertical = plan.vSizing; } catch { /* non assignable */ } }
    if (plan.resize) { try { (node as LayoutMixin).resize(plan.resize.width, plan.resize.height); } catch { /* contraint par le layout */ } }
  }
  if (props.has('opacity')  && 'opacity' in node) (node as BlendMixin).opacity = snap.opacity;
  if (props.has('visible'))                       node.visible = snap.visible ?? true;
  if ((props.has('cornerRadius') || props.has('cornerRadii')) && 'cornerRadius' in node) {
    if (snap.cornerRadii && snap.cornerRadii.length === 4) {
      const n = node as unknown as Record<string, number>;
      try {
        n.topLeftRadius = snap.cornerRadii[0]; n.topRightRadius = snap.cornerRadii[1];
        n.bottomRightRadius = snap.cornerRadii[2]; n.bottomLeftRadius = snap.cornerRadii[3];
      } catch { /* non assignable sur ce type de nœud */ }
    } else if (snap.cornerRadius !== undefined) {
      (node as CornerMixin).cornerRadius = snap.cornerRadius;
    }
  }
  if (props.has('strokeWeight') && 'strokeWeight' in node && snap.strokeWeight !== undefined)
    (node as MinimalStrokesMixin).strokeWeight = snap.strokeWeight;

  if (props.has('fills') && 'fills' in node) {
    const paints: Paint[] = [];
    const live = (node as GeometryMixin).fills;
    for (const [i, f] of snap.fills.entries()) {
      if (f.type === 'SOLID' && f.color) {
        paints.push({ type: 'SOLID', color: { r: f.color.r, g: f.color.g, b: f.color.b }, opacity: f.color.a, visible: f.visible ?? true } as SolidPaint);
      } else if ((f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL') && f.gradientStops?.length) {
        // La capture n'a que l'angle arrondi : si le dégradé en place a le même, seules ses couleurs
        // ont changé → on garde son placement exact.
        const now = Array.isArray(live) ? (live as readonly Paint[])[i] : undefined;
        const kept = now?.type === f.type && gradientAngleOf((now as GradientPaint).gradientTransform) === f.gradientAngle
          ? (now as GradientPaint).gradientTransform : undefined;
        const r = ((f.gradientAngle ?? 0) * Math.PI) / 180;
        const cos = Math.cos(r), sin = Math.sin(r);
        paints.push({ type: f.type, gradientStops: f.gradientStops.map(s => ({ position: s.position, color: s.color })), gradientTransform: kept ?? [[cos, sin, 0.5 * (1 - cos - sin)], [-sin, cos, 0.5 * (1 + sin - cos)]] as Transform, visible: f.visible ?? true, opacity: f.opacity ?? 1 } as GradientPaint);
      } else if (f.type === 'IMAGE' && f.imageHash) {
        paints.push({ type: 'IMAGE', imageHash: f.imageHash, scaleMode: (f.scaleMode as ImagePaint['scaleMode']) ?? 'FILL', visible: f.visible ?? true, opacity: f.opacity ?? 1 } as ImagePaint);
      }
    }
    if (paints.length > 0) (node as GeometryMixin).fills = paints;
  }

  if (props.has('strokes') && 'strokes' in node) {
    const paints: Paint[] = snap.strokes.filter(s => s.type === 'SOLID' && s.color).map(s => ({ type: 'SOLID', color: { r: s.color!.r, g: s.color!.g, b: s.color!.b }, opacity: s.opacity ?? s.color!.a, visible: true } as SolidPaint));
    if (paints.length > 0) (node as GeometryMixin).strokes = paints;
  }

  if (props.has('effects') && 'effects' in node) {
    const effects: Effect[] = [];
    for (const e of snap.effects ?? []) {
      const color = e.color ? { r: e.color.r, g: e.color.g, b: e.color.b, a: e.color.a } : { r: 0, g: 0, b: 0, a: 0.25 };
      if (e.type === 'DROP_SHADOW') {
        effects.push({ type: 'DROP_SHADOW', visible: e.visible, radius: e.radius, spread: 0, blendMode: 'NORMAL', showShadowBehindNode: false, color, offset: e.offset ?? { x: 4, y: 4 } } as DropShadowEffect);
      } else if (e.type === 'INNER_SHADOW') {
        effects.push({ type: 'INNER_SHADOW', visible: e.visible, radius: e.radius, spread: 0, blendMode: 'NORMAL', color, offset: e.offset ?? { x: 0, y: 0 } } as InnerShadowEffect);
      } else if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
        effects.push({ type: e.type, visible: e.visible, radius: e.radius } as BlurEffect);
      }
    }
    (node as BlendMixin).effects = effects;
  }

  // Sécurité multi-police (W4) : charger toutes les polices du nœud AVANT toute
  // mutation texte, sinon Figma throw "unloaded font" et le restore du nœud échoue.
  // LIMITE CONNUE : le snapshot ne stocke le style texte qu'au niveau nœud (1 couleur,
  // 1 police). Le rich text (couleur/police PAR PLAGE) n'est pas capturé → non restauré.
  // Vrai fix = getStyledTextSegments + setRange* (projet « fidélité rich-text » post-SP1).
  if (node.type === 'TEXT' && (props.has('fontFamily') || props.has('fontWeight') || props.has('fontStyle') || props.has('characters') || props.has('fontSize') || props.has('letterSpacing') || props.has('lineHeight'))) {
    await loadNodeFonts(node as TextNode);
  }

  // Font family / weight / style — must be restored before characters or fontSize
  if ((props.has('fontFamily') || props.has('fontWeight') || props.has('fontStyle')) && node.type === 'TEXT') {
    await restoreFont(node as TextNode, snap);
  }

  if (props.has('characters') && node.type === 'TEXT') {
    const t = node as TextNode;
    const fn = typeof t.fontName !== 'symbol' && !Array.isArray(t.fontName) ? t.fontName as FontName : { family: 'Inter', style: 'Regular' };
    await figma.loadFontAsync(fn);
    if (snap.characters !== undefined) t.characters = snap.characters;
  }
  if (props.has('fontSize') && node.type === 'TEXT' && snap.fontSize !== undefined) {
    const t = node as TextNode;
    if (typeof t.fontSize !== 'symbol') t.fontSize = snap.fontSize;
  }
  if (props.has('letterSpacing') && node.type === 'TEXT' && snap.letterSpacing !== undefined) {
    (node as TextNode).letterSpacing = { value: snap.letterSpacing, unit: 'PIXELS' };
  }
  if (props.has('lineHeight') && node.type === 'TEXT' && snap.lineHeight !== undefined) {
    (node as TextNode).lineHeight = { value: snap.lineHeight, unit: 'PIXELS' };
  }
  if (props.has('vectorPaths') && 'vectorPaths' in node && snap.vectorPaths?.length)
    (node as VectorNode).vectorPaths = snap.vectorPaths as VectorPath[];
}

// Every property a snapshot can hold. Root excludes geometry (don't move/resize
// the tracked frame); children include it (restore their layout within the frame).
export const RESTORE_PROPS = ['opacity', 'visible', 'cornerRadius', 'cornerRadii', 'strokeWeight', 'fills', 'strokes', 'effects', 'fontFamily', 'fontWeight', 'fontStyle', 'characters', 'fontSize', 'letterSpacing', 'lineHeight', 'vectorPaths'];
export const RESTORE_PROPS_ROOT     = new Set(RESTORE_PROPS);
export const RESTORE_PROPS_CHILDREN = new Set([...RESTORE_PROPS, 'width', 'height']);

// Dans une instance, Figma verrouille la géométrie et les tracés ; le reste se modifie (overrides).
const RESTORE_PROPS_INSTANCE = RESTORE_PROPS.filter(p => p !== 'vectorPaths');

// Id d'un calque d'instance : « I<instance>;<calque du composant> ». La 2e partie ne change pas
// quand l'instance change d'id (frame remplacée par sa copie).
const layerKey = (id: string): string => (id.startsWith('I') && id.includes(';') ? id.slice(id.indexOf(';') + 1) : id);

// Aplatit un arbre de snapshot en Map id → snapshot du nœud (pour le live-diff).
export function flattenSnapshot(snap: NodeSnapshot, map: Map<string, NodeSnapshot>): void {
  map.set(snap.id, snap);
  for (const c of snap.children ?? []) flattenSnapshot(c, map);
}

// Restore « live-diff » : on parcourt l'arbre du snapshot, on matche chaque nœud
// par ID, et on n'applique QUE les propriétés qui diffèrent de l'état actuel du
// canvas (`currMap`). Couverture complète (toute prop peut être appliquée), mais
// écritures minimales : un nœud inchangé est entièrement sauté. Si l'état courant
// du nœud est introuvable, on retombe sur le set complet (sûr).
export async function applyFullSnapshot(node: SceneNode, snap: NodeSnapshot, currMap: Map<string, NodeSnapshot>, isRoot: boolean, inInstance = false): Promise<{ applied: number; skipped: number }> {
  let applied = 0, skipped = 0;
  if (inInstance) {
    // Une propriété à la fois : un refus de Figma ne doit pas empêcher les autres de revenir.
    const curr = currMap.get(node.id);
    let done = false, refused = false;
    for (const prop of curr ? changedProps(curr, snap, RESTORE_PROPS_INSTANCE) : RESTORE_PROPS_INSTANCE) {
      try { await applyDeltaProps(node, snap, new Set([prop])); done = true; }
      catch (e) { refused = true; console.warn('[DG] restore: propriété refusée', node.id, prop, e); }
    }
    if (done) applied++;
    if (refused) skipped++;
  } else try {
    const candidates = isRoot ? RESTORE_PROPS_ROOT : RESTORE_PROPS_CHILDREN;
    const curr = currMap.get(node.id);
    const toApply = curr ? changedProps(curr, snap, candidates) : new Set(candidates);
    // Redimensionner le cadre a pu étirer ce calque (contraintes) : taille relue maintenant.
    if (!isRoot && 'width' in node && !parentHasAutoLayout(node)
      && (Math.abs(node.width - snap.width) > 0.01 || Math.abs(node.height - snap.height) > 0.01)) toApply.add('width');
    if (toApply.size > 0) await applyDeltaProps(node, snap, toApply);
    const placed = placeNode(node, snap); // après la taille et le texte, qui peuvent déplacer le calque
    if (toApply.size > 0 || placed) applied++;
  } catch (e) { skipped++; console.warn('[DG] restore: nœud sauté', node.id, node.type, e); }

  if ('children' in node && snap.children) {
    const inside = inInstance || node.type === 'INSTANCE';
    // Index une seule fois (O(n), corrige W5) : par dg_id (identité stable, marche
    // cross-branche grâce à la propagation) + par node.id (repli legacy, calques d'instance).
    const liveChildren = (node as ChildrenMixin).children as readonly SceneNode[];
    const byDgId = new Map<string, SceneNode>();
    const byId = new Map<string, SceneNode>();
    for (const c of liveChildren) {
      const d = readDgId(c);
      if (d) byDgId.set(d, c);
      byId.set(layerKey(c.id), c);
    }
    for (const childSnap of snap.children) {
      const match = pickMatch({ dg_id: childSnap.dg_id, id: layerKey(childSnap.id) }, byDgId, byId);
      if (match) {
        const r = await applyFullSnapshot(match, childSnap, currMap, false, inside);
        applied += r.applied; skipped += r.skipped;
      } else { skipped++; }
    }
  }
  return { applied, skipped };
}

// Walk up the parent chain to find the owning page.
export function isOnCurrentPage(node: SceneNode): boolean {
  let n: BaseNode | null = node;
  while (n) {
    if (n.type === 'PAGE') return n.id === figma.currentPage.id;
    n = n.parent;
  }
  return false;
}
