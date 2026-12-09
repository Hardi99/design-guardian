import { describe, it, expect, vi } from 'vitest';

/**
 * POST /api/checkpoints — plus de limite de versions en Free (arbitrage 2026-12-09) ;
 * DELETE /api/checkpoints/:id — suppression d'une version du projet, refusée hors projet.
 */
const { deleteVersion, versionRow, atomic } = vi.hoisted(() => ({
  atomic: { skip: false, lastInput: null as Record<string, unknown> | null },
  deleteVersion: vi.fn(async () => ({ children: [{ versionId: 'v3', renderFrames: [{ key: 'A', id: '1:1' }], needsAi: null }] })),
  versionRow: { current: null as Record<string, unknown> | null },
}));

vi.mock('../config/supabase.js', () => {
  const from = (table: string) => {
    if (table === 'projects') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'p1', plan: 'free' }, error: null }) }) }) };
    if (table === 'assets') return { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: 'a1', project_id: 'p1', name: 'A' }, error: null }) }) }) }) };
    // 'versions' : 10 versions déjà là (l'ancienne limite Free) ; ligne de la version à supprimer.
    return {
      select: () => ({
        eq: () => ({
          eq: () => ({ single: async () => ({ data: versionRow.current, error: versionRow.current ? null : { message: 'absent' } }) }),
          then: (res: (r: unknown) => void) => res({ count: 10, error: null }),
        }),
      }),
    };
  };
  return { getSupabaseClient: () => ({ from }), getSupabaseStorage: () => ({ from: () => ({}) }) };
});

vi.mock('../services/versioning.service.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/versioning.service.js')>(),
  createVersionAtomic: async (_db: unknown, _st: unknown, input: Record<string, unknown>) => {
    atomic.lastInput = input;
    return atomic.skip
      ? { ok: true, skipped: true, prev: { id: 'v4', version_number: 4, storage_path: 'x/v4.json' } }
      : { ok: true, version: { id: 'v11', version_number: 11, ai_summary: null }, prev: null, analysisJson: null };
  },
}));

vi.mock('../services/version-delete.service.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/version-delete.service.js')>(),
  deleteVersion,
}));

import { createApp } from '../app.js';

const snapshot = {
  figmaNodeId: 'n', figmaNodeName: 'N', capturedAt: 't',
  root: { id: 'r', name: 'N', type: 'FRAME', x: 0, y: 0, width: 1, height: 1, opacity: 1, fills: [], strokes: [] },
};
const headers = { 'X-API-Key': 'k', 'Content-Type': 'application/json' };

describe('POST /api/checkpoints — plan Free', () => {
  it('accepte une 11e version : plus de limite', async () => {
    const res = await createApp().request('/api/checkpoints', {
      method: 'POST', headers,
      body: JSON.stringify({ asset_id: '00000000-0000-0000-0000-000000000000', branch_name: 'main', snapshot_json: snapshot, author: { figma_id: 'f', name: 'A' } }),
    });
    expect(res.status).toBe(201);
  });
});

describe('POST /api/checkpoints — capture sans changement', () => {
  it('rien n’a changé : 200 { unchanged, since } et aucune itération', async () => {
    atomic.skip = true;
    const res = await createApp().request('/api/checkpoints', {
      method: 'POST', headers,
      body: JSON.stringify({ asset_id: '00000000-0000-0000-0000-000000000000', branch_name: 'main', snapshot_json: snapshot, author: { figma_id: 'f', name: 'A' }, skip_unchanged: true }),
    });
    atomic.skip = false;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ unchanged: true, since: 4 });
  });
});

describe('DELETE /api/checkpoints/:id', () => {
  it('version hors du projet : 404, rien n’est supprimé', async () => {
    versionRow.current = null; deleteVersion.mockClear();
    const res = await createApp().request('/api/checkpoints/v2', { method: 'DELETE', headers });
    expect(res.status).toBe(404);
    expect(deleteVersion).not.toHaveBeenCalled();
  });

  it('supprime et renvoie les frames à rendre des versions suivantes', async () => {
    versionRow.current = { id: 'v2', asset_id: 'a1', branch_name: 'main', parent_id: 'v1', version_number: 2, storage_path: 'a1/main/v2.json', assets: { project_id: 'p1', name: 'A' } };
    const res = await createApp().request('/api/checkpoints/v2', { method: 'DELETE', headers });
    expect(res.status).toBe(200);
    expect(deleteVersion).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ id: 'v2', parent_id: 'v1' }));
    expect(await res.json()).toEqual({ rerender: [{ version_id: 'v3', frames: [{ key: 'A', id: '1:1' }] }] });
  });
});
