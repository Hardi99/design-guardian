import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * PUT /api/versions/versions/:id/status — « Marquer validée » / « Retirer la validation ».
 * La base simulée applique la vraie contrainte : approved_by référence profiles(id), or le
 * plugin ne connaît que son projet. Y mettre l'id du projet faisait échouer TOUTE validation.
 */
type Row = Record<string, unknown>;
const st = vi.hoisted(() => ({ row: {} as Record<string, unknown>, failure: null as string | null }));

vi.mock('../config/supabase.js', () => {
  const from = (table: string) => {
    let patch: Row | null = null;
    const q = {
      select: () => q,
      eq: () => q,
      update: (p: Row) => { patch = p; return q; },
      maybeSingle: async () => ({ data: table === 'projects' ? { id: 'p1', plan: 'free' } : null, error: null }),
      single: async () => {
        if (!patch) return { data: st.row, error: null };
        if (st.failure) return { data: null, error: { message: st.failure } };
        if (patch.approved_by) return { data: null, error: { message: 'violates foreign key constraint "versions_approved_by_fkey"' } };
        st.row = { ...st.row, ...patch };
        return { data: st.row, error: null };
      },
    };
    return q;
  };
  return { getSupabaseClient: () => ({ from }), getSupabaseStorage: () => ({ from: () => ({}) }) };
});

import { createApp } from '../app.js';

const put = (status: string) => createApp().request('/api/versions/versions/v1/status', {
  method: 'PUT',
  headers: { 'X-API-Key': 'k', 'Content-Type': 'application/json' },
  body: JSON.stringify({ status }),
});

beforeEach(() => {
  st.failure = null;
  st.row = { id: 'v1', status: 'draft', approved_at: null, approved_by: null, assets: { project_id: 'p1' } };
});

describe('PUT /versions/:id/status', () => {
  it('valide une itération, puis retire la validation', async () => {
    const res = await put('approved');
    expect(res.status).toBe(200);
    expect(st.row.status).toBe('approved');
    expect(st.row.approved_at).toEqual(expect.any(String));

    expect((await put('draft')).status).toBe(200);
    expect(st.row.status).toBe('draft');
    expect(st.row.approved_at).toBeNull();
  });

  it('enregistrement refusé par la base → 500, jamais « introuvable »', async () => {
    st.failure = 'connection lost';
    const res = await put('approved');
    expect(res.status).toBe(500);
    expect(await res.json()).not.toMatchObject({ error: 'Version not found' });
  });
});
