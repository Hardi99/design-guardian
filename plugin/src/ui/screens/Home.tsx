import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import type { MainToUI } from '../../types.js';
import { appStore, type Version } from '../../store.js';
import { useAppStore } from '../../useAppStore.js';
import { defaultHomeTab, sinceLastVisit, captureLabel, deleteConfirmText, touchedFrames, nextValidation, homeState } from '../../frameNav.js';
import { historyEntries, iterationsOf, activeFilter, latestIteration, defaultChip, type FrameFilter } from '../../history.js';
import type { FrameEntry } from '../../trackedFrames.js';
import { api, send, session } from '../api.js';
import { messageOf } from '../errors.js';
import { pageOptions } from '../historyPick.js';
import { isCaptureShortcut, captureHint } from '../shortcuts.js';
import { onTabKey } from '../tabNav.js';
import { clearDiffCache } from '../diff/DiffScreen.js';
import { Header, PlanBadge } from '../components/Header.js';
import { HomeMenu } from '../components/HomeMenu.js';
import { SummaryCard } from '../components/SummaryCard.js';
import { SinceVisitCard } from '../components/SinceVisitCard.js';
import { FramesPanel } from '../components/FramesPanel.js';
import { VersionRow, MarkerRow } from '../components/VersionRow.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { deleteVersion, setValidated } from '../versionActions.js';
import { Spinner } from '../components/common.js';
import { IconCamera, IconSparkle, IconChevron } from '../components/icons.js';

// Sélecteur de page (un historique par page) : choisir une page y emmène aussi Figma.
function PageSelect({ pages }: { pages: Array<{ id: string; name: string }> }) {
  const assets = useAppStore(s => s.assets);
  if (pages.length < 2) return <>{pages[0]?.name ?? session.pageName}</>;
  return (
    <label class="relative inline-flex items-center max-w-full hover:text-dg-accent-text focus-within:text-dg-accent-text transition-colors">
      <span class="sr-only">Page</span>
      <select class="appearance-none bg-transparent truncate w-full pr-4 cursor-pointer font-semibold focus-visible:outline-none"
        value={session.pageId} onChange={e => send({ type: 'GO_TO_PAGE', pageId: (e.target as HTMLSelectElement).value })}>
        {pageOptions(pages, assets).map(o => <option class="text-center" key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <span class="absolute right-0 pointer-events-none rotate-90"><IconChevron /></span>
    </label>
  );
}

// Puce de filtre de l'onglet « Toutes les versions ».
const HOME_TABS = ['frames', 'versions'] as const;

function FilterChip({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button aria-pressed={on} onClick={onClick}
      class={`chip flex-shrink-0 whitespace-nowrap text-[11px] px-2.5 py-0.5 border transition-colors max-w-[140px] ${on ? 'bg-dg-accent-soft border-dg-accent-line text-dg-accent-text font-semibold' : 'border-dg-border text-dg-text-2 hover:bg-dg-hover hover:text-dg-text'}`}>
      <span class="min-w-0 truncate">{label}</span>
    </button>
  );
}

// Dernière version vue AVANT cette ouverture, par historique : la carte « Depuis ta dernière
// visite » reste affichée toute la session, même si la version la plus récente est déjà marquée vue.
const seenAtOpen = new Map<string, number | null>();

export function HomeScreen({ onUpgrade }: { onUpgrade: () => void }) {
  const apiKey         = useAppStore(s => s.apiKey)!;
  const asset          = useAppStore(s => s.asset)!;
  const plan           = useAppStore(s => s.plan);
  const branch         = useAppStore(s => s.branch);
  const setScreen      = useAppStore(s => s.setScreen);
  const setDiffVersion = useAppStore(s => s.setDiffVersion);
  const setSiblings    = useAppStore(s => s.setSiblings);
  const setFrame       = useAppStore(s => s.setFrame);
  const filter         = useAppStore(s => s.filter);
  const setFilter      = useAppStore(s => s.setFilter);
  const setTimeline    = useAppStore(s => s.setTimeline);

  // null = pas encore de réponse (ni cache, ni serveur). Un rechargement garde la liste affichée.
  const [versions, setVersions] = useState<Version[] | null>(null);
  // Onglet choisi par l'utilisateur ; tant qu'il n'a rien choisi, défaut selon l'historique.
  const [tabChoice, setTab]     = useState<'frames' | 'versions' | null>(null);
  const [err,      setErr]      = useState<string | null>(null);
  const [seen,     setSeen]     = useState<number | null>(null);
  // Liste des frames : gardée dans le store, elle survit au passage par l'écran de capture (jamais « 0 / 0 »).
  const framesList     = useAppStore(s => s.framesList);
  const newFrames      = useAppStore(s => s.newFrames); // capture en attente : suivre les nouvelles frames ?
  const setNewFrames   = useAppStore(s => s.setNewFrames);
  const pages          = framesList?.pages ?? [];
  const chips: FrameEntry[] = framesList?.frames.filter(f => f.tracked) ?? []; // frames suivies, ordre du panneau Calques
  const tracked        = framesList ? chips.map(f => f.name) : null;        // null = liste pas encore reçue
  const [reload,   setReload]   = useState(0);
  const [toDelete, setToDelete] = useState<Version | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delErr,   setDelErr]   = useState<string | null>(null);
  const shownAsset = useRef<string | null>(null);

  useEffect(() => {
    // Autre historique : on repart de rien. Même historique (après une capture) : la liste reste.
    if (shownAsset.current !== asset.id) { shownAsset.current = asset.id; setVersions(null); }
    setErr(null);
    setSeen(seenAtOpen.get(asset.id) ?? null);
    // Rechargement de la timeline : le cache diff peut contenir des entrées d'un autre historique.
    clearDiffCache();
    send({ type: 'REQUEST_VERSION_CACHE', assetId: asset.id });
    api<{ versions: Version[]; branches: string[] }>(apiKey, `/api/versions/tree?asset_id=${asset.id}`)
      .then(d => {
        setVersions(d.versions ?? []);
        if (appStore.getState().asset?.id === asset.id) setTimeline(d.versions ?? []); // ◀▶ de Comparer après une capture
        const top = Math.max(0, ...(d.versions ?? []).map(v => v.version_number));
        if (top > 0 && !seenAtOpen.has(asset.id)) send({ type: 'SWAP_SEEN', assetId: asset.id, versionNumber: top });
        send({ type: 'PERSIST_VERSION_CACHE', assetId: asset.id, versions: d.versions ?? [], branches: d.branches ?? ['main'] });
      })
      .catch(e => setErr(messageOf(e)));
  }, [apiKey, asset.id, reload]);

  // Ctrl+Entrée / ⌘+Entrée : Capturer (sauf sans frame suivie, ou boîte de dialogue ouverte).
  const canCapture = tracked?.length !== 0 && !toDelete && !newFrames;
  useEffect(() => {
    if (!canCapture) return;
    const onKey = (e: KeyboardEvent) => { if (isCaptureShortcut(e)) { e.preventDefault(); send({ type: 'REQUEST_SNAPSHOT' }); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canCapture]);

  // Cache stale-while-revalidate (timeline instantanée) + nom de la page courante pour l'en-tête.
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      const msg = e.data.pluginMessage as MainToUI;
      if (!msg) return;
      if (msg.type === 'SEEN') { if (msg.assetId === asset.id) { seenAtOpen.set(asset.id, msg.versionNumber); setSeen(msg.versionNumber); } return; }
      // Le cache ne sert qu'à combler l'attente : il ne remplace jamais une liste déjà là (le frais gagne).
      if (msg.type !== 'VERSION_CACHE' || msg.assetId !== asset.id) return;
      setVersions(v => v ?? msg.versions);
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [asset.id]);

  const branchVersions = versions?.filter(v => v.branch_name === branch) ?? null;
  const visible = branchVersions ?? [];
  const state   = homeState(branchVersions, err);
  // Filtre sans puce visible (frame plus suivie, ou moins de 2 frames suivies) : ignoré.
  // Aucune puce cliquée : la dernière frame qui a changé (la sélection sur le canvas n'y touche pas).
  const lastChanged = defaultChip(chips, visible);
  const active  = activeFilter(filter, tracked === null ? null : chips.map(c => c.key)) ?? lastChanged;
  const entries = historyEntries(visible, active);
  const latest  = latestIteration(visible);
  const tab     = tabChoice ?? defaultHomeTab(visible);
  const since   = sinceLastVisit(visible, seen);

  // Depuis la liste : ◀▶ suit le filtre. Depuis une carte résumé : toutes les itérations (la carte ignore le filtre).
  const openDiff = useCallback((v: Version, scope: FrameFilter | null = active) => { setFrame(null); setSiblings(iterationsOf(visible, scope)); setDiffVersion(v); setScreen('diff'); }, [visible, active]);
  // Onglet Frames : clic sur une frame → son historique (itérations où elle est apparue ou a changé, et ses repères).
  const openFrame = useCallback((f: FrameEntry) => {
    setFrame({ key: f.key, id: f.id, name: f.name });
    setTimeline(visible);
    setSiblings(iterationsOf(visible, f));
    setScreen('frameHistory');
  }, [visible]);
  const validate = useCallback(async (v: Version) => {
    try { await setValidated(apiKey, v.id, nextValidation(v.status)); setReload(n => n + 1); }
    catch (e) { setErr(messageOf(e)); }
  }, [apiKey]);

  const confirmDelete = useCallback(async () => {
    if (!toDelete) return;
    setDeleting(true); setDelErr(null);
    try { await deleteVersion(apiKey, toDelete.id); setToDelete(null); setReload(n => n + 1); }
    catch (e) { setDelErr(messageOf(e)); }
    finally { setDeleting(false); }
  }, [apiKey, toDelete]);

  // « Voir dans Figma » : seulement quand la version ne touche qu'une frame (sinon, laquelle ?).
  const locateOf = (v: Version) => {
    const t = touchedFrames(v.frames);
    return t.length === 1 ? () => send({ type: 'SHOW_ON_CANVAS', key: t[0].key }) : undefined;
  };

  return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text">
      <Header title={<PageSelect pages={pages} />}
        right={<><PlanBadge plan={plan} /><HomeMenu onUpgrade={onUpgrade} /></>} />

      {since
        ? <SinceVisitCard since={since} apiKey={apiKey} onOpen={() => openDiff(since.to, null)} />
        : latest && <SummaryCard version={latest} onOpen={() => openDiff(latest, null)} />}

      {visible.length > 0 && (
        <div role="tablist" aria-label="Affichage" class="mx-3 mt-3 p-0.5 flex gap-0.5 rounded-full bg-dg-raised border border-dg-border flex-shrink-0">
          {HOME_TABS.map((t, i) => (
            <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="home-panel" tabIndex={tab === t ? 0 : -1}
              onKeyDown={e => onTabKey(e, i, HOME_TABS.length, j => setTab(HOME_TABS[j]))}
              class={`flex-1 py-1 rounded-full text-[11px] font-medium transition-colors ${tab === t ? 'bg-dg-bg text-dg-text shadow-sm' : 'text-dg-text-2 hover:text-dg-text'}`}
              onClick={() => setTab(t)}>{t === 'frames' ? 'Frames' : 'Toutes les versions'}</button>
          ))}
        </div>
      )}

      <div class="flex-1 overflow-y-auto" data-scroll-area {...(visible.length > 0 ? { id: 'home-panel', role: 'tabpanel', 'aria-labelledby': `tab-${tab}` } : {})}>
        {err && <p role="alert" class="text-dg-danger text-[11px] p-3">{err}</p>}
        {state === 'empty' && (
          // Premier lancement : dire en une phrase ce que fait le plugin et comment démarrer.
          <div class="mx-3 mt-3 p-3.5 rounded-dg bg-dg-accent-soft border border-dg-accent-line flex-shrink-0">
            <p class="flex items-center gap-1.5 text-[13px] font-semibold"><span class="text-dg-accent-text"><IconSparkle size={14} /></span> Ton design a maintenant une mémoire</p>
            <p class="text-[12px] text-dg-text-2 mt-1 leading-snug">
              Choisis les frames à suivre, puis capture. Chaque capture où le design change devient une itération.
            </p>
          </div>
        )}
        {state === 'loading'
          ? <Spinner />
          : tab === 'frames' || visible.length === 0
            ? <FramesPanel versions={visible} onOpen={openFrame} />
            : (
              <>
                {chips.length > 1 && (
                  <div class="flex gap-1 pl-3 pt-3 pb-1 overflow-x-auto scroll-fade" role="group" aria-label="Filtrer par frame">
                    {/* Pas de puce « Toutes » : elle brouillait. */}
                    {chips.map(f => <FilterChip key={f.key} on={active?.key === f.key} label={f.name}
                      onClick={() => setFilter({ key: f.key, id: f.id, name: f.name })} />)}
                  </div>
                )}
                {active && entries.length === 0 ? (
                  // Filtre sans résultat : la frame n'a encore aucune itération (suivie depuis peu, jamais modifiée).
                  <div class="px-3 py-6 text-center">
                    <p class="text-[12px] text-dg-text-2">Aucune itération pour « {active.name} » pour l'instant.</p>
                    {lastChanged && lastChanged.key !== active.key && (
                      <button class="btn-secondary mt-3 py-1 px-3" onClick={() => setFilter({ key: lastChanged.key, id: lastChanged.id, name: lastChanged.name })}>Voir « {lastChanged.name} »</button>
                    )}
                  </div>
                ) : (
                <div class="relative px-3 py-2">
                  <div class="absolute left-[15.5px] top-0 bottom-0 w-px bg-dg-border" />
                  {entries.map(e => e.kind === 'marker'
                    ? <MarkerRow key={`${e.version.id}-${e.text}`} text={e.text} at={e.version.created_at} />
                    : <VersionRow key={e.version.id} v={e.version} frames={e.frames} onClick={() => openDiff(e.version)}
                        actions={{ onDiff: () => openDiff(e.version), onLocate: locateOf(e.version), onValidate: () => void validate(e.version),
                          onDelete: () => { setDelErr(null); setToDelete(e.version); } }} />)}
                </div>
                )}
              </>
            )}
      </div>

      <div class="p-3 border-t border-dg-border flex flex-col gap-2 flex-shrink-0">
        {tracked?.length === 0 && (
          <p class="text-[12px] text-dg-text-2 text-center">Clique sur « Suivre » à côté d’une frame pour pouvoir capturer.</p>
        )}
        {newFrames ? (
          // Frames créées depuis la dernière capture : on demande avant de capturer, une seule fois.
          <div role="alertdialog" aria-labelledby="new-frames-q" class="flex flex-col gap-2"
            onKeyDown={e => { if (e.key === 'Escape') setNewFrames(null); }}>
            <p id="new-frames-q" class="text-[12px] leading-snug">
              {newFrames.length === 1 ? '1 nouvelle frame' : `${newFrames.length} nouvelles frames`} depuis la dernière capture
              <span class="block text-dg-text-2 truncate">{newFrames.map(f => f.name).join(' · ')}</span>
            </p>
            <div class="flex gap-2">
              <button class="btn-secondary flex-1" onClick={() => { setNewFrames(null); send({ type: 'REQUEST_SNAPSHOT', newFrames: 'skip' }); }}>Capturer sans</button>
              <button class="btn-primary flex-1" autoFocus onClick={() => { setNewFrames(null); send({ type: 'REQUEST_SNAPSHOT', newFrames: 'track' }); }}>
                {newFrames.length === 1 ? 'Suivre et capturer' : 'Les suivre et capturer'}
              </button>
            </div>
          </div>
        ) : (
          <button class="btn-primary w-full flex items-center justify-center gap-2" onClick={() => send({ type: 'REQUEST_SNAPSHOT' })} disabled={tracked?.length === 0}
            title={`Capturer (${captureHint(navigator.platform)})`} aria-keyshortcuts="Control+Enter Meta+Enter">
            <IconCamera /> <span class="truncate">{captureLabel(tracked ?? [])}</span>
          </button>
        )}
      </div>

      {toDelete && <ConfirmDialog text={deleteConfirmText(visible, toDelete)} confirm="Supprimer" busy={deleting} error={delErr}
        onConfirm={confirmDelete} onCancel={() => setToDelete(null)} />}
    </div>
  );
}
