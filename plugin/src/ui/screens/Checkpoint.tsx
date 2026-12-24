import { plural } from '../../utils.js';
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import { useAppStore } from '../../useAppStore.js';
import { pollPatchNote } from '../../patchNote.js';
import { awaitCheckpointSummary } from '../../realtime.js';
import { api, send, session } from '../api.js';
import { messageOf } from '../errors.js';
import { appStore, type Version } from '../../store.js';
import { touchedFrames, captureOutcome, type FrameSummary } from '../../frameNav.js';
import { afterCapture, iterationsOf } from '../../history.js';
import { deleteVersion } from '../versionActions.js';
import { claimForPage } from '../historyPick.js';
import { Spinner } from '../components/common.js';
import { IconCheck, IconSparkle } from '../components/icons.js';

export function CheckpointScreen() {
  const apiKey       = useAppStore(s => s.apiKey)!;
  const author       = useAppStore(s => s.author)!;
  const asset        = useAppStore(s => s.asset)!;
  const branch       = useAppStore(s => s.branch);
  const snapshot     = useAppStore(s => s.snapshot)!;
  const renderSvgB64 = useAppStore(s => s.renderSvgB64);
  const renderKind   = useAppStore(s => s.renderKind);
  const restoredFrom = useAppStore(s => s.restoredFrom);
  const note         = useAppStore(s => s.restoreNote);
  const setScreen    = useAppStore(s => s.setScreen);

  const [saved,      setSaved]      = useState<{ summary: string | null; changes: number; versionId: string; version: Version } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [unchanged,  setUnchanged]  = useState<number | null>(null); // rien n'a changé depuis l'itération N
  const [err,        setErr]        = useState<string | null>(null);

  const [patchNote,    setPatchNote]    = useState<string | null>(null);
  const [patchState,   setPatchState]   = useState<'idle' | 'pending' | 'timeout'>('idle');
  const [regenerating, setRegenerating] = useState(false);

  const save = useCallback(async () => {
    setErr(null);
    try {
      // Le rendu (image) ne voyage PLUS dans ce POST : il est poussé juste après, hors du
      // chemin critique, pour que « Itération capturée » s'affiche sans attendre son upload.
      const res = await api<{ unchanged?: boolean; since?: number; version?: Version; ai_summary: string | null; analysis: { totalChanges?: number; frames?: FrameSummary[] } | null; render_frames?: Array<{ key: string; id: string }> }>(
        apiKey, '/api/checkpoints', {
          method: 'POST',
          body: JSON.stringify({
            asset_id:        asset.id,
            branch_name:     branch,
            figma_node_id:   snapshot.figmaNodeId,
            snapshot_json:   snapshot,
            skip_unchanged:  true, // rien n'a changé → pas d'itération
            restored_from:   restoredFrom, // capture qui suit une restauration → « Restauration de #N »
            author: { figma_id: author.figma_id, name: author.name, avatar_url: author.avatar_url },
          }),
        }
      );
      const out = captureOutcome(res);
      if (out.kind === 'unchanged') { send({ type: 'DISCARD_HISTORY_COPIES' }); setUnchanged(out.since); return; }
      const data = { ...res, version: out.version };
      // Finalise le clone d'historique (capturé en pending au snapshot) → restore lossless.
      send({ type: 'STORE_HISTORY_CLONE', nodeId: snapshot.figmaNodeId, versionId: data.version.id, versionNumber: data.version.version_number });
      // Page-centric : rendus des frames nouvelles/modifiées (le serveur dit lesquelles).
      if (data.render_frames?.length) send({ type: 'RENDER_FRAMES', versionId: data.version.id, frames: data.render_frames });
      // L'historique suit désormais cette page (et compte une version de plus dans le sélecteur).
      const assets = claimForPage(appStore.getState().assets, asset.id, session.pageId, snapshot.figmaNodeName);
      appStore.getState().setAssets(assets);
      appStore.getState().setAsset(assets.find(a => a.id === asset.id) ?? asset);
      const version: Version = { ...data.version, frames: data.analysis?.frames ?? null };
      const st = appStore.getState();
      st.setTimeline(afterCapture(st.timeline, version));
      setSaved({ summary: data.ai_summary, changes: data.analysis?.totalChanges ?? 0, versionId: version.id, version });
      // Upload différé du rendu (best-effort, non bloquant) : si ça échoue, le viewer
      // retombe sur la reconstruction — aucune conséquence sur la validité de la version.
      if (renderSvgB64) {
        void api(apiKey, `/api/checkpoints/${data.version.id}/render`, {
          method: 'POST',
          body: JSON.stringify({ render_svg_b64: renderSvgB64, render_kind: renderKind ?? 'svg' }),
        }).catch(() => { /* best-effort */ });
      }
    } catch (e) { setErr(messageOf(e)); }
  }, [apiKey, asset.id, branch, snapshot, author, renderSvgB64, renderKind, restoredFrom]);

  // Capture en un clic : le bouton de l'accueil enregistre directement (plus d'écran intermédiaire).
  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; void save(); } }, [save]);

  // « Annuler » juste après la capture : la version est supprimée, comme si elle n'avait pas existé.
  const cancel = useCallback(async () => {
    if (!saved) return;
    setCancelling(true); setErr(null);
    try {
      await deleteVersion(apiKey, saved.versionId);
      const st = appStore.getState();
      st.setTimeline(st.timeline.filter(v => v.id !== saved.versionId));
      setScreen('home');
    }
    catch (e) { setErr(messageOf(e)); setCancelling(false); }
  }, [apiKey, saved]);

  const openDiff = useCallback(() => {
    if (!saved) return;
    const s = appStore.getState();
    s.setFrame(null); s.setTab(null); s.setSiblings(iterationsOf(afterCapture(s.timeline, saved.version), null)); s.setDiffVersion(saved.version); setScreen('diff');
  }, [saved]);

  // Récupération du AI Patch Note (généré en arrière-plan côté serveur).
  // Primaire : PUSH via Realtime (le backend broadcaste dès le résumé prêt).
  // Filet : polling (couvre la panne WS ET la course « broadcast émis avant l'abonnement »).
  useEffect(() => {
    if (!saved) return;
    if (saved.summary) { setPatchNote(saved.summary); setPatchState('idle'); return; }
    if (saved.changes <= 0) { setPatchState('idle'); return; } // 0 changement : pas de génération
    setPatchState('pending');
    let cancelled = false;
    (async () => {
      let summary = await awaitCheckpointSummary(saved.versionId, 10000);
      if (!summary && !cancelled) {
        summary = await pollPatchNote(
          () => api<{ version: { ai_summary: string | null } }>(apiKey, `/api/checkpoints/${saved.versionId}`)
                  .then((d) => ({ ai_summary: d.version.ai_summary })),
          { intervalMs: 2000, maxTries: 4 },
        );
      }
      if (cancelled) return;
      if (summary) { setPatchNote(summary); setPatchState('idle'); }
      else setPatchState('timeout');
    })();
    return () => { cancelled = true; };
  }, [saved, apiKey]);

  const regenerate = useCallback(async () => {
    if (!saved) return;
    setRegenerating(true);
    try {
      const d = await api<{ version: { ai_summary: string | null } }>(
        apiKey, `/api/checkpoints/${saved.versionId}/regenerate`, { method: 'POST' });
      if (d.version.ai_summary) { setPatchNote(d.version.ai_summary); setPatchState('idle'); }
      else setPatchState('timeout');
    } catch { setPatchState('timeout'); }
    finally { setRegenerating(false); }
  }, [apiKey, saved]);

  // Restauration sans copie exacte : on le dit ici, seul écran que le designer voit ensuite.
  const warning = restoredFrom !== undefined && note
    ? <p role="status" class="p-2 text-[12px] leading-snug text-dg-warning bg-dg-warning/10 border border-dg-warning/30 rounded-dg">{note}</p> : null;

  if (unchanged !== null) return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text p-4">
      <div class="flex-1 flex flex-col items-center justify-center gap-1.5 text-center">
        <p class="text-[14px] font-semibold">Rien n'a changé</p>
        <p class="text-[12px] text-dg-text-2">depuis l'itération #{unchanged}. Aucune itération créée.</p>
        {warning}
      </div>
      <button class="btn-secondary w-full" onClick={() => setScreen('home')}>Retour à l'historique</button>
    </div>
  );

  if (saved) {
    const touched = touchedFrames(saved.version.frames);
    return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text p-4">
      <div class="flex-1 flex flex-col justify-center gap-3">
        <p class="flex items-center gap-1.5 text-dg-success text-[13px] font-semibold"><IconCheck /> Itération #{saved.version.version_number} capturée</p>
        {touched.length > 0 && <p class="text-[12px] text-dg-text-2 truncate">{touched.map(f => f.name).join(', ')}</p>}
        {warning}
        <div class="p-3.5 bg-dg-accent-soft rounded-dg border border-dg-accent-line flex flex-col gap-1.5">
          <p class="flex items-center gap-1.5 text-[11px] font-semibold text-dg-accent-text"><IconSparkle /> Résumé</p>
          {patchNote ? (
            <p class="text-[13px] leading-snug">{patchNote}</p>
          ) : saved.changes <= 0 ? (
            <p class="text-[12px] leading-snug">Pas de changement de design.</p>
          ) : patchState === 'pending' ? (
            <p class="text-[12px] text-dg-text-2 flex items-center gap-2"><Spinner inline /> Résumé en cours…</p>
          ) : (
            <div class="flex flex-col gap-2">
              <p class="text-[12px] text-dg-text-2">Résumé indisponible.</p>
              <button class="btn-secondary" onClick={regenerate} disabled={regenerating}>
                {regenerating ? 'Régénération…' : 'Régénérer'}
              </button>
            </div>
          )}
          {saved.changes > 0 && <p class="text-[11px] text-dg-text-2">{plural(saved.changes, 'modification')}</p>}
        </div>
        {err && <p role="alert" class="text-dg-danger text-[11px]">{err}</p>}
      </div>
      <div class="flex flex-col gap-2">
        <div class="flex gap-2">
          <button class="btn-secondary flex-1" onClick={cancel} disabled={cancelling}>{cancelling ? 'Annulation…' : 'Annuler la capture'}</button>
          <button class="btn-secondary flex-1" onClick={() => setScreen('home')} disabled={cancelling}>Terminé</button>
        </div>
        <button class="btn-primary w-full" onClick={openDiff} disabled={cancelling}>Comparer</button>
      </div>
    </div>
    );
  }

  // Feedback franc pendant la capture : un écran plein plutôt qu'un simple libellé de bouton,
  // pour que le clic ait un effet visible immédiat (la latence perçue chutait sans ça).
  if (!err) return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text items-center justify-center gap-3">
      <Spinner />
      <p class="text-[13px] font-medium">Capture en cours…</p>
      <p class="text-[12px] text-dg-text-2">{snapshot.figmaNodeName}</p>
    </div>
  );

  // Échec de la capture : on le dit, on propose de réessayer.
  return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text items-center justify-center gap-3 p-4 text-center">
      <p role="alert" class="text-dg-danger text-[12px]">Capture impossible : {err}</p>
      <div class="flex gap-2">
        <button class="btn-secondary" onClick={() => setScreen('home')}>Retour</button>
        <button class="btn-primary" onClick={save}>Réessayer</button>
      </div>
    </div>
  );
}
