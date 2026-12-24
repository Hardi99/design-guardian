import { describe, it, expect } from 'vitest';
import { historyEntries, afterCapture, isIteration, iterationsOf, activeFilter, latestIteration, defaultChip } from './history.js';
import type { Version } from './store.js';

type St = 'initial' | 'modified' | 'unchanged';
const v = (n: number, frames: Array<[string, St]>, extra: Partial<Version> = {}): Version => ({
  id: `v${n}`, version_number: n, branch_name: 'main', parent_id: n === 1 ? null : `v${n - 1}`, status: 'draft',
  ai_summary: null, created_at: `2026-12-0${n}`, author_name: null, author_avatar_url: null,
  frames: frames.map(([name, status]) => ({ key: `k-${name}`, id: `id-${name}`, name, frame: { w: 1, h: 1 }, status, changes: status === 'modified' ? 1 : 0 })),
  total_changes: n === 1 ? 0 : frames.filter(f => f[1] === 'modified').length,
  ...extra,
});

const shape = (e: ReturnType<typeof historyEntries>[number]) =>
  e.kind === 'iteration' ? `#${e.version.version_number}` : `${e.text} (#${e.version.version_number})`;

describe('historyEntries', () => {
  const v1 = v(1, [['Accueil', 'initial']]);
  const v2 = v(2, [['Accueil', 'modified']]);
  const v3 = v(3, [['Accueil', 'unchanged'], ['Profil', 'initial']]);
  const v4 = v(4, [['Accueil', 'unchanged'], ['Profil', 'unchanged']]);

  // Bug réel (10/12) : une frame ajoutée sur une page déjà capturée n'était qu'un repère (diff « Rendu indisponible »),
  // alors que la même frame capturée avec la page était une itération. Sa 1re capture est une itération, partout.
  it('itérations (dont l’entrée d’une frame dans le suivi), capture vide masquée ; récent en haut', () => {
    expect(historyEntries([v1, v2, v3, v4], null).map(shape)).toEqual(['#3', '#2', '#1']);
  });

  it('version sans analyse (ancienne) : toujours une itération', () => {
    const old = v(2, [], { total_changes: null, frames: null });
    expect(historyEntries([v1, old], null).map(shape)).toEqual(['#2', '#1']);
  });

  // Ne plus suivre est un réglage (noté sur la frame), jamais un repère de l'historique.
  it('changement + frame retirée du suivi : l’itération seule ; frame supprimée : repère', () => {
    const v5 = v(5, [['Accueil', 'modified']], { scope_out: [{ id: 'id-Brouillon', name: 'Brouillon' }] });
    expect(historyEntries([v1, v5], null).map(shape)).toEqual(['#5', '#1']);
    const v6 = v(6, [['Accueil', 'modified']], { scope_out: [{ id: 'id-Brouillon', name: 'Brouillon', deleted: true }] });
    expect(historyEntries([v1, v6], null).map(shape)).toEqual(['#6', 'Supprimée de la page : Brouillon (#6)', '#1']);
  });

  it('plusieurs frames entrées : une itération qui les touche toutes', () => {
    const v2b = v(2, [['Accueil', 'unchanged'], ['A', 'initial'], ['B', 'initial']]);
    expect(historyEntries([v1, v2b], null).map(shape)).toEqual(['#2', '#1']);
    const e = historyEntries([v1, v2b], null)[0];
    expect(e.kind === 'iteration' && e.frames.map(f => f.name)).toEqual(['A', 'B']);
  });

  // Couper-coller : nouvel id Figma, même clé (dg_id). Le repère suit la clé.
  it('filtre : repère retrouvé par la clé après un couper-coller', () => {
    const v5 = v(5, [['Accueil', 'modified']], { scope_out: [{ id: 'ancien-id', key: 'k-Brouillon', name: 'Brouillon', deleted: true }] });
    expect(historyEntries([v1, v5], { key: 'k-Brouillon', id: 'nouvel-id' }).map(shape)).toEqual(['Supprimée de la page : Brouillon (#5)']);
  });

  it('filtre : la frame supprimée garde son repère (par id)', () => {
    const v5 = v(5, [['Accueil', 'modified']], { scope_out: [{ id: 'id-Brouillon', name: 'Brouillon', deleted: true }] });
    expect(historyEntries([v1, v5], { key: 'k-Brouillon', id: 'id-Brouillon' }).map(shape)).toEqual(['Supprimée de la page : Brouillon (#5)']);
  });

  it('entrée, sortie et suppression dans la même capture : l’itération et le repère de suppression', () => {
    const v6 = v(6, [['Accueil', 'unchanged'], ['Profil', 'initial']], {
      scope_out: [{ id: 'id-Brouillon', name: 'Brouillon' }, { id: 'id-Vieux', name: 'Vieux', deleted: true }],
    });
    expect(historyEntries([v1, v6], null).map(shape))
      .toEqual(['#6', 'Supprimée de la page : Vieux (#6)', '#1']);
  });

  it('filtre : seules les itérations de la frame, numéros de page inchangés', () => {
    const p1 = v(1, [['Accueil', 'initial'], ['Panier', 'initial']]);
    const p2 = v(2, [['Accueil', 'modified'], ['Panier', 'unchanged']]);
    const p3 = v(3, [['Accueil', 'unchanged'], ['Panier', 'modified']]);
    const entries = historyEntries([p1, p2, p3], { key: 'k-Panier', id: 'id-Panier' });
    expect(entries.map(shape)).toEqual(['#3', '#1']);
    const first = entries[0];
    expect(first.kind === 'iteration' && first.frames.map(f => f.name)).toEqual(['Panier']);
  });

  it('filtre : l’entrée de la frame dans le suivi est son itération de départ', () => {
    expect(historyEntries([v1, v2, v3], { key: 'k-Profil', id: 'id-Profil' }).map(shape)).toEqual(['#3']);
  });

  it('itération sans filtre : frames touchées seulement (pas les inchangées)', () => {
    const e = historyEntries([v1, v(2, [['Accueil', 'modified'], ['Panier', 'unchanged']])], null)[0];
    expect(e.kind === 'iteration' && e.frames.map(f => f.name)).toEqual(['Accueil']);
  });
});

describe('isIteration / iterationsOf', () => {
  const v1 = v(1, [['Accueil', 'initial']]);
  const v2 = v(2, [['Accueil', 'modified']]);
  const v3 = v(3, [['Accueil', 'unchanged'], ['Profil', 'initial']]);
  const v4 = v(4, [['Accueil', 'unchanged'], ['Profil', 'unchanged']]);

  it('les captures vides ne sont pas des itérations ; l’entrée d’une frame en est une', () => {
    expect([v1, v2, v3, v4].map(isIteration)).toEqual([true, true, true, false]);
  });

  it('itérations dans l’ordre ancien → récent, filtrables', () => {
    expect(iterationsOf([v1, v2, v3, v4], null).map(x => x.id)).toEqual(['v1', 'v2', 'v3']);
    expect(iterationsOf([v1, v2, v3], { key: 'k-Profil', id: 'id-Profil' }).map(x => x.id)).toEqual(['v3']);
  });
});

describe('activeFilter — le filtre ne survit pas à sa puce', () => {
  const A = { key: 'A', id: 'a' };
  it('liste des frames pas encore reçue : on garde le filtre', () => {
    expect(activeFilter(A, null)).toBe(A);
  });
  it('appliqué seulement si sa puce est affichée (au moins 2 frames suivies)', () => {
    expect(activeFilter(A, ['A', 'B'])).toBe(A);
    expect(activeFilter(A, ['B', 'C'])).toBeNull();
    expect(activeFilter(A, ['A'])).toBeNull();
    expect(activeFilter(A, [])).toBeNull();
    expect(activeFilter(null, ['A', 'B'])).toBeNull();
  });
});

describe('latestIteration — la carte résumé ouvre la dernière vraie itération', () => {
  it('ignore une capture vide ou un simple changement de suivi', () => {
    const vs = [v(1, [['A', 'initial']]), v(2, [['A', 'modified']]), v(3, [['A', 'unchanged']])];
    expect(latestIteration(vs)?.id).toBe('v2');
    expect(latestIteration([])).toBeNull();
  });
});

// Plus de vue mélangée : une puce est toujours choisie quand il y en a.
describe('defaultChip — la puce choisie quand aucune ne l’a été', () => {
  const chips = [{ key: 'k-Accueil', id: 'id-Accueil' }, { key: 'k-Profil', id: 'id-Profil' }, { key: 'k-Aide', id: 'id-Aide' }];
  const hist = [v(1, [['Accueil', 'initial'], ['Profil', 'initial']]), v(2, [['Accueil', 'unchanged'], ['Profil', 'modified']]), v(3, [['Accueil', 'unchanged'], ['Profil', 'unchanged']])];
  // La sélection sur le canvas ne change pas la puce (choix du designer).
  it('la dernière frame qui a changé', () => expect(defaultChip(chips, hist)).toBe(chips[1]));
  it('aucune frame n’a encore changé : la 1re puce', () => expect(defaultChip(chips, [])).toBe(chips[0]));
  it('moins de 2 puces : pas de puce', () => expect(defaultChip(chips.slice(0, 1), hist)).toBeNull());
});

describe('afterCapture — ◀▶ de Comparer juste après une capture', () => {
  const at = (n: number) => ({ id: `v${n}`, version_number: n, branch_name: 'main', parent_id: n > 1 ? `v${n - 1}` : null, total_changes: 1, frames: [] }) as unknown as Version;
  it('la nouvelle itération suit les précédentes : ◀ est possible', () => {
    expect(iterationsOf(afterCapture([at(1), at(2)], at(3)), null).map(x => x.id)).toEqual(['v1', 'v2', 'v3']);
  });
  it('déjà dans la liste (rechargée entre-temps) : pas de double', () => {
    expect(afterCapture([at(1), at(2)], at(2)).map(x => x.id)).toEqual(['v1', 'v2']);
  });
  it('autre branche : ignorée', () => {
    expect(afterCapture([{ ...at(1), branch_name: 'essai' }], at(2)).map(x => x.id)).toEqual(['v2']);
  });
});
