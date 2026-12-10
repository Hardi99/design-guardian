import { describe, it, expect, vi, beforeEach } from 'vitest';

// Droit à l'effacement (RGPD) : la webapp supprime le compte connecté, et lui seul.
const m = vi.hoisted(() => ({
  purgeAccount: vi.fn(async () => ({ projects: 1, blobs: 3 })),
  getUser: vi.fn(async (token: string) => (token === 'ok'
    ? { data: { user: { id: 'u1' } }, error: null }
    : { data: { user: null }, error: { message: 'invalid' } })),
}));
vi.mock('../services/purge.service.js', () => ({ purgeAccount: m.purgeAccount }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: m.getUser } }) }));
vi.mock('../config/supabase.js', () => ({
  getSupabaseClient: () => ({ marker: 'db' }),
  getSupabaseStorage: () => ({ marker: 'storage' }),
}));

import { createApp } from '../app.js';

describe('DELETE /api/account', () => {
  beforeEach(() => vi.clearAllMocks());

  it('401 sans session : rien n’est supprimé', async () => {
    const res = await createApp().request('/api/account', { method: 'DELETE' });
    expect(res.status).toBe(401);
    expect(m.purgeAccount).not.toHaveBeenCalled();
  });

  it('session valide : purge le compte connecté', async () => {
    const res = await createApp().request('/api/account', { method: 'DELETE', headers: { Authorization: 'Bearer ok' } });
    expect(res.status).toBe(200);
    expect(m.purgeAccount).toHaveBeenCalledWith({ marker: 'db' }, { marker: 'storage' }, null, 'u1');
    expect(await res.json()).toEqual({ deleted: true });
  });

  it('échec de la purge : 500, jamais un faux « supprimé »', async () => {
    m.purgeAccount.mockRejectedValueOnce(new Error('deleteUser failed'));
    const res = await createApp().request('/api/account', { method: 'DELETE', headers: { Authorization: 'Bearer ok' } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Account deletion failed' });
  });
});
