import { describe, it, expect } from 'vitest';
import { returningKeys, graftFrames, sourcesFor, withReturningFrames } from '../services/continuity.service.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { analyzeSnapshot } from '../services/version-delete.service.js';
import type { FigmaSnapshot, NodeSnapshot } from '../types/figma.js';

const rect = (id: string, w: number): NodeSnapshot => ({
  id, name: id, type: 'RECTANGLE', x: 0, y: 0, width: w, height: 10, opacity: 1, fills: [], strokes: [], children: [],
});
const top = (id: string, dg: string, kids: NodeSnapshot[] = []): NodeSnapshot => ({
  id, dg_id: dg, name: id, type: 'FRAME', x: 0, y: 0, width: 100, height: 50, opacity: 1, fills: [], strokes: [], children: kids,
});
const page = (...frames: NodeSnapshot[]): FigmaSnapshot => ({
  figmaNodeId: 'p', figmaNodeName: 'P', capturedAt: '2026-12-09T00:00:00Z',
  root: { id: 'p', name: 'P', type: 'PAGE', x: 0, y: 0, width: 0, height: 0, opacity: 1, fills: [], strokes: [], children: frames },
});

// Ne plus suivre une frame ne doit rien casser : quand elle revient, elle est comparée à son
// dernier état connu (pas « nouvelle », pas de repère « Ajoutée au suivi »).
describe('continuité d’une frame qui revient dans le suivi', () => {
  const panierV1 = top('2:1', 'DG-P', [rect('r', 10)]);
  const prev = page(top('1:1', 'DG-A'));                       // Panier retirée du suivi entre-temps
  const cur  = page(top('1:1', 'DG-A'), top('2:1', 'DG-P', [rect('r', 20)])); // Panier revient, modifiée

  it('returningKeys : frames de la capture absentes de la précédente', () => {
    expect(returningKeys(prev, cur)).toEqual(['DG-P']);
    expect(returningKeys(cur, cur)).toEqual([]);
  });

  it('greffée sur la précédente : modifiée (pas initial), et aucun « Ajoutée au suivi »', () => {
    const a = analyzeSnapshot(graftFrames(prev, [panierV1]), cur);
    expect(a.analysisJson?.scopeIn).toBeUndefined();
    expect(a.analysisJson?.frames?.find(f => f.key === 'DG-P')?.status).toBe('modified');
    expect(a.analysisJson?.totalChanges).toBeGreaterThan(0);
  });

  it('revenue sans changement : inchangée', () => {
    const same = page(top('1:1', 'DG-A'), top('2:1', 'DG-P', [rect('r', 10)]));
    const a = analyzeSnapshot(graftFrames(prev, [panierV1]), same);
    expect(a.analysisJson?.frames?.find(f => f.key === 'DG-P')?.status).toBe('unchanged');
    expect(a.analysisJson?.totalChanges).toBe(0);
  });

  it('greffer ne modifie pas la capture précédente (non mutant)', () => {
    graftFrames(prev, [panierV1]);
    expect(prev.root.children).toHaveLength(1);
  });

  it('sourcesFor : pour chaque frame, la version la plus récente qui la suivait', () => {
    const versions = [ // récent → ancien
      { storage_path: 'v3.json', frames: [{ key: 'DG-A' }] },
      { storage_path: 'v2.json', frames: [{ key: 'DG-A' }, { key: 'DG-P' }] },
      { storage_path: 'v1.json', frames: [{ key: 'DG-P' }, { key: 'DG-Q' }] },
      { storage_path: null,      frames: [{ key: 'DG-Z' }] },
    ];
    expect(sourcesFor(versions, ['DG-P', 'DG-Q', 'DG-Z', 'DG-NEW'])).toEqual(new Map([['v2.json', ['DG-P']], ['v1.json', ['DG-Q']]]));
  });
});

describe('withReturningFrames — lit le dernier état connu en base', () => {
  const panierV1 = top('2:1', 'DG-P', [rect('r', 10)]);
  const prev = page(top('1:1', 'DG-A'));
  const cur  = page(top('1:1', 'DG-A'), top('2:1', 'DG-P', [rect('r', 20)]));
  const rows = [{ storage_path: 'a/v2.json', frames: [{ key: 'DG-A' }] }, { storage_path: 'a/v1.json', frames: [{ key: 'DG-A' }, { key: 'DG-P' }] }];
  const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: async () => ({ data: rows, error: null }) };
  const db = { from: () => chain } as unknown as SupabaseClient;
  const files: Record<string, FigmaSnapshot> = { 'a/v1.json': page(top('1:1', 'DG-A'), panierV1) };
  const downloads: string[] = [];
  const storage = { from: () => ({ download: async (path: string) => {
    downloads.push(path);
    return { data: { text: async () => JSON.stringify(files[path]) }, error: null };
  } }) } as unknown as SupabaseClient['storage'];

  it('greffe la frame depuis la dernière version qui la suivait', async () => {
    const out = await withReturningFrames(db, storage, { assetId: 'a', branchName: 'main' }, prev, cur);
    expect(out.root.children?.map(c => c.dg_id)).toEqual(['DG-A', 'DG-P']);
    expect(downloads).toEqual(['a/v1.json']);
  });
  it('aucune frame qui revient : pas de lecture', async () => {
    downloads.length = 0;
    expect(await withReturningFrames(db, storage, { assetId: 'a', branchName: 'main' }, prev, prev)).toBe(prev);
    expect(downloads).toEqual([]);
  });
});
