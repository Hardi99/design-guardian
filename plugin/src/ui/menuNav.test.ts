import { describe, it, expect } from 'vitest';
import { menuKeyIndex, menuOpensUp } from './menuNav.js';

describe('menuKeyIndex — navigation au clavier dans un menu', () => {
  it('↓ et ↑ passent au choix suivant / précédent, en boucle', () => {
    expect(menuKeyIndex('ArrowDown', 0, 4)).toBe(1);
    expect(menuKeyIndex('ArrowDown', 3, 4)).toBe(0);
    expect(menuKeyIndex('ArrowUp', 0, 4)).toBe(3);
    expect(menuKeyIndex('ArrowUp', 2, 4)).toBe(1);
  });
  it('Début et Fin vont au premier / dernier choix', () => {
    expect(menuKeyIndex('Home', 2, 4)).toBe(0);
    expect(menuKeyIndex('End', 0, 4)).toBe(3);
  });
  it('aucun choix sélectionné (-1) : ↓ prend le premier, ↑ le dernier', () => {
    expect(menuKeyIndex('ArrowDown', -1, 4)).toBe(0);
    expect(menuKeyIndex('ArrowUp', -1, 4)).toBe(3);
  });
  it('autres touches ou menu vide : rien', () => {
    expect(menuKeyIndex('a', 1, 4)).toBeNull();
    expect(menuKeyIndex('ArrowDown', 0, 0)).toBeNull();
  });
});

describe('menuOpensUp — le menu ne passe pas sous le bas de la zone', () => {
  it('s’ouvre vers le haut quand il n’y a pas la place en dessous', () => {
    expect(menuOpensUp(500, 140, 600)).toBe(true);
  });
  it('vers le bas quand il y a la place', () => {
    expect(menuOpensUp(300, 140, 600)).toBe(false);
  });
});
