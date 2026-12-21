import { describe, it, expect, vi } from 'vitest';
import { analyzeSnapshot, versionFiles, deleteVersion, isEmptyCapture, captureMeta } from '../services/version-delete.service.js';
import type { FigmaSnapshot } from '../types/figma.js';

const frame = (id: string, dg: string, fill = 1) => ({
  id, dg_id: dg, name: dg, type: 'FRAME', x: 0, y: 0, width: 100, height: 50, opacity: 1,
  fills: [{ type: 'SOLID', color: { r: fill, g: fill, b: fill, a: 1 }, opacity: 1, visible: true }], strokes: [], children: [],
});
const page = (...children: ReturnType<typeof frame>[]): FigmaSnapshot => ({
  figmaNodeId: 'p', figmaNodeName: 'Page', capturedAt: '2026-12-09T00:00:00Z',
  root: { id: 'p', dg_id: 'P', name: 'Page', type: 'PAGE', x: 0, y: 0, width: 0, height: 0, opacity: 1, fills: [], strokes: [], children },
} as unknown as FigmaSnapshot);

describe('versionFiles', () => {
  it('retient le snapshot et les rendus de vN, pas ceux de v1N', () => {
    const names = ['v1.json', 'v1_render_A.png', 'v1_render.svg', 'v10.json', 'v10_render_A.png', 'v2.json'];
    expect(versionFiles(names, 1)).toEqual(['v1.json', 'v1_render_A.png', 'v1_render.svg']);
  });
});

describe('analyzeSnapshot', () => {
  it('sans version précédente : frames « initial » et texte de première version', () => {
    const a = analyzeSnapshot(null, page(frame('1:1', 'A')));
    expect(a.analysisJson?.frames?.map(f => f.status)).toEqual(['initial']);
    expect(a.aiSummary).toBe('Itération #1 · 1 frame suivie');
    expect(a.needsAi).toBeNull();
  });

  it('avec changement : résumé laissé à l’IA', () => {
    const a = analyzeSnapshot(page(frame('1:1', 'A', 1)), page(frame('1:1', 'A', 0)));
    expect(a.analysisJson?.totalChanges).toBeGreaterThan(0);
    expect(a.aiSummary).toBeNull();
    expect(a.needsAi).not.toBeNull();
  });
});

describe('analyzeSnapshot — capture vide', () => {
  it('rien n’a changé : « Rien n’a changé. »', () => {
    const p = page(frame('1:1', 'A'));
    expect(analyzeSnapshot(p, p).aiSummary).toBe('Rien n’a changé.');
  });
});

describe('isEmptyCapture', () => {
  const same = page(frame('1:1', 'A'));
  it('sans version précédente : jamais vide (1re itération)', () => {
    expect(isEmptyCapture(null, analyzeSnapshot(null, same))).toBe(false);
  });
  it('rien n’a changé et le suivi est le même : vide', () => {
    expect(isEmptyCapture(same, analyzeSnapshot(same, same))).toBe(true);
  });
  it('une frame entre dans le suivi : pas vide (repère)', () => {
    const next = page(frame('1:1', 'A'), frame('2:2', 'B'));
    expect(isEmptyCapture(same, analyzeSnapshot(same, next))).toBe(false);
  });
  // Ne plus suivre est un réglage, pas un changement de design : « Rien n'a changé ».
  it('une frame retirée du suivi (toujours sur la page) : vide', () => {
    const prev = page(frame('1:1', 'A'), frame('2:2', 'B'));
    expect(isEmptyCapture(prev, analyzeSnapshot(prev, { ...same, pageKeys: ['1:1', '2:2'] }))).toBe(true);
  });
  it('une frame supprimée de la page : pas vide (repère)', () => {
    const prev = page(frame('1:1', 'A'), frame('2:2', 'B'));
    expect(isEmptyCapture(prev, analyzeSnapshot(prev, { ...same, pageKeys: ['1:1'] }))).toBe(false);
  });
  it('le design a changé : pas vide', () => {
    expect(isEmptyCapture(same, analyzeSnapshot(same, page(frame('1:1', 'A', 0))))).toBe(false);
  });
});

describe('captureMeta', () => {
  const same = page(frame('1:1', 'A'));
  it('capture vide demandée sans enregistrement : skip', () => {
    expect(captureMeta(same, same, true)).toEqual({ skip: true });
  });
  it('plugin publié (sans skip_unchanged) : la capture vide est enregistrée comme avant', () => {
    const m = captureMeta(same, same, false);
    expect('skip' in m).toBe(false);
  });

  // Une restauration est une itération (l'historique s'allonge, il ne se réécrit pas), lisible d'un coup d'œil.
  it('restauration : texte « Restauration de #N » sans IA, numéro gardé dans le diff', () => {
    const m = captureMeta(same, page(frame('1:1', 'A', 0)), true, 3);
    if ('skip' in m) throw new Error('attendu : une itération');
    expect(m.aiSummary).toBe('Restauration de #3');
    expect(m.needsAi).toBeNull();
    expect(m.analysisJson?.restoredFrom).toBe(3);
    expect(m.analysisJson?.totalChanges).toBeGreaterThan(0); // le diff montre ce que la restauration a changé
  });
  it('restauration qui ne change rien : pas d’itération', () => {
    expect(captureMeta(same, same, true, 3)).toEqual({ skip: true });
  });
});

// Stub Supabase : versions en mémoire, Storage avec un dossier de branche.
function stubs(versions: Array<Record<string, unknown>>, files: string[]) {
  const updates: Array<{ id: string; row: Record<string, unknown> }> = [];
  const deleted: string[] = [];
  const removed: string[][] = [];
  const snaps: Record<string, FigmaSnapshot> = {
    'a1/main/v1.json': page(frame('1:1', 'A', 1)),
    'a1/main/v2.json': page(frame('1:1', 'A', 0)),
    'a1/main/v3.json': page(frame('1:1', 'A', 0.5)),
  };
  const db = {
    from: () => ({
      select: () => ({
        eq: (col: string, val: string) => ({
          maybeSingle: async () => ({ data: versions.find(v => v[col] === val) ?? null, error: null }),
          then: (res: (r: unknown) => void) => res({ data: versions.filter(v => v[col] === val), error: null }),
        }),
      }),
      update: (row: Record<string, unknown>) => ({ eq: async (_c: string, id: string) => { updates.push({ id, row }); return { error: null }; } }),
      delete: () => ({ eq: async (_c: string, id: string) => { deleted.push(id); return { error: null }; } }),
    }),
  };
  const storage = {
    from: () => ({
      list: async () => ({ data: files.map(name => ({ name })), error: null }),
      remove: async (p: string[]) => { removed.push(p); return { error: null }; },
      download: async (p: string) => snaps[p]
        ? { data: { text: async () => JSON.stringify(snaps[p]) }, error: null }
        : { data: null, error: { message: 'absent' } },
    }),
  };
  return { db, storage, updates, deleted, removed };
}

describe('deleteVersion', () => {
  const v1 = { id: 'v1', asset_id: 'a1', branch_name: 'main', parent_id: null, version_number: 1, storage_path: 'a1/main/v1.json' };
  const v2 = { id: 'v2', asset_id: 'a1', branch_name: 'main', parent_id: 'v1', version_number: 2, storage_path: 'a1/main/v2.json' };
  const v3 = { id: 'v3', asset_id: 'a1', branch_name: 'main', parent_id: 'v2', version_number: 3, storage_path: 'a1/main/v3.json' };

  it('version du milieu : la suivante est rattachée à la précédente, son diff recalculé, ses frames à rendre listées', async () => {
    const s = stubs([v1, v2, v3], ['v1.json', 'v2.json', 'v2_render_A.png', 'v3.json']);
    const r = await deleteVersion(s.db as never, s.storage as never, v2);
    expect(s.updates).toHaveLength(1);
    expect(s.updates[0].id).toBe('v3');
    expect(s.updates[0].row.parent_id).toBe('v1');
    expect((s.updates[0].row.analysis_json as { totalChanges: number }).totalChanges).toBeGreaterThan(0);
    expect(s.deleted).toEqual(['v2']);
    expect(s.removed).toEqual([['a1/main/v2.json', 'a1/main/v2_render_A.png']]);
    expect(r.children).toEqual([{ versionId: 'v3', renderFrames: [{ key: 'A', id: '1:1' }], needsAi: expect.anything() }]);
  });

  it('première version : la suivante devient la première (frames « initial »)', async () => {
    const s = stubs([v1, v2], ['v1.json', 'v2.json']);
    await deleteVersion(s.db as never, s.storage as never, v1);
    expect(s.updates[0].row.parent_id).toBeNull();
    expect((s.updates[0].row.analysis_json as { frames: Array<{ status: string }> }).frames[0].status).toBe('initial');
    expect(s.updates[0].row.ai_summary).toMatch(/^Itération #2 · /); // garde son numéro
  });

  it('dernière version (Annuler) : aucune autre version touchée', async () => {
    const s = stubs([v1, v2], ['v1.json', 'v2.json']);
    const r = await deleteVersion(s.db as never, s.storage as never, v2);
    expect(s.updates).toEqual([]);
    expect(r.children).toEqual([]);
    expect(s.removed).toEqual([['a1/main/v2.json']]);
  });

  it('suppression refusée en base : rien n’est effacé du Storage', async () => {
    const s = stubs([v1, v2], ['v1.json', 'v2.json']);
    const db = { from: () => ({ ...s.db.from(), delete: () => ({ eq: async () => ({ error: { message: 'boom' } }) }) }) };
    await expect(deleteVersion(db as never, s.storage as never, v2)).rejects.toThrow('boom');
    expect(s.removed).toEqual([]);
  });
});
void vi;
