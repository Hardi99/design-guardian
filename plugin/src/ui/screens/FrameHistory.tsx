import { useAppStore } from '../../useAppStore.js';
import { Header } from '../components/Header.js';
import { VersionRow, MarkerRow } from '../components/VersionRow.js';
import { IconLocate } from '../components/icons.js';
import { historyEntries } from '../../history.js';
import { send } from '../api.js';

// Historique d'UNE frame (onglet Frames) : ses itérations et ses repères de suivi. Les itérations
// sont posées en `siblings` par l'accueil — la nav ◀▶ du diff parcourt donc cet historique.
export function FrameHistoryScreen() {
  const frame          = useAppStore(s => s.frame)!;
  const timeline       = useAppStore(s => s.timeline);
  const setScreen      = useAppStore(s => s.setScreen);
  const setDiffVersion = useAppStore(s => s.setDiffVersion);
  const setFrame       = useAppStore(s => s.setFrame);
  const entries        = historyEntries(timeline, frame);
  return (
    <div class="flex flex-col h-screen bg-dg-bg text-dg-text">
      <Header title={frame.name} subtitle="Historique de la frame" onBack={() => { setFrame(null); setScreen('home'); }}
        right={<button class="icon-btn" aria-label="Voir dans Figma" title="Voir dans Figma"
          onClick={() => send({ type: 'SHOW_ON_CANVAS', key: frame.key })}><IconLocate /></button>} />
      <div class="flex-1 overflow-y-auto" data-scroll-area>
        {entries.length === 0
          ? <p class="text-dg-text-2 text-[12px] p-3">Aucune itération pour cette frame.</p>
          : (
            <div class="relative px-3 py-2">
              <div class="absolute left-[15.5px] top-0 bottom-0 w-px bg-dg-border" />
              {entries.map(e => e.kind === 'marker'
                ? <MarkerRow key={`${e.version.id}-${e.text}`} text={e.text} at={e.version.created_at} />
                : <VersionRow key={e.version.id} v={e.version} onClick={() => { setDiffVersion(e.version); setScreen('diff'); }} />)}
            </div>
          )}
      </div>
    </div>
  );
}
