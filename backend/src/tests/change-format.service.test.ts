import { describe, it, expect } from 'vitest';
import { formatChange, weightName, formatNodeChanges } from '../services/change-format.service.js';
import type { PropertyChange, NodeDelta } from '../types/figma.js';

const ch = (o: Partial<PropertyChange>): PropertyChange => ({ property: 'x', oldValue: 0, newValue: 0, ...o });

describe('weightName', () => {
  it('mappe les poids connus', () => {
    expect(weightName(400)).toBe('Regular');
    expect(weightName(600)).toBe('SemiBold');
    expect(weightName(800)).toBe('ExtraBold');
  });
  it('repli sur la valeur brute si inconnu', () => expect(weightName(450)).toBe('450'));
});

describe('formatChange', () => {
  it('fill → color, hex conservés', () => {
    expect(formatChange(ch({ property: 'fill', oldValue: '#00F0FF', newValue: '#4B898D' })))
      .toEqual({ kind: 'color', label: 'Couleur', from: '#00F0FF', to: '#4B898D' });
  });
  it('fontWeight → weight nommé', () => {
    expect(formatChange(ch({ property: 'fontWeight', oldValue: 600, newValue: 800 })))
      .toEqual({ kind: 'weight', label: 'Graisse', from: 'SemiBold', to: 'ExtraBold' });
  });
  it('rotation → degrés (new - old)', () => {
    expect(formatChange(ch({ property: 'rotation', oldValue: -180, newValue: 0 })))
      .toEqual({ kind: 'rotation', label: 'Rotation', degrees: 180 });
  });
  it('characters → text', () => {
    expect(formatChange(ch({ property: 'characters', oldValue: 'Hi', newValue: 'Hello' })))
      .toEqual({ kind: 'text', label: 'Texte', from: 'Hi', to: 'Hello' });
  });
  it('parent → text (déplacé dans un autre calque)', () => {
    expect(formatChange(ch({ property: 'parent', oldValue: 'Frame 14061', newValue: 'Home' })))
      .toEqual({ kind: 'text', label: 'Déplacé dans', from: 'Frame 14061', to: 'Home' });
  });
  it('opacity → %', () => {
    expect(formatChange(ch({ property: 'opacity', oldValue: 1, newValue: 0.5 })))
      .toEqual({ kind: 'opacity', label: 'Opacité', from: 100, to: 50 });
  });
  it('propriété inconnue → generic (jamais d\'invention)', () => {
    expect(formatChange(ch({ property: 'mystery', oldValue: 1, newValue: 2, delta: '1 → 2' })))
      .toEqual({ kind: 'generic', label: 'mystery', detail: '1 → 2' });
  });
});

const nd = (over: Partial<NodeDelta>): NodeDelta =>
  ({ nodeId: 'n', nodeName: 'n', nodeType: 'FRAME', changes: [], ...over });

describe('formatNodeChanges', () => {
  it('fusionne x + y en un seul move', () => {
    const r = formatNodeChanges(nd({ changes: [
      { property: 'x', oldValue: 0, newValue: 4 },
      { property: 'y', oldValue: 0, newValue: -3 },
    ] }));
    expect(r).toEqual([{ kind: 'move', label: 'Position', dx: 4, dy: -3 }]);
  });

  it('fusionne width + height en un seul resize', () => {
    const r = formatNodeChanges(nd({ changes: [
      { property: 'width', oldValue: 100, newValue: 120 },
      { property: 'height', oldValue: 50, newValue: 50 },
    ] }));
    expect(r).toEqual([{ kind: 'resize', label: 'Taille', dw: 20, dh: 0 }]);
  });

  it('ignore les changements mineurs (cascade : x/y d\'un enfant de flux)', () => {
    const r = formatNodeChanges(nd({
      changes: [{ property: 'y', oldValue: 0, newValue: -51 }],
      inAutoLayout: true, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', layoutPositioning: 'AUTO',
    }));
    expect(r).toEqual([]); // dérivé → mineur → pas listé
  });

  it('garde une couleur (notable)', () => {
    const r = formatNodeChanges(nd({ changes: [
      { property: 'fill', oldValue: '#FFFFFF', newValue: '#FF0101' },
    ] }));
    expect(r).toEqual([{ kind: 'color', label: 'Couleur', from: '#FFFFFF', to: '#FF0101' }]);
  });
});

describe('formatChange — trous de détection', () => {
  const f = (property: string, oldValue: unknown, newValue: unknown, delta?: string) => formatChange(ch({ property, oldValue, newValue, delta }));

  it('dégradé (y compris indexé)', () => {
    expect(f('fill.gradient', '#FF0000, #0000FF', '#00FF00, #0000FF')).toEqual({ kind: 'text', label: 'Dégradé', from: '#FF0000, #0000FF', to: '#00FF00, #0000FF' });
    expect(f('fill[1].gradient', 'a', 'b').label).toBe('Dégradé');
  });
  it('image remplacée', () => {
    expect(f('fill.image', 'h1', 'h2', 'image remplacée')).toEqual({ kind: 'generic', label: 'Image', detail: 'image remplacée' });
  });
  it('contours : nombre, couleur indexée, visibilité', () => {
    expect(f('strokes', '0 stroke(s)', '1 stroke(s)', '0 → 1')).toEqual({ kind: 'generic', label: 'Nombre de contours', detail: '0 → 1' });
    expect(f('stroke[1]', '#FF0000', '#00FF00')).toEqual({ kind: 'color', label: 'Contour', from: '#FF0000', to: '#00FF00' });
    expect(f('stroke.visible', true, false)).toEqual({ kind: 'visibility', label: 'Contour', visible: false });
  });
  it('ombre : décalage, type, étalement', () => {
    expect(f('effect.offset', '(0, 2)', '(0, 6)')).toEqual({ kind: 'text', label: 'Ombre', from: '(0, 2)', to: '(0, 6)' });
    expect(f('effect[1].type', 'DROP_SHADOW', 'INNER_SHADOW')).toEqual({ kind: 'text', label: 'Effet', from: 'Ombre portée', to: 'Ombre intérieure' });
    expect(f('effect.spread', 0, 4, '+4.00px')).toEqual({ kind: 'generic', label: 'Étendue de l’ombre', detail: '0 → 4 px' });
  });
  it('auto-layout', () => {
    expect(f('layoutMode', 'HORIZONTAL', 'VERTICAL').label).toBe('Direction');
    expect(f('itemSpacing', 8, 12, '+4.00px')).toEqual({ kind: 'generic', label: 'Espacement', detail: '8 → 12 px' });
    expect(f('padding', '8/16/8/16', '12/16/8/16')).toEqual({ kind: 'text', label: 'Marges intérieures', from: '8/16/8/16', to: '12/16/8/16' });
    expect(f('primaryAxisAlignItems', 'MIN', 'CENTER').label).toBe('Alignement');
    expect(f('counterAxisAlignItems', 'MIN', 'CENTER').label).toBe('Alignement');
    expect(f('layoutWrap', 'NO_WRAP', 'WRAP').label).toBe('Retour à la ligne');
  });
  it('composant et variante', () => {
    expect(f('component', 'Button', 'Tag')).toEqual({ kind: 'text', label: 'Composant', from: 'Button', to: 'Tag' });
    expect(f('variant.Size', 'Large', 'Small')).toEqual({ kind: 'text', label: 'Variante Size', from: 'Large', to: 'Small' });
  });
});

describe('formatChange — dégradé aux couleurs inchangées', () => {
  it('mêmes couleurs avant/après → generic avec le delta (angle ou positions)', () => {
    expect(formatChange(ch({ property: 'fill.gradient', oldValue: '#FF0000, #0000FF', newValue: '#FF0000, #0000FF', delta: 'angle 0° → 90°' })))
      .toEqual({ kind: 'generic', label: 'Dégradé', detail: 'angle 0° → 90°' });
  });
});

// Tout ce que le moteur de diff peut produire s'affiche en mots de designer, en français :
// jamais un nom technique (fontSize, fill[1]) ni une valeur brute (SOLID, DROP_SHADOW).
describe('formatChange — aucun nom technique à l’écran', () => {
  const ch = (property: string, oldValue: unknown, newValue: unknown, delta?: string): PropertyChange =>
    ({ property, oldValue, newValue, ...(delta ? { delta } : {}) }) as PropertyChange;
  const shown = (c: PropertyChange): string => {
    const r = formatChange(c);
    return [r.label, ...Object.values(r).filter((v): v is string => typeof v === 'string' && v !== r.kind && v !== r.label)].join(' | ');
  };
  const cases: PropertyChange[] = [
    ch('cornerRadius', 4, 8, '+4.00px'), ch('strokeWeight', 1, 2, '+1.00px'), ch('fontSize', 14, 16, '+2.00px'),
    ch('letterSpacing', 0, 0.5, '+0.50px'), ch('lineHeight', 20, 24, '+4.00px'),
    ch('vectorPaths', 'previous', 'modified', 'Path geometry modified'),
    ch('fontStyle', 'Regular', 'Italic'), ch('effects', '1 effet(s)', '2 effet(s)', '1 → 2'),
    ch('effect.type', 'DROP_SHADOW', 'INNER_SHADOW'), ch('effect.visible', true, false, 'visible → caché'),
    ch('effect.radius', 4, 8, '4px → 8px'), ch('effect.color', '#000000', '#333333'),
    ch('effect[1].spread', 0, 2, '+2.00px'),
    ch('fill', 'SOLID', 'GRADIENT_LINEAR'), ch('fill[1]', '#ff0000', '#00ff00'), ch('fills', '1 fill(s)', '2 fill(s)', '1 → 2'),
    ch('stroke[1]', 'SOLID', 'IMAGE'), ch('strokes', '1 stroke(s)', '2 stroke(s)', '1 → 2'),
    ch('fill.scaleMode', 'FILL', 'FIT'),
    ch('layoutMode', 'HORIZONTAL', 'VERTICAL'), ch('primaryAxisAlignItems', 'MIN', 'SPACE_BETWEEN'),
    ch('counterAxisAlignItems', 'CENTER', 'MAX'), ch('layoutWrap', 'NO_WRAP', 'WRAP'),
  ];
  it.each(cases.map(c => [c.property, c] as const))('%s', (_p, c) => {
    const s = shown(c);
    expect(s).not.toMatch(/[a-z][A-Z]|\[\d+\]|\b[A-Z]{2,}(_[A-Z]+)*\b|\(s\)|Path|modified|previous|\d\.\d0(?!\d)/);
    expect(formatChange(c).label).not.toBe(c.property);
  });
  it('valeurs traduites', () => {
    expect(formatChange(ch('effect.type', 'DROP_SHADOW', 'INNER_SHADOW'))).toMatchObject({ from: 'Ombre portée', to: 'Ombre intérieure' });
    expect(formatChange(ch('layoutMode', 'HORIZONTAL', 'VERTICAL'))).toMatchObject({ label: 'Direction', from: 'Horizontale', to: 'Verticale' });
    expect(formatChange(ch('fontSize', 14, 16, '+2.00px'))).toMatchObject({ label: 'Taille du texte', detail: '14 → 16 px' });
    expect(formatChange(ch('fill[1]', '#ff0000', '#00ff00'))).toMatchObject({ kind: 'color', label: 'Couleur' });
    expect(formatChange(ch('parent', 'Groupe A', 'Groupe B')).label).toBe('Déplacé dans');
  });
});
