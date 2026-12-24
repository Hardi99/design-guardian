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
  try { await (kind === 'svg' ? loadSvg(url) : loadPng(url)); } catch { /* cf. ci-dessus */ }
}
