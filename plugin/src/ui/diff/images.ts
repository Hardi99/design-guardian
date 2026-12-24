// Images du diff gardées en mémoire (par URL) : une itération voisine préchargée s'affiche d'un coup.
type Kind = 'svg' | 'png';

const svgs = new Map<string, string>();
const pngs = new Map<string, HTMLImageElement>();
const loading = new Map<string, Promise<unknown>>();
/** Un PNG pèse jusqu'à 1,4 Mo : seules les dernières images sont gardées. */
export const PNG_KEPT = 12;

export function imageReady(url: string, kind: Kind): boolean {
  return kind === 'svg' ? svgs.has(url) : pngs.has(url);
}
export const cachedSvg = (url: string): string | null => svgs.get(url) ?? null;

// Le serveur signe une adresse différente à chaque réponse (valable 1 h) : sans la signature, c'est
// le même fichier. On garde la 1re adresse vue, sinon la même image serait téléchargée deux fois.
export const URL_TTL_MS = 50 * 60 * 1000;
const known = new Map<string, { url: string; at: number }>();
const fileOf = (url: string): string => url.split('?')[0];
function sameUrl(url: string | null, now: number): string | null {
  if (!url) return url;
  const k = known.get(fileOf(url));
  if (k && now - k.at < URL_TTL_MS) return k.url;
  known.set(fileOf(url), { url, at: now });
  return url;
}
/** À appliquer aux données reçues : tout l'écran (image, vignettes, préchargement) partage l'adresse. */
export function sameUrls<T extends { render_url: string | null; prev_render_url: string | null }>(d: T, now = Date.now()): T {
  return { ...d, render_url: sameUrl(d.render_url, now), prev_render_url: sameUrl(d.prev_render_url, now) };
}
/** Adresse en échec : la prochaine reçue la remplacera. */
export const forgetUrl = (url: string): void => { known.delete(fileOf(url)); };

// Deux demandes simultanées de la même image partagent un seul téléchargement.
function once<T>(url: string, load: () => Promise<T>): Promise<T> {
  const running = loading.get(url) as Promise<T> | undefined;
  if (running) return running;
  const p = load().finally(() => loading.delete(url));
  loading.set(url, p);
  return p;
}

export async function loadSvg(url: string): Promise<string> {
  const hit = svgs.get(url);
  if (hit !== undefined) return hit;
  return once(url, async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`rendu SVG : ${res.status}`);
    const out = (await res.text()).replace(/(<svg[^>]*)\s+(?:width|height)="[^"]*"/g, '$1')
      .replace('<svg', '<svg style="width:100%;height:100%;display:block" preserveAspectRatio="xMidYMid meet"');
    svgs.set(url, out);
    return out;
  });
}

async function loadPng(url: string): Promise<void> {
  if (pngs.has(url)) return;
  await once(url, async () => {
    const img = new Image();
    img.src = url;
    await img.decode();
    pngs.set(url, img);
    if (pngs.size > PNG_KEPT) pngs.delete(pngs.keys().next().value!);
  });
}

/** Au mieux : un échec ne gêne rien, l'image sera redemandée à l'affichage. */
export async function preloadImage(url: string | null, kind: Kind | null): Promise<void> {
  if (!url || !kind) return;
  try { await (kind === 'svg' ? loadSvg(url) : loadPng(url)); } catch { forgetUrl(url); }
}
