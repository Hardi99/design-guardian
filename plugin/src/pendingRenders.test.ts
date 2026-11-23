import { describe, it, expect } from 'vitest';
import { addPending, removePending, freshPending, renderSource, type PendingRender } from './pendingRenders.js';

const p = (over: Partial<PendingRender>): PendingRender => ({ versionId: 'v1', key: 'A', id: '1:1', at: 0, ...over });

describe('addPending — noter les rendus à faire dès la sauvegarde', () => {
  it('ajoute les nouveaux rendus avec l’heure de la sauvegarde', () => {
    expect(addPending([], [{ versionId: 'v1', key: 'A', id: '1:1', hash: 'h' }], 50))
      .toEqual([{ versionId: 'v1', key: 'A', id: '1:1', hash: 'h', at: 50 }]);
  });

  it('un même rendu (version + frame) n’est noté qu’une fois, et garde sa date d’origine', () => {
    const list = [p({ at: 10 })];
    expect(addPending(list, [{ versionId: 'v1', key: 'A', id: '1:1' }], 99)).toEqual(list);
  });

  it('la même frame dans deux versions = deux rendus distincts', () => {
    expect(addPending([p({})], [{ versionId: 'v2', key: 'A', id: '1:1' }], 5)).toHaveLength(2);
  });
});

describe('removePending — un rendu sort de la liste une fois envoyé', () => {
  it('retire seulement ce rendu-là', () => {
    const list = [p({}), p({ key: 'B' }), p({ versionId: 'v2' })];
    expect(removePending(list, 'v1', 'A')).toEqual([p({ key: 'B' }), p({ versionId: 'v2' })]);
  });
});

describe('freshPending — on ne relance pas éternellement', () => {
  it('oublie les rendus plus vieux que la limite', () => {
    const list = [p({ at: 0 }), p({ key: 'B', at: 900 })];
    expect(freshPending(list, 1000, 500)).toEqual([p({ key: 'B', at: 900 })]);
  });
});

describe('renderSource — un visuel ne doit jamais mentir sur la version', () => {
  it('la copie d’historique de la version d’abord : c’est son état exact, même si la frame a changé depuis', () => {
    expect(renderSource(p({ hash: 'h' }), 'copy-9', 'autre')).toEqual({ kind: 'copy', nodeId: 'copy-9' });
  });

  it('sans copie : la frame actuelle, seulement si elle n’a pas bougé depuis la capture', () => {
    expect(renderSource(p({ hash: 'h' }), undefined, 'h')).toEqual({ kind: 'live', nodeId: '1:1' });
  });

  it('sans copie et frame modifiée (ou introuvable, ou empreinte inconnue) : pas de visuel plutôt qu’un faux', () => {
    expect(renderSource(p({ hash: 'h' }), undefined, 'h2')).toEqual({ kind: 'skip' });
    expect(renderSource(p({ hash: 'h' }), undefined, undefined)).toEqual({ kind: 'skip' });
    expect(renderSource(p({}), undefined, 'h')).toEqual({ kind: 'skip' });
  });
});
