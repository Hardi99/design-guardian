import { describe, it, expect, vi } from 'vitest';

// Audit 2026-12-10 : limites de l'API exposée (aucune base touchée : Supabase simulé).
vi.mock('../config/supabase.js', () => ({
  getSupabaseClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) }),
  getSupabaseStorage: () => ({ from: () => ({}) }),
}));

import { createApp } from '../app.js';

describe('API — limites de sécurité', () => {
  it('une requête de plus de 10 Mo est refusée (413) avant d’être lue en mémoire', async () => {
    const big = 'x'.repeat(10 * 1024 * 1024 + 1);
    const res = await createApp().request('/api/projects/auto-init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big,
    });
    expect(res.status).toBe(413);
  });

  // Relais ouvert d'emails (HTML injectable) et de SMS payants, appelé par aucun client.
  it.each(['/api/notifications/test', '/api/notifications/checkpoint', '/api/notifications/sms/verify'])(
    '%s n’existe plus', async (path) => {
      const res = await createApp().request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      expect(res.status).toBe(404);
    });
});
