import type { PropertyChange, NodeDelta } from '../types/figma.js';
import { scoreChange, layoutContextOf } from './significance.service.js';

export type ReadableChange =
  | { kind: 'color';      label: string; from: string; to: string }
  | { kind: 'weight';     label: string; from: string; to: string }
  | { kind: 'text';       label: string; from: string; to: string }
  | { kind: 'rotation';   label: string; degrees: number }
  | { kind: 'move';       label: string; dx: number; dy: number }
  | { kind: 'resize';     label: string; dw: number; dh: number }
  | { kind: 'opacity';    label: string; from: number; to: number }
  | { kind: 'visibility'; label: string; visible: boolean }
  | { kind: 'generic';    label: string; detail: string };

const WEIGHTS: Record<number, string> = {
  100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black',
};
export function weightName(v: unknown): string {
  return typeof v === 'number' && WEIGHTS[v] ? WEIGHTS[v] : String(v ?? '');
}

const str = (v: unknown): string => String(v ?? '');
function numDelta(c: PropertyChange): number {
  return typeof c.newValue === 'number' && typeof c.oldValue === 'number' ? c.newValue - c.oldValue : 0;
}
const pct = (v: unknown): number => (typeof v === 'number' ? Math.round(v * 100) : 0);

// Traduit UN changement de propriété en descripteur designer. Biais sûr : inconnu → generic.
// (x/y/width/height sont fusionnés en amont par formatNodeChanges, pas ici.)
export function formatChange(c: PropertyChange): ReadableChange {
  const extra = formatDetectionChange(c);
  if (extra) return extra;
  switch (c.property) {
    case 'fill':       return { kind: 'color', label: 'Couleur', from: str(c.oldValue), to: str(c.newValue) };
    case 'stroke':     return { kind: 'color', label: 'Contour', from: str(c.oldValue), to: str(c.newValue) };
    case 'fontWeight': return { kind: 'weight', label: 'Graisse', from: weightName(c.oldValue), to: weightName(c.newValue) };
    case 'fontFamily': return { kind: 'text', label: 'Police', from: str(c.oldValue), to: str(c.newValue) };
    case 'characters': return { kind: 'text', label: 'Texte', from: str(c.oldValue), to: str(c.newValue) };
    case 'parent':     return { kind: 'text', label: 'Déplacé dans', from: str(c.oldValue), to: str(c.newValue) };
    case 'rotation':   return { kind: 'rotation', label: 'Rotation', degrees: numDelta(c) };
    case 'opacity':    return { kind: 'opacity', label: 'Opacité', from: pct(c.oldValue), to: pct(c.newValue) };
    case 'visible':    return { kind: 'visibility', label: 'Visibilité', visible: c.newValue === true };
    default:           return { kind: 'generic', label: c.property, detail: c.delta ?? `${str(c.oldValue)} → ${str(c.newValue)}` };
  }
}

// Liste lisible des changements NOTABLES d'un nœud : fusionne x/y → move, width/height
// → resize, ignore les mineurs (cascade auto-layout, via scoreChange #41).
export function formatNodeChanges(nd: NodeDelta): ReadableChange[] {
  const ctx = layoutContextOf(nd);
  const out: ReadableChange[] = [];
  let dx = 0, dy = 0, hasMove = false;
  let dw = 0, dh = 0, hasResize = false;
  for (const c of nd.changes) {
    if (scoreChange(c, ctx) === 'minor') continue;
    if (c.property === 'x')      { dx = numDelta(c); hasMove = true; continue; }
    if (c.property === 'y')      { dy = numDelta(c); hasMove = true; continue; }
    if (c.property === 'width')  { dw = numDelta(c); hasResize = true; continue; }
    if (c.property === 'height') { dh = numDelta(c); hasResize = true; continue; }
    out.push(formatChange(c));
  }
  if (hasMove)   out.push({ kind: 'move', label: 'Position', dx, dy });
  if (hasResize) out.push({ kind: 'resize', label: 'Taille', dw, dh });
  return out;
}

// Valeurs Figma brutes → mots de designer. Inconnue : laissée telle quelle (biais sûr).
const VALUES: Record<string, string> = {
  SOLID: 'Couleur unie', GRADIENT_LINEAR: 'Dégradé linéaire', GRADIENT_RADIAL: 'Dégradé radial',
  GRADIENT_ANGULAR: 'Dégradé conique', GRADIENT_DIAMOND: 'Dégradé losange', IMAGE: 'Image', VIDEO: 'Vidéo',
  DROP_SHADOW: 'Ombre portée', INNER_SHADOW: 'Ombre intérieure', LAYER_BLUR: 'Flou du calque', BACKGROUND_BLUR: 'Flou d’arrière-plan',
  HORIZONTAL: 'Horizontale', VERTICAL: 'Verticale', NONE: 'Aucune', GRID: 'Grille',
  MIN: 'Début', CENTER: 'Centre', MAX: 'Fin', SPACE_BETWEEN: 'Réparti', BASELINE: 'Ligne de base',
  WRAP: 'Oui', NO_WRAP: 'Non', FILL: 'Remplir', FIT: 'Ajuster', CROP: 'Recadrer', TILE: 'Mosaïque',
};
const val = (v: unknown): string => VALUES[str(v)] ?? str(v);
/** 12.5 → « 12,5 », 4 → « 4 » (2 décimales au plus, virgule française). */
const n = (v: unknown): string => (typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : str(v));
const count = (v: unknown): string => str(v).match(/^\d+/)?.[0] ?? str(v);

// Propriétés hors du tronc commun (peintures indexées, ombres, typographie, auto-layout,
// composants). Renvoie null si la propriété n'en fait pas partie.
function formatDetectionChange(c: PropertyChange): ReadableChange | null {
  const p = c.property;
  const text = (label: string): ReadableChange => ({ kind: 'text', label, from: val(c.oldValue), to: val(c.newValue) });
  const generic = (label: string, detail?: string): ReadableChange =>
    ({ kind: 'generic', label, detail: detail ?? c.delta ?? `${val(c.oldValue)} → ${val(c.newValue)}` });
  const px = (label: string): ReadableChange => generic(label, `${n(c.oldValue)} → ${n(c.newValue)} px`);
  const hexes = /^#/.test(str(c.oldValue)) && /^#/.test(str(c.newValue));
  const paint = /^(fill|stroke)/.exec(p)?.[1] === 'stroke' ? 'Contour' : 'Couleur';

  if (/^(fill|stroke)(\[\d+\])?\.gradient$/.test(p)) {
    // Couleurs identiques : seul l'angle ou les positions ont bougé — le delta le dit.
    return str(c.oldValue) === str(c.newValue) ? generic('Dégradé') : { kind: 'text', label: 'Dégradé', from: str(c.oldValue), to: str(c.newValue) };
  }
  if (/^(fill|stroke)(\[\d+\])?\.image$/.test(p)) return generic('Image');
  if (/^(fill|stroke)(\[\d+\])?\.scaleMode$/.test(p)) return text('Image');
  if (p === 'fills' || p === 'strokes') return generic(p === 'fills' ? 'Nombre de couleurs' : 'Nombre de contours', `${count(c.oldValue)} → ${count(c.newValue)}`);
  if (/^(fill|stroke)(\[\d+\])?\.visible$/.test(p)) return { kind: 'visibility', label: paint, visible: c.newValue === true };
  if (/^(fill|stroke)(\[\d+\])?$/.test(p)) {
    return hexes ? { kind: 'color', label: paint, from: str(c.oldValue), to: str(c.newValue) } : text(paint);
  }
  if (p === 'effects') return generic('Nombre d’effets', `${count(c.oldValue)} → ${count(c.newValue)}`);
  if (/^effect(\[\d+\])?\.type$/.test(p)) return text('Effet');
  if (/^effect(\[\d+\])?\.offset$/.test(p)) return text('Ombre');
  if (/^effect(\[\d+\])?\.spread$/.test(p)) return px('Étendue de l’ombre');
  if (/^effect(\[\d+\])?\.radius$/.test(p)) return px('Flou');
  if (/^effect(\[\d+\])?\.visible$/.test(p)) return { kind: 'visibility', label: 'Effet', visible: c.newValue === true };
  if (/^effect(\[\d+\])?\.color$/.test(p)) return hexes ? { kind: 'color', label: 'Ombre', from: str(c.oldValue), to: str(c.newValue) } : text('Ombre');
  switch (p) {
    case 'cornerRadius':          return px('Arrondi');
    case 'strokeWeight':          return px('Épaisseur du contour');
    case 'fontSize':              return px('Taille du texte');
    case 'letterSpacing':         return px('Interlettrage');
    case 'lineHeight':            return px('Interligne');
    case 'fontStyle':             return text('Style de police');
    case 'vectorPaths':           return generic('Forme', 'Tracé modifié');
    case 'layoutMode':            return text('Direction');
    case 'itemSpacing':           return px('Espacement');
    case 'padding':               return text('Marges intérieures');
    case 'primaryAxisAlignItems':
    case 'counterAxisAlignItems': return text('Alignement');
    case 'layoutWrap':            return text('Retour à la ligne');
    case 'component':             return text('Composant');
  }
  if (p.startsWith('variant.')) return text(`Variante ${p.slice('variant.'.length)}`);
  return null;
}
