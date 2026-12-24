import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { NodeSnapshot } from '../types';
import { applyFullSnapshot, flattenSnapshot } from './apply';
import { extractSnapshot } from './extract';
import { alignOnLive } from '../restoreDiff';

// Faux calque qui suit la géométrie de Figma : relativeTransform est relatif au premier conteneur
// qui n'est ni un groupe ni une opération booléenne ; rotation = atan2(-m10, m00) ; dans un
// auto-layout, la position est calculée par Figma (seule la rotation s'écrit).
type M = [[number, number, number], [number, number, number]];
const mul = (a: M, b: M): M => [0, 1].map(r => [0, 1, 2].map(c => a[r][0] * b[0][c] + a[r][1] * b[1][c] + (c === 2 ? a[r][2] : 0))) as unknown as M;
const RAD = Math.PI / 180;

class Layer {
  parent: Layer | null = null;
  rel: M;
  layoutMode = 'NONE'; layoutPositioning = 'AUTO';
  opacity = 1; visible = true; fills: unknown[] = []; strokes: unknown[] = []; effects: unknown[] = [];
  private data: Record<string, string>;
  constructor(public id: string, public type: string, x: number, y: number, public width: number, public height: number, public children: Layer[] = []) {
    this.rel = [[1, 0, x], [0, 1, y]];
    this.data = { el_uid: `uid-${id}`, el_owner: id };
    children.forEach(c => { c.parent = this; });
  }
  get name() { return this.id; }
  getPluginData(k: string) { return this.data[k] ?? ''; }
  setPluginData(k: string, v: string) { this.data[k] = v; }
  private get container(): Layer | null {
    let p = this.parent;
    while (p && (p.type === 'GROUP' || p.type === 'BOOLEAN_OPERATION')) p = p.parent;
    return p;
  }
  private get inFlow() { return !!this.parent && this.parent.layoutMode !== 'NONE' && this.layoutPositioning === 'AUTO'; }
  get absoluteTransform(): M { return this.container ? mul(this.container.absoluteTransform, this.rel) : this.rel; }
  get relativeTransform(): M { return this.rel; }
  set relativeTransform(m: M) { this.rel = this.inFlow ? [[m[0][0], m[0][1], this.rel[0][2]], [m[1][0], m[1][1], this.rel[1][2]]] : m; }
  get x() { return this.rel[0][2]; }
  set x(v: number) { if (!this.inFlow) this.rel = [[this.rel[0][0], this.rel[0][1], v], this.rel[1]]; }
  get y() { return this.rel[1][2]; }
  set y(v: number) { if (!this.inFlow) this.rel = [this.rel[0], [this.rel[1][0], this.rel[1][1], v]]; }
  get rotation() { return Math.atan2(-this.rel[1][0], this.rel[0][0]) / RAD; }
  set rotation(d: number) { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); this.rel = [[c, s, this.x], [-s, c, this.y]]; }
  resize(w: number, h: number) { this.width = w; this.height = h; }
}

const all = (n: Layer): Layer[] => [n, ...n.children.flatMap(all)];
const pose = (n: Layer) => all(n).map(l => ({ id: l.id, m: l.absoluteTransform.flat().map(v => Math.round(v * 10) / 10 + 0), w: l.width, h: l.height }));

/** Capture l'état, applique `change`, restaure sans copie : tout doit revenir au même endroit. */
async function roundTrip(root: Layer, change: () => void) {
  const node = root as unknown as SceneNode;
  const snap = extractSnapshot(node);
  const before = pose(root);
  change();
  expect(pose(root)).not.toEqual(before);
  const curr = new Map<string, NodeSnapshot>();
  const live = extractSnapshot(node);
  flattenSnapshot(live, curr);
  const result = await applyFullSnapshot(node, alignOnLive(snap, live.x, live.y), curr, true);
  expect(result.skipped).toBe(0);
  return { before, after: pose(root) };
}

beforeEach(() => { vi.stubGlobal('figma', { mixed: Symbol('mixed') }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('restauration sans copie — position et rotation', () => {
  // Cas réel test_oral_5 #2 : cadre du logo retourné, l'image qu'il contient suit.
  const page = () => {
    const image = new Layer('image', 'RECTANGLE', 95, 7, 230, 88);
    const logo = new Layer('logo', 'FRAME', 2, 115, 424, 102, [image]);
    return { image, logo, root: new Layer('home', 'FRAME', 1000, 500, 1440, 900, [logo]) };
  };
  const turn = (l: Layer) => { l.x = 426; l.y = 217; l.rotation = 180; };

  it('cadre retourné : revient retourné, avec son contenu', async () => {
    const { logo, root } = page();
    turn(logo);
    const { before, after } = await roundTrip(root, () => { logo.x = 2; logo.y = 115; logo.rotation = 0; });
    expect(after).toEqual(before);
  });

  it('cadre remis droit alors qu’il est retourné aujourd’hui', async () => {
    const { logo, root } = page();
    const { before, after } = await roundTrip(root, () => turn(logo));
    expect(after).toEqual(before);
  });

  it('calque seul tourné de 30° : revient à 30°, pas à −30°', async () => {
    const { image, root } = page();
    image.rotation = 30;
    const { before, after } = await roundTrip(root, () => { image.rotation = 0; });
    expect(after).toEqual(before);
  });

  it('frame suivie elle-même tournée', async () => {
    const { root } = page();
    root.rotation = 15;
    const { before, after } = await roundTrip(root, () => { root.rotation = 0; });
    expect(after).toEqual(before);
  });

  it('calque déplacé dans un cadre déjà tourné', async () => {
    const { image, logo, root } = page();
    logo.rotation = 40;
    const { before, after } = await roundTrip(root, () => { image.x += 60; image.y -= 20; });
    expect(after).toEqual(before);
  });

  it('cadre déplacé alors que son contenu n’a pas bougé sur la page', async () => {
    const { image, logo, root } = page();
    const { before, after } = await roundTrip(root, () => { logo.x += 50; image.x -= 50; });
    expect(after).toEqual(before);
  });

  it('calque déplacé dans un groupe : position comptée depuis le cadre, pas depuis le groupe', async () => {
    const dot = new Layer('dot', 'ELLIPSE', 300, 200, 20, 20);
    const root = new Layer('home', 'FRAME', 1000, 500, 1440, 900, [new Layer('group', 'GROUP', 280, 180, 100, 100, [dot])]);
    const { before, after } = await roundTrip(root, () => { dot.x += 35; });
    expect(after).toEqual(before);
  });

  it('calque en miroir : il le reste, même tourné', async () => {
    const { image, root } = page();
    const c = Math.cos(20 * RAD), s = Math.sin(20 * RAD);
    image.relativeTransform = [[-c, s, 325], [s, c, 7]];
    const { before, after } = await roundTrip(root, () => { image.relativeTransform = [[-1, 0, 365], [0, 1, 7]]; });
    expect(after).toEqual(before);
  });

  it('auto-layout : la rotation revient, la position reste à Figma', async () => {
    const { image, logo, root } = page();
    logo.layoutMode = 'HORIZONTAL';
    image.rotation = 90;
    const { before, after } = await roundTrip(root, () => { image.rotation = 0; });
    expect(after).toEqual(before);
  });
});

// Cas réel test_oral_5 #2 : dégradé changé DANS un composant. Figma y verrouille la géométrie et
// les tracés, mais laisse modifier couleurs, textes, opacité, visibilité…
describe('restauration sans copie — dans un composant (instance)', () => {
  const stops = (...hex: number[]) => hex.map((v, i) => ({ position: i, color: { r: v, g: v, b: v, a: 1 } }));
  const gradient = (...hex: number[]) => [{ type: 'GRADIENT_LINEAR', visible: true, opacity: 1, gradientStops: stops(...hex), gradientTransform: [[0.6, 0.8, 0.1], [-0.8, 0.6, 0.3]] }];
  const restore = async (root: Layer, snap: NodeSnapshot) => {
    const curr = new Map<string, NodeSnapshot>();
    const live = extractSnapshot(root as unknown as SceneNode);
    flattenSnapshot(live, curr);
    return applyFullSnapshot(root as unknown as SceneNode, alignOnLive(snap, live.x, live.y), curr, true);
  };
  const lock = (l: Layer) => {
    const no = () => { throw new Error('cannot be overridden in an instance'); };
    l.resize = no;
    Object.defineProperty(l, 'relativeTransform', { get: () => l.rel, set: no });
  };
  const home = (instance: string) => {
    const rect = new Layer(`I${instance};4047:7564`, 'RECTANGLE', 0, 0, 387, 118);
    rect.fills = gradient(0.1, 0.2);
    const inst = new Layer(instance, 'INSTANCE', 20, 271, 387, 118, [rect]);
    lock(rect);
    return { rect, inst, root: new Layer('home', 'FRAME', 1000, 500, 1440, 900, [inst]) };
  };

  it('le dégradé revient, avec son placement exact', async () => {
    const { rect, root } = home('1:1');
    const snap = extractSnapshot(root as unknown as SceneNode);
    rect.fills = gradient(0.7, 0.8);
    await restore(root, snap);
    expect(rect.fills).toEqual(gradient(0.1, 0.2));
  });

  it('frame remplacée depuis (l’instance a un nouvel id) : le calque est retrouvé quand même', async () => {
    const old = home('1:1');
    const snap = extractSnapshot(old.root as unknown as SceneNode);
    const now = home('9:9');
    now.inst.setPluginData('el_uid', 'uid-1:1');
    now.rect.fills = gradient(0.7, 0.8);
    await restore(now.root, snap);
    expect(now.rect.fills).toEqual(gradient(0.1, 0.2));
  });

  it('texte et visibilité changés dans un bouton, même si une propriété est refusée', async () => {
    const label = new Layer('I1:1;5:5', 'TEXT', 8, 8, 60, 20) as Layer & Record<string, unknown>;
    Object.assign(label, { characters: 'Valider', fontSize: 14, fontName: { family: 'Inter', style: 'Regular' }, letterSpacing: { value: 0, unit: 'PIXELS' }, lineHeight: { unit: 'AUTO' }, getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }] });
    vi.stubGlobal('figma', { mixed: Symbol('mixed'), loadFontAsync: async () => {} });
    const root = new Layer('home', 'FRAME', 0, 0, 400, 400, [new Layer('1:1', 'INSTANCE', 0, 0, 100, 40, [label])]);
    const snap = extractSnapshot(root as unknown as SceneNode);
    label.characters = 'Envoyer';
    label.visible = false;
    label.opacity = 0.5;
    Object.defineProperty(label, 'opacity', { get: () => 0.5, set: () => { throw new Error('cannot be overridden'); } });
    const r = await restore(root, snap);
    expect(label.characters).toBe('Valider');
    expect(label.visible).toBe(true);
    expect(r.skipped).toBe(1);
  });

  it('géométrie verrouillée : jamais écrite, sans erreur', async () => {
    const { rect, root } = home('1:1');
    const snap = extractSnapshot(root as unknown as SceneNode);
    rect.width = 300; rect.rel = [[1, 0, 12], [0, 1, 0]];
    expect((await restore(root, snap)).skipped).toBe(0);
    expect(rect.width).toBe(300);
  });
});
