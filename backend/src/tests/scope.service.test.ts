import { describe, it, expect } from 'vitest';
import { classifyScopeChanges } from '../services/scope.service.js';
import { firstCheckpointNote, scopeNote } from '../services/scope.service.js';
import type { DeltaJSON, FigmaSnapshot } from '../types/figma.js';

const frame = (id: string, name: string, childId: string) => ({
  id, name, type: 'FRAME', x: 0, y: 0, width: 100, height: 100, opacity: 1, fills: [], strokes: [],
  children: [{ id: childId, name: childId, type: 'RECTANGLE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [], children: [] }],
});

const page = (frames: ReturnType<typeof frame>[]): FigmaSnapshot => ({
  figmaNodeId: 'page', figmaNodeName: 'P', capturedAt: '2026-01-01T00:00:00Z',
  root: { id: 'page', name: 'P', type: 'PAGE', x: 0, y: 0, width: 0, height: 0, opacity: 1, fills: [], strokes: [], children: frames },
} as unknown as FigmaSnapshot);

const delta = (over: Partial<DeltaJSON>): DeltaJSON => ({
  modified: [], added: [], removed: [], totalChanges: 0,
  metadata: { v1CapturedAt: '', v2CapturedAt: '', epsilon: 0.01, processingTimeMs: 0 },
  ...over,
} as DeltaJSON);

describe('classifyScopeChanges', () => {
  it('une frame nouvellement suivie est scopeIn, pas added — ses nœuds sont purgés', () => {
    const prev = page([frame('a', 'Accueil', 'a1')]);
    const cur  = page([frame('a', 'Accueil', 'a1'), frame('b', 'Panier', 'b1')]);
    const d = delta({ added: [
      { nodeId: 'b',  nodeName: 'Panier', nodeType: 'FRAME', changes: [] },
      { nodeId: 'b1', nodeName: 'b1',     nodeType: 'RECTANGLE', changes: [] },
    ] });
    const out = classifyScopeChanges(d, cur, prev);
    expect(out.scopeIn).toEqual([{ id: 'b', name: 'Panier' }]);
    expect(out.added).toHaveLength(0);
  });

  it('le total suit les listes purgées : rien de changé dans le design → 0 (pas de résumé IA inventé)', () => {
    const prev = page([frame('a', 'Accueil', 'a1')]);
    const cur  = page([frame('a', 'Accueil', 'a1'), frame('b', 'Panier', 'b1')]);
    const d = delta({ totalChanges: 2, added: [
      { nodeId: 'b',  nodeName: 'Panier', nodeType: 'FRAME', changes: [] },
      { nodeId: 'b1', nodeName: 'b1',     nodeType: 'RECTANGLE', changes: [] },
    ] });
    expect(classifyScopeChanges(d, cur, prev).totalChanges).toBe(0);
  });

  it('une frame retirée du suivi est scopeOut, pas removed', () => {
    const prev = page([frame('a', 'Accueil', 'a1'), frame('b', 'Panier', 'b1')]);
    const cur  = page([frame('a', 'Accueil', 'a1')]);
    const d = delta({ removed: [
      { nodeId: 'b',  nodeName: 'Panier', nodeType: 'FRAME', changes: [] },
      { nodeId: 'b1', nodeName: 'b1',     nodeType: 'RECTANGLE', changes: [] },
    ] });
    const out = classifyScopeChanges(d, cur, prev);
    expect(out.scopeOut).toEqual([{ id: 'b', key: 'b', name: 'Panier' }]);
    expect(out.removed).toHaveLength(0);
  });

  it('un VRAI ajout dans une frame déjà suivie reste added', () => {
    const prev = page([frame('a', 'Accueil', 'a1')]);
    const cur  = page([frame('a', 'Accueil', 'a1')]);
    const d = delta({ added: [{ nodeId: 'a2', nodeName: 'Nouveau', nodeType: 'RECTANGLE', changes: [] }] });
    const out = classifyScopeChanges(d, cur, prev);
    expect(out.added.map(n => n.nodeId)).toEqual(['a2']);
    expect(out.scopeIn ?? []).toHaveLength(0);
  });

  it('mode frame (racine non-PAGE) : delta rendu tel quel', () => {
    const frameSnap = { root: { id: 'f', name: 'F', type: 'FRAME', children: [] } } as unknown as FigmaSnapshot;
    const d = delta({ added: [{ nodeId: 'x', nodeName: 'X', nodeType: 'RECTANGLE', changes: [] }] });
    const out = classifyScopeChanges(d, frameSnap, frameSnap);
    expect(out.added).toHaveLength(1);
    expect(out.scopeIn).toBeUndefined();
  });

  it('pas de snapshot précédent (v1) : delta rendu tel quel', () => {
    const cur = page([frame('a', 'Accueil', 'a1')]);
    const d = delta({ added: [{ nodeId: 'a1', nodeName: 'a1', nodeType: 'RECTANGLE', changes: [] }] });
    const out = classifyScopeChanges(d, cur, null);
    expect(out.added).toHaveLength(1);
    expect(out.scopeIn).toBeUndefined();
  });
});

// Une frame suivie coupée-collée reçoit un NOUVEL id Figma mais garde son dg_id (et son
// marquage de suivi) : ce n'est ni une sortie ni une entrée de périmètre.
describe('classifyScopeChanges — frame suivie coupée-collée', () => {
  const withDg = (f: ReturnType<typeof frame>, dg: string) => ({ ...f, dg_id: dg });

  it('même dg_id, nouvel id Figma → ni scopeIn ni scopeOut', () => {
    const prev = page([withDg(frame('a', 'Accueil', 'a1'), 'DG-A')]);
    const cur  = page([withDg(frame('a-new', 'Accueil', 'a1'), 'DG-A')]);
    const out = classifyScopeChanges(delta({}), cur, prev);
    expect(out.scopeIn).toBeUndefined();
    expect(out.scopeOut).toBeUndefined();
  });

  it('dg_id absent d\'un côté (viewer read-only) → repli sur l\'id Figma', () => {
    const prev = page([withDg(frame('a', 'Accueil', 'a1'), 'DG-A')]);
    const cur  = page([frame('a', 'Accueil', 'a1')]);
    const out = classifyScopeChanges(delta({}), cur, prev);
    expect(out.scopeIn).toBeUndefined();
    expect(out.scopeOut).toBeUndefined();
  });

  it('vraie nouvelle frame suivie (autre dg_id) → toujours scopeIn', () => {
    const prev = page([withDg(frame('a', 'Accueil', 'a1'), 'DG-A')]);
    const cur  = page([withDg(frame('a', 'Accueil', 'a1'), 'DG-A'), withDg(frame('b', 'Panier', 'b1'), 'DG-B')]);
    expect(classifyScopeChanges(delta({}), cur, prev).scopeIn).toEqual([{ id: 'b', name: 'Panier' }]);
  });
});

describe('textes de périmètre — sans IA, jamais « Aucune modification » trompeur', () => {
  const fr = (...names: string[]) => names.map((name, i) => ({ id: String(i), name }));
  it('première capture : « Itération #N » et le nombre de frames, sans leurs noms', () => {
    expect(firstCheckpointNote(fr('Accueil', 'Panier', 'Profil'), 1)).toBe('Itération #1 · 3 frames suivies');
    expect(firstCheckpointNote(fr('Accueil'), 1)).toBe('Itération #1 · 1 frame suivie');
    expect(firstCheckpointNote(fr('A', 'B'), 2)).toBe('Itération #2 · 2 frames suivies');
  });
  it('frames ajoutées au suivi : le nombre, sans les noms', () => {
    expect(scopeNote({ scopeIn: fr('Panier') })).toBe('1 frame ajoutée au suivi');
    expect(scopeNote({ scopeIn: fr('A', 'B') })).toBe('2 frames ajoutées au suivi');
    expect(scopeNote({})).toBeNull();
  });
  // Bug réel (test du 20/11) : Test01 et Test02 coupées, le résumé ne disait que la frame ajoutée.
  // « plus suivie » mélangeait deux cas : décochée (toujours sur la page) et supprimée.
  // Ne plus suivre est un réglage, pas un changement de design : jamais dans l'historique.
  it('frames sorties : seule la suppression de la page est dite', () => {
    expect(scopeNote({ scopeOut: fr('Test01') })).toBeNull();
    expect(scopeNote({ scopeOut: [{ id: '1', name: 'Test01', deleted: true }] })).toBe('1 frame supprimée de la page');
    expect(scopeNote({ scopeIn: fr('Test03'), scopeOut: [{ id: '1', name: 'Test01', deleted: true }, { id: '2', name: 'Test02', deleted: true }, { id: '4', name: 'Test04' }] }))
      .toBe('1 frame ajoutée au suivi · 2 frames supprimées de la page');
  });
});

describe('classifyScopeChanges — décochée ou supprimée', () => {
  const prev = page([frame('a', 'Accueil', 'a1'), { ...frame('b', 'Panier', 'b1'), dg_id: 'DG-B' }]);
  const cur  = (pageKeys?: string[]) => ({ ...page([frame('a', 'Accueil', 'a1')]), ...(pageKeys ? { pageKeys } : {}) });

  it('toujours sur la page (id ou dg_id) → retirée du suivi', () => {
    expect(classifyScopeChanges(delta({}), cur(['a', 'b']), prev).scopeOut).toEqual([{ id: 'b', key: 'DG-B', name: 'Panier' }]);
    expect(classifyScopeChanges(delta({}), cur(['a', 'DG-B']), prev).scopeOut).toEqual([{ id: 'b', key: 'DG-B', name: 'Panier' }]);
  });
  it('absente de la page → supprimée', () => {
    expect(classifyScopeChanges(delta({}), cur(['a']), prev).scopeOut).toEqual([{ id: 'b', key: 'DG-B', name: 'Panier', deleted: true }]);
  });
  it('plugin ancien (sans liste des frames de la page) → retirée du suivi par défaut', () => {
    expect(classifyScopeChanges(delta({}), cur(), prev).scopeOut).toEqual([{ id: 'b', key: 'DG-B', name: 'Panier' }]);
  });
});
