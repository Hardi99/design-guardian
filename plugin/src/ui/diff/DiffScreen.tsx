import { restoreSummary, restoreWarning } from '../../restoreClone.js';
import { useState, useEffect, useCallback, useReducer, useRef, useLayoutEffect } from 'preact/hooks';
import type { FigmaSnapshot, RestorationDelta } from '../../types.js';
import { useAppStore } from '../../useAppStore.js';
import { appStore } from '../../store.js';
import type { Version } from '../../store.js';
import { cacheableDiff, renderWaiting, nextValidation, diffTabs, initialTab, frameStart, captureAfterRestore, restoreTarget, restoreButton } from '../../frameNav.js';
import type { FrameSummary } from '../../frameNav.js';
import { diffReducer, initialDiffState } from '../../diffReducer.js';
import type { DiffData, DiffAction } from '../../diffReducer.js';
import { loadDiff } from '../../diffLoad.js';
import { buildHighlights, groupDiffs } from '../../diffHighlights.js';
import { api, send, RENDER_EVENT } from '../api.js';
import { messageOf } from '../errors.js';
import { FrameSkeleton, HighlightCanvas } from './DiffCanvas.js';
import { preloadImage, sameUrls } from './images.js';
import { NodeDetail } from './NodeDetail.js';
import { DiffChips } from './DiffChips.js';
import { IconBack, IconPrev, IconNext, IconRestore, IconCamera, IconSparkle, IconCheck, IconLocate } from '../components/icons.js';

// Cache client des payloads diff (lourds, avec vignettes), par versionId. Niveau module
// pour survivre au remount de DiffScreen (key={version.id} lors de la nav ◀▶).
const diffCache = new Map<string, DiffData>();
// Vidé au rechargement de la liste des versions d'un asset (HomeScreen) : c'est le seul
// point où une navigation ◀▶ pourrait autrement servir un payload obsolète depuis le cache.
export function clearDiffCache() { diffCache.clear(); }

export function useDiffLoader(dispatch: (a: DiffAction) => void, apiKey: string, versionId: string) {
  const siblings = useAppStore(s => s.siblings);
  // Page-centric : diff d'UNE frame (rendu, changements, cadres) — la clé entre dans le cache.
  const frameKey = useAppStore(s => s.tab?.key ?? null);
  const fq = frameKey ? `frame=${encodeURIComponent(frameKey)}` : '';
  const ck = (id: string) => `${id}|${frameKey ?? ''}`;
  const image = (d: DiffData) => preloadImage(d.render_url, d.render_kind);
  // useLayoutEffect : une itération déjà en cache s'affiche sans passer par l'écran de chargement.
  useLayoutEffect(() => {
    send({ type: 'RESIZE', width: 820, height: 640 });
    let alive = true; // on a quitté cette itération : plus aucun préchargement pour elle
    const get = async (id: string, full: boolean) => {
      const q = [full ? 'thumbs=1' : '', fq].filter(Boolean).join('&');
      const d = sameUrls(await api<DiffData>(apiKey, `/api/versions/versions/${id}${q ? `?${q}` : ''}`));
      if (full && cacheableDiff(d)) diffCache.set(ck(id), d);
      return d;
    };
    const cached = diffCache.get(ck(versionId));
    let current: Promise<DiffData | null>;
    if (cached) {
      // Déjà prefetché (nav ◀▶ vers un voisin) : rendu immédiat, pas de round-trip réseau.
      dispatch({ type: 'LOAD_SUCCESS', data: cached });
      dispatch({ type: 'HEAVY_LOADED', data: cached });
      current = Promise.resolve(cached);
    } else {
      current = loadDiff(get(versionId, false), get(versionId, true), dispatch);
    }
    // L'image affichée passe d'abord ; ensuite celles qu'un clic peut demander (◀, ▶, « Avant »).
    const shown = current.then(d => (d ? image(d) : undefined));
    // Prefetch en tâche de fond des 2 versions voisines (données + image) pour rendre la nav
    // ◀▶ suivante quasi instantanée. Silencieux : un échec ici ne doit pas gêner l'écran courant.
    const idx = siblings.findIndex(s => s.id === versionId);
    for (const neighbor of [siblings[idx - 1], siblings[idx + 1]]) {
      if (!neighbor) continue;
      const known = diffCache.get(ck(neighbor.id));
      (known ? Promise.resolve(known) : get(neighbor.id, true))
        .then(async d => { await shown; if (alive) await image(d); })
        .catch(() => {});
    }
    void Promise.all([current, shown]).then(([d]) => { if (d && alive) void preloadImage(d.prev_render_url, d.prev_render_kind); });
    return () => { alive = false; };
  }, [apiKey, versionId, frameKey]);

  // Rendu arrivé après l'ouverture (il se fabrique après la sauvegarde) : on recharge le visuel
  // au lieu de laisser « Chargement du rendu… » ou le placeholder jusqu'à la prochaine visite.
  useEffect(() => {
    const idx = siblings.findIndex(s => s.id === versionId);
    const shown = new Set([versionId, siblings[idx - 1]?.id, siblings[idx + 1]?.id]); // le visuel « avant » aussi
    const onRender = (e: Event) => {
      if (!shown.has((e as CustomEvent<string>).detail)) return;
      diffCache.delete(ck(versionId));
      api<DiffData>(apiKey, `/api/versions/versions/${versionId}?thumbs=1${fq ? `&${fq}` : ''}`)
        .then(d => sameUrls(d)).then(full => { if (cacheableDiff(full)) diffCache.set(ck(versionId), full); dispatch({ type: 'HEAVY_LOADED', data: full }); })
        .catch(() => { /* le visuel arrivera à la prochaine ouverture */ });
    };
    window.addEventListener(RENDER_EVENT, onRender);
    return () => window.removeEventListener(RENDER_EVENT, onRender);
  }, [apiKey, versionId, frameKey, siblings]);
}

export function buildRestoreMsg(msg: { applied?: number; skipped?: number; mode?: 'clone' | 'reapply' | 'frames'; exact?: number; partial?: number; missing?: number }): string | undefined {
  if (msg.mode === 'frames') return restoreSummary({ exact: msg.exact ?? 0, partial: msg.partial ?? 0, missing: msg.missing ?? 0 });
  if (msg.mode === 'clone') return '✓ Restauré à l\'identique';
  if (msg.mode === 'reapply') {
    const applied = msg.applied ?? 0;
    const skipped = msg.skipped ?? 0;
    return skipped > 0
      ? `✓ ${applied} restaurés · ⚠ ${skipped} non recréés (supprimés depuis)`
      : `✓ ${applied} restaurés`;
  }
  return undefined; // legacy: le reducer construit le message depuis applied+skipped
}

export function useRestoreListener(dispatch: (a: DiffAction) => void, versionNumber: number) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      const msg = e.data?.pluginMessage as { type: string; applied?: number; skipped?: number; mode?: 'clone' | 'reapply' | 'frames'; exact?: number; partial?: number; missing?: number } | undefined;
      if (msg?.type === 'ERROR') { dispatch({ type: 'APPLY_FAILED' }); return; }
      if (!msg || msg.type !== 'RESTORE_COMPLETE') return;
      dispatch({ type: 'APPLY_COMPLETE', applied: msg.applied ?? 0, skipped: msg.skipped, restoreMsg: buildRestoreMsg(msg) });
      appStore.getState().setRestoreNote(restoreWarning(msg, versionNumber)); // lu sur l'écran de résultat
      // La restauration devient une itération, capturée tout de suite (écran de capture → résultat).
      const capture = captureAfterRestore(msg.applied ?? 0, versionNumber);
      if (capture) { send({ type: 'RESIZE', width: 400, height: 600 }); send(capture); }
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => dispatch({ type: 'CLEAR_MSG' }), 4000);
    };
    window.addEventListener('message', handler);
    return () => {
      window.removeEventListener('message', handler);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [versionNumber]);
}

export function useCycleStatus(dispatch: (a: DiffAction) => void, apiKey: string, versionId: string, status: Version['status']) {
  return useCallback(async () => {
    const next = nextValidation(status);
    dispatch({ type: 'STATUS_START' });
    try {
      await api(apiKey, `/api/versions/versions/${versionId}/status`, {
        method: 'PUT', body: JSON.stringify({ status: next }),
      });
      dispatch({ type: 'STATUS_SUCCESS', status: next });
      send({ type: 'PROTECT_HISTORY', versionId, gold: next === 'approved' }); // validée : copies gardées
    } catch (e) { dispatch({ type: 'STATUS_ERROR', err: messageOf(e) }); }
  }, [apiKey, versionId, status]);
}

export function useApplyToFigma(dispatch: (a: DiffAction) => void, apiKey: string, versionId: string, renderUrl: string | null, renderKind: 'svg' | 'png' | null, delta: RestorationDelta | null, frameKey?: string) {
  return useCallback(async () => {
    dispatch({ type: 'APPLY_START' });
    try {
      const { snapshot } = await api<{ snapshot: FigmaSnapshot }>(apiKey, `/api/versions/versions/${versionId}/snapshot`);
      const renderSvg = (renderKind === 'svg' && renderUrl)
        ? await fetch(renderUrl).then(r => r.text()).then(t => btoa(unescape(encodeURIComponent(t)))).catch(() => undefined)
        : undefined;
      send({ type: 'RESTORE_TO_FIGMA', versionId, snapshot, render_svg_b64: renderSvg, delta: delta ?? undefined, frameKey });
    } catch (e) { dispatch({ type: 'APPLY_ERROR', err: messageOf(e) }); }
  }, [apiKey, versionId, renderUrl, renderKind, delta, frameKey]);
}

// Ouvre l'onglet de la frame d'où l'on vient (frame, filtre) si l'itération la touche, sinon la 1re.
// Posé AVANT le chargement : sinon le diff de page se chargerait pour rien.
export function DiffScreen() {
  const version = useAppStore(s => s.diffVersion)!;
  const tab     = useAppStore(s => s.tab);
  const setTab  = useAppStore(s => s.setTab);
  const tabs = diffTabs(version.frames, version.parent_id === null);
  const want = tabs.length > 0 && !tabs.some(t => t.key === tab?.key)
    ? initialTab(tabs, appStore.getState().frame ?? appStore.getState().filter) : null;
  const stale = tabs.length === 0 && tab !== null; // version sans résumé de frames : diff de page
  useLayoutEffect(() => {
    if (want) setTab({ key: want.key, id: want.id, name: want.name });
    else if (stale) setTab(null);
  }, [want?.key, stale]);
  if (want || stale) return null;
  return <DiffView tabs={tabs} />;
}

function DiffView({ tabs }: { tabs: FrameSummary[] }) {
  const apiKey    = useAppStore(s => s.apiKey)!;
  const version   = useAppStore(s => s.diffVersion)!;
  const setScreen = useAppStore(s => s.setScreen);
  const siblings       = useAppStore(s => s.siblings);
  const setDiffVersion = useAppStore(s => s.setDiffVersion);
  const tab            = useAppStore(s => s.tab);
  const setTab         = useAppStore(s => s.setTab);

  const [state, dispatch] = useReducer(diffReducer, version.status, initialDiffState);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [beforeMode, setBeforeMode] = useState(false);
  const [showMinor, setShowMinor] = useState(false); // changements dérivés (move porté/auto-layout) repliés

  // Navigation ◀▶ entre versions de la branche (siblings ordonnés ancien→récent).
  // Le remount par key={version.id} côté App réinitialise le reducer/loader à chaque saut.
  const navIdx = siblings.findIndex(s => s.id === version.id);
  const prevV  = navIdx > 0 ? siblings[navIdx - 1] : null;
  const nextV  = navIdx >= 0 && navIdx < siblings.length - 1 ? siblings[navIdx + 1] : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return; // ne pas voler les flèches dans les inputs
      if (e.key === 'ArrowLeft' && prevV) setDiffVersion(prevV);
      else if (e.key === 'ArrowRight' && nextV) setDiffVersion(nextV);
      else if (e.key === 'Escape') dispatch({ type: 'CANCEL_RESTORE' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prevV, nextV]);

  // Restaurer remet ce qu'on regarde : l'itération (Après) ou la précédente (Avant) ; dans l'onglet
  // d'une frame, cette frame seule.
  const prevVersion = state.data?.prev_version ?? null;
  const target = restoreTarget(beforeMode, version, prevVersion);
  const restoreFrame = tabs.length > 0 && tab ? tab : null;
  useDiffLoader(dispatch, apiKey, version.id);
  useRestoreListener(dispatch, target?.version_number ?? version.version_number);
  const cycleStatus  = useCycleStatus(dispatch, apiKey, version.id, state.status);
  const applyToFigma = useApplyToFigma(dispatch, apiKey, target?.id ?? version.id,
    (beforeMode ? state.data?.prev_render_url : state.data?.render_url) ?? null,
    (beforeMode ? state.data?.prev_render_kind : state.data?.render_kind) ?? null,
    (beforeMode ? null : (state.data?.version.analysis_json ?? null)) as RestorationDelta | null, // delta : secours hors page seulement
    restoreFrame?.key);

  // Retour à l'historique de la frame si on vient de là, sinon à l'accueil.
  const goBack = useCallback(() => { send({ type: 'RESIZE', width: 400, height: 600 }); setTab(null); setScreen(appStore.getState().frame ? 'frameHistory' : 'home'); }, []);

  const { data, loading, err, status, statusBusy, confirmingRestore, applyingToFigma, restoreMsg, heavyDone } = state;
  // Pas d'« avant » : 1re capture de la page, ou de la frame affichée (entrée dans le suivi plus tard).
  const hasPrev = !!data?.prev_version && !frameStart(version, tab?.key ?? null);
  // Image pas encore là : on attend (pulsation) tant qu'elle peut arriver, sans écran intermédiaire.
  const rendering = useAppStore(s => s.rendering);
  const waiting = renderWaiting(heavyDone, rendering, version.id);
  const nodeDiffs = data?.node_diffs ?? [];
  const highlights = buildHighlights(nodeDiffs, beforeMode, showMinor);
  // Compteur PAR GROUPE : les nœuds internes d'une icône comptent pour 1 (pas 1 par vecteur).
  const groups = groupDiffs(nodeDiffs);
  // Sélection : un highlight porte la clé de groupe (icône) → on retrouve un membre représentatif.
  const selected = nodeDiffs.find(n => (n.instance_root ?? n.nodeId) === selectedId) ?? null;
  const counts = {
    modified: groups.filter(g => g.kind === 'modified' && g.significance !== 'minor').length,
    added:    groups.filter(g => g.kind === 'added').length,
    removed:  groups.filter(g => g.kind === 'removed').length,
    derived:  groups.filter(g => g.significance === 'minor').length,
  };
  const canvasUrl    = beforeMode ? data?.prev_render_url    : data?.render_url;
  const canvasKind   = beforeMode ? data?.prev_render_kind   : data?.render_kind;
  const canvasFrame  = beforeMode ? data?.prev_frame         : data?.current_frame;
  const canvasSource = beforeMode ? data?.prev_render_source : data?.render_source;
  const ok = status === 'approved';
  const canRestore = !!data && !!target;
  const restoreNumber = target?.version_number ?? version.version_number;
  const restore = restoreButton({ loaded: canRestore, number: restoreNumber, confirming: confirmingRestore, applying: applyingToFigma });
  // Même disposition que le diff à venir (image à gauche, détail à droite) : rien ne saute à l'arrivée.
  const loadingFrame = tabs.find(t => t.key === tab?.key)?.frame ?? null;

  return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text">
      <div class="flex items-center gap-1 px-2.5 h-12 border-b border-dg-border flex-shrink-0">
        <button aria-label="Retour" class="icon-btn" onClick={goBack}><IconBack /></button>
        <div class="flex items-center gap-0.5 flex-1 min-w-0 justify-center">
          <button aria-label="Itération précédente" title="Itération précédente (←)" disabled={!prevV}
            class="icon-btn" onClick={() => prevV && setDiffVersion(prevV)}><IconPrev /></button>
          <span class="text-[13px] font-semibold truncate px-1">
            Itération #{version.version_number}{tab && <span class="font-normal text-dg-text-2"> · {tab.name}</span>}
          </span>
          <button aria-label="Itération suivante" title="Itération suivante (→)" disabled={!nextV}
            class="icon-btn" onClick={() => nextV && setDiffVersion(nextV)}><IconNext /></button>
        </div>
        {tab && (
          <button class="icon-btn flex-shrink-0" aria-label="Voir dans Figma" title="Voir dans Figma"
            onClick={() => send({ type: 'SHOW_ON_CANVAS', key: tab.key })}><IconLocate /></button>
        )}
        {/* Validée : protège l'itération (ses copies d'historique sont gardées). */}
        <button onClick={cycleStatus} disabled={statusBusy} aria-pressed={ok}
          title={ok ? 'Retirer la validation' : "Marquer l'itération validée : ses copies d'historique sont gardées"}
          class={`chip py-1 transition-colors flex-shrink-0 ${ok ? 'bg-dg-success/15 text-dg-success hover:bg-dg-success/25' : 'bg-dg-raised text-dg-text-2 border border-dg-border hover:bg-dg-hover hover:text-dg-text'}`}>
          <IconCheck /> {ok ? 'Validée' : 'Marquer validée'}
        </button>
        {/* Une seule action de restauration : elle réécrit le canvas (toute la page), donc elle se confirme. */}
        {(target || !data) && (
          <button onClick={() => dispatch({ type: 'ASK_RESTORE' })} disabled={restore.disabled}
            class="btn-primary py-1 px-3 flex items-center gap-1.5 flex-shrink-0"
            aria-label={`Restaurer l'itération #${restoreNumber} sur le canvas Figma`}>
            <IconRestore /> {restore.label}
          </button>
        )}
      </div>

      {canRestore && confirmingRestore && (
        <div role="alertdialog" aria-labelledby="restore-q" class="px-3 py-2.5 border-b border-dg-border bg-dg-accent-soft flex items-center gap-2 flex-shrink-0">
          <p id="restore-q" class="flex-1 min-w-0 truncate text-[12px]">
            {restoreFrame
              ? <>Remettre <strong>« {restoreFrame.name} »</strong> comme dans l'<strong>itération #{target!.version_number}</strong> ?</>
              : <>Remplacer <strong>toutes les frames suivies</strong> par l'<strong>itération #{target!.version_number}</strong> ?</>}
          </p>
          <button class="btn-secondary py-1 px-3" onClick={() => dispatch({ type: 'CANCEL_RESTORE' })}>Annuler</button>
          <button class="btn-primary py-1 px-3" autoFocus onClick={applyToFigma}>Restaurer</button>
        </div>
      )}

      {version.ai_summary && (
        <div class="px-3 py-2.5 border-b border-dg-border flex-shrink-0 bg-dg-accent-soft flex gap-2">
          <span class="text-dg-accent-text mt-0.5"><IconSparkle /></span>
          <p class="text-[13px] leading-snug">{version.ai_summary}</p>
        </div>
      )}
      {restoreMsg && <div role="status" class="px-3 py-2 bg-dg-success/10 border-b border-dg-success/40 text-dg-success text-[12px] flex-shrink-0">{restoreMsg}</div>}
      {loading && (
        <div class="flex flex-1 min-h-0">
          <RenderPlaceholder waiting frame={loadingFrame} />
          {!frameStart(version, tab?.key ?? null) && <div class="w-72 border-l border-dg-border" />}
        </div>
      )}
      {err     && <p role="alert" class="text-dg-danger text-[12px] p-4">{err}</p>}


      {data && (
        hasPrev ? (
          <div class="flex flex-1 overflow-hidden">
            <div class="flex-1 flex flex-col border-r border-dg-border overflow-hidden relative">
              <DiffChips counts={counts} beforeMode={beforeMode} showDerived={showMinor} approximate={canvasSource === 'reconstruction'}
                onToggleBefore={() => { setBeforeMode(v => !v); setSelectedId(null); }} onToggleDerived={() => setShowMinor(v => !v)} />
              {canvasUrl && canvasKind && canvasFrame
                ? <HighlightCanvas url={canvasUrl} kind={canvasKind} frame={canvasFrame}
                    highlights={highlights} selectedId={selectedId} onSelect={setSelectedId} />
                : <RenderPlaceholder waiting={waiting} frame={canvasFrame ?? loadingFrame} />}
            </div>
            <div class="w-72 flex flex-col overflow-hidden">
              <NodeDetail node={selected} renderUrl={data.render_url} prevRenderUrl={data.prev_render_url}
                currentFrame={data.current_frame} prevFrame={data.prev_frame} />
            </div>
          </div>
        ) : (
          // 1re capture (page ou frame) : pas de diff, on montre le rendu de départ.
          <div class="flex flex-1 flex-col overflow-hidden relative">
            <div class="px-3 py-2 text-[12px] text-dg-text-2 border-b border-dg-border flex items-center gap-1.5 flex-shrink-0">
              <IconCamera /><span>Première capture — la comparaison démarre à l’itération suivante</span>
            </div>
            {data.render_url && data.render_kind && data.current_frame
              ? <HighlightCanvas url={data.render_url} kind={data.render_kind} frame={data.current_frame}
                  highlights={[]} selectedId={null} onSelect={() => {}} />
              : <RenderPlaceholder waiting={waiting} frame={canvasFrame ?? loadingFrame} />}
          </div>
        )
      )}
    </div>
  );
}

// Zone d'image vide : silhouette de la frame tant que l'image peut arriver, sinon une ligne discrète.
function RenderPlaceholder({ waiting, frame }: { waiting: boolean; frame: { w: number; h: number } | null }) {
  return waiting
    ? <FrameSkeleton frame={frame ?? { w: 4, h: 3 }} class="flex-1 min-w-0 min-h-0" />
    : <div class="flex-1 flex items-center justify-center"><p class="text-dg-text-2 text-[12px]">Rendu indisponible.</p></div>;
}
