import { Fragment } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import type { Version } from '../../store.js';
import { frameStats } from '../../frameNav.js';
import { estimateMs, WARN_MS, groupBySection, trackedFirst, type FrameEntry } from '../../trackedFrames.js';
import { timeAgo, plural } from '../../utils.js';
import { send } from '../api.js';
import { IconChevron, IconCheck } from './icons.js';
import { RowMenu } from './RowMenu.js';
import { untrackedNote } from '../../trackedFrames.js';
import { Spinner } from './common.js';
import { useAppStore } from '../../useAppStore.js';

function FrameIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class="flex-shrink-0 text-dg-text-3">
      <path d="M3.5 1v10M8.5 1v10M1 3.5h10M1 8.5h10" stroke="currentColor" fill="none" />
    </svg>
  );
}

// Section Figma : un conteneur, jamais suivi lui-même ; ses frames le sont, listées dessous.
function SectionIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class="flex-shrink-0 text-dg-text-3">
      <path d="M1.5 3.5V10.5H10.5V3.5M1.5 3.5V1.5H5.5L6.5 3.5H10.5" stroke="currentColor" fill="none" stroke-linejoin="round" />
    </svg>
  );
}

// Liste TOUTES les frames de la page : l'utilisateur doit voir ce qu'il ne suit pas, sinon
// l'omission redevient silencieuse. L'estimation du coût est affichée en continu — c'est le
// garde-fou qui l'empêche de reconstruire sans s'en rendre compte le mur mesuré au spike
// (93,8 s pour les 331 frames d'une page réelle). Une frame avec historique s'ouvre au clic.
export function FramesPanel({ versions, onOpen }: { versions: Version[]; onOpen: (f: FrameEntry) => void }) {
  // Liste gardée dans le store (cf. ui.tsx) : affichée tout de suite au retour sur l'accueil.
  const list = useAppStore(s => s.framesList);
  const frames = list?.frames ?? [];
  const pageName = list?.pageName ?? '';
  const capturable = list?.capturable ?? true;
  const [q, setQ] = useState('');
  const selected = useAppStore(s => s.selection); // frames sélectionnées dans Figma (clés)
  const rows = useRef(new Map<string, HTMLDivElement>());
  // En haut : les frames suivies à l'ouverture de l'onglet, et les nouvelles dès qu'elles apparaissent.
  // Jamais retirées pendant la visite : suivre (ou ne plus suivre) ne fait pas sauter la ligne.
  const pinned = useRef<Set<string> | null>(null);
  if (list) {
    pinned.current ??= new Set(list.frames.filter(f => f.tracked).map(f => f.key));
    for (const f of list.frames) if (f.fresh) pinned.current.add(f.key);
  }

  useEffect(() => { send({ type: 'REQUEST_FRAMES' }); }, []); // liste à jour (calques comptés) à l'ouverture
  // Frame sélectionnée dans Figma : amenée à l'écran tout de suite, même loin dans la liste.
  useEffect(() => {
    if (selected.length === 1) rows.current.get(selected[0])?.scrollIntoView({ block: 'center' });
  }, [selected, list]);

  const tracked = frames.filter(f => f.tracked);
  const ms = estimateMs(frames);
  const nodes = tracked.reduce((s, f) => s + f.nodes, 0);
  const ordered = trackedFirst(frames, pinned.current ?? new Set());
  const shown = q ? ordered.filter(f => f.name.toLowerCase().includes(q.toLowerCase())) : ordered;
  const toTrack = shown.filter(f => !f.tracked); // « Tout suivre » agit sur les frames affichées (filtre compris)
  const track = (ids: string[]) => send({ type: 'SET_TRACKED', nodeIds: ids, tracked: true });

  if (!capturable) {
    return (
      <p class="text-[11px] text-dg-warning p-3">
        La page « {pageName} » est une page technique Design Guardian : elle n'est pas suivie.
      </p>
    );
  }

  if (!list) return <Spinner />; // jamais « 0 / 0 » avant la liste

  if (frames.length === 0) {
    return (
      <p class="text-[12px] text-dg-text-2 p-3 leading-snug">
        La page « {pageName} » n'a pas encore de frame. Crée-en une (touche F) pour la suivre.
      </p>
    );
  }

  return (
    <div class="flex flex-col py-1">
      <div class="flex items-baseline justify-between px-3 py-1.5">
        <span class="text-[11px] font-medium text-dg-text-2">
          {tracked.length} / {frames.length} frames suivies
          {toTrack.length > 1 && (
            // Suivre en masse, oui ; arrêter en masse, non : ne plus suivre se décide frame par frame.
            <button type="button" class="ml-2 text-dg-accent-text hover:underline" onClick={() => track(toTrack.map(f => f.id))}>
              Tout suivre
            </button>
          )}
        </span>
        <span class={`text-[11px] ${ms >= WARN_MS ? 'text-dg-warning' : 'text-dg-text-2'}`}>
          {tracked.length === 0 ? 'choisis les frames à suivre' : `~${nodes} calques · ~${(ms / 1000).toFixed(1)} s`}
        </span>
      </div>

      {ms >= WARN_MS && (
        <p role="alert" class="text-[11px] text-dg-warning px-3 pb-1.5">
          Périmètre large : la capture gèlera Figma pendant l'extraction. Retire des frames pour l'accélérer.
        </p>
      )}

      {frames.length > 8 && (
        <div class="px-3 pb-1.5">
          <input type="search" value={q} placeholder="Filtrer les frames…" class="input py-1"
            onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        </div>
      )}

      {groupBySection(shown).map(g => {
        const toTrackHere = g.frames.filter(f => !f.tracked);
        return (
          <Fragment key={g.section?.id ?? `hors-${g.frames[0].id}`}>
            {g.section && (
              <div class="flex items-center gap-2 h-7 mt-1 pl-3 pr-3 text-[11px] font-medium text-dg-text-2">
                <SectionIcon />
                <span class="flex-1 truncate" title="Section : ses frames se suivent une à une">{g.section.name}</span>
                {toTrackHere.length > 0 && (
                  <button type="button" class="text-dg-accent-text hover:underline whitespace-nowrap" onClick={() => track(toTrackHere.map(f => f.id))}>
                    {toTrackHere.length === 1 ? 'Suivre la frame' : `Suivre les ${plural(toTrackHere.length, 'frame')}`}
                  </button>
                )}
              </div>
            )}
            {g.frames.map(f => row(f, !!g.section))}
          </Fragment>
        );
      })}
      {shown.length === 0 && <p class="text-[12px] text-dg-text-2 px-3 py-1">Aucune frame ne correspond.</p>}
    </div>
  );

  function row(f: FrameEntry, inSection: boolean) {
        const stats = frameStats(versions, f.key);
        const hasHistory = stats.versions > 0;
        const isSel = selected.includes(f.key);
        return (
          <div key={f.id} ref={el => { if (el) rows.current.set(f.key, el); else rows.current.delete(f.key); }}
            aria-current={isSel ? 'true' : undefined}
            class={`flex items-center gap-2 h-8 ${inSection ? 'pl-5' : 'pl-2.5'} pr-3 border-l-2 text-[12px] ${isSel ? 'border-dg-accent bg-dg-accent-soft font-semibold' : 'border-transparent hover:bg-dg-hover'}`}>
            {/* Suivie : une coche (état, pas un interrupteur). Arrêter passe par le menu ⋯, jamais par un clic distrait. */}
            <span class="w-3.5 flex-shrink-0 text-dg-accent-text" aria-hidden="true">{f.tracked && <IconCheck />}</span>
            <FrameIcon />
            {hasHistory ? (
              // Le nom ouvre l'historique (chevron = indice).
              <button type="button" class="flex-1 min-w-0 flex items-center gap-2 text-left"
                aria-label={`Historique de ${f.name}${f.tracked ? ', suivie' : ', non suivie'}`} onClick={() => onOpen(f)}>
                <span class={`flex-1 truncate ${f.tracked ? '' : 'text-dg-text-2'}`}>{f.name}</span>
                <span class="text-[11px] text-dg-text-2 whitespace-nowrap">
                  {f.untracked ? untrackedNote(f.untracked) : `${stats.versions} itér.${stats.lastAt ? ` · ${timeAgo(stats.lastAt)}` : ''}`}
                </span>
                <span class="text-dg-text-3"><IconChevron /></span>
              </button>
            ) : (
              <span class={`flex-1 min-w-0 flex items-center gap-2 ${f.tracked ? '' : 'text-dg-text-2'}`}>
                <span class="flex-1 truncate">{f.name}</span>
                {f.untracked && <span class="text-[11px] whitespace-nowrap">{untrackedNote(f.untracked)}</span>}
                {f.fresh && <span class="chip flex-shrink-0 bg-dg-accent-soft text-dg-accent-text">Nouvelle</span>}
              </span>
            )}
            {f.tracked
              ? <RowMenu label={f.name} items={[{ label: 'Ne plus suivre', run: () => send({ type: 'SET_TRACKED', nodeIds: [f.id], tracked: false }) }]} />
              : <button type="button" class="chip flex-shrink-0 text-[11px] px-2 border border-dg-accent-line text-dg-accent-text hover:bg-dg-accent-soft"
                  aria-label={`Suivre ${f.name}`} onClick={() => track([f.id])}>Suivre</button>}
          </div>
        );
  }
}
