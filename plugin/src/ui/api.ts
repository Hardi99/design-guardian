// Accès réseau et messagerie vers le main thread (UI THREAD — aucun accès API Figma ici).
import type { UIToMain } from '../types.js';
import type { Plan } from '../store.js';
import { ApiError } from './errors.js';
import { reportApiError } from '../sentry.js';

// Surchargeable au build (VITE_API_BASE) pour tester contre un backend local.
export const API_BASE = import.meta.env.VITE_API_BASE ?? 'https://design-guardian.up.railway.app';

// État de session partagé entre écrans, hors store (non réactif, lu au moment de l'appel).
export const session = {
  linkToken: null as string | null,
  fileName: '',            // nom du fichier Figma ouvert
  fileKey: '',             // identifiant du fichier (dg_file_id)
  pageId: '',              // page Figma courante : un historique par page
  pageName: '',
};

const PLAN_RANK: Record<Plan, number> = { free: 0, pro: 1, team: 2 };
export function maxPlan(a: Plan, b: Plan): Plan { return PLAN_RANK[a] >= PLAN_RANK[b] ? a : b; }

export async function api<T>(key: string, path: string, opts?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: {
      'X-API-Key': key, 'Content-Type': 'application/json',
      ...(session.linkToken ? { 'X-Link-Token': session.linkToken } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  } catch (e) {
    throw new ApiError(null, (e as Error).message); // hors ligne : rien à signaler à Sentry
  }
  if (!res.ok) {
    // Le corps peut être un texte, un objet (validation), ou pas du JSON (proxy) : il ne s'affiche jamais.
    const body: unknown = await res.json().catch(() => null);
    const err = new ApiError(res.status, `${opts?.method ?? 'GET'} ${path.split('?')[0]} → ${res.status} ${JSON.stringify(body)}`);
    reportApiError(err);
    throw err;
  }
  return res.json() as Promise<T>;
}

export function send(msg: UIToMain) { parent.postMessage({ pluginMessage: msg }, '*'); }

/** Événement window : le rendu d'une version vient d'arriver au serveur (detail = versionId). */
export const RENDER_EVENT = 'dg-render';
