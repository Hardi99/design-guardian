import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FigmaSnapshot } from '../types';
import { restorePage, tryRestoreFromClone, exportRender, HISTORY_PAGE } from './history';

// Faux Figma minimal : un clone reçoit de NOUVEAUX ids mais garde les données de plugin.
let nextId = 0;
class FakeNode {
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  locked = false;
  x = 0; y = 0;
  selection: FakeNode[] = [];
  constructor(public id: string, public type: string, public name: string, public data: Record<string, string> = {}, children: FakeNode[] = []) {
    children.forEach(c => this.appendChild(c));
  }
  getPluginData(k: string) { return this.data[k] ?? ''; }
  setPluginData(k: string, v: string) { this.data[k] = v; }
  insertChild(i: number, c: FakeNode) { c.parent?.detach(c); c.parent = this; this.children.splice(i, 0, c); }
  appendChild(c: FakeNode) { this.insertChild(this.children.length, c); }
  detach(c: FakeNode) { this.children = this.children.filter(x => x !== c); }
  remove() { this.parent?.detach(this); this.parent = null; }
  clone(): FakeNode { return new FakeNode(`clone-${++nextId}`, this.type, this.name, { ...this.data }, this.children.map(c => c.clone())); }
  async loadAsync() { /* page déjà chargée */ }
}

const layer = (id: string, uid: string, owner = id) => new FakeNode(id, 'RECTANGLE', uid, { el_uid: uid, el_owner: owner });
const uids = (n: FakeNode) => n.children.map(c => c.getPluginData('el_uid'));

function setup(frames: FakeNode[], copy: FakeNode) {
  const page = new FakeNode('0:1', 'PAGE', 'Page', {}, frames);
  const root = new FakeNode('0:0', 'DOCUMENT', 'Doc', {}, [page, new FakeNode('0:2', 'PAGE', HISTORY_PAGE, {}, [copy])]);
  const find = (id: string, n: FakeNode = root): FakeNode | null =>
    n.id === id ? n : n.children.reduce<FakeNode | null>((hit, c) => hit ?? find(id, c), null);
  vi.stubGlobal('figma', {
    root, currentPage: page, getNodeByIdAsync: async (id: string) => find(id),
    commitUndo: () => {}, ui: { postMessage: () => {} },
  });
  return page;
}

// Copie d'historique de la frame FRAME (id d'origine « old »), avec un calque TITRE.
const frameCopy = () => new FakeNode('copy', 'FRAME', 'Accueil',
  { el_uid: 'FRAME', el_owner: 'old', dg_history_asset: 'FRAME', dg_history_versions: '["v1"]', dg_history_vnum: '1' },
  [layer('copy-t', 'TITRE', 'old-t')]);
const snapshot = { figmaNodeId: '0:1', root: { id: '0:1', type: 'PAGE', children: [{ id: 'old', dg_id: 'FRAME' }] } } as unknown as FigmaSnapshot;

beforeEach(() => { nextId = 0; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('restorePage — frame coupée-collée, pas encore recapturée', () => {
  it('remplace la frame collée au lieu d’ajouter un double', async () => {
    const pasted = new FakeNode('new', 'FRAME', 'Accueil', { el_uid: 'FRAME', el_owner: 'old' }, [layer('new-t', 'TITRE', 'old-t')]);
    const page = setup([pasted], frameCopy());
    await restorePage('v1', snapshot, 'FRAME');
    expect(page.children.map(c => c.id)).not.toContain('new');
    expect(page.children).toHaveLength(1);
    expect(page.children[0].getPluginData('el_uid')).toBe('FRAME');
  });

  it('original et double (Ctrl+D) présents : seul l’original est remplacé', async () => {
    const original = new FakeNode('old', 'FRAME', 'Accueil', { el_uid: 'FRAME', el_owner: 'old' });
    const double = new FakeNode('dup', 'FRAME', 'Accueil', { el_uid: 'FRAME', el_owner: 'old' });
    const page = setup([double, original], frameCopy());
    await restorePage('v1', snapshot, 'FRAME');
    const ids = page.children.map(c => c.id);
    expect(ids).toContain('dup');
    expect(ids).not.toContain('old');
    expect(ids).toHaveLength(2);
  });
});

describe('tryRestoreFromClone — anciennes itérations', () => {
  const oldCopy = () => new FakeNode('copy', 'FRAME', 'Accueil',
    { el_uid: 'FRAME', el_owner: 'old', dg_history_asset: 'FRAME', dg_history_version: 'v1' },
    [layer('c1', 'LOGO', 'o1'), layer('c2', 'BOUTON', 'o2'), layer('c3', 'TITRE', 'o3')]);

  it('chaque calque garde sa propre identité, même si un calque a été supprimé depuis', () => {
    const live = new FakeNode('old', 'FRAME', 'Accueil', { el_uid: 'FRAME', el_owner: 'old' }, [layer('o2', 'BOUTON'), layer('o3', 'TITRE')]);
    const page = setup([live], oldCopy());
    expect(tryRestoreFromClone('v1')).toBe(true);
    const [fresh] = page.children;
    expect(page.children).toHaveLength(1);
    expect(uids(fresh)).toEqual(['LOGO', 'BOUTON', 'TITRE']);
    expect([fresh, ...fresh.children].every(n => n.getPluginData('el_owner') === n.id)).toBe(true);
  });

  it('frame supprimée depuis : elle revient et possède son identité', () => {
    const page = setup([], oldCopy());
    expect(tryRestoreFromClone('v1')).toBe(true);
    const [fresh] = page.children;
    expect(fresh.getPluginData('el_uid')).toBe('FRAME');
    expect(fresh.getPluginData('el_owner')).toBe(fresh.id);
  });
});

// Poids réels (Ko) mesurés dans Figma le 2026-12-24 sur des frames 2480 × 3508.
describe('exportRender — échelle du PNG', () => {
  async function scaleFor(png: Record<number, number>) {
    vi.stubGlobal('figma', { base64Encode: () => 'b64' });
    const scales: number[] = [];
    const node = { exportAsync: async (s: { format: string; constraint?: { value: number } }) => {
      if (s.format === 'SVG') return new Uint8Array(3_000 * 1024); // trop lourd : PNG
      scales.push(s.constraint!.value);
      return new Uint8Array(png[s.constraint!.value] * 1024);
    } };
    expect((await exportRender(node as unknown as SceneNode))?.kind).toBe('png');
    return scales[scales.length - 1];
  }

  it('grande frame avec photo (×1 = 980 Ko) : gardée en ×1, pas réduite de moitié', async () => {
    expect(await scaleFor({ 2: 2464, 1: 980, 0.5: 395 })).toBe(1);
  });
  it('grande frame sans photo (×2 = 1127 Ko) : gardée en ×2', async () => {
    expect(await scaleFor({ 2: 1127, 1: 514, 0.5: 200 })).toBe(2);
  });
  it('×1 encore trop lourd : ×0,5', async () => {
    expect(await scaleFor({ 2: 6000, 1: 2000, 0.5: 700 })).toBe(0.5);
  });
});
