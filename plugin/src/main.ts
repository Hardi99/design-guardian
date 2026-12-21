// ─── MAIN THREAD ─────────────────────────────────────────────────────────────
// Accès exclusif à l'API Figma. Communication UI via postMessage uniquement.
// ─────────────────────────────────────────────────────────────────────────────

import type { UIToMain, NodeSnapshot, FigmaSnapshot } from './types';
import type { Asset, Version } from './store.js';
import { dropVersion } from './restoreClone.js';
import { alignOnLive } from './restoreDiff.js';
import { decideFileId, isValidFileId, generateFileId, FILE_ID_KEY } from './fileId.js';
import { classifyPresence, shouldOfferSplit, parseDismissed, SPLIT_DISMISSED_KEY } from './fileSplit.js';
import { collectComponents, type TreeLike } from './capture.js';
import { addPending, removePending, freshPending, PENDING_RENDER_MAX_AGE_MS } from './pendingRenders.js';

import { IDENTITY_KEY } from './identity.js';
import { ensureNodeIdentity, readDgId, findByDgId, adoptMovedIdentities, type BranchNode, type IdentifiableNode } from './figmaIdentity.js';
import { decodeBase64Utf8 } from './utils.js';
import { listFrames, locateFrame, topFrames, pageFrames, frameKey, setTracked, isTracked, assignFloating, newFrames, markSeen, type TrackableNode, type Box } from './trackedFrames.js';
import { send, fail, ensurePagesLoaded } from './main/bridge';
import { extractSnapshot, setCapturedComponents } from './main/extract';
import { applyFullSnapshot, flattenSnapshot, isOnCurrentPage } from './main/apply';
import { tryRestoreFromClone, restorePage, historyPage, readHistoryFrames, captureHashes, updatePending, markRendering, renderPending, prepareCopies, discardPendingCopies, handleStoreHistoryClone, protectHistory } from './main/history';

figma.showUI(__html__, { width: 400, height: 600, themeColors: true });

// Un historique par page : l'UI a besoin de la page courante, et de la suivre quand elle change.
function sendFileInfo(fileKey: string) {
  send({ type: 'FILE_INFO', fileKey, fileName: figma.root.name, pageId: figma.currentPage.id, pageName: figma.currentPage.name });
}
// Frame sélectionnée dans Figma (canvas ou panneau Calques) : mise en avant dans la liste du plugin.
// Elle n'entre pas dans le suivi : suivre reste un choix volontaire (bouton « Suivre »).
function sendSelection(): void {
  const page = figma.currentPage;
  const frames = topFrames(page.selection as unknown as Array<{ id: string; parent: never }>, page.id) as unknown as TrackableNode[];
  send({ type: 'SELECTION', keys: frames.map(frameKey) });
}
figma.on('selectionchange', sendSelection);

// Liste en direct : une frame créée, supprimée, renommée ou rangée sur la page s'y voit tout de suite.
// `nodechange` de la page courante (pas `documentchange`, qui imposerait de charger toutes les pages).
// Filtré aux frames de la page (un dessin dans une frame n'y touche pas) et regroupé (300 ms).
let listed = new Set<string>(); // ids de la dernière liste envoyée
let refresh: ReturnType<typeof setTimeout> | undefined;
const atPageLevel = (n: BaseNode) => n.parent?.type === 'PAGE' || n.parent?.type === 'SECTION';
function onPageChange(e: NodeChangeEvent): void {
  const relevant = e.nodeChanges.some(c =>
    c.type === 'CREATE' ? !c.node.removed && atPageLevel(c.node as BaseNode)
    : c.type === 'DELETE' ? listed.has(c.id)
    : (c.properties.includes('name') || c.properties.includes('parent')) && (listed.has(c.id) || (!c.node.removed && atPageLevel(c.node as BaseNode))));
  if (!relevant) return;
  clearTimeout(refresh);
  refresh = setTimeout(sendFrames, 300);
}
let watched: PageNode = figma.currentPage;
watched.on('nodechange', onPageChange);

figma.on('currentpagechange', () => {
  watched.off('nodechange', onPageChange);
  watched = figma.currentPage;
  watched.on('nodechange', onPageChange);
  send({ type: 'PAGE_CHANGED', pageId: figma.currentPage.id, pageName: figma.currentPage.name });
  sendFrames(); // l'accueil affiche les frames (et le sélecteur) de la nouvelle page
  sendSelection();
});


(async () => {
  // Auto-init : ne lit que figma.root / figma.currentPage.id (racine +
  // page courante, toujours accessibles) — aucun accès cross-page ici, donc pas besoin
  // d'ensurePagesLoaded(). Le chargement des pages est différé aux handlers qui en ont
  // vraiment besoin (historique, branches).
  // Identifiant de fichier : uniquement dans le fichier (cf. fileId.ts).
  const { fileId: fileKey, mustWrite } = decideFileId(figma.root.getPluginData(FILE_ID_KEY));
  if (mustWrite) {
    try { figma.root.setPluginData(FILE_ID_KEY, fileKey); } catch {
      // Lecture seule : sans id persistant, chaque ouverture créerait un projet jetable.
      send({ type: 'INIT_ERROR', message: "Ce fichier n'est pas encore relié à Design Guardian. Ouvrez-le une première fois avec les droits d'édition." });
      return;
    }
  }

  sendFileInfo(fileKey);
  const linkToken = (await figma.clientStorage.getAsync('dg_link_token')) as string | undefined;
  send({ type: 'LINK_TOKEN', token: linkToken ?? null });

  // Cache stale-while-revalidate : affichage instantané des assets à la 2e ouverture,
  // rafraîchis ensuite par l'auto-init réseau (source de vérité, cf. handler PERSIST_STATE).
  const cached = (await figma.clientStorage.getAsync('dg_cache_' + fileKey)) as
    { apiKey: string; plan: string; assets: Asset[] } | undefined;
  if (cached) send({ type: 'CACHED_STATE', apiKey: cached.apiKey, plan: cached.plan, assets: cached.assets });
})();

const user = figma.currentUser;
if (user) {
  send({ type: 'AUTHOR_INFO', author: {
    figma_id: user.id ?? 'unknown',
    name: user.name ?? 'Anonyme',
    avatar_url: user.photoUrl ?? undefined,
  }});
}

figma.ui.onmessage = async (raw: unknown) => {
  const msg = raw as UIToMain;
  switch (msg.type) {
    case 'REQUEST_SNAPSHOT':  await handleSnapshot(msg.restoredFrom, msg.newFrames); break;
    case 'RETRY_INIT': {
      const key = figma.root.getPluginData(FILE_ID_KEY);
      if (isValidFileId(key)) {
        sendFileInfo(key);
      }
      break;
    }
    case 'NOTIFY':            figma.notify(msg.message, { error: msg.error === true }); break;
    case 'OPEN_EXTERNAL':     figma.openExternal(msg.url); break;
    case 'LINK_PERSIST_TOKEN': await figma.clientStorage.setAsync('dg_link_token', msg.token); break;
    case 'RESIZE':            figma.ui.resize(msg.width, msg.height); break;
    case 'PROTECT_HISTORY':   await protectHistory(msg.versionId, msg.gold); break;
    case 'STORE_HISTORY_CLONE':
      // Mémorisé : les rendus de cette version attendent que ses copies soient marquées.
      storing = handleStoreHistoryClone(msg.nodeId, msg.versionId, msg.versionNumber);
      await storing;
      break;
    case 'DISCARD_HISTORY_COPIES': await discardPendingCopies(); break;
    case 'RESTORE_TO_FIGMA':  await handleRestoreToFigma(msg.versionId, msg.snapshot, msg.render_svg_b64, msg.frameKey); break;
    case 'PERSIST_STATE':
      await figma.clientStorage.setAsync('dg_cache_' + msg.fileKey, { apiKey: msg.apiKey, plan: msg.plan, assets: msg.assets });
      break;
    case 'REQUEST_VERSION_CACHE': {
      const c = await figma.clientStorage.getAsync('dg_vcache_' + msg.assetId) as
        { versions: Version[]; branches: string[] } | undefined;
      if (c) send({ type: 'VERSION_CACHE', assetId: msg.assetId, versions: c.versions, branches: c.branches });
      break;
    }
    case 'SWAP_SEEN': { // dernière version vue PAR CE designer (clientStorage = par utilisateur)
      const key = 'dg_seen_' + msg.assetId;
      const old = await figma.clientStorage.getAsync(key) as number | undefined;
      await figma.clientStorage.setAsync(key, msg.versionNumber);
      send({ type: 'SEEN', assetId: msg.assetId, versionNumber: old ?? null });
      break;
    }
    case 'CHECK_PRESENCE': {
      // Quels éléments suivis du projet sont dans CE fichier ? (nœud + dg_id, cf. fileSplit.ts)
      try {
        const found = new Map<string, string>();
        for (const nodeId of new Set(msg.identities.map(i => i.figma_node_id))) {
          const n = await figma.getNodeByIdAsync(nodeId).catch(() => null);
          if (n) found.set(nodeId, readDgId(n as unknown as IdentifiableNode));
        }
        // Restauration / branche : le nœud a un nouvel id mais garde son dg_id. Si l'id n'a
        // pas suffi, on relève tous les dg_id du fichier (recherche native, une seule passe).
        let dgIdsInFile = new Set<string>();
        if (classifyPresence(msg.identities, found).elsewhere.length > 0) {
          await ensurePagesLoaded(); // dynamic-page : requis pour chercher dans tout le document
          const stamped = figma.root.findAllWithCriteria({ pluginData: { keys: [IDENTITY_KEY] } });
          dgIdsInFile = new Set(stamped.map(n => readDgId(n as unknown as IdentifiableNode)));
        }
        const presence = classifyPresence(msg.identities, found, dgIdsInFile);
        console.log('[DG] présence :', msg.identities.length, 'éléments,', found.size, 'nœuds trouvés par id,', dgIdsInFile.size, 'dg_id dans le fichier,', presence.here.length, 'ici,', presence.elsewhere.length, 'ailleurs');
        const dismissed = parseDismissed(figma.root.getPluginData(SPLIT_DISMISSED_KEY));
        send({ type: 'PRESENCE', ...presence, offer: shouldOfferSplit(presence.elsewhere, dismissed) });
      } catch (e) {
        console.error('[DG] vérification de présence impossible', e);
      }
      break;
    }
    case 'SPLIT_BEGIN': {
      // Nouvel id écrit AVANT l'appel serveur : si le fichier est en lecture seule, on s'arrête là.
      const previous = figma.root.getPluginData(FILE_ID_KEY);
      const fileKey = generateFileId();
      try { figma.root.setPluginData(FILE_ID_KEY, fileKey); } catch {
        fail("Fichier en lecture seule : impossible de le séparer.");
        break;
      }
      send({ type: 'SPLIT_READY', fileKey, previous });
      break;
    }
    case 'SPLIT_DISMISS': {
      const dismissed = parseDismissed(figma.root.getPluginData(SPLIT_DISMISSED_KEY));
      const merged = [...new Set([...dismissed, ...msg.assetIds])];
      try { figma.root.setPluginData(SPLIT_DISMISSED_KEY, JSON.stringify(merged)); } catch { /* read-only : le bandeau reviendra */ }
      break;
    }
    case 'SPLIT_ROLLBACK':
      try { figma.root.setPluginData(FILE_ID_KEY, msg.fileKey); } catch { /* read-only */ }
      break;
    case 'RENDER_FRAMES': {
      // Rendus par frame, demandés APRÈS le POST (le serveur sait lesquelles ont changé).
      // Notés AVANT de rendre : un plugin fermé ou un Figma qui plante en route ne les perd plus.
      const items = msg.frames.map(f => ({ versionId: msg.versionId, key: f.key, id: f.id, hash: msg.fromCopies ? undefined : captureHashes.get(f.key) }));
      await updatePending(l => addPending(l, items, Date.now()));
      markRendering(items, true); // l'aperçu pulse dès maintenant, pas seulement une fois les copies marquées
      await storing; // copies de la version marquées (cf. STORE_HISTORY_CLONE)
      await renderPending(items.map(i => ({ ...i, at: Date.now() })));
      break;
    }
    case 'RETRY_RENDERS': // à l'ouverture : les rendus restés en route la dernière fois
      await renderPending(await updatePending(l => freshPending(l, Date.now(), PENDING_RENDER_MAX_AGE_MS)));
      break;
    case 'DELETE_VERSION': { // version supprimée côté serveur : ses copies et ses rendus en attente partent avec
      await updatePending(l => l.filter(p => p.versionId !== msg.versionId));
      const hist = await historyPage(false);
      if (!hist) break;
      const { remove, update } = dropVersion(readHistoryFrames(hist), msg.versionId);
      for (const u of update) {
        const c = hist.children.find(n => n.id === u.id);
        c?.setPluginData('dg_history_versions', JSON.stringify(u.versionIds));
        c?.setPluginData('dg_history_version', '');
        c?.setPluginData('dg_history_gold', JSON.stringify(u.gold));
      }
      for (const id of remove) hist.children.find(n => n.id === id)?.remove();
      break;
    }
    case 'RENDER_DONE': // l'UI a bien envoyé ce rendu au serveur
      markRendering([msg], false);
      await updatePending(l => removePending(l, msg.versionId, msg.key));
      break;
    case 'RENDER_FAILED': markRendering([msg], false); break; // reste dans la liste d'attente : relancé à la prochaine ouverture
    case 'PERSIST_VERSION_CACHE':
      await figma.clientStorage.setAsync('dg_vcache_' + msg.assetId, { versions: msg.versions, branches: msg.branches });
      break;

    case 'REQUEST_FRAMES': sendFrames(); sendSelection(); break;

    case 'SHOW_ON_CANVAS': {
      // Page courante d'abord (aucun chargement) ; sinon toutes les pages (chargement différé).
      const cur = figma.currentPage as unknown as TrackableNode;
      let hit = locateFrame([cur], msg.key);
      if (!hit) { await ensurePagesLoaded(); hit = locateFrame(figma.root.children as unknown as TrackableNode[], msg.key); }
      if (!hit) { figma.notify('Frame introuvable : elle a peut-être été supprimée.'); break; }
      const page = hit.page as unknown as PageNode;
      const node = hit.node as unknown as SceneNode;
      if (page.id !== figma.currentPage.id) await figma.setCurrentPageAsync(page);
      page.selection = [node];
      figma.viewport.scrollAndZoomIntoView([node]);
      break;
    }

    case 'GO_TO_PAGE': { // choix dans le sélecteur → Figma suit ; currentpagechange prévient l'UI
      const page = figma.root.children.find(p => p.id === msg.pageId);
      if (page) await figma.setCurrentPageAsync(page);
      break;
    }

    case 'SET_TRACKED': { // suivre : une case ou « Tout suivre » ; ne plus suivre : menu ⋯ d'une frame
      const ids = new Set(msg.nodeIds);
      const nodes = pageFrames(figma.currentPage.children).filter(n => ids.has(n.id)) as unknown as TrackableNode[];
      // Ne plus suivre n'efface rien (l'historique reste, et reprend si on la suit à nouveau) : pas de
      // confirmation, mais l'auteur est noté sur la frame et la notification propose d'annuler.
      const by = { by: figma.currentUser?.name ?? 'Quelqu’un', at: new Date().toISOString() };
      for (const n of nodes) setTracked(n, msg.tracked, by);
      sendFrames(); // liste à jour → l'estimation se recalcule côté UI
      if (!msg.tracked && nodes.length) {
        const label = nodes.length === 1 ? `« ${nodes[0].name.slice(0, 40)} » n'est plus suivie.` : `${nodes.length} frames ne sont plus suivies.`;
        figma.notify(`${label} ${nodes.length === 1 ? "Son" : "Leur"} historique reste.`, { timeout: 6000, button: { text: 'Annuler', action: () => {
          for (const n of nodes) { try { setTracked(n, true); } catch { /* frame supprimée entre-temps */ } }
          sendFrames();
        } } });
      }
      break;
    }
  }
};

// Le préfixe `dg/` est réservé aux pages techniques (branches + _history) : jamais capturable.
function isCapturablePage(name: string): boolean {
  return !name.startsWith('dg/');
}

function sendFrames(): void {
  const page = figma.currentPage;
  const frames = listFrames(page.children as unknown as readonly TrackableNode[]);
  listed = new Set(frames.map(f => f.id));
  send({
    type: 'FRAMES_LIST',
    frames,
    pageName: page.name,
    capturable: isCapturablePage(page.name),
    // Liste des pages pour le sélecteur (noms seulement : aucun chargement de page requis).
    pages: figma.root.children.filter(p => isCapturablePage(p.name)).map(p => ({ id: p.id, name: p.name })),
  });
}

// ─── Restore to Figma canvas ──────────────────────────────────────────────────

async function handleRestoreToFigma(versionId: string | undefined, snapshot: FigmaSnapshot, renderSvgB64?: string, frameKey?: string): Promise<void> {
  if (renderSvgB64 && renderSvgB64.startsWith('iVBO')) renderSvgB64 = undefined; // PNG → pas de createNodeFromSvg
  if (snapshot.root.type === 'PAGE') { await restorePage(versionId ?? '', snapshot, frameKey); return; }
  await ensurePagesLoaded(); // dynamic-page : le clone d'historique vit sur dg/_history
  // 0. Restore LOSSLESS par clone d'historique (primaire). Repli sur la suite si absent.
  if (versionId && tryRestoreFromClone(versionId)) {
    send({ type: 'RESTORE_COMPLETE', applied: 1, skipped: 0, mode: 'clone' });
    return;
  }
  // 1. Fast path same-branch : le nœud d'origine est-il sur la page courante ?
  //    getNodeByIdAsync peut throw (pas juste renvoyer null) si le nœud n'existe pas.
  let root: SceneNode | null = null;
  try { root = await figma.getNodeByIdAsync(snapshot.figmaNodeId) as SceneNode | null; } catch { /* nœud absent : root reste null */ }
  if (root && !isOnCurrentPage(root)) root = null;

  // 2. Cross-branch (W2) : retrouver l'homologue sur la page courante par dg_id.
  //    La propagation (P2) garantit que le clone porte le même dg_id qu'à la capture.
  if (!root && snapshot.root.dg_id) {
    root = (findByDgId(figma.currentPage.children as unknown as BranchNode[], snapshot.root.dg_id) as unknown as SceneNode | undefined) ?? null;
  }

  // 3. Racine trouvée sur la page courante → restore live-diff RÉEL (same- OU cross-branche).
  //    currMap = snapshot de l'état ACTUEL du canvas (une seule traversée O(n)).
  if (root) {
    try {
      const currMap = new Map<string, NodeSnapshot>();
      flattenSnapshot(extractSnapshot(root), currMap);
      const live = currMap.get(root.id);
      const result = await applyFullSnapshot(root, live ? alignOnLive(snapshot.root, live.x, live.y) : snapshot.root, currMap, true);
      figma.commitUndo();
      send({ type: 'RESTORE_COMPLETE', applied: result.applied, skipped: result.skipped, mode: 'reapply' });
    } catch (e) {
      fail("La restauration n'a pas pu aller au bout. Si une partie du design a changé, Ctrl+Z l'annule.", e);
    }
    return;
  }

  // 4. Dernier recours : aucun nœud homologue (dg_id absent / non trouvé) →
  //    reconstruction depuis le SVG capturé au checkpoint.
  if (!renderSvgB64) {
    fail('Pas de visuel stocké pour cette itération. Capture à nouveau.');
    return;
  }
  try {
    const svgString = decodeBase64Utf8(renderSvgB64); // W3 : UTF-8 correct (accents) au lieu de atob/Latin-1
    const newNode = figma.createNodeFromSvg(svgString);
    newNode.name = snapshot.figmaNodeName;

    // Replace existing node by name if found — keeps z-order + position,
    // and makes the operation fully undoable as one step (old node is restored on Ctrl+Z).
    const existing = figma.currentPage.children
      .find(n => n.name === snapshot.figmaNodeName) as SceneNode | undefined;

    if (existing) {
      const parent = existing.parent as PageNode;
      const idx = (parent.children as readonly SceneNode[]).indexOf(existing);
      newNode.x = (existing as FrameNode).x;
      newNode.y = (existing as FrameNode).y;
      parent.appendChild(newNode);
      if (idx >= 0) parent.insertChild(idx, newNode);
      existing.remove();
    } else {
      newNode.x = snapshot.root.x;
      newNode.y = snapshot.root.y;
      figma.currentPage.appendChild(newNode);
    }

    figma.commitUndo();
    // Selection + zoom are cosmetic — don't fail the restore if they throw
    try { figma.currentPage.selection = [newNode]; } catch { /* cosmétique */ }
    send({ type: 'RESTORE_COMPLETE', applied: 1, skipped: 0 });
  } catch (e) {
    fail("La restauration n'a pas pu aller au bout. Si une partie du design a changé, Ctrl+Z l'annule.", e);
  }
}

let storing: Promise<void> = Promise.resolve();      // marquage des copies de la dernière sauvegarde
async function handleSnapshot(restoredFrom?: number, decision?: 'track' | 'skip'): Promise<void> {
  const page = figma.currentPage;

  if (!isCapturablePage(page.name)) {
    fail(`« ${page.name} » est une page technique Design Guardian : elle ne peut pas être capturée.`);
    return;
  }

  const units = pageFrames(page.children); // une section n'est jamais suivie : ses frames le sont
  // Frames créées depuis la dernière capture : on demande avant de capturer (pas après une restauration).
  const fresh = newFrames(units as unknown as TrackableNode[]);
  if (fresh.length > 0 && !restoredFrom && !decision) {
    send({ type: 'NEW_FRAMES', frames: fresh.map(n => ({ id: n.id, name: n.name })) });
    return;
  }
  if (decision === 'track') for (const n of fresh) setTracked(n, true);
  // Vues à cette capture : plus jamais redemandées (sauf une nouvelle frame restée sans réponse).
  markSeen((units as unknown as TrackableNode[]).filter(n => decision || !fresh.includes(n)));
  if (fresh.length > 0) sendFrames(); // la marque « Nouvelle » disparaît, les frames suivies sont cochées
  const tracked = units.filter(c => isTracked(c as unknown as TrackableNode));
  if (tracked.length === 0) {
    fail('Aucune frame suivie. Clique sur « Suivre » à côté des frames à protéger, puis relance la capture.');
    return;
  }

  await ensurePagesLoaded(); // dynamic-page : requis avant le clone d'historique (page dg/_history)

  // Éléments flottants : posés sur la page au-dessus d'une frame suivie (typiquement un
  // collage sans frame sélectionnée). Rangés sous cette frame pour rester capturés, sinon
  // ils seraient signalés supprimés alors qu'ils sont toujours visibles (cf. assignFloating).
  const boxOf = (n: SceneNode): Box | null => {
    const b = 'absoluteBoundingBox' in n ? n.absoluteBoundingBox : null;
    return b ? { id: n.id, x: b.x, y: b.y, w: b.width, h: b.height } : null;
  };
  const others = units.filter(c => !isTracked(c as unknown as TrackableNode));
  const hostOf = assignFloating(
    others.map(boxOf).filter((b): b is Box => b !== null),
    tracked.map(boxOf).filter((b): b is Box => b !== null),
  );
  const floating = others.filter(c => hostOf.has(c.id));
  const withFloating = (frame: SceneNode): NodeSnapshot => {
    const snap = extractSnapshot(frame);
    const extra = floating.filter(c => hostOf.get(c.id) === frame.id).map(c => ({ ...extractSnapshot(c), floating: true }));
    return extra.length > 0 ? { ...snap, children: [...(snap.children ?? []), ...extra] } : snap;
  };

  // Avant l'extraction (synchrone) : un nœud coupé-collé garde son dg_id au lieu d'être pris pour une copie.
  await adoptMovedIdentities([...tracked, ...floating] as unknown as BranchNode[],
    async (id) => (await figma.getNodeByIdAsync(id)) as unknown as IdentifiableNode | null);
  // Composant principal de chaque instance (échange de composant, variante), lu en parallèle.
  setCapturedComponents(await collectComponents([...tracked, ...floating] as unknown as TreeLike[], async (inst) => {
    const main = await (inst as unknown as InstanceNode).getMainComponentAsync();
    return main ? { key: main.key, name: main.name, parent: main.parent ? { type: main.parent.type, name: main.parent.name, key: main.parent.type === 'COMPONENT_SET' ? (main.parent as ComponentSetNode).key : undefined } : null } : null;
  }));

  const figmaSnapshot: FigmaSnapshot = {
    figmaNodeId: page.id,
    figmaNodeName: page.name,
    capturedAt: new Date().toISOString(),
    root: {
      // dg_id de la page : apparie la racine elle-même (le diff apparie par dg_id nœud par nœud).
      dg_id: ensureNodeIdentity(page as unknown as Parameters<typeof ensureNodeIdentity>[0]),
      id: page.id,
      name: page.name,
      type: 'PAGE',
      // Géométrie CONSTANTE : c'est ce qui garantit que la racine ne produit aucun diff.
      // Une PageNode n'a de toute façon aucune géométrie (elle n'étend pas LayoutMixin).
      x: 0, y: 0, width: 0, height: 0,
      opacity: 1, fills: [], strokes: [],
      children: tracked.map(withFloating),
    },
    // Frames encore sur la page (suivies ou non) : une frame sortie du suivi et absente d'ici a été supprimée.
    // Sections comprises : une section suivie avant n'est pas « supprimée » parce qu'elle n'est plus suivie.
    pageKeys: pageFrames(page.children, true).flatMap(c => { const dg = c.getPluginData(IDENTITY_KEY); return dg ? [c.id, dg] : [c.id]; }),
  };

  // Clone d'historique PROVISOIRE (première frame suivie) : restauration par frame et clones
  // bornés relèvent de la Phase 4. Les rendus, eux, sont faits APRÈS le POST, frame par frame
  // (RENDER_FRAMES) : seul le serveur sait lesquelles ont changé.
  await prepareCopies(page.id, tracked.map((node, i) => ({ node, snap: figmaSnapshot.root.children![i] })));
  // nodeId = la PAGE : c'est elle l'identifiant du checkpoint, pas une frame.
  send({ type: 'SNAPSHOT_READY', snapshot: figmaSnapshot, nodeId: page.id, ...(restoredFrom ? { restoredFrom } : {}) });
}
