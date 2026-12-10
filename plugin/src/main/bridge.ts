// Pont main thread → UI, et chargement différé des pages (documentAccess: dynamic-page).
import type { MainToUI } from '../types';

// documentAccess: "dynamic-page" → charger toutes les pages est coûteux sur les gros
// fichiers. On le diffère jusqu'au premier accès cross-page réel (historique, branches)
// au lieu de bloquer le démarrage. Idempotent : un seul appel réseau, quel que soit
// le nombre de handlers qui le déclenchent.

export let pagesLoaded = false;
export async function ensurePagesLoaded(): Promise<void> {
  if (pagesLoaded) return;
  await figma.loadAllPagesAsync();
  pagesLoaded = true;
}

export function send(msg: MainToUI): void { figma.ui.postMessage(msg); }

// Erreur pour l'utilisateur : notification native de Figma (pas d'alert du navigateur), et ERROR à
// l'UI pour qu'elle débloque ce qui attendait (bouton Restaurer). La cause technique reste en console.
export function fail(message: string, cause?: unknown): void {
  if (cause !== undefined) console.log('[DG]', message, cause);
  figma.notify(message, { error: true });
  send({ type: 'ERROR', message });
}
