import { describe, it, expect } from 'vitest';
import { frameHistory, frameStart, frameStats, hasFrameNav, touchedFrames, cacheableDiff, defaultHomeTab, sinceLastVisit, captureLabel, deleteConfirmText, renderWaiting, homeState, captureAfterRestore, restoreTarget, restoreButton, nextValidation, diffTabs, initialTab, captureOutcome } from './frameNav.js';
import type { Version } from './store.js';

const v = (id: string, at: string, frames?: Array<[string, 'initial' | 'modified' | 'unchanged']>): Version => ({
  id, version_number: 1, branch_name: 'main', parent_id: null, status: 'draft', ai_summary: null,
  created_at: at, author_name: null, author_avatar_url: null,
  ...(frames ? { frames: frames.map(([key, status]) => ({ key, id: key, name: key, frame: { w: 1, h: 1 }, status, changes: status === 'modified' ? 1 : 0 })) } : {}),
});

describe('frameHistory', () => {
  const versions = [
    v('v1', '2026-09-01', [['A', 'initial'], ['B', 'initial']]),
    v('v2', '2026-09-02', [['A', 'unchanged'], ['B', 'modified']]),
    v('v3', '2026-09-03', [['A', 'modified'], ['B', 'unchanged']]),
  ];

  it('ne garde que les versions où la frame est apparue ou a changé', () => {
    expect(frameHistory(versions, 'A').map(x => x.id)).toEqual(['v1', 'v3']);
    expect(frameHistory(versions, 'B').map(x => x.id)).toEqual(['v1', 'v2']);
  });

  it('une frame entrée dans le suivi plus tard : son entrée est le début de son historique', () => {
    const later = [...versions, { ...v('v4', '2026-09-04', [['C', 'initial'], ['A', 'modified']]), parent_id: 'v3' }];
    expect(frameHistory(later, 'C').map(x => x.id)).toEqual(['v4']);
  });

  it('frame inconnue → historique vide', () => {
    expect(frameHistory(versions, 'Z')).toEqual([]);
  });

  it('stats : nombre de versions et date du dernier changement', () => {
    expect(frameStats(versions, 'A')).toEqual({ versions: 2, lastAt: '2026-09-03' });
    expect(frameStats(versions, 'Z')).toEqual({ versions: 0, lastAt: null });
  });
});

describe('hasFrameNav', () => {
  it('vrai dès qu\'une version porte un résumé de frames ; faux pour un asset en mode frame', () => {
    expect(hasFrameNav([v('v1', '2026-09-01', [['A', 'initial']])])).toBe(true);
    expect(hasFrameNav([v('v1', '2026-09-01')])).toBe(false);
  });
});

// Onglet « Toutes les versions » : une version de page n'a plus de rendu global ; le diff
// propose les frames touchées (nouvelles ou modifiées) pour ouvrir leur diff.
describe('touchedFrames', () => {
  it('frames nouvelles ou modifiées, jamais inchangées ; vide sans résumé', () => {
    const fs = v('v1', '2026-09-01', [['A', 'modified'], ['B', 'unchanged'], ['C', 'initial']]).frames;
    expect(touchedFrames(fs).map(f => f.key)).toEqual(['A', 'C']);
    expect(touchedFrames(undefined)).toEqual([]);
    expect(touchedFrames(null)).toEqual([]);
  });
});

// Diff d'UNE frame : « Restore » réappliquerait toute la page (restauration par frame = Phase 4).

// Juste après une capture, les rendus de frame sont encore en cours d'envoi : une réponse sans
// rendu ne doit pas être mise en cache pour toute la session.
describe('cacheableDiff', () => {
  it('ne met en cache qu\'une réponse qui a un rendu', () => {
    expect(cacheableDiff({ render_url: 'https://x' })).toBe(true);
    expect(cacheableDiff({ render_url: null })).toBe(false);
  });
});

describe('defaultHomeTab', () => {
  it('historique récent (versions avec frames) → onglet Frames', () => {
    expect(defaultHomeTab([v('v1', '2026-09-01', [['A', 'initial']])])).toBe('frames');
  });
  it('historique ancien (aucune version avec frames) → Toutes les versions', () => {
    expect(defaultHomeTab([v('v1', '2026-09-01')])).toBe('versions');
  });
});


describe('sinceLastVisit — « Depuis ta dernière visite »', () => {
  const at = (n: number, author: string, frames: Array<[string, 'initial' | 'modified' | 'unchanged']>) =>
    ({ ...v(`v${n}`, `2026-11-0${n}`, frames), version_number: n, author_name: author });
  const versions = [
    at(1, 'Léa', [['A', 'initial'], ['B', 'initial']]),
    at(2, 'Sam', [['A', 'modified'], ['B', 'unchanged']]),
    at(3, 'Léa', [['A', 'modified'], ['B', 'modified']]),
    at(4, 'Sam', [['A', 'unchanged'], ['B', 'modified']]),
  ];

  it('premier lancement (rien de vu) → pas de carte', () => {
    expect(sinceLastVisit(versions, null)).toBeNull();
  });
  it('une seule nouvelle version → pas de carte (le résumé IA habituel suffit)', () => {
    expect(sinceLastVisit(versions, 3)).toBeNull();
  });
  it('plusieurs nouvelles versions → de la dernière vue à la plus récente, frames touchées par leur dernier auteur', () => {
    const s = sinceLastVisit(versions, 1)!;
    expect([s.from.id, s.to.id, s.count]).toEqual(['v1', 'v4', 3]);
    expect(s.frames).toEqual([{ key: 'A', name: 'A', author: 'Léa' }, { key: 'B', name: 'B', author: 'Sam' }]);
  });
});

describe('captureLabel — bouton de capture', () => {
  it('dit ce qui sera capturé', () => {
    expect(captureLabel([])).toBe('Capturer');
    expect(captureLabel(['Test02'])).toBe('Capturer Test02');
    expect(captureLabel(['A', 'B', 'C'])).toBe('Capturer 3 frames');
  });
});

describe('deleteConfirmText — confirmation de suppression', () => {
  const n = (k: number) => ({ id: `v${k}`, version_number: k, parent_id: k > 1 ? `v${k - 1}` : null });
  const chain = [n(7), n(8), n(9)];
  it('version du milieu : dit à quoi la suivante sera comparée', () => {
    expect(deleteConfirmText(chain, chain[1])).toBe('Supprimer l’itération #8 ? Sa comparaison, son résumé et sa copie d’historique seront effacés. L’itération #9 sera comparée à la #7. Ton design dans Figma ne change pas.');
  });
  it('dernière version : pas de phrase sur la suivante', () => {
    expect(deleteConfirmText(chain, chain[2])).toBe('Supprimer l’itération #9 ? Sa comparaison, son résumé et sa copie d’historique seront effacés. Ton design dans Figma ne change pas.');
  });
  it('première version : la suivante devient la première', () => {
    const c = [{ id: 'v1', version_number: 1, parent_id: null }, { id: 'v2', version_number: 2, parent_id: 'v1' }];
    expect(deleteConfirmText(c, c[0])).toContain('L’itération #2 devient la première.');
  });
});

// Bug réel (12/2026) : juste après une capture, le diff affichait 1 s un écran « Première
// version » avant que l'image arrive. Tant qu'une image peut encore arriver : on attend.
// L'image attend-elle vraiment ? On suit les rendus en route (main thread), pas une horloge :
// avant, la pulsation durait 2 min après la capture, qu'un rendu soit en route ou non.
describe('renderWaiting — attendre l’image ou dire qu’elle manque', () => {
  it('chargement en cours → attendre', () => expect(renderWaiting(false, [], 'v1')).toBe(true));
  it('rendu de cette version en route → attendre', () => expect(renderWaiting(true, ['v1'], 'v1')).toBe(true));
  it('aucun rendu en route pour elle → elle manque', () => expect(renderWaiting(true, ['v2'], 'v1')).toBe(false));
});

// Accueil : « rien encore » (spinner), « vide » (premier lancement), « erreur », « prêt ».
describe('homeState', () => {
  const one = [v('v1', '2026-12-01')];
  it('pas encore de réponse → chargement', () => expect(homeState(null, null)).toBe('loading'));
  it('réponse vide → vide (premier lancement)', () => expect(homeState([], null)).toBe('empty'));
  it('erreur sans données → erreur, jamais « premier lancement »', () => {
    expect(homeState(null, 'Réseau')).toBe('error');
    expect(homeState([], 'Réseau')).toBe('error');
  });
  it('des données (même si le rafraîchissement échoue) → prêt', () => {
    expect(homeState(one, null)).toBe('ready');
    expect(homeState(one, 'Réseau')).toBe('ready');
  });
});

describe('nextValidation', () => {
  it('Validée ↔ non validée ; une ancienne « Review » devient validée', () => {
    expect(nextValidation('draft')).toBe('approved');
    expect(nextValidation('review')).toBe('approved');
    expect(nextValidation('approved')).toBe('draft');
  });
});

describe('diffTabs / initialTab', () => {
  const fs = (xs: Array<[string, 'initial' | 'modified' | 'unchanged']>) =>
    xs.map(([key, status]) => ({ key, id: key, name: key, frame: { w: 1, h: 1 }, status, changes: status === 'modified' ? 1 : 0 }));
  it('onglets : frames modifiées ou entrées dans le suivi ; à la 1re itération, toutes', () => {
    expect(diffTabs(fs([['A', 'modified'], ['B', 'unchanged'], ['C', 'initial']]), false).map(f => f.key)).toEqual(['A', 'C']);
    expect(diffTabs(fs([['A', 'initial'], ['B', 'initial']]), true).map(f => f.key)).toEqual(['A', 'B']);
  });
  it('onglet ouvert : la frame préférée si touchée, sinon la 1re', () => {
    const t = fs([['A', 'modified'], ['P', 'modified']]);
    expect(initialTab(t, { key: 'P' })?.key).toBe('P');
    expect(initialTab(t, { key: 'Z' })?.key).toBe('A');
    expect(initialTab(t, null)?.key).toBe('A');
    expect(initialTab([], null)).toBeNull();
  });
});

describe('captureOutcome', () => {
  it('rien n’a changé : pas d’itération, on dit depuis laquelle', () => {
    expect(captureOutcome({ unchanged: true, since: 5 })).toEqual({ kind: 'unchanged', since: 5 });
  });
  it('itération créée', () => {
    const version = v('v6', '2026-12-09');
    expect(captureOutcome({ version })).toEqual({ kind: 'saved', version });
  });
});

// Une restauration devient une itération, capturée tout de suite et marquée « Restauration de #N ».
describe('captureAfterRestore', () => {
  it('au moins une frame restaurée → capture portant le numéro restauré', () =>
    expect(captureAfterRestore(2, 3)).toEqual({ type: 'REQUEST_SNAPSHOT', restoredFrom: 3 }));
  it('rien de restauré → pas de capture', () => expect(captureAfterRestore(0, 3)).toBeNull());
});

// Restaurer remet ce qu'on regarde : « Avant » → l'itération précédente, « Après » → celle-ci.
describe('restoreTarget', () => {
  const cur = { id: 'v7', version_number: 7 }, prev = { id: 'v6', version_number: 6 };
  it('vue Après → l’itération ouverte', () => expect(restoreTarget(false, cur, prev)).toEqual(cur));
  it('vue Avant → l’itération précédente', () => expect(restoreTarget(true, cur, prev)).toEqual(prev));
  it('vue Avant sans précédente → rien à restaurer', () => expect(restoreTarget(true, cur, null)).toBeNull());
});

// Diff : la frame affichée vient d'entrer dans le suivi → pas d'« avant », écran de départ (comme une v1).
describe('frameStart — 1re capture de la frame affichée', () => {
  const v1 = v('v1', '2026-09-01', [['A', 'initial']]);
  const v2 = { ...v('v2', '2026-09-02', [['A', 'unchanged'], ['C', 'initial']]), parent_id: 'v1' };
  it('1re version de la page : oui', () => expect(frameStart(v1, 'A')).toBe(true));
  it('frame ajoutée plus tard : oui pour elle, non pour les autres', () => {
    expect(frameStart(v2, 'C')).toBe(true);
    expect(frameStart(v2, 'A')).toBe(false);
  });
  it('sans frame (diff de page) : seulement la 1re version', () => {
    expect(frameStart(v1, null)).toBe(true);
    expect(frameStart(v2, null)).toBe(false);
  });
});

// L'en-tête ne doit pas bouger : le bouton garde sa place, seul son état change.
describe('restoreButton', () => {
  const ready = { loaded: true, number: 5, confirming: false, applying: false };
  it('prêt → actif', () => expect(restoreButton(ready)).toEqual({ label: 'Restaurer #5', disabled: false }));
  it('chargement → même libellé, grisé', () => expect(restoreButton({ ...ready, loaded: false })).toEqual({ label: 'Restaurer #5', disabled: true }));
  it('confirmation ouverte → à sa place, grisé', () => expect(restoreButton({ ...ready, confirming: true })).toEqual({ label: 'Restaurer #5', disabled: true }));
  it('restauration en cours → grisé', () => expect(restoreButton({ ...ready, applying: true })).toEqual({ label: 'Restauration…', disabled: true }));
});
