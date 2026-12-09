import { useState, useEffect, useRef } from 'preact/hooks';
import type { Version } from '../../store.js';
import { timeAgo } from '../../utils.js';
import type { FrameSummary } from '../../frameNav.js';
import { IconCheck, IconMore } from './icons.js';

export interface VersionActions { onDiff: () => void; onLocate?: () => void; onValidate: () => void; onDelete: () => void }

// Menu « ⋯ » d'une itération : Comparer, Voir dans Figma, Marquer validée, Supprimer.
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
      <button aria-label={`Actions de l'itération ${v.version_number}`} aria-expanded={open} class={`icon-btn ${open ? 'bg-dg-hover text-dg-text' : ''}`} onClick={() => setOpen(o => !o)}><IconMore /></button>
      {open && (
        <div role="menu" class="absolute right-0 top-full mt-1 z-50 w-48 p-1 bg-dg-bg border border-dg-border rounded-dg shadow-xl flex flex-col">
          {item('Comparer', actions.onDiff)}
          {actions.onLocate && item('Voir dans Figma', actions.onLocate)}
          {item(v.status === 'approved' ? 'Retirer la validation' : 'Marquer validée', actions.onValidate)}
          {item("Supprimer l'itération", actions.onDelete, true)}
        </div>
      )}
    </div>
  );
}

// Une itération : le résumé d'abord, puis #N · auteur · date · frames touchées, et « Validée ».
export function VersionRow({ v, frames, onClick, actions }: { v: Version; frames?: FrameSummary[]; onClick?: () => void; actions?: VersionActions }) {
  const ok = v.status === 'approved';
  const where = frames?.length ? frames.map(f => f.name).join(', ') : null;
  const inner = (
    <>
      <span class={`relative z-10 mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ring-2 ring-dg-bg ${ok ? 'bg-dg-success' : 'bg-dg-text-3'}`} />
      <div class="flex-1 min-w-0">
        <p class="text-[12px] leading-snug line-clamp-2">{v.ai_summary ?? `Itération #${v.version_number}`}</p>
        <p class="text-[11px] text-dg-text-2 mt-0.5 flex items-center gap-1 min-w-0">
          <span class="font-mono flex-shrink-0">#{v.version_number}</span>
          {v.author_name && <span class="flex-shrink-0">· {v.author_name}</span>}
          <span class="flex-shrink-0">· {timeAgo(v.created_at)}</span>
          {where && <span class="truncate">· {where}</span>}
          {ok && <span class="chip ml-auto flex-shrink-0 bg-dg-success/15 text-dg-success"><IconCheck /> Validée</span>}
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
        aria-label={`Itération ${v.version_number}${v.author_name ? ` par ${v.author_name}` : ''}${ok ? ', validée' : ''}${v.ai_summary ? ` — ${v.ai_summary.slice(0, 80)}` : ''}`}
      >
        {inner}
      </button>
      {actions && <div class="pt-1.5"><RowMenu v={v} actions={actions} /></div>}
    </div>
  );
}

// Repère : une frame entre dans le suivi ou en sort. Ni itération ni cliquable.
export function MarkerRow({ text, at }: { text: string; at: string }) {
  return (
    <div class="flex items-center gap-2.5 py-1 text-[11px] text-dg-text-3">
      <span class="relative z-10 w-2 h-2 rounded-full flex-shrink-0 border border-dashed border-dg-text-3 bg-dg-bg" />
      <span class="truncate">{text} · {timeAgo(at)}</span>
    </div>
  );
}
