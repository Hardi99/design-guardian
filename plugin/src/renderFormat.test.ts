import { describe, it, expect } from 'vitest';
import { chooseFormat, b64Length, SVG_MAX_B64, frameBackground, withSvgBackground, webpIfLighter } from './renderFormat';

describe('chooseFormat', () => {
  it('SVG léger → svg', () => expect(chooseFormat(500_000)).toBe('svg'));
  it('SVG lourd (images embarquées) → png', () => expect(chooseFormat(3_000_000)).toBe('png'));
  it('pile au seuil → svg (≤)', () => expect(chooseFormat(SVG_MAX_B64)).toBe('svg'));
  it('juste au-dessus → png', () => expect(chooseFormat(SVG_MAX_B64 + 1)).toBe('png'));
});

// Taille base64 calculée sans encoder : les seuils se testent sur les octets bruts, seul le rendu
// retenu est encodé (l'encodage de chaque export gelait Figma après la capture).
describe('b64Length', () => {
  it.each([[0, 0], [1, 4], [2, 4], [3, 4], [4, 8], [600_000, 800_000]])('%i octets → %i caractères', (n, len) =>
    expect(b64Length(n)).toBe(len));
  it('égale la longueur réelle de btoa', () => expect(b64Length(5)).toBe(btoa('abcde').length));
});

// Bug réel (Aurèle, 12/2026) : case « Afficher dans les exports » décochée sur le remplissage de
// la frame → le canvas montre du blanc, l'export est transparent. L'aperçu doit montrer le canvas.
describe('frameBackground — couleur de fond de la frame', () => {
  const solid = (r: number, g: number, b: number, over: Record<string, unknown> = {}) => ({ type: 'SOLID', color: { r, g, b }, ...over });
  it('remplissage uni visible → couleur CSS', () => {
    expect(frameBackground([solid(1, 1, 1)])).toBe('rgba(255,255,255,1)');
  });
  it('le remplissage du dessus gagne ; masqué ignoré ; opacité gardée', () => {
    expect(frameBackground([solid(1, 0, 0), solid(0, 0, 1, { opacity: 0.5 }), solid(0, 1, 0, { visible: false })])).toBe('rgba(0,0,255,0.5)');
  });
  it('aucun remplissage uni (vide, dégradé, image) → null', () => {
    expect(frameBackground([])).toBeNull();
    expect(frameBackground([{ type: 'IMAGE' }])).toBeNull();
  });
});

describe('withSvgBackground', () => {
  it('ajoute un fond sous tout le contenu', () => {
    expect(withSvgBackground('<svg width="10" height="5" xmlns="x"><path d=""/></svg>', 'red'))
      .toBe('<svg width="10" height="5" xmlns="x"><rect width="100%" height="100%" fill="red"/><path d=""/></svg>');
  });
  it('prologue XML avant la balise svg : inchangé hors insertion', () => {
    expect(withSvgBackground('<?xml version="1.0"?><svg a="1"></svg>', 'red')).toBe('<?xml version="1.0"?><svg a="1"><rect width="100%" height="100%" fill="red"/></svg>');
  });
});

// Mesuré le 2026-12-24 : page mobile avec photo en ×2, PNG 1507 Ko → WebP (qualité 90) 241 Ko.
describe('webpIfLighter — l’aperçu part en WebP', () => {
  it('WebP plus léger : on le prend', () => expect(webpIfLighter('data:image/webp;base64,AAAA', 8)).toBe('AAAA'));
  it('navigateur sans encodeur WebP (Safari rend un PNG) : null', () => expect(webpIfLighter('data:image/png;base64,AAAA', 8)).toBeNull());
  it('WebP plus lourd que le PNG : null', () => expect(webpIfLighter('data:image/webp;base64,AAAAAAAA', 8)).toBeNull());
  it('canvas trop grand (data URL vide) : null', () => {
    expect(webpIfLighter('data:,', 8)).toBeNull();
    expect(webpIfLighter('data:image/webp;base64,', 8)).toBeNull();
  });
});
