import { describe, it, expect } from 'vitest';
import {
  isTracked, setTracked, countNodes, listFrames, estimateMs, assignFloating, locateFrame, topFrames, pageFrames, groupBySection, trackedFirst, newFrames, markSeen, SEEN_KEY,
  TRACKED_KEY, MS_PER_NODE, untrackedNote, type TrackableNode,
} from './trackedFrames.js';

function fake(id: string, name: string, children: TrackableNode[] = [], data: Record<string, string> = {}): TrackableNode {
  return {
    id, name, type: 'FRAME', width: 100, height: 100, children,
    getPluginData: (k) => data[k] ?? '',
    setPluginData: (k, v) => { data[k] = v; },
  };
}

describe('isTracked / setTracked', () => {
  it('un nœud vierge n\'est pas suivi (rien n\'est suivi par défaut)', () => {
    expect(isTracked(fake('a', 'A'))).toBe(false);
  });

  it('setTracked(true) puis isTracked → true', () => {
    const n = fake('a', 'A');
    setTracked(n, true);
    expect(n.getPluginData(TRACKED_KEY)).toBe('1');
    expect(isTracked(n)).toBe(true);
  });

  it('setTracked(false) efface la marque', () => {
    const n = fake('a', 'A');
    setTracked(n, true);
    setTracked(n, false);
    expect(isTracked(n)).toBe(false);
  });
});

// Ne plus suivre est un choix volontaire et visible : qui, et quand, reste écrit sur la frame.
describe('setTracked — qui a retiré le suivi, et quand', () => {
  it('retirer note l’auteur et la date ; la liste les montre', () => {
    const n = fake('a', 'A');
    setTracked(n, true);
    setTracked(n, false, { by: 'Marc', at: '2026-12-09T10:00:00Z' });
    expect(listFrames([n])[0].untracked).toEqual({ by: 'Marc', at: '2026-12-09T10:00:00Z' });
  });
  it('suivre à nouveau efface la note', () => {
    const n = fake('a', 'A');
    setTracked(n, false, { by: 'Marc', at: '2026-12-09T10:00:00Z' });
    setTracked(n, true);
    expect(listFrames([n])[0].untracked).toBeUndefined();
  });
  it('frame jamais suivie : aucune note', () => {
    expect(listFrames([fake('a', 'A')])[0].untracked).toBeUndefined();
  });
});

describe('countNodes', () => {
  it('compte le nœud et tous ses descendants', () => {
    const tree = fake('f', 'F', [fake('a', 'A', [fake('a1', 'A1')]), fake('b', 'B')]);
    expect(countNodes(tree)).toBe(4);
  });

  it('un nœud sans enfant compte pour 1', () => {
    expect(countNodes(fake('solo', 'Solo'))).toBe(1);
  });
});

describe('listFrames', () => {
  it('liste toutes les frames, suivies ou non, dans l’ordre du panneau Calques de Figma', () => {
    // page.children va du dessous vers le dessus ; le panneau Calques affiche le dessus en premier.
    const a = fake('a', 'Accueil');
    const b = fake('b', 'Panier');
    setTracked(a, true);
    const out = listFrames([a, b]);
    expect(out.map(f => [f.id, f.tracked])).toEqual([['b', false], ['a', true]]);
  });

  it('ne compte les nœuds QUE pour les frames suivies (la liste doit rester instantanée)', () => {
    const a = fake('a', 'Accueil', [fake('x', 'X'), fake('y', 'Y')]);
    const b = fake('b', 'Panier', [fake('z', 'Z')]);
    setTracked(a, true);
    const out = listFrames([a, b]);
    expect(out.find(f => f.id === 'a')?.nodes).toBe(3); // a + x + y
    expect(out.find(f => f.id === 'b')?.nodes).toBe(0); // non suivie → pas traversée
  });
});

describe('estimateMs', () => {
  it('somme les nœuds des frames suivies × le taux mesuré', () => {
    const frames = [
      { id: 'a', key: 'a', name: 'A', type: 'FRAME', tracked: true,  nodes: 100 },
      { id: 'b', key: 'b', name: 'B', type: 'FRAME', tracked: false, nodes: 0 },
      { id: 'c', key: 'c', name: 'C', type: 'FRAME', tracked: true,  nodes: 50 },
    ];
    expect(estimateMs(frames)).toBe(150 * MS_PER_NODE);
  });

  it('aucune frame suivie → 0', () => {
    expect(estimateMs([{ id: 'a', key: 'a', name: 'A', type: 'FRAME', tracked: false, nodes: 0 }])).toBe(0);
  });
});

// ─── Éléments « flottants » ──────────────────────────────────────────────────
// Un collage sans frame sélectionnée pose l'élément sur la PAGE, souvent au même endroit :
// visuellement il est toujours « dans » la frame, mais la capture ne traverse que les
// frames suivies → il serait signalé supprimé. On le rattache à la frame suivie qu'il
// recouvre (son centre y tombe), pour qu'il reste capturé.

describe('assignFloating', () => {
  const box = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h });
  const home = box('home', 0, 0, 428, 926);
  const about = box('about', 500, 0, 428, 926);

  it('élément dont le centre tombe dans une frame suivie → rattaché à elle', () => {
    expect(assignFloating([box('g', 179, 0, 70, 70)], [home, about]).get('g')).toBe('home');
  });

  it('élément hors de toute frame suivie → non rattaché', () => {
    expect(assignFloating([box('g', 1000, 1000, 70, 70)], [home, about]).has('g')).toBe(false);
  });

  it('centre dans la frame même s\'il déborde → rattaché', () => {
    expect(assignFloating([box('g', 380, 100, 70, 70)], [home, about]).get('g')).toBe('home');
  });

  it('élément au moins aussi grand que la frame (autre écran, fond) → non rattaché', () => {
    expect(assignFloating([box('bg', -10, -10, 450, 950)], [home]).has('bg')).toBe(false);
  });

  it('frames suivies qui se chevauchent → la plus haute (dernière dans l\'ordre des calques)', () => {
    const over = box('over', 0, 0, 300, 300);
    expect(assignFloating([box('g', 10, 10, 20, 20)], [home, over]).get('g')).toBe('over');
  });
});

// Clé de navigation d'une frame (Phase 3) : son dg_id (el_uid) s'il existe, sinon son id.
// Lister ne doit RIEN écrire dans le fichier (pas de stamp à l'énumération).
describe('listFrames — clé', () => {
  it('key = el_uid si présent, sinon id ; aucune écriture', () => {
    let writes = 0;
    const node = (id: string, data: Record<string, string>): TrackableNode => ({
      id, name: id, type: 'FRAME', width: 1, height: 1, children: [],
      getPluginData: (k) => data[k] ?? '',
      setPluginData: () => { writes++; },
    });
    const out = listFrames([node('1:1', { el_uid: 'DG-A', el_owner: '1:1' }), node('1:2', {})]);
    expect(out.map(f => f.key)).toEqual(['1:2', 'DG-A']);
    expect(writes).toBe(0);
  });
});

// Frame dupliquée (Ctrl+D) : le double copie le pluginData, donc l'el_uid de l'original, avec
// un propriétaire (el_owner) différent. Sa clé ne doit PAS être celle de l'original, sinon la
// liste lui attribuerait l'historique de l'original.
describe('listFrames — frame dupliquée', () => {
  it('el_uid pris seulement si la frame en est propriétaire ; sinon son id', () => {
    const node = (id: string, data: Record<string, string>): TrackableNode => ({
      id, name: id, type: 'FRAME', width: 1, height: 1, children: [],
      getPluginData: (k) => data[k] ?? '', setPluginData: () => {},
    });
    const out = listFrames([
      node('1:1', { el_uid: 'DG-A', el_owner: '1:1' }),
      node('1:9', { el_uid: 'DG-A', el_owner: '1:1' }), // la copie
    ]);
    expect(out.map(f => f.key)).toEqual(['1:9', 'DG-A']);
  });
});

describe('locateFrame — « Voir sur le canvas »', () => {
  const page = (id: string, name: string, children: TrackableNode[]) => fake(id, name, children);
  it('retrouve la frame par son id sur une autre page que la courante', () => {
    const pages = [page('p1', 'Accueil', [fake('1:1', 'Hero')]), page('p2', 'Panier', [fake('2:1', 'Checkout')])];
    expect(locateFrame(pages, '2:1')).toMatchObject({ page: { id: 'p2' }, node: { id: '2:1' } });
  });
  it('retrouve la frame par son dg_id quand elle le possède', () => {
    const f = fake('3:1', 'Card', [], { el_uid: 'uid-9', el_owner: '3:1' });
    expect(locateFrame([page('p1', 'A', [f])], 'uid-9')?.node.id).toBe('3:1');
  });
  it("ignore les pages techniques dg/ (clones d'historique portant le même dg_id)", () => {
    const clone = fake('9:9', 'Card', [], { el_uid: 'uid-9', el_owner: '9:9' });
    expect(locateFrame([page('h', 'dg/_history', [clone])], 'uid-9')).toBeNull();
  });
  it('frame supprimée → null', () => {
    expect(locateFrame([page('p1', 'A', [fake('1:1', 'Hero')])], 'absente')).toBeNull();
  });
});


describe('untrackedNote — texte court sur la ligne de la frame', () => {
  it('« retirée par Marc · il y a … »', () => {
    expect(untrackedNote({ by: 'Marc', at: new Date(Date.now() - 2 * 3600_000).toISOString() })).toMatch(/^retirée par Marc · /);
  });
});

// Mise en avant : calque cliqué dans le canvas (ou dans le panneau Calques) → sa frame de premier niveau.
describe('topFrames — calque cliqué dans le canvas → sa frame de premier niveau', () => {
  type N = { id: string; parent: N | null };
  const page: N = { id: 'page', parent: null };
  const frame: N = { id: 'f', parent: page };
  const child: N = { id: 'c', parent: frame };
  const deep: N = { id: 'd', parent: child };
  it('remonte jusqu’à la frame, sans doublon', () => {
    expect(topFrames([deep, child, frame], 'page').map(n => n.id)).toEqual(['f']);
  });
  it('hors de la page courante → ignoré', () => {
    const x: N = { id: 'x', parent: { id: 'autre', parent: null } };
    expect(topFrames([x], 'page')).toEqual([]);
  });
});

// Sections : une section n'est jamais suivie ; ses frames le sont, une à une (bug réel :
// la section « Nouveau CV » d'Aurèle, 16 324 × 6 057 px, capturée comme une seule frame).
describe('sections — leurs frames sont suivies, pas elles', () => {
  const section = (id: string, name: string, children: TrackableNode[]): TrackableNode => ({ ...fake(id, name, children), type: 'SECTION' });
  const tree = () => [fake('a', 'A'), section('s', 'CV', [fake('b', 'B'), section('t', 'Annexes', [fake('c', 'C')])]), fake('d', 'D')];

  it('pageFrames : les sections sont remplacées par leurs frames (sections imbriquées comprises)', () => {
    expect(pageFrames(tree()).map(n => n.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('pageFrames withSections : garde aussi les sections (une section suivie avant reste « sur la page »)', () => {
    expect(pageFrames(tree(), true).map(n => n.id)).toEqual(['a', 's', 'b', 't', 'c', 'd']);
  });
  it('listFrames : ordre du panneau Calques, chaque frame porte sa section', () => {
    expect(listFrames(tree()).map(f => [f.id, f.section?.name ?? null])).toEqual([
      ['d', null], ['c', 'Annexes'], ['b', 'CV'], ['a', null],
    ]);
  });
  it('topFrames : un calque cliqué dans une frame de section met en avant la frame, pas la section', () => {
    type N = { id: string; type: string; parent: N | null };
    const page: N = { id: 'page', type: 'PAGE', parent: null };
    const sec: N = { id: 's', type: 'SECTION', parent: page };
    const frame: N = { id: 'f', type: 'FRAME', parent: sec };
    const child: N = { id: 'c', type: 'RECTANGLE', parent: frame };
    expect(topFrames([child], 'page').map(n => n.id)).toEqual(['f']);
    expect(topFrames([sec], 'page')).toEqual([]); // la section elle-même : rien à mettre en avant
  });
  it('locateFrame : retrouve une frame rangée dans une section', () => {
    expect(locateFrame([fake('p1', 'Page', tree())], 'c')?.node.id).toBe('c');
  });
});

describe('groupBySection — en-têtes de la liste', () => {
  const e = (id: string, section?: string) => ({ id, key: id, name: id, type: 'FRAME', tracked: false, nodes: 0, ...(section ? { section: { id: section, name: section } } : {}) });
  it('regroupe les frames consécutives d’une même section ; hors section : groupe sans en-tête', () => {
    const groups = groupBySection([e('d'), e('c', 'S'), e('b', 'S'), e('a')]);
    expect(groups.map(g => [g.section?.name ?? null, g.frames.map(f => f.id)])).toEqual([
      [null, ['d']], ['S', ['c', 'b']], [null, ['a']],
    ]);
  });
  it('liste vide → aucun groupe', () => expect(groupBySection([])).toEqual([]));
});

describe('trackedFirst — frames suivies en haut de la liste', () => {
  const e = (key: string, section?: string) => ({ key, ...(section ? { section: { id: section, name: section } } : {}) });
  const keys = (fs: Array<{ key: string }>) => fs.map(f => f.key);

  it('suivies d\'abord, ordre des calques gardé dans chaque groupe', () => {
    expect(keys(trackedFirst([e('a'), e('b'), e('c'), e('d')], new Set(['c', 'a'])))).toEqual(['a', 'c', 'b', 'd']);
  });

  it('une section reste un bloc : le tri se fait à l\'intérieur', () => {
    const fs = [e('a'), e('s1', 'S'), e('s2', 'S'), e('b')];
    expect(keys(trackedFirst(fs, new Set(['s2', 'b'])))).toEqual(['a', 's2', 's1', 'b']);
  });

  it('rien de suivi → ordre inchangé', () => {
    expect(keys(trackedFirst([e('a'), e('b')], new Set()))).toEqual(['a', 'b']);
  });
});

// Frame créée en cours de route : signalée à la capture, une seule fois (cf. Home, question avant capture).
describe('newFrames / markSeen — nouvelles frames depuis la dernière capture', () => {
  const page = () => {
    const a = fake('a', 'A', [], { [TRACKED_KEY]: '1' });
    const b = fake('b', 'B');
    return { a, b };
  };

  it('page jamais capturée (aucun repère) → rien de nouveau : le choix se fait dans la liste', () => {
    const { a, b } = page();
    expect(newFrames([a, b])).toEqual([]);
  });

  it('après une capture, une frame créée ensuite est nouvelle ; les autres non', () => {
    const { a, b } = page();
    markSeen([a, b]);
    const c = fake('c', 'Checkout');
    expect(newFrames([a, b, c]).map(n => n.id)).toEqual(['c']);
  });

  it('une fois vue (capturée sans la suivre), elle n\'est plus redemandée', () => {
    const { a, b } = page();
    markSeen([a, b]);
    const c = fake('c', 'Checkout');
    markSeen([a, b, c]);
    expect(newFrames([a, b, c])).toEqual([]);
  });

  it('Ctrl+D : la copie hérite du repère mais pas de l\'id → nouvelle', () => {
    const { a, b } = page();
    markSeen([a, b]);
    const dup = fake('d', 'B copie', [], { [SEEN_KEY]: 'b' });
    expect(newFrames([a, b, dup]).map(n => n.id)).toEqual(['d']);
  });

  it('retirée du suivi exprès, ou déjà suivie → jamais nouvelle ; un calque isolé non plus', () => {
    const { a, b } = page();
    markSeen([a, b]);
    const retiree = fake('r', 'R', [], { dg_untracked: JSON.stringify({ by: 'Hardi', at: '2026-12-10T00:00:00Z' }) });
    const suivie = fake('s', 'S', [], { [TRACKED_KEY]: '1' });
    const rect = { ...fake('x', 'Rectangle 3'), type: 'RECTANGLE' };
    expect(newFrames([a, b, retiree, suivie, rect])).toEqual([]);
  });
});

describe('listFrames — marque « Nouvelle »', () => {
  it('une frame apparue depuis la dernière capture est marquée ; dans une section aussi', () => {
    const a = fake('a', 'A', [], { [TRACKED_KEY]: '1' });
    markSeen([a]);
    const c = fake('c', 'Checkout');
    const s = { ...fake('s', 'Section', [fake('p', 'Paiement')]), type: 'SECTION' };
    const fresh = listFrames([a, c, s]).filter(f => f.fresh).map(f => f.id);
    expect(fresh.sort()).toEqual(['c', 'p']);
  });
});
