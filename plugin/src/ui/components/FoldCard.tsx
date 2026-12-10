import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { IconSparkle, IconChevron } from './icons.js';

// Repliée par défaut : une ligne (titre + début du résumé), pour que l'historique reste en haut.
// Le choix tient pour la session (revenir sur l'accueil ne la rouvre pas).
let openInSession = false;

export function FoldCard({ title, meta, line, children }: {
  title: string; meta: string; line: string; children: ComponentChildren;
}) {
  const [open, setOpen] = useState(openInSession);
  const toggle = () => { openInSession = !open; setOpen(!open); };
  return (
    // Survol sur la carte entière (dépliée comprise), pas sur la seule ligne d'en-tête.
    <div class="mx-3 mt-3 rounded-dg bg-dg-accent-soft border border-dg-accent-line flex-shrink-0 transition-colors hover:bg-dg-accent-line/30">
      <button onClick={toggle} aria-expanded={open}
        class="w-full flex items-center gap-1.5 px-3.5 py-2.5 text-left text-[11px] rounded-dg">
        <span class="text-dg-accent-text flex-shrink-0"><IconSparkle /></span>
        <span class="font-semibold text-dg-accent-text flex-shrink-0">{title}</span>
        {!open && <span class="truncate text-dg-text min-w-0">— {line}</span>}
        <span class="ml-auto pl-2 text-dg-text-2 flex-shrink-0">{meta}</span>
        <span class={`text-dg-text-2 flex-shrink-0 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`}><IconChevron /></span>
      </button>
      {open && <div class="px-3.5 pb-3.5 -mt-1">{children}</div>}
    </div>
  );
}
