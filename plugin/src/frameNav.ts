// Navigation page-centric : liste des frames → historique d'une frame → diff. Pur, testable.
import type { Version } from './store.js';
import type { UIToMain } from './types.js';

/** Résumé d'une frame suivie à une version (miroir de FrameSummary côté serveur). */
export interface FrameSummary {
  key: string; // identité stable : dg_id, sinon id Figma
  id: string;
  name: string;
  frame: { w: number; h: number };
  status: 'initial' | 'modified' | 'unchanged';
  changes: number;
}

/** Versions où la frame est apparue (initial, avec la page ou plus tard) ou a changé (modified), en ordre chronologique. */
export function frameHistory(versions: readonly Version[], key: string): Version[] {
  return versions
    .filter(v => v.frames?.some(f => f.key === key && (f.status === 'modified' || f.status === 'initial')))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** 1re capture de la frame affichée (`key`), ou de la page si aucune frame : pas d'« avant » à comparer. */
export function frameStart(v: Version, key: string | null): boolean {
  if (v.parent_id === null) return true;
  return key !== null && !!v.frames?.some(f => f.key === key && f.status === 'initial');
}

export function frameStats(versions: readonly Version[], key: string): { versions: number; lastAt: string | null } {
  const h = frameHistory(versions, key);
  return { versions: h.length, lastAt: h.length > 0 ? h[h.length - 1].created_at : null };
}

/** La navigation par frame n'a de sens que si au moins une version porte un résumé de frames. */
export function hasFrameNav(versions: readonly Version[]): boolean {
  return versions.some(v => (v.frames?.length ?? 0) > 0);
}

/** Onglet d'accueil par défaut : les frames si l'historique a des résumés par frame, sinon la
 *  timeline (historique ancien, versions sans `frames` : la liste des frames y serait vide). */
export function defaultHomeTab(versions: readonly Version[]): 'frames' | 'versions' {
  return hasFrameNav(versions) ? 'frames' : 'versions';
}

/** Frames touchées à une version (nouvelles ou modifiées) : entrées du diff « toutes versions ». */
export function touchedFrames(frames: readonly FrameSummary[] | null | undefined): FrameSummary[] {
  return (frames ?? []).filter(f => f.status !== 'unchanged');
}


/**
 * Juste après une capture, les rendus de frame sont encore en cours d'envoi : une réponse sans
 * rendu n'est pas mise en cache (sinon « Rendu indisponible. » pour toute la session).
 */
export function cacheableDiff(data: { render_url: string | null }): boolean {
  return data.render_url !== null;
}

export interface SinceVisit {
  from: Version; to: Version; count: number;
  frames: Array<{ key: string; name: string; author: string | null }>;
}

/** « Depuis ta dernière visite » : seulement s'il y a PLUSIEURS nouvelles versions (sinon le
 *  résumé de la dernière suffit). Chaque frame touchée porte l'auteur de son dernier changement. */
export function sinceLastVisit(versions: readonly Version[], seen: number | null): SinceVisit | null {
  if (seen === null) return null;
  const sorted = [...versions].sort((a, b) => a.version_number - b.version_number);
  const from = sorted.filter(v => v.version_number <= seen).pop();
  const news = sorted.filter(v => v.version_number > seen);
  if (!from || news.length < 2) return null;
  const frames = new Map<string, SinceVisit['frames'][number]>();
  for (const v of news) for (const f of touchedFrames(v.frames)) frames.set(f.key, { key: f.key, name: f.name, author: v.author_name });
  return { from, to: news[news.length - 1], count: news.length, frames: [...frames.values()] };
}

/** Libellé du bouton : ce qui sera capturé (une frame par son nom, sinon leur nombre). */
export function captureLabel(tracked: readonly string[]): string {
  if (tracked.length === 0) return 'Capturer';
  return tracked.length === 1 ? `Capturer ${tracked[0]}` : `Capturer ${tracked.length} frames`;
}

type Link = { id: string; version_number: number; parent_id: string | null };
/** Confirmation de suppression : ce qui disparaît, et à quoi la version suivante sera comparée. */
export function deleteConfirmText(versions: readonly Link[], v: Link): string {
  const next = versions.find(x => x.parent_id === v.id);
  const prev = versions.find(x => x.id === v.parent_id);
  const after = !next ? '' : prev ? ` L’itération #${next.version_number} sera comparée à la #${prev.version_number}.` : ` L’itération #${next.version_number} devient la première.`;
  return `Supprimer l’itération #${v.version_number} ? Sa comparaison, son résumé et sa copie d’historique seront effacés.${after} Ton design dans Figma ne change pas.`;
}

/** L'image du diff peut-elle encore arriver ? Chargement en cours, ou rendu de cette version en
 *  route dans Figma (`rendering`, tenu par le main thread). Sinon elle manque vraiment. */
export function renderWaiting(heavyDone: boolean, rendering: readonly string[], versionId: string): boolean {
  return !heavyDone || rendering.includes(versionId);
}

/** État de l'accueil. `null` = pas encore de réponse ; une erreur sans données n'est jamais un
 *  « premier lancement » ; des données restent affichées si le rafraîchissement échoue. */
export function homeState(versions: readonly Version[] | null, err: string | null): 'loading' | 'error' | 'empty' | 'ready' {
  if (versions?.length) return 'ready';
  if (err) return 'error';
  return versions ? 'empty' : 'loading';
}

/** Interrupteur « Validée » : validée ↔ non validée (l'ancien statut « Review » compte comme non validé). */
export function nextValidation(status: Version['status']): Version['status'] {
  return status === 'approved' ? 'draft' : 'approved';
}

/** Frames affichables dans Comparer : modifiées ou entrées dans le suivi (toutes à la 1re itération). */
export function diffTabs(frames: readonly FrameSummary[] | null | undefined, first: boolean): FrameSummary[] {
  return (frames ?? []).filter(f => (first ? true : f.status === 'modified' || f.status === 'initial'));
}

/** Onglet ouvert : la frame préférée (frame ou filtre d'où l'on vient) si l'itération la touche, sinon la 1re. */
export function initialTab(tabs: readonly FrameSummary[], prefer: { key: string } | null): FrameSummary | null {
  return tabs.find(t => t.key === prefer?.key) ?? tabs[0] ?? null;
}

/** Réponse de la capture : itération créée, ou rien n'a changé depuis l'itération `since`. */
export type CaptureOutcome = { kind: 'unchanged'; since: number } | { kind: 'saved'; version: Version };
export function captureOutcome(res: { unchanged?: boolean; since?: number; version?: Version }): CaptureOutcome {
  return res.unchanged ? { kind: 'unchanged', since: res.since ?? 0 } : { kind: 'saved', version: res.version! };
}

/** Après une restauration : la capturer tout de suite (l'historique s'allonge, il ne se réécrit
 *  pas), marquée du numéro restauré. Rien de restauré → rien à capturer. */
export function captureAfterRestore(applied: number, versionNumber: number): Extract<UIToMain, { type: 'REQUEST_SNAPSHOT' }> | null {
  return applied > 0 ? { type: 'REQUEST_SNAPSHOT', restoredFrom: versionNumber } : null;
}

/** Itération que « Restaurer » remet : celle qu'on regarde. Vue « Avant » → la précédente
 *  (rien s'il n'y en a pas), vue « Après » → l'itération ouverte. */
export function restoreTarget<T>(beforeMode: boolean, current: T, prev: T | null): T | null {
  return beforeMode ? prev : current;
}

/** Bouton « Restaurer » : toujours à sa place (l'en-tête ne bouge pas), grisé tant qu'il ne peut pas servir. */
export function restoreButton(s: { loaded: boolean; number: number; confirming: boolean; applying: boolean }): { label: string; disabled: boolean } {
  return { label: s.applying ? 'Restauration…' : `Restaurer #${s.number}`, disabled: !s.loaded || s.confirming || s.applying };
}
