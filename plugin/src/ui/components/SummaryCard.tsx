import type { Version } from '../../store.js';
import { timeAgo } from '../../utils.js';
import { IconChevron } from './icons.js';
import { FoldCard } from './FoldCard.js';

// Le résumé IA est ce que le produit vend : il ouvre l'accueil, replié sur une ligne.
export function SummaryCard({ version, onOpen }: { version: Version; onOpen: () => void }) {
  const text = version.ai_summary ?? 'Pas encore de résumé.';
  return (
    <FoldCard title={`Résumé · #${version.version_number}`} meta={timeAgo(version.created_at)} line={text}>
      <p class="text-[13px] leading-snug">{text}</p>
      <button onClick={onOpen} class="group flex items-center gap-1 text-[11px] text-dg-text-2 hover:text-dg-text mt-2">
        {version.author_name ? `par ${version.author_name} · ` : ''}Voir le détail
        <span class="transition-transform group-hover:translate-x-0.5"><IconChevron /></span>
      </button>
    </FoldCard>
  );
}
