import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';

const sentry = vi.hoisted(() => ({ captureMessage: vi.fn() }));
vi.mock('@sentry/node', () => sentry);

import { dbError } from '../lib/db-error.js';

// Un message d'erreur Postgres (noms de tables, colonnes, contraintes) ne sort jamais vers le
// client : il part dans les logs et Sentry, le client reçoit un message générique.
describe('dbError', () => {
  it('répond sans le détail interne et le transmet à Sentry', async () => {
    const app = new Hono().get('/x', (c) =>
      dbError(c, 'Failed to fetch assets', { message: 'relation "assets" column "secret_col" does not exist' }));
    const res = await app.request('/x');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to fetch assets' });
    expect(sentry.captureMessage).toHaveBeenCalledWith(
      'Failed to fetch assets',
      expect.objectContaining({ extra: { details: 'relation "assets" column "secret_col" does not exist' } }),
    );
  });

  it('statut personnalisé (404) et erreur absente', async () => {
    const app = new Hono().get('/x', (c) => dbError(c, 'Version not found', null, 404));
    const res = await app.request('/x');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Version not found' });
  });
});
