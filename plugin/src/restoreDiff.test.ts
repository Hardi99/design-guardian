import { describe, it, expect } from 'vitest';
import { alignOnLive, changedProps, pickMatch, planResize } from './restoreDiff.js';
import type { NodeSnapshot } from './types.js';

// Snapshot minimal de base (champs non testés laissés à des valeurs neutres).
function snap(over: Partial<NodeSnapshot>): NodeSnapshot {
  return {
    id: 'n1', name: 'N', type: 'FRAME',
    x: 0, y: 0, width: 100, height: 50,
    opacity: 1, visible: true, rotation: 0,
    fills: [], strokes: [], effects: [], vectorPaths: [],
    children: [],
    ...over,
  } as NodeSnapshot;
}

const CANDIDATES = ['opacity', 'visible', 'rotation', 'x', 'y', 'width', 'height', 'fills', 'characters', 'strokeWeight'];

describe('changedProps', () => {
  it('nœud identique → aucun changement', () => {
    const a = snap({});
    const b = snap({});
    expect(changedProps(a, b, CANDIDATES).size).toBe(0);
  });

  it('opacité différente → incluse', () => {
    const curr = snap({ opacity: 1 });
    const prev = snap({ opacity: 0.5 });
    expect([...changedProps(curr, prev, CANDIDATES)]).toEqual(['opacity']);
  });

  it('différence numérique sous ε (0.01) → ignorée', () => {
    const curr = snap({ x: 10 });
    const prev = snap({ x: 10.005 });
    expect(changedProps(curr, prev, CANDIDATES).has('x')).toBe(false);
  });

  it('différence numérique au-dessus de ε → incluse', () => {
    const curr = snap({ x: 10 });
    const prev = snap({ x: 10.5 });
    expect(changedProps(curr, prev, CANDIDATES).has('x')).toBe(true);
  });

  it('booléen visible différent → inclus', () => {
    expect(changedProps(snap({ visible: true }), snap({ visible: false }), CANDIDATES).has('visible')).toBe(true);
  });

  it('fills différents (couleur) → inclus (comparaison JSON)', () => {
    const curr = snap({ fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] as NodeSnapshot['fills'] });
    const prev = snap({ fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }] as NodeSnapshot['fills'] });
    expect(changedProps(curr, prev, CANDIDATES).has('fills')).toBe(true);
  });

  it('fills identiques → ignorés', () => {
    const fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] as NodeSnapshot['fills'];
    expect(changedProps(snap({ fills }), snap({ fills }), CANDIDATES).has('fills')).toBe(false);
  });

  it('conservateur : valeur courante illisible (undefined, ex. figma.mixed) vs cible définie → incluse', () => {
    const curr = snap({ strokeWeight: undefined });
    const prev = snap({ strokeWeight: 2 });
    expect(changedProps(curr, prev, CANDIDATES).has('strokeWeight')).toBe(true);
  });

  it('ne renvoie que des candidats', () => {
    const curr = snap({ name: 'A' });
    const prev = snap({ name: 'B' }); // 'name' n'est pas un candidat
    expect(changedProps(curr, prev, CANDIDATES).has('name')).toBe(false);
  });
});

describe('pickMatch', () => {
  it('priorité au dg_id', () => {
    const byDgId = new Map([['D1', 'parDgId']]);
    const byId = new Map([['I1', 'parId']]);
    expect(pickMatch({ dg_id: 'D1', id: 'I1' }, byDgId, byId)).toBe('parDgId');
  });

  it('repli sur id si le dg_id est absent du map (legacy / nœud non stampé côté live)', () => {
    const byId = new Map([['I1', 'parId']]);
    expect(pickMatch({ dg_id: 'Dx', id: 'I1' }, new Map<string, string>(), byId)).toBe('parId');
  });

  it('repli sur id si le snapshot n\'a pas de dg_id', () => {
    const byId = new Map([['I1', 'parId']]);
    expect(pickMatch({ id: 'I1' }, new Map<string, string>(), byId)).toBe('parId');
  });

  it('undefined si aucun match', () => {
    expect(pickMatch({ id: 'Ix' }, new Map<string, string>(), new Map<string, string>())).toBeUndefined();
  });
});

describe('planResize', () => {
  it('hors auto-layout → resize absolu, pas de sizing', () => {
    expect(planResize({ width: 100, height: 50 }, false)).toEqual({ resize: { width: 100, height: 50 } });
  });

  it('auto-layout, enfant FIXED/FIXED → pose FIXED + resize (cas du logo)', () => {
    const snap = { width: 367, height: 118, layoutSizingHorizontal: 'FIXED' as const, layoutSizingVertical: 'FIXED' as const };
    expect(planResize(snap, true)).toEqual({
      hSizing: 'FIXED', vSizing: 'FIXED', resize: { width: 367, height: 118 },
    });
  });

  it('auto-layout, axe HUG + axe FIXED → restaure chaque mode, resize (ignoré par Figma sur HUG)', () => {
    const snap = { width: 200, height: 80, layoutSizingHorizontal: 'HUG' as const, layoutSizingVertical: 'FIXED' as const };
    expect(planResize(snap, true)).toEqual({
      hSizing: 'HUG', vSizing: 'FIXED', resize: { width: 200, height: 80 },
    });
  });

  it('auto-layout, snapshot legacy sans info de sizing → ne touche à rien (conservateur)', () => {
    expect(planResize({ width: 100, height: 50 }, true)).toEqual({});
  });
});

// Capture enrichie (visible des contours, spread des ombres) : un snapshot ANCIEN n'a pas ces
// champs. Leur absence dans la cible ne doit pas marquer le nœud « changé » — sinon la
// restauration réécrit des contours/ombres inchangés (styles détachés, contours masqués réaffichés).
describe("changedProps — champs absents d'une capture ancienne", () => {
  const red = { r: 1, g: 0, b: 0, a: 1 };
  const shadow = { type: 'DROP_SHADOW' as const, visible: true, radius: 4, color: red, offset: { x: 0, y: 2 } };
  const C = ['strokes', 'effects'];

  it('contour avec visible (live) vs sans visible (ancien) → inchangé', () => {
    expect(changedProps(snap({ strokes: [{ type: 'SOLID', color: red, visible: true }] }), snap({ strokes: [{ type: 'SOLID', color: red }] }), C).size).toBe(0);
  });
  it('ombre avec spread (live) vs sans spread (ancien) → inchangée', () => {
    expect(changedProps(snap({ effects: [{ ...shadow, spread: 0 }] }), snap({ effects: [shadow] }), C).size).toBe(0);
  });
  it('vrai changement de couleur de contour → toujours détecté', () => {
    expect([...changedProps(snap({ strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }] }), snap({ strokes: [{ type: 'SOLID', color: red }] }), C)]).toEqual(['strokes']);
  });
  it('champ présent dans la cible et différent → changé', () => {
    expect([...changedProps(snap({ strokes: [{ type: 'SOLID', color: red, visible: true }] }), snap({ strokes: [{ type: 'SOLID', color: red, visible: false }] }), C)]).toEqual(['strokes']);
  });
});


describe('alignOnLive — frame déplacée depuis l\'itération', () => {
  it('décale tout l\'arbre pour que la racine soit à la position actuelle', () => {
    const old = snap({ x: 0, y: 0, children: [snap({ id: 'c', x: 10, y: 20, children: [snap({ id: 'g', x: 15, y: 25 })] })] });
    const moved = alignOnLive(old, 500, 300);
    expect([moved.x, moved.y]).toEqual([500, 300]);
    expect([moved.children![0].x, moved.children![0].y]).toEqual([510, 320]);
    expect([moved.children![0].children![0].x, moved.children![0].children![0].y]).toEqual([515, 325]);
  });

  it('frame pas déplacée → snapshot inchangé', () => {
    const old = snap({ x: 40, y: 40, children: [snap({ id: 'c', x: 50, y: 60 })] });
    expect(alignOnLive(old, 40, 40)).toBe(old);
  });
});
