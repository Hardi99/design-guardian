// Lecture des propriétés natives Figma au moment de la capture (snapshot = source du diff).
import type { NodeSnapshot, FigmaFill, FigmaStroke, FigmaVectorPath, FigmaEffect } from '../types';
import { computeCornerRadii, type CornerInput } from '../cornerRadii.js';
import { autoLayoutOf, strokeOf, spreadOf, variantOf, type ComponentInfo, type AutoLayoutLike, type PaintLike, type EffectLike } from '../capture.js';
import { ensureNodeIdentity } from '../figmaIdentity.js';

// Composants principaux des instances de la capture en cours, lus en passe préalable
// (getMainComponentAsync est asynchrone, extractSnapshot ne l'est pas — et sert de rappel
// à Array.map, d'où une variable plutôt qu'un paramètre).
export let capturedComponents = new Map<string, ComponentInfo>();
export function setCapturedComponents(m: Map<string, ComponentInfo>): void { capturedComponents = m; }

// ─── Snapshot extraction ──────────────────────────────────────────────────────

// figma.mixed is a Symbol — not serializable via postMessage
export function safeNum(v: unknown): number | undefined {
  return typeof v === 'symbol' ? undefined : (v as number);
}

export function safeStr(v: unknown): string | undefined {
  return typeof v === 'symbol' ? undefined : (v as string);
}

// Lecture guardée du mode de dimensionnement auto-layout. Le getter n'existe/ne
// s'applique que sur un enfant direct d'un frame auto-layout (sinon throw) → try/catch.
export function extractLayoutSizing(
  node: SceneNode,
  key: 'layoutSizingHorizontal' | 'layoutSizingVertical',
): 'FIXED' | 'HUG' | 'FILL' | undefined {
  try {
    const v = (node as unknown as Record<string, unknown>)[key];
    return v === 'FIXED' || v === 'HUG' || v === 'FILL' ? v : undefined;
  } catch {
    return undefined;
  }
}

// Lecture guardée du positionnement auto-layout ('AUTO' = dans le flux, 'ABSOLUTE' = libre).
// Le getter peut throw hors auto-layout → try/catch. Sert à la significativité (géométrie dérivée).
export function extractLayoutPositioning(node: SceneNode): 'AUTO' | 'ABSOLUTE' | undefined {
  try {
    const v = (node as unknown as Record<string, unknown>).layoutPositioning;
    return v === 'AUTO' || v === 'ABSOLUTE' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function extractRotation(node: SceneNode): number {
  // absoluteTransform row 0: [cos(θ), -sin(θ), tx] — note the negative sin
  // atan2(-sin(θ), cos(θ)) = -θ, so we negate to get the actual clockwise angle
  const a = node.absoluteTransform[0][0];
  const b = node.absoluteTransform[0][1];
  const deg = -Math.round(Math.atan2(b, a) * (180 / Math.PI) * 100) / 100;
  return deg === 0 ? 0 : deg;
}

// Instance : composant principal (passe préalable) et variantes (componentProperties).
export function componentOf(node: SceneNode): NodeSnapshot['component'] {
  if (node.type !== 'INSTANCE') return undefined;
  const info = capturedComponents.get(node.id);
  if (!info) return undefined;
  let props: Record<string, { type: string; value: string | boolean }> | undefined;
  try { props = node.componentProperties as unknown as typeof props; } catch { props = undefined; }
  const variant = variantOf(props);
  return variant ? { ...info, variant } : info;
}

export function extractSnapshot(node: SceneNode): NodeSnapshot {
  return {
    dg_id: ensureNodeIdentity(node),
    id: node.id,
    name: node.name,
    type: node.type,
    x: node.absoluteTransform[0][2],
    y: node.absoluteTransform[1][2],
    width:    'width'   in node ? (node as { width: number }).width    : 0,
    height:   'height'  in node ? (node as { height: number }).height  : 0,
    // AABB visuelle absolue (axis-aligned, rotations/effets inclus) → surlignage/crops corrects pour les nœuds rotés.
    aabb: ('absoluteBoundingBox' in node && node.absoluteBoundingBox)
      ? { x: node.absoluteBoundingBox.x, y: node.absoluteBoundingBox.y, w: node.absoluteBoundingBox.width, h: node.absoluteBoundingBox.height }
      : undefined,
    opacity:  'opacity' in node ? (node as { opacity: number }).opacity : 1,
    visible:  'visible' in node ? (node as { visible: boolean }).visible : true,
    rotation: extractRotation(node),
    fills:    extractFills(node),
    strokes:  extractStrokes(node),
    strokeWeight: safeNum('strokeWeight' in node ? (node as { strokeWeight: number | symbol }).strokeWeight : undefined),
    cornerRadius: safeNum('cornerRadius' in node ? (node as { cornerRadius: number | symbol }).cornerRadius : undefined),
    cornerRadii: computeCornerRadii(node as unknown as CornerInput),
    layoutSizingHorizontal: extractLayoutSizing(node, 'layoutSizingHorizontal'),
    layoutSizingVertical:   extractLayoutSizing(node, 'layoutSizingVertical'),
    layoutPositioning:      extractLayoutPositioning(node),
    layoutMode:             'layoutMode' in node ? (node as FrameNode).layoutMode : undefined,
    autoLayout:             autoLayoutOf(node as unknown as AutoLayoutLike),
    component:              componentOf(node),
    vectorPaths:  extractVectorPaths(node),
    effects:      extractEffects(node),
    characters:   node.type === 'TEXT' ? safeStr((node as unknown as TextNode).characters) : undefined,
    fontSize:     node.type === 'TEXT' ? safeNum((node as unknown as TextNode).fontSize as number | symbol) : undefined,
    fontFamily:   node.type === 'TEXT' ? (() => {
                    const fn = (node as unknown as TextNode).fontName;
                    return typeof fn === 'object' && fn !== null && !Array.isArray(fn) ? (fn as FontName).family : undefined;
                  })() : undefined,
    fontWeight:   node.type === 'TEXT' ? (() => {
                    const fn = (node as unknown as TextNode).fontName;
                    if (typeof fn !== 'object' || fn === null || Array.isArray(fn)) return undefined;
                    const style = (fn as FontName).style.toLowerCase();
                    if (style.includes('thin')) return 100;
                    if (style.includes('extralight') || style.includes('extra light') || style.includes('ultralight')) return 200;
                    if (style.includes('light')) return 300;
                    if (style.includes('medium')) return 500;
                    if (style.includes('semibold') || style.includes('semi bold') || style.includes('demibold')) return 600;
                    if (style.includes('extrabold') || style.includes('extra bold') || style.includes('ultrabold')) return 800;
                    if (style.includes('black') || style.includes('heavy')) return 900;
                    if (style.includes('bold')) return 700;
                    return 400;
                  })() : undefined,
    fontStyle:    node.type === 'TEXT' ? (() => {
                    const fn = (node as unknown as TextNode).fontName;
                    if (typeof fn !== 'object' || fn === null || Array.isArray(fn)) return undefined;
                    return (fn as FontName).style.toLowerCase().includes('italic') ? 'italic' : 'normal';
                  })() : undefined,
    // Raw Figma style string ("Medium", "Book", "DemiBold Italic"…) — source of truth for restore
    fontStyleName: node.type === 'TEXT' ? (() => {
                    const fn = (node as unknown as TextNode).fontName;
                    if (typeof fn !== 'object' || fn === null || Array.isArray(fn)) return undefined;
                    return (fn as FontName).style;
                  })() : undefined,
    letterSpacing: node.type === 'TEXT' ? (() => {
      const ls = (node as unknown as TextNode).letterSpacing;
      return typeof ls === 'object' && ls !== null && (ls as { unit?: string }).unit === 'PIXELS' ? (ls as { value: number }).value : undefined;
    })() : undefined,
    lineHeight: node.type === 'TEXT' ? (() => {
      const lh = (node as unknown as TextNode).lineHeight;
      return typeof lh === 'object' && lh !== null && (lh as { unit?: string }).unit === 'PIXELS' ? (lh as { value: number }).value : undefined;
    })() : undefined,
    children: 'children' in node ? (node as ChildrenMixin).children.map(extractSnapshot) : [],
  };
}

export function extractFills(node: SceneNode): FigmaFill[] {
  if (!('fills' in node)) return [];
  const fills = (node as GeometryMixin).fills;
  if (!Array.isArray(fills)) return [];
  return fills.map(f => {
    const base: FigmaFill = { type: f.type, opacity: f.opacity, visible: f.visible };
    if (f.type === 'SOLID' && f.color) {
      base.color = { ...f.color, a: f.opacity ?? 1 };
    }
    if ((f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL') && 'gradientStops' in f) {
      base.gradientStops = (f as { gradientStops: Array<{ position: number; color: { r: number; g: number; b: number; a: number } }> }).gradientStops
        .map(s => ({ position: s.position, color: s.color }));
      // Approximate angle from gradientTransform matrix
      if ('gradientTransform' in f) {
        const gt = (f as { gradientTransform: number[][] }).gradientTransform;
        base.gradientAngle = Math.round(Math.atan2(gt[0][1], gt[0][0]) * (180 / Math.PI));
      }
    }
    if (f.type === 'IMAGE') {
      base.imageHash = (f as ImagePaint).imageHash ?? undefined;
      base.scaleMode = (f as ImagePaint).scaleMode;
    }
    return base;
  });
}

export function extractStrokes(node: SceneNode): FigmaStroke[] {
  if (!('strokes' in node)) return [];
  const strokes = (node as GeometryMixin).strokes;
  if (!Array.isArray(strokes)) return [];
  return strokes.map(s => strokeOf(s as unknown as PaintLike));
}

export function extractVectorPaths(node: SceneNode): FigmaVectorPath[] | undefined {
  if (!('vectorPaths' in node)) return undefined;
  return (node as VectorNode).vectorPaths
    .filter(p => p.windingRule === 'EVENODD' || p.windingRule === 'NONZERO')
    .map(p => ({ windingRule: p.windingRule as 'EVENODD' | 'NONZERO', data: p.data }));
}

export function extractEffects(node: SceneNode): FigmaEffect[] | undefined {
  if (!('effects' in node)) return undefined;
  const effects = (node as { effects: ReadonlyArray<Effect> }).effects;
  if (!effects || effects.length === 0) return undefined;
  const result: FigmaEffect[] = [];
  for (const e of effects) {
    if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
      const shadow = e as DropShadowEffect | InnerShadowEffect;
      result.push({
        type: e.type,
        visible: e.visible,
        radius: shadow.radius,
        color: shadow.color,
        offset: shadow.offset,
        spread: spreadOf(shadow as unknown as EffectLike),
      });
    } else if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
      result.push({ type: e.type, visible: e.visible, radius: (e as BlurEffect).radius });
    }
  }
  return result.length > 0 ? result : undefined;
}
