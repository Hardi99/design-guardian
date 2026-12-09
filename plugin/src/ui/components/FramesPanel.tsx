import { useState, useEffect, useRef } from 'preact/hooks';
import type { Version } from '../../store.js';
import { frameStats } from '../../frameNav.js';
import { estimateMs, WARN_MS, type FrameEntry } from '../../trackedFrames.js';
import { timeAgo } from '../../utils.js';
import { send } from '../api.js';
import { IconChevron, IconLocate } from './icons.js';

function FrameIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" class="flex-shrink-0 text-dg-text-3">
      <path d="M3.5 1v10M8.5 1v10M1 3.5h10M1 8.5h10" stroke="currentColor" fill="none" />
    </svg>
  );
}

// Liste TOUTES les frames de la page : l'utilisateur doit voir ce qu'il ne suit pas, sinon
// l'omission redevient silencieuse. L'estimation du coût est affichée en continu — c'est le
// garde-fou qui l'empêche de reconstruire sans s'en rendre compte le mur mesuré au spike
// (93,8 s pour les 331 frames d'une page réelle). Une frame avec historique s'ouvre au clic.
export function FramesPanel({ versions, onOpen }: { versions: Version[]; onOpen: (f: FrameEntry) => void }) {
  const [frames, setFrames] = useState<FrameEntry[]>([]);
  const [pageName, setPageName] = useState('');
  const [capturable, setCapturable] = useState(true);
  const [q, setQ] = useState('');
  const [listed, setListed] = useState(false);
  const [selected, setSelected] = useState<string[]>([]); // frames sélectionnées dans Figma (clés)
  const rows = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    const h = (e: MessageEvent) => {
      const m = (e.data?.pluginMessage ?? e.data) as {
        type?: string; frames?: FrameEntry[]; pageName?: string; capturable?: boolean; keys?: string[];
      };
      if (m?.type === 'SELECTION' && m.keys) { setSelected(m.keys); return; }
      if (m?.type !== 'FRAMES_LIST' || !m.frames) return;
      setFrames(m.frames);
      setListed(true);
      setPageName(m.pageName ?? '');
      setCapturable(m.capturable ?? true);
    };
    window.addEventListener('message', h);
    send({ type: 'REQUEST_FRAMES' });
    return () => window.removeEventListener('message', h);
  }, []);

  // Une frame sélectionnée dans Figma défile dans la vue.
  useEffect(() => { if (selected.length === 1) rows.current.get(selected[0])?.scrollIntoView({ block: 'nearest' }); }, [selected]);

  const tracked = frames.filter(f => f.tracked);
  const ms = estimateMs(frames);
  const nodes = tracked.reduce((s, f) => s + f.nodes, 0);
  const shown = q ? frames.filter(f => f.name.toLowerCase().includes(q.toLowerCase())) : frames;
  const allOn = shown.length > 0 && shown.every(f => f.tracked); // agit sur les frames affichées (filtre compris)

  if (!capturable) {
    return (
      <p class="text-[11px] text-dg-warning p-3">
        La page « {pageName} » est une page technique Design Guardian : elle n'est pas suivie.
      </p>
    );
  }

  if (listed && frames.length === 0) {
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
          {shown.length > 1 && (
            <button type="button" class="ml-2 text-dg-accent-text hover:underline"
              onClick={() => send({ type: 'SET_TRACKED', nodeIds: shown.map(f => f.id), tracked: !allOn })}>
              {allOn ? 'Tout retirer' : 'Tout suivre'}
            </button>
          )}
        </span>
        <span class={`text-[11px] ${ms >= WARN_MS ? 'text-dg-warning' : 'text-dg-text-2'}`}>
          {tracked.length === 0 ? 'coche les frames à suivre' : `~${nodes} calques · ~${(ms / 1000).toFixed(1)} s`}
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

      {shown.map(f => {
        const stats = frameStats(versions, f.key);
        const hasHistory = stats.versions > 0;
        const isSel = selected.includes(f.key);
        return (
          <div key={f.id} ref={el => { if (el) rows.current.set(f.key, el); else rows.current.delete(f.key); }}
            aria-current={isSel ? 'true' : undefined}
            class={`group flex items-center gap-2 h-8 px-3 text-[12px] hover:bg-dg-hover ${isSel ? 'bg-dg-accent-soft font-medium' : ''}`}>
            <input type="checkbox" id={`track-${f.id}`} class="accent-dg-accent cursor-pointer" checked={f.tracked}
              aria-label={`Suivre ${f.name}`}
              onChange={() => send({ type: 'SET_TRACKED', nodeIds: [f.id], tracked: !f.tracked })} />
            <FrameIcon />
            {hasHistory ? (
              // Deux cibles distinctes : la case coche, le nom ouvre l'historique (chevron = indice).
              <button type="button" class="flex-1 min-w-0 flex items-center gap-2 text-left"
                aria-label={`Historique de ${f.name}`} onClick={() => onOpen(f)}>
                <span class="flex-1 truncate">{f.name}</span>
                <span class="text-[11px] text-dg-text-2 whitespace-nowrap">
                  {stats.versions} v.{stats.lastAt ? ` · ${timeAgo(stats.lastAt)}` : ''}
                </span>
                <span class="text-dg-text-3"><IconChevron /></span>
              </button>
            ) : (
              <label for={`track-${f.id}`} class={`flex-1 truncate cursor-pointer ${f.tracked ? '' : 'text-dg-text-2'}`}>{f.name}</label>
            )}
            {isSel && <span class="sr-only">sélectionnée</span>}
            <button type="button" title="Voir dans Figma" aria-label={`Voir ${f.name} dans Figma`}
              class={`icon-btn flex-shrink-0 ${isSel ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}`}
              onClick={() => send({ type: 'SHOW_ON_CANVAS', key: f.key })}><IconLocate /></button>
          </div>
        );
      })}
      {shown.length === 0 && <p class="text-[12px] text-dg-text-2 px-3 py-1">Aucune frame ne correspond.</p>}
    </div>
  );
}
