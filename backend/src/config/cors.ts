// Origines autorisées à appeler l'API depuis un navigateur.
// Plugin Figma : iframe sans domaine → origine « null ». Webapp : origine de WEBAPP_URL.
// Les appels sans origine (webhook Stripe, serveur à serveur) ne sont pas concernés par CORS.
interface CorsEnv { NODE_ENV: string; CORS_ORIGINS: string; WEBAPP_URL: string }

export function allowedOrigins(env: CorsEnv): string[] | '*' {
  const explicit = env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
  if (explicit.length > 0) return explicit;
  if (env.NODE_ENV !== 'production') return '*';
  const out = ['null'];
  try { if (env.WEBAPP_URL) out.push(new URL(env.WEBAPP_URL).origin); } catch { /* URL invalide : ignorée */ }
  return out;
}
