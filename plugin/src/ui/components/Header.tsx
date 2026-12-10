import type { ComponentChildren } from 'preact';
import type { Plan } from '../../store.js';
import { IconBack, IconStar } from './icons.js';

export function Header({ title, subtitle, onBack, right }: {
  title: ComponentChildren; subtitle?: string; onBack?: () => void; right?: ComponentChildren;
}) {
  return (
    <div class="flex items-center gap-1.5 px-2.5 h-12 border-b border-dg-border flex-shrink-0">
      {onBack && <button aria-label="Retour" class="icon-btn" onClick={onBack}><IconBack /></button>}
      <div class={`min-w-0 flex-1 ${onBack ? '' : 'pl-0.5'}`}>
        <p class="text-[13px] font-semibold truncate">{title}</p>
        {subtitle && <p class="text-[11px] text-dg-text-2 truncate">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

// Team est abandonné (arbitrage 2026-09-07) : tout plan payant s'affiche « Pro ».
// Free : rien dans l'en-tête tant que Pro n'apporte pas d'avantage réel (l'offre reste dans le menu ⋯).
export function PlanBadge({ plan }: { plan: Plan }) {
  if (plan === 'free') return null;
  return <span class="chip bg-dg-gradient text-dg-on-accent" aria-label="Plan Pro."><IconStar /> Pro</span>;
}
