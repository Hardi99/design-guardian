import { describe, it, expect } from 'vitest';
import { loadDiff } from './diffLoad.js';
import { diffReducer, initialDiffState } from './diffReducer.js';
import type { DiffAction, DiffData, DiffState } from './diffReducer.js';

const light = { render_url: null, node_diffs: [] } as unknown as DiffData;
const full = { render_url: 'https://x/a.png', render_kind: 'png', node_diffs: [] } as unknown as DiffData;

function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function setup() {
  let state: DiffState = initialDiffState('draft');
  const dispatch = (a: DiffAction) => { state = diffReducer(state, a); };
  const l = deferred<DiffData>(), f = deferred<DiffData>();
  return { l, f, done: loadDiff(l.promise, f.promise, dispatch), get state() { return state; } };
}
const tick = () => new Promise(r => setTimeout(r));

// Textes et image demandés en même temps : l'ordre d'arrivée n'est plus garanti.
describe('loadDiff', () => {
  it('textes d’abord : affichés sans attendre l’image, puis complétés', async () => {
    const t = setup();
    t.l.resolve(light); await tick();
    expect(t.state).toMatchObject({ loading: false, heavyDone: false });
    t.f.resolve(full);
    expect(await t.done).toBe(full);
    expect(t.state).toMatchObject({ heavyDone: true, data: { render_url: 'https://x/a.png' } });
  });

  it('image d’abord : les textes arrivés après ne l’effacent pas', async () => {
    const t = setup();
    t.f.resolve(full); await t.done;
    expect(t.state).toMatchObject({ loading: false, heavyDone: true });
    t.l.resolve(light); await tick();
    expect(t.state).toMatchObject({ heavyDone: true, data: { render_url: 'https://x/a.png' } });
  });

  it('textes en échec, image reçue : elle suffit, aucune erreur affichée', async () => {
    const t = setup();
    t.l.reject(new Error('réseau')); t.f.resolve(full); await t.done;
    expect(t.state).toMatchObject({ err: null, heavyDone: true, data: { render_url: 'https://x/a.png' } });
  });

  it('image en échec avant les textes : l’attente s’arrête quand même', async () => {
    const t = setup();
    t.f.reject(new Error('réseau')); await tick();
    t.l.resolve(light);
    expect(await t.done).toBeNull();
    expect(t.state).toMatchObject({ loading: false, heavyDone: true, err: null });
  });

  it('les deux en échec : une erreur', async () => {
    const t = setup();
    t.l.reject(new Error('réseau')); t.f.reject(new Error('réseau')); await t.done;
    expect(t.state.loading).toBe(false);
    expect(t.state.err).toBeTruthy();
  });
});
