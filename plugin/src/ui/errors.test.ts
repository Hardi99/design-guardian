import { describe, it, expect } from 'vitest';
import { userMessage, ApiError, messageOf } from './errors.js';

describe('userMessage — jamais de texte technique à l’écran', () => {
  it('pas de connexion', () => {
    expect(userMessage(null)).toBe('Pas de connexion à Internet. Vérifie ta connexion, puis réessaie.');
  });
  it('accès refusé (401, 403)', () => {
    expect(userMessage(401)).toBe('Accès refusé à cet historique. Ferme et rouvre le plugin.');
    expect(userMessage(403)).toBe(userMessage(401));
  });
  it('introuvable (404, 410)', () => {
    expect(userMessage(404)).toBe('Introuvable : l’élément a peut-être été supprimé. Recharge l’historique.');
    expect(userMessage(410)).toBe(userMessage(404));
  });
  it('trop de demandes (429)', () => {
    expect(userMessage(429)).toBe('Trop de demandes d’un coup. Réessaie dans un instant.');
  });
  it('demande refusée (400, 409, 413, 422) : plugin pas à jour ou conflit', () => {
    expect(userMessage(400)).toBe('Demande refusée. Ferme et rouvre le plugin, puis réessaie.');
    expect(userMessage(409)).toBe(userMessage(400));
  });
  it('serveur ou code inconnu', () => {
    expect(userMessage(500)).toBe('Le service est momentanément indisponible. Réessaie dans un instant.');
    expect(userMessage(503)).toBe(userMessage(500));
    expect(userMessage(418)).toBe(userMessage(500));
  });
});

describe('ApiError — message pour l’utilisateur, détail pour Sentry', () => {
  it('le message affiché ne contient jamais le détail technique', () => {
    const e = new ApiError(500, 'Failed to fetch versions: relation "x" does not exist');
    expect(e.message).toBe(userMessage(500));
    expect(e.status).toBe(500);
    expect(e.detail).toContain('does not exist');
  });
});

describe('messageOf — ce qu’on affiche pour n’importe quelle erreur attrapée', () => {
  it('erreur réseau : son message déjà traduit', () => {
    expect(messageOf(new ApiError(429, 'x'))).toBe(userMessage(429));
  });
  it('toute autre erreur (bug JavaScript) : un message générique, jamais son texte', () => {
    expect(messageOf(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe('Une erreur inattendue est survenue. Réessaie ; si ça continue, ferme et rouvre le plugin.');
    expect(messageOf('boom')).toBe(messageOf(new Error('x')));
  });
});
