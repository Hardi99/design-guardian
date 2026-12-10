import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as Sentry from '@sentry/node';
import type { ErrorResponse } from '../types/api.js';

// Erreur de base renvoyée au client : message générique seulement. Le détail Postgres
// (tables, colonnes, contraintes) part dans les logs et Sentry, jamais dans la réponse.
export function dbError(c: Context, error: string, cause: { message: string } | null | undefined, status: ContentfulStatusCode = 500) {
  if (cause) {
    console.error(`[db] ${error}:`, cause.message);
    Sentry.captureMessage(error, { level: 'error', extra: { details: cause.message } });
  }
  return c.json<ErrorResponse>({ error }, status);
}
