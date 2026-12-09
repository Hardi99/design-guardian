import { describe, it, expect } from 'vitest';
import { tabKeyIndex } from './tabNav.js';

describe('tabKeyIndex — flèches dans une rangée d’onglets (WAI-ARIA)', () => {
  it('← → passent à l’onglet voisin, en boucle', () => {
    expect(tabKeyIndex('ArrowRight', 0, 3)).toBe(1);
    expect(tabKeyIndex('ArrowRight', 2, 3)).toBe(0);
    expect(tabKeyIndex('ArrowLeft', 0, 3)).toBe(2);
  });
  it('Début / Fin : premier / dernier', () => {
    expect(tabKeyIndex('Home', 2, 3)).toBe(0);
    expect(tabKeyIndex('End', 0, 3)).toBe(2);
  });
  it('autre touche, ou rangée vide : rien', () => {
    expect(tabKeyIndex('Enter', 0, 3)).toBeNull();
    expect(tabKeyIndex('ArrowRight', 0, 0)).toBeNull();
  });
});
