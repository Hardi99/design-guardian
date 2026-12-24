import { describe, it, expect } from 'vitest';
import { hexColors, moveText, num, swatch } from './changeValues.js';

// Cas réel test_oral_5 #14 : « Position ↔ 424px, 102.00001525878906px ».
describe('num — valeurs lisibles', () => {
  it('le bruit de calcul de Figma disparaît', () => expect(num(102.00001525878906)).toBe('102'));
  it('2 décimales au plus, virgule française', () => { expect(num(-0.054)).toBe('-0,05'); expect(num(12.5)).toBe('12,5'); });
  it('entier inchangé, jamais « -0 »', () => { expect(num(424)).toBe('424'); expect(num(-0.001)).toBe('0'); });
  it('signe « + » sur demande, sauf pour zéro', () => { expect(num(8, true)).toBe('+8'); expect(num(-8, true)).toBe('-8'); expect(num(0.001, true)).toBe('0'); });
});

// Cas réel #15 : « #7F91BA, #4B4B8D → #7FBAA9, #4B898D » s'affichait sans pastille.
describe('pastilles de couleur', () => {
  it('dégradé : la liste de ses couleurs', () => expect(hexColors('#7F91BA, #4B4B8D')).toEqual(['#7F91BA', '#4B4B8D']));
  it('avec transparence', () => expect(hexColors('#5DBB9Eb2')).toEqual(['#5DBB9Eb2']));
  it('texte ordinaire, même s’il parle d’une couleur : aucune', () => {
    expect(hexColors('Dégradé linéaire')).toBeNull();
    expect(hexColors('Code #7F91BA, à garder')).toBeNull();
    expect(hexColors('')).toBeNull();
  });
  it('fond de la pastille : uni ou dégradé', () => {
    expect(swatch(['#7F91BA'])).toBe('#7F91BA');
    expect(swatch(['#7F91BA', '#4B4B8D'])).toBe('linear-gradient(90deg, #7F91BA, #4B4B8D)');
  });
});

// « ↔ 424px, 102px » ne disait pas ce que mesuraient les deux nombres.
describe('moveText — sens du déplacement', () => {
  it('droite / bas', () => expect(moveText(424, 102.00001525878906)).toBe('→ 424 px · ↓ 102 px'));
  it('gauche / haut, sans signe moins', () => expect(moveText(-12.5, -3)).toBe('← 12,5 px · ↑ 3 px'));
  it('un seul axe : l’autre n’est pas affiché', () => { expect(moveText(8, 0.001)).toBe('→ 8 px'); expect(moveText(0, -4)).toBe('↑ 4 px'); });
});
