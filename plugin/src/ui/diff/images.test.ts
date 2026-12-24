import { describe, it, expect, vi, afterEach } from 'vitest';
import { imageReady, loadSvg, preloadImage, sameUrls, PNG_KEPT, URL_TTL_MS } from './images.js';

afterEach(() => vi.unstubAllGlobals());

describe('préchargement des images du diff', () => {
  it('SVG : un seul téléchargement, même demandé deux fois en même temps', async () => {
    const fetchMock = vi.fn(async () => new Response('<svg width="10" height="20" viewBox="0 0 10 20"/>'));
    vi.stubGlobal('fetch', fetchMock);
    expect(imageReady('u1', 'svg')).toBe(false);
    const [a] = await Promise.all([loadSvg('u1'), preloadImage('u1', 'svg')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(imageReady('u1', 'svg')).toBe(true);
    expect(a).toContain('width:100%');
  });

  it('SVG en échec : pas gardé, un nouvel essai est possible', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('refusé', { status: 403 })));
    await preloadImage('u2', 'svg'); // ne jette pas
    expect(imageReady('u2', 'svg')).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<svg/>')));
    await preloadImage('u2', 'svg');
    expect(imageReady('u2', 'svg')).toBe(true);
  });

  it('PNG : prêt une fois décodé, téléchargé une fois, nombre gardé borné', async () => {
    let made = 0;
    vi.stubGlobal('Image', class { src = ''; constructor() { made++; } async decode() { if (this.src === 'ko') throw new Error('ko'); } });
    await Promise.all([preloadImage('p0', 'png'), preloadImage('p0', 'png')]);
    expect(made).toBe(1);
    expect(imageReady('p0', 'png')).toBe(true);
    await preloadImage('ko', 'png');
    expect(imageReady('ko', 'png')).toBe(false);
    for (let i = 1; i <= PNG_KEPT; i++) await preloadImage(`p${i}`, 'png');
    expect(imageReady('p0', 'png')).toBe(false); // la plus ancienne est libérée
    expect(imageReady(`p${PNG_KEPT}`, 'png')).toBe(true);
  });

  it('sans image : rien à faire', async () => {
    await expect(preloadImage(null, null)).resolves.toBeUndefined();
  });
});

// Le serveur signe une adresse différente à chaque réponse : « Avant » de #5 et « Après » de #4 sont
// le même fichier, il ne doit être téléchargé qu'une fois.
describe('sameUrls — une seule adresse par image', () => {
  const at = (file: string, token: string) => `https://x/sign/${file}.png?token=${token}`;
  const d = (cur: string | null, prev: string | null) => ({ render_url: cur, prev_render_url: prev, autre: 1 });

  it('même image, autre signature → première adresse gardée, un seul téléchargement', async () => {
    let made = 0;
    vi.stubGlobal('Image', class { src = ''; constructor() { made++; } async decode() { /* prête */ } });
    const v5 = sameUrls(d(at('v5', 'a'), at('v4', 'b')));
    const v4 = sameUrls(d(at('v4', 'c'), null));
    expect(v4).toEqual(d(at('v4', 'b'), null));
    await preloadImage(v5.prev_render_url, 'png');
    await preloadImage(v4.render_url, 'png');
    expect(made).toBe(1);
  });

  it('images différentes → adresses inchangées', () => {
    expect(sameUrls(d(at('v8', 'a'), at('v7', 'a')))).toEqual(d(at('v8', 'a'), at('v7', 'a')));
  });

  it('adresse bientôt expirée → la nouvelle est prise', () => {
    sameUrls(d(at('v20', 'vieux'), null), 0);
    expect(sameUrls(d(at('v20', 'neuf'), null), URL_TTL_MS - 1).render_url).toBe(at('v20', 'vieux'));
    expect(sameUrls(d(at('v20', 'neuf'), null), URL_TTL_MS).render_url).toBe(at('v20', 'neuf'));
  });

  it('téléchargement en échec → l’adresse suivante est prise', async () => {
    vi.stubGlobal('Image', class { src = ''; async decode() { throw new Error('403'); } });
    await preloadImage(sameUrls(d(at('v30', 'ko'), null)).render_url, 'png');
    expect(sameUrls(d(at('v30', 'ok'), null)).render_url).toBe(at('v30', 'ok'));
  });
});
