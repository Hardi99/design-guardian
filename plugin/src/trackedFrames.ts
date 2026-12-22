// Découverte et suivi des frames d'une page. Le marquage vit dans le pluginData de la
// frame (comme dg_id) : il voyage avec le fichier et vaut pour tous les éditeurs, sans
// aucun aller-retour vers la base.
//
// Logique PURE, testable sans Figma : `TrackableNode` est un sous-ensemble structurel de
// SceneNode, sur le modèle de `IdentifiableNode` (figmaIdentity.ts).

export interface TrackableNode {
  id: string;
  name: string;
  type: string;
  width?: number;
  height?: number;
  getPluginData(key: string): string;
  setPluginData(key: string, value: string): void;
  readonly children?: readonly TrackableNode[];
}

import { IDENTITY_KEY, OWNER_KEY } from './identity.js';
import { timeAgo } from './utils.js';

export const TRACKED_KEY = 'dg_tracked';
export const UNTRACKED_KEY = 'dg_untracked'; // JSON { by, at } : qui a retiré le suivi, et quand
// id de la frame à la dernière capture où elle était sur la page. Un double (Ctrl+D) copie la valeur
// mais pas l'id : il compte comme nouveau (même principe que frameKey).
export const SEEN_KEY = 'dg_seen';

/**
 * Taux d'extraction MESURÉ (spikes 2 et 3 : 2 à 3 ms/nœud selon la profondeur et la
 * richesse des nœuds). On retient la borne haute : mieux vaut sur-estimer que promettre
 * une capture courte et en livrer une longue.
 */
export const MS_PER_NODE = 3;

/** Au-delà, l'UI avertit : le périmètre devient long à capturer (et gèle Figma). */
export const WARN_MS = 10_000;

export interface FrameEntry {
  id: string;
  key: string; // clé de navigation (Phase 3) : dg_id si la frame en a un, sinon son id
  name: string;
  type: string;
  tracked: boolean;
  section?: { id: string; name: string }; // section qui la contient (la plus proche) ; absente = sur la page
  nodes: number; // 0 pour une frame non suivie — elle n'est pas traversée
  untracked?: Untracked; // suivie autrefois, retirée par… (absent si jamais suivie ou suivie)
  fresh?: true; // apparue depuis la dernière capture, pas encore suivie (cf. newFrames)
}

export interface Untracked { by: string; at: string }

export function isTracked(n: TrackableNode): boolean {
  return n.getPluginData(TRACKED_KEY) === '1';
}

/** Suivre efface la note de retrait ; retirer l'écrit (qui, quand) : la frame le dit à tous les éditeurs. */
export function setTracked(n: TrackableNode, on: boolean, untracked?: Untracked): void {
  try {
    n.setPluginData(TRACKED_KEY, on ? '1' : '');
    n.setPluginData(UNTRACKED_KEY, !on && untracked ? JSON.stringify(untracked) : '');
  } catch { /* viewer read-only */ }
}

/** Texte court affiché sur la ligne d'une frame retirée du suivi. */
export function untrackedNote(u: Untracked): string {
  return `retirée par ${u.by} · ${timeAgo(u.at)}`;
}

function readUntracked(n: TrackableNode): Untracked | undefined {
  try {
    const u = JSON.parse(n.getPluginData(UNTRACKED_KEY) || 'null') as Partial<Untracked> | null;
    return u && typeof u.by === 'string' && typeof u.at === 'string' ? { by: u.by, at: u.at } : undefined;
  } catch { return undefined; }
}

export function countNodes(n: TrackableNode): number {
  let total = 1;
  for (const c of n.children ?? []) total += countNodes(c);
  return total;
}

/**
 * Liste TOUTES les frames de premier niveau — l'utilisateur doit voir ce qu'il ne suit
 * pas, sinon l'omission redevient silencieuse. Seules les frames suivies sont traversées
 * pour être comptées : la traversée coûte ~0,13 ms/nœud, donc compter les 331 frames
 * d'une page réelle prendrait ~2 s et rendrait la liste poussive.
 */
export function listFrames(children: readonly TrackableNode[]): FrameEntry[] {
  // Ordre du panneau Calques : page.children va du dessous vers le dessus, Figma affiche le dessus en premier.
  // Une section n'est pas listée : ses frames le sont, chacune avec sa section.
  const out: FrameEntry[] = [];
  const walk = (nodes: readonly TrackableNode[], section?: FrameEntry['section']): void => {
    for (const n of [...nodes].reverse()) {
      if (n.type === 'SECTION') { walk(n.children ?? [], { id: n.id, name: n.name }); continue; }
      const tracked = isTracked(n);
      const untracked = tracked ? undefined : readUntracked(n);
      out.push({ id: n.id, key: frameKey(n), name: n.name, type: n.type, tracked, ...(section ? { section } : {}), nodes: tracked ? countNodes(n) : 0, ...(untracked ? { untracked } : {}) });
    }
  };
  walk(children);
  const fresh = new Set(newFrames(pageFrames(children)).map(n => n.id));
  return fresh.size ? out.map(f => (fresh.has(f.id) ? { ...f, fresh: true as const } : f)) : out;
}

/** Liste en groupes : frames consécutives d'une même section (en-tête), ou hors section (sans en-tête). */
export function groupBySection<F extends Pick<FrameEntry, 'section'>>(frames: readonly F[]): Array<{ section: FrameEntry['section'] | null; frames: F[] }> {
  const groups: Array<{ section: FrameEntry['section'] | null; frames: F[] }> = [];
  for (const f of frames) {
    const last = groups[groups.length - 1];
    if (last && (last.section?.id ?? null) === (f.section?.id ?? null)) last.frames.push(f);
    else groups.push({ section: f.section ?? null, frames: [f] });
  }
  return groups;
}

const FRAME_TYPES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET']);
const seen = (n: TrackableNode) => n.getPluginData(SEEN_KEY) === n.id;

/** Frames apparues depuis la dernière capture, ni suivies ni retirées exprès : la capture demande
 *  s'il faut les suivre. Page jamais capturée → aucune (le choix initial se fait dans la liste). */
export function newFrames<N extends TrackableNode>(units: readonly N[]): N[] {
  if (!units.some(seen)) return [];
  return units.filter(n => FRAME_TYPES.has(n.type) && !seen(n) && !isTracked(n) && !n.getPluginData(UNTRACKED_KEY));
}

/** Pose le repère « vue à cette capture » (écrit seulement s'il change : pas de modif inutile du fichier). */
export function markSeen(units: readonly TrackableNode[]): void {
  for (const n of units) {
    if (seen(n)) continue;
    try { n.setPluginData(SEEN_KEY, n.id); } catch { /* viewer read-only */ }
  }
}

/** Frames suivies en haut, ordre des calques gardé ; une section reste un bloc (tri à l'intérieur).
 *  `pinned` = clés suivies À L'OUVERTURE de la liste : suivre une frame ne la fait pas sauter sous le curseur. */
export function trackedFirst<F extends Pick<FrameEntry, 'key' | 'section'>>(frames: readonly F[], pinned: ReadonlySet<string>): F[] {
  return groupBySection(frames).flatMap(g => [...g.frames.filter(f => pinned.has(f.key)), ...g.frames.filter(f => !pinned.has(f.key))]);
}

/** Éléments suivables d'une page, dans l'ordre de la page : ses enfants, une section étant
 *  remplacée par son contenu (sections imbriquées comprises). Une section n'est jamais suivie.
 *  `withSections` garde aussi les sections : historiques d'avant, où une section était suivie. */
export function pageFrames<N extends { type: string; readonly children?: readonly N[] }>(children: readonly N[], withSections = false): N[] {
  return children.flatMap(n => (n.type === 'SECTION'
    ? [...(withSections ? [n] : []), ...pageFrames(n.children ?? [], withSections)]
    : [n]));
}

// Lecture seule : lister ne stampe rien (le dg_id est posé à la capture). Le dg_id n'est la
// clé que si la frame en est PROPRIÉTAIRE : un double (Ctrl+D) copie l'el_uid de l'original
// et hériterait de son historique. (Coupée-collée pas encore recapturée : id Figma en attendant.)
export function frameKey(n: TrackableNode): string {
  const uid = n.getPluginData(IDENTITY_KEY);
  return uid && n.getPluginData(OWNER_KEY) === n.id ? uid : n.id;
}

/** « Voir sur le canvas » : frame de clé `key` (cf. listFrames) et sa page, hors pages
 *  techniques `dg/` (les clones d'historique y portent la même identité). */
export function locateFrame<P extends TrackableNode>(pages: readonly P[], key: string): { page: P; node: TrackableNode } | null {
  for (const page of pages) {
    if (page.name.startsWith('dg/')) continue;
    const node = pageFrames(page.children ?? []).find(c => frameKey(c) === key);
    if (node) return { page, node };
  }
  return null;
}

/** Coût d'extraction estimé du périmètre suivi, en millisecondes. */
export function estimateMs(frames: readonly FrameEntry[]): number {
  return frames.reduce((sum, f) => sum + (f.tracked ? f.nodes : 0), 0) * MS_PER_NODE;
}

export interface Box { id: string; x: number; y: number; w: number; h: number }

/**
 * Éléments « flottants » : posés sur la page (hors frame), typiquement après un collage
 * sans frame sélectionnée, mais visuellement sur une frame suivie. Chacun est rattaché à
 * la frame suivie où tombe son centre — la plus haute si plusieurs se chevauchent (ordre
 * des calques : dernier = au-dessus). Un élément au moins aussi grand que la frame
 * (autre écran, fond) n'est pas rattaché. Renvoie id de l'élément → id de la frame.
 */
export function assignFloating(candidates: readonly Box[], hosts: readonly Box[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of candidates) {
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    for (let i = hosts.length - 1; i >= 0; i--) {
      const h = hosts[i];
      if (c.w >= h.w && c.h >= h.h) continue;
      if (cx >= h.x && cx <= h.x + h.w && cy >= h.y && cy <= h.y + h.h) { out.set(c.id, h.id); break; }
    }
  }
  return out;
}

/** Frames suivables (enfants de la page ou d'une section) des calques sélectionnés, sans doublon.
 *  Une section sélectionnée elle-même ne donne rien : elle n'est jamais suivie. */
export function topFrames<N extends { id: string; type?: string; parent: N | null }>(selection: readonly N[], pageId: string): N[] {
  const out = new Map<string, N>();
  const isRoot = (p: N): boolean => p.id === pageId || p.type === 'SECTION';
  for (let n of selection) {
    while (n.parent && !isRoot(n.parent)) n = n.parent;
    if (n.parent && n.type !== 'SECTION') out.set(n.id, n);
  }
  return [...out.values()];
}
