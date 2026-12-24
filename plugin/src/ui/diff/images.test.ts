import { describe, it, expect, vi, afterEach } from 'vitest';
import { imageReady, loadSvg, preloadImage, PNG_KEPT } from './images.js';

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
