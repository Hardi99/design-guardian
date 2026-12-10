import { describe, it, expect } from 'vitest';
import { allowedOrigins } from '../config/cors.js';

// Qui peut appeler l'API depuis un navigateur : le plugin Figma (origine « null », iframe
// sans domaine) et la webapp. Tout autre site est refusé.
describe('allowedOrigins', () => {
  it('liste explicite (CORS_ORIGINS) : elle seule', () => {
    expect(allowedOrigins({ NODE_ENV: 'production', CORS_ORIGINS: 'https://a.app, null', WEBAPP_URL: 'https://b.app' }))
      .toEqual(['https://a.app', 'null']);
  });
  it('production sans liste : plugin Figma + webapp (origine seule, sans chemin)', () => {
    expect(allowedOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '', WEBAPP_URL: 'https://designguardian.app/dashboard' }))
      .toEqual(['null', 'https://designguardian.app']);
  });
  it('production sans liste ni webapp : plugin Figma seul', () => {
    expect(allowedOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '', WEBAPP_URL: '' })).toEqual(['null']);
  });
  it('WEBAPP_URL invalide : ignorée', () => {
    expect(allowedOrigins({ NODE_ENV: 'production', CORS_ORIGINS: '', WEBAPP_URL: 'pas une url' })).toEqual(['null']);
  });
  it('développement sans liste : ouvert (localhost, outils)', () => {
    expect(allowedOrigins({ NODE_ENV: 'development', CORS_ORIGINS: '', WEBAPP_URL: '' })).toBe('*');
  });
});
