import type { DiffAction, DiffData } from './diffReducer.js';
import { messageOf } from './ui/errors.js';

/**
 * Textes (`light`) et données complètes avec images (`full`), demandés EN MÊME TEMPS : le premier
 * arrivé s'affiche, le complet complète. Des textes arrivés après n'effacent rien.
 * Renvoie les données complètes, ou null si elles ont échoué.
 */
export async function loadDiff(
  light: Promise<DiffData>, full: Promise<DiffData>, dispatch: (a: DiffAction) => void,
): Promise<DiffData | null> {
  let shown = false;
  const show = (data: DiffData) => { if (!shown) { shown = true; dispatch({ type: 'LOAD_SUCCESS', data }); } };
  const texts = light.then(show);
  texts.catch(() => { /* traité plus bas, si le complet échoue aussi */ });
  try {
    const data = await full;
    show(data);
    dispatch({ type: 'HEAVY_LOADED', data });
    return data;
  } catch {
    try { await texts; dispatch({ type: 'HEAVY_DONE' }); }
    catch (e) { dispatch({ type: 'LOAD_ERROR', err: messageOf(e) }); }
    return null;
  }
}
