import { useState, useEffect, useRef } from 'preact/hooks';
import type { Version } from '../../store.js';
import { timeAgo } from '../../utils.js';
import { IconStar, IconMore } from './icons.js';

export interface VersionActions { onDiff: () => void; onLocate?: () => void; onDelete: () => void }

// Menu « ⋯ » d'une version : Voir le diff, Voir dans Figma, Supprimer.
function RowMenu({ v, actions }: { v: Version; actions: VersionActions }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [open]);
  const item = (label: string, run: () => void, danger = false) => (
    <button role="menuitem" class={`text-left px-2.5 py-1.5 rounded-dg text-[12px] transition-colors focus-visible:outline-none ${danger ? 'text-dg-danger hover:bg-dg-danger/15 focus-visible:bg-dg-danger/15' : 'hover:bg-dg-hover focus-visible:bg-dg-hover'}`}
      onClick={() => { setOpen(false); run(); }}>{label}</button>
  );
  return (
    <div class="relative flex-shrink-0" ref={root}>
      <button aria-label={`Actions de la version ${v.version_number}`} aria-expanded={open} class={`icon-btn ${open ? 'bg-dg-hover text-dg-text' : ''}`} onClick={() => setOpen(o => !o)}><IconMore /></button>
      {open && (
        <div role="menu" class="absolute right-0 top-full mt-1 z-50 w-44 p-1 bg-dg-bg border border-dg-border rounded-dg shadow-xl flex flex-col">
          {item('Voir le diff', actions.onDiff)}
          {actions.onLocate && item('Voir dans Figma', actions.onLocate)}
          {item('Supprimer la version', actions.onDelete, true)}
        </div>
      )}
    </div>
  );
}

// Une version de la timeline : le résumé IA d'abord, puis numéro, auteur, date, statut.
export function VersionRow({ v, onClick, actions }: { v: Version; onClick?: () => void; actions?: VersionActions }) {
  const dot = { approved: 'bg-dg-success', review: 'bg-dg-warning', draft: 'bg-dg-text-3' }[v.status];
  const inner = (
    <>
      <span class={`relative z-10 mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ring-2 ring-dg-bg ${dot}`} />
      <div class="flex-1 min-w-0">
        <p class="text-[12px] leading-snug line-clamp-2">{v.ai_summary ?? `Version ${v.version_number}`}</p>
        <p class="text-[11px] text-dg-text-2 mt-0.5 flex items-center gap-1">
          <span class="font-mono">v{v.version_number}</span>
          {v.author_name && <span>· {v.author_name}</span>}
          <span>· {timeAgo(v.created_at)}</span>
          {v.status === 'approved' && <span title="Gold : version validée et approuvée — référence de qualité pour l'équipe" class="chip ml-auto bg-dg-success/15 text-dg-success cursor-help"><IconStar /> Gold</span>}
          {v.status === 'review' && <span class="chip ml-auto bg-dg-warning/15 text-dg-warning">Review</span>}
        </p>
      </div>
    </>
  );
  if (!onClick) return <div class="flex items-start gap-2.5 py-2">{inner}</div>;
  return (
    <div class="flex items-start gap-1 -mx-1.5">
      <button
        class="flex-1 min-w-0 text-left flex items-start gap-2.5 py-2 px-1.5 rounded-dg hover:bg-dg-hover transition-colors"
        onClick={onClick}
        aria-label={`Version ${v.version_number}${v.author_name ? ` par ${v.author_name}` : ''}${v.ai_summary ? ` — ${v.ai_summary.slice(0, 80)}` : ''}`}
      >
        {inner}
      </button>
      {actions && <div class="pt-1.5"><RowMenu v={v} actions={actions} /></div>}
    </div>
  );
}
