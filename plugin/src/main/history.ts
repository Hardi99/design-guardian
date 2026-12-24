// Page dg/_history : copies des frames (restauration à l'identique) et rendus en attente.
import type { NodeSnapshot, FigmaSnapshot } from '../types';
import { frameBackground, chooseFormat, b64Length, PNG_MAX_B64, PNG_SCALES } from '../renderFormat';
import { framesToPrune, pickHistoryClone, hashSnapshot, latestCopy, planPageRestore, stalePending, captureCopies, type HistoryFrameInfo } from '../restoreClone.js';
import { FILE_ID_KEY } from '../fileId.js';
import { removePending, renderSource, type PendingRender } from '../pendingRenders.js';
import { claimIdentity, adoptMovedIdentities, readDgId, findByDgId, type BranchNode } from '../figmaIdentity.js';
import { pageFrames, frameKey, type TrackableNode } from '../trackedFrames.js';
import { send, fail } from './bridge';
import { extractSnapshot } from './extract';
import { applyFullSnapshot, flattenSnapshot, isOnCurrentPage } from './apply';
import { alignOnLive } from '../restoreDiff.js';

// Restore LOSSLESS : re-clone le clone d'historique du checkpoint et remplace le nœud live.
// Renvoie true si effectué, false si aucun clone (→ l'appelant fait le repli).
export function tryRestoreFromClone(versionId: string): boolean {
  const page = figma.root.children.find(p => p.name === HISTORY_PAGE) as PageNode | undefined;
  if (!page) return false;
  const cloneId = pickHistoryClone(readHistoryFrames(page), versionId);
  if (!cloneId) return false;
  const stored = page.children.find(c => c.id === cloneId);
  if (!stored || !('clone' in stored)) return false;
  try {
    const assetDgId = stored.getPluginData('dg_history_asset');
    const liveRoots = figma.currentPage.children as unknown as BranchNode[];
    const live = (assetDgId ? findByDgId(liveRoots, assetDgId) : undefined) as unknown as SceneNode | undefined;
    const fresh = (stored as SceneNode & { clone(): SceneNode }).clone();
    fresh.locked = false;
    // Nettoyer les tags d'historique sur la copie restaurée.
    for (const k of HISTORY_TAGS) fresh.setPluginData(k, '');
    if (live && live.parent) {
      live.parent.appendChild(fresh);
      (fresh as SceneNode & { x: number; y: number }).x = (live as SceneNode & { x: number }).x;
      (fresh as SceneNode & { x: number; y: number }).y = (live as SceneNode & { y: number }).y;
      live.remove();
    } else {
      figma.currentPage.appendChild(fresh);
    }
    claimIdentity(fresh as unknown as BranchNode, assetDgId || undefined); // chaque calque garde son dg_id
    figma.currentPage.selection = [fresh]; // pas de recentrage : la vue du designer ne bouge pas
    return true;
  } catch (e) {
    console.log('[DG] restore par clone échec → repli', e);
    return false;
  }
}

export const HISTORY_PAGE = 'dg/_history';
export const HISTORY_KEEP_N = 5;

// Marques posées sur une copie d'historique (effacées sur la frame restaurée).
export const HISTORY_TAGS = ['dg_history_pending', 'dg_history_pending_at', 'dg_history_version', 'dg_history_versions', 'dg_history_asset', 'dg_history_vnum', 'dg_history_hash', 'dg_history_gold', 'dg_history_parent'];

/** Page dg/_history chargée (dynamic-page : seule cette page, pas tout le fichier). */
export async function historyPage(create: boolean): Promise<PageNode | undefined> {
  let page = figma.root.children.find(p => p.name === HISTORY_PAGE) as PageNode | undefined;
  if (!page && create) { page = figma.createPage(); page.name = HISTORY_PAGE; } // ne change PAS currentPage
  await page?.loadAsync();
  return page;
}

export function readHistoryFrames(page: PageNode): HistoryFrameInfo[] {
  return page.children.map(c => {
    const list = (k: string): string[] => { try { return JSON.parse(c.getPluginData(k) || '[]') as string[]; } catch { return []; } };
    const vnum = c.getPluginData('dg_history_vnum');
    const legacy = c.getPluginData('dg_history_version'); // copie d'avant la couverture multi-versions
    const versionIds = list('dg_history_versions');
    return {
      id: c.id,
      key: c.getPluginData('dg_history_asset'),
      versionIds: versionIds.length ? versionIds : legacy ? [legacy] : [],
      versionNumber: vnum ? Number(vnum) : undefined,
      hash: c.getPluginData('dg_history_hash') || undefined,
      gold: list('dg_history_gold'),
      pending: c.getPluginData('dg_history_pending') !== '',
      pendingAt: Number(c.getPluginData('dg_history_pending_at')) || undefined,
      pendingId: c.getPluginData('dg_history_pending') || undefined,
    };
  });
}

// ─── Rendus en attente (cf. pendingRenders.ts) ────────────────────────────────

export const captureHashes = new Map<string, string>();      // empreinte de chaque frame de la dernière capture
export let pendingOp: Promise<PendingRender[]> = Promise.resolve([]);

/** Lecture-modification-écriture de la liste du fichier, une à la fois (messages concurrents). */
export function updatePending(fn: (list: PendingRender[]) => PendingRender[]): Promise<PendingRender[]> {
  const key = 'dg_renders_' + figma.root.getPluginData(FILE_ID_KEY);
  pendingOp = pendingOp.catch(() => []).then(async () => {
    const next = fn((await figma.clientStorage.getAsync(key) as PendingRender[] | undefined) ?? []);
    await figma.clientStorage.setAsync(key, next);
    return next;
  });
  return pendingOp;
}

// Rend chaque frame depuis la copie d'historique de sa version (état exact), sinon depuis la
// frame actuelle si elle n'a pas bougé. Rien d'honnête à rendre → retiré de la liste.
// Export raté → laissé dans la liste, relancé à la prochaine ouverture.
// Rendus en route DANS CETTE SESSION (« versionId|key ») : l'aperçu de Comparer pulse tant qu'il y en
// a un pour sa version, puis dit franchement « Rendu indisponible » (plus d'horloge de 2 min).
export const rendering = new Set<string>();
export function markRendering(items: ReadonlyArray<{ versionId: string; key: string }>, on: boolean): void {
  for (const i of items) rendering[on ? 'add' : 'delete'](i.versionId + '|' + i.key);
  send({ type: 'RENDERING', versionIds: [...new Set([...rendering].map(k => k.slice(0, k.indexOf('|'))))] });
}

export async function renderPending(list: PendingRender[]): Promise<void> {
  if (list.length === 0) return;
  markRendering(list, true);
  const hist = await historyPage(false);
  const copies = hist ? readHistoryFrames(hist) : [];
  for (const p of list) {
    const copyId = pickHistoryClone(copies, p.versionId, p.key);
    const live = copyId ? null : await figma.getNodeByIdAsync(p.id).catch(() => null);
    const liveNode = live && live.type !== 'DOCUMENT' && live.type !== 'PAGE' ? live as SceneNode : null;
    const src = renderSource(p, copyId, liveNode ? hashSnapshot(extractSnapshot(liveNode)) : undefined);
    const node = src.kind === 'copy' ? hist?.children.find(c => c.id === src.nodeId) : src.kind === 'live' ? liveNode : undefined;
    if (!node) { markRendering([p], false); await updatePending(l => removePending(l, p.versionId, p.key)); continue; }
    const r = await exportRender(node);
    const fills = 'fills' in node && Array.isArray(node.fills) ? node.fills as readonly Paint[] : [];
    if (r) send({ type: 'FRAME_RENDERED', versionId: p.versionId, key: p.key, b64: r.b64, kind: r.kind, bg: frameBackground(fills) ?? undefined });
    else markRendering([p], false); // export échoué : reste en attente pour la prochaine ouverture
  }
}

// Capture → sauvegarde : identifiant de CETTE capture (ses copies en attente le portent) et dernières
// copies des frames inchangées, qui couvriront aussi la nouvelle version.
export let pendingCover: { pageId: string; captureId: string; copyIds: string[] } | null = null;
export const PENDING_MAX_AGE_MS = 3_600_000; // 1 h : absorbe les horloges décalées entre ordinateurs

// Capture (avant le POST) : copie seulement les frames qui ont changé depuis leur dernière
// copie ; les autres seront couvertes par celle-ci. Copies « en attente » jusqu'à la sauvegarde.
export async function prepareCopies(pageId: string, frames: Array<{ node: SceneNode; snap: NodeSnapshot }>): Promise<void> {
  pendingCover = null;
  captureHashes.clear(); // calculées hors du try : servent aussi au rendu si les copies échouent
  for (const { snap } of frames) captureHashes.set(snap.dg_id || snap.id, hashSnapshot(snap));
  try {
    const hist = await historyPage(true);
    if (!hist) return;
    // Plusieurs designers capturent dans le même fichier : chacun n'efface que les captures
    // ABANDONNÉES (> 1 h), jamais celle d'un collègue encore en route.
    for (const id of stalePending(readHistoryFrames(hist), Date.now(), PENDING_MAX_AGE_MS)) hist.children.find(c => c.id === id)?.remove();
    const captureId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const copies = readHistoryFrames(hist);
    const cover: string[] = [];
    for (const { node, snap } of frames) {
      const key = snap.dg_id || snap.id;
      const hash = captureHashes.get(key)!;
      const last = latestCopy(copies, key);
      if (last && last.hash === hash) { cover.push(last.id); continue; }
      if (!('clone' in node)) continue;
      const copy = (node as SceneNode & { clone(): SceneNode }).clone();
      hist.appendChild(copy);
      copy.setPluginData('dg_history_pending', captureId);
      copy.setPluginData('dg_history_pending_at', String(Date.now()));
      copy.setPluginData('dg_history_asset', key);
      copy.setPluginData('dg_history_hash', hash);
      copy.setPluginData('dg_history_parent', node.parent?.type === 'SECTION' ? node.parent.id : ''); // la restauration la remet dans sa section
      copy.locked = true;
    }
    pendingCover = { pageId, captureId, copyIds: cover };
  } catch (e) {
    console.log('[DG] copies d\'historique (capture) échec', e);
  }
}

// Rien n'a changé (aucune itération créée) : les copies faites pour cette capture ne couvrent rien.
export async function discardPendingCopies(): Promise<void> {
  const mine = pendingCover;
  pendingCover = null;
  if (!mine) return;
  try {
    const hist = await historyPage(false);
    if (!hist) return;
    for (const id of captureCopies(readHistoryFrames(hist), mine.captureId)) hist.children.find(c => c.id === id)?.remove();
  } catch (e) {
    console.log('[DG] copies d\'historique (abandon) échec', e);
  }
}

// Sauvegarde réussie : les copies couvrent la version, puis nettoyage (N par frame, Gold gardées).
export async function handleStoreHistoryClone(pageId: string, versionId: string, versionNumber: number): Promise<void> {
  const mine = pendingCover?.pageId === pageId ? pendingCover : null;
  pendingCover = null;
  if (!mine) return;
  try {
    const hist = await historyPage(false);
    if (!hist) return;
    const infos = new Map(readHistoryFrames(hist).map(i => [i.id, i]));
    const keys = new Set<string>();
    for (const c of hist.children) {
      const info = infos.get(c.id)!;
      const isNew = c.getPluginData('dg_history_pending') === mine.captureId;
      if (!isNew && !mine.copyIds.includes(c.id)) continue;
      c.setPluginData('dg_history_versions', JSON.stringify([...info.versionIds, versionId]));
      if (isNew) {
        c.setPluginData('dg_history_vnum', String(versionNumber));
        c.setPluginData('dg_history_pending', '');
        c.setPluginData('dg_history_pending_at', '');
      }
      keys.add(info.key);
    }
    const all = readHistoryFrames(hist);
    for (const key of keys) for (const id of framesToPrune(all, key, HISTORY_KEEP_N)) hist.children.find(c => c.id === id)?.remove();
  } catch (e) {
    console.log('[DG] copies d\'historique (sauvegarde) échec', e);
  }
}

// Statut Gold : les copies qui couvrent la version ne seront jamais supprimées par le nettoyage.
export async function protectHistory(versionId: string, gold: boolean): Promise<void> {
  const hist = await historyPage(false);
  if (!hist) return;
  for (const info of readHistoryFrames(hist)) {
    if (!info.versionIds.includes(versionId)) continue;
    const next = gold ? [...new Set([...info.gold, versionId])] : info.gold.filter(v => v !== versionId);
    hist.children.find(c => c.id === info.id)?.setPluginData('dg_history_gold', JSON.stringify(next));
  }
}

// Remplace la frame par une copie de sa copie d'historique, à sa place dans la pile (ou la
// fait revenir si elle a été supprimée). L'identité (dg_id) est conservée.
// Parent : celui de la frame vivante ; supprimée, sa section d'origine si elle existe encore sur la page, sinon la page.
export async function restoreFromCopy(hist: PageNode, page: PageNode, copyId: string, live: SceneNode | undefined): Promise<SceneNode> {
  const stored = hist.children.find(c => c.id === copyId) as SceneNode & { clone(): SceneNode };
  const fresh = stored.clone();
  const sectionId = stored.getPluginData('dg_history_parent');
  for (const k of HISTORY_TAGS) fresh.setPluginData(k, '');
  fresh.locked = false;
  const section = !live && sectionId ? await figma.getNodeByIdAsync(sectionId) : null;
  const parent: ChildrenMixin = live?.parent && 'insertChild' in live.parent ? live.parent as ChildrenMixin
    : section?.type === 'SECTION' && isOnCurrentPage(section) ? section : page;
  parent.insertChild(live ? parent.children.indexOf(live) : parent.children.length, fresh);
  claimIdentity(fresh as unknown as BranchNode, stored.getPluginData('dg_history_asset') || undefined);
  live?.remove();
  return fresh;
}

// Checkpoint d'une page : chaque frame de la version revient à l'identique depuis sa copie,
// sinon par réapplication des valeurs. Restaurer ne supprime jamais rien.
export async function restorePage(versionId: string, snapshot: FigmaSnapshot, onlyKey?: string): Promise<void> {
  const page = figma.root.children.find(p => p.id === snapshot.figmaNodeId);
  if (!page) { fail('La page de cette itération n\'existe plus.'); return; }
  if (page.id !== figma.currentPage.id) await figma.setCurrentPageAsync(page);
  const hist = await historyPage(false);
  // Frames des sections comprises, et les sections elles-mêmes (historiques où une section était suivie).
  const frames = pageFrames(page.children, true);
  // Frame coupée-collée pas encore recapturée : elle reprend son identité avant d'être cherchée,
  // sinon la restauration ajouterait un double à côté d'elle.
  const wanted = new Set((snapshot.root.children ?? []).map(s => s.dg_id || s.id).filter(k => !onlyKey || k === onlyKey));
  await adoptMovedIdentities((frames as unknown as BranchNode[]).filter(n => wanted.has(readDgId(n))), id => figma.getNodeByIdAsync(id));
  const live = new Map(frames.map(n => [frameKey(n as unknown as TrackableNode), n]));
  const steps = planPageRestore(snapshot.root.children ?? [], hist ? readHistoryFrames(hist) : [], versionId, live, onlyKey);
  let exact = 0, partial = 0, missing = 0;
  const restored: SceneNode[] = [];
  for (const step of steps) {
    try {
      if (step.kind === 'copy') { restored.push(await restoreFromCopy(hist!, page, step.copyId, step.live)); exact++; }
      else if (step.kind === 'reapply') {
        const currMap = new Map<string, NodeSnapshot>();
        const liveSnap = extractSnapshot(step.live);
        flattenSnapshot(liveSnap, currMap);
        await applyFullSnapshot(step.live, alignOnLive(step.snap, liveSnap.x, liveSnap.y), currMap, true);
        restored.push(step.live); partial++;
      } else missing++;
    } catch (e) { console.warn('[DG] restore: frame sautée', step.snap.id, e); missing++; }
  }
  figma.commitUndo();
  if (restored.length) page.selection = restored; // pas de recentrage : la vue du designer ne bouge pas
  send({ type: 'RESTORE_COMPLETE', applied: exact + partial, skipped: missing, mode: 'frames', exact, partial, missing });
}


// Rendu d'un nœud : SVG si vectoriel léger (zoom net), sinon PNG borné (échelle dégressive).
export async function exportRender(node: SceneNode): Promise<{ b64: string; kind: 'svg' | 'png' } | null> {
  if (!('exportAsync' in node)) return null;
  const exportNode = node as ExportMixin;
  // Tailles mesurées sur les octets ; seul le rendu retenu est encodé, en natif (figma.base64Encode).
  // Encoder chaque export en JS gelait Figma plusieurs secondes après une capture lourde.
  try {
    const svg = await exportNode.exportAsync({ format: 'SVG' });
    if (chooseFormat(b64Length(svg.length)) === 'svg') return { b64: figma.base64Encode(svg), kind: 'svg' };
    let png: Uint8Array = new Uint8Array();
    for (const s of PNG_SCALES) {
      png = await exportNode.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: s } });
      if (b64Length(png.length) <= PNG_MAX_B64 || s === 0.5) break;
    }
    return { b64: figma.base64Encode(png), kind: 'png' };
  } catch (e) {
    console.log('[DG] export failed:', e);
    return null;
  }
}
