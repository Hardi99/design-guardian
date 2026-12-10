import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { allowedOrigins } from './config/cors.js';
import { logger } from 'hono/logger';
import { compress } from 'hono/compress';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import * as Sentry from '@sentry/node';
import { getSupabaseClient } from './config/supabase.js';
import { getEnv } from './config/env.js';
import { authRouter } from './controllers/auth.controller.js';
import { projectsRouter } from './controllers/projects.controller.js';
import { assetsRouter } from './controllers/assets.controller.js';
import { checkpointsRouter } from './controllers/checkpoints.controller.js';
import { versionsRouter } from './controllers/versions.controller.js';
import { paymentsRouter } from './controllers/payments.controller.js';
import { linkRouter } from './controllers/link.controller.js';
import { accountRouter } from './controllers/account.controller.js';
import { metricsMiddleware } from './middleware/metrics.middleware.js';
import { registry } from './services/metrics.service.js';
import { getOpenApiSpec } from './services/openapi.js';

const startTime = Date.now();

export function createApp() {
  const app = new Hono();

  // CORS : CORS_ORIGINS si défini ; sinon, en production, plugin Figma (« null ») + webapp.
  const corsOrigins = allowedOrigins(getEnv());

  app.use('*', logger());
  app.use('*', compress());
  // Fonction plutôt que liste : avec une liste, Hono renvoie son 1er élément à une origine refusée.
  app.use('*', cors({ origin: (origin) => (corsOrigins === '*' ? '*' : corsOrigins.includes(origin) ? origin : null) }));
  app.use('*', metricsMiddleware);
  // Corps plafonné avant toute lecture : un JSON géant saturerait la mémoire de l'instance unique.
  // Le plus gros snapshot réel fait ~1,3 Mo ; un rendu PNG en base64 reste sous 7 Mo (bucket 5 Mo).
  app.use('*', bodyLimit({ maxSize: 10 * 1024 * 1024, onError: (c) => c.json({ error: 'Payload too large' }, 413) }));

  // Supervision des 5xx *retournés* (ex. `c.json(err, 500)`) : `app.onError` ne capte
  // que les erreurs *levées*. Sans ça, un incident renvoyé proprement — comme la panne
  // de capture du 2026-09-09 (colonne droppée) — reste invisible dans Sentry. On capte
  // ici le statut + la route ; le message précis reste dans le corps de la réponse.
  app.use('*', async (c, next) => {
    await next();
    if (c.res.status >= 500) {
      Sentry.captureMessage(`HTTP ${c.res.status} ${c.req.method} ${c.req.path}`, {
        level: 'error',
        tags: { http_status: String(c.res.status), method: c.req.method, path: c.req.path },
      });
    }
  });

  app.get('/', (c) =>
    c.json({ name: 'Design Guardian API', version: '1.0.0', status: 'running' }),
  );

  // Health check (no auth — used by Railway uptime checks)
  app.get('/health', (c) => c.json({
    status: 'ok',
    version: '1.0.0',
    uptime_ms: Date.now() - startTime,
    timestamp: new Date().toISOString(),
  }));

  // DB ping — keeps Supabase free tier from pausing (hit by UptimeRobot every 5min)
  app.get('/ping', async (c) => {
    const { error } = await getSupabaseClient().from('projects').select('id').limit(1);
    if (error) return c.json({ status: 'db_error', error: error.message }, 503);
    return c.json({ status: 'ok' });
  });

  // Prometheus metrics — protégé par METRICS_TOKEN si défini (sinon ouvert, défaut non-bloquant).
  app.get('/metrics', async (c) => {
    const token = getEnv().METRICS_TOKEN;
    if (token) {
      const provided = c.req.header('Authorization')?.replace('Bearer ', '') ?? c.req.query('token');
      if (provided !== token) return c.json({ error: 'Unauthorized' }, 401);
    }
    c.header('Content-Type', registry.contentType);
    return c.text(await registry.metrics());
  });

  // OpenAPI spec + Swagger UI (BC02 — technical documentation)
  app.get('/api/openapi.json', (c) => c.json(getOpenApiSpec()));
  app.get('/api/docs', (c) => c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Design Guardian — API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
  <style>body{margin:0}.swagger-ui .topbar{background:#18181b}</style>
</head>
<body>
<div id="swagger-ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>
  SwaggerUIBundle({
    url: '/api/openapi.json',
    dom_id: '#swagger-ui',
    deepLinking: true,
    presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
    layout: 'BaseLayout',
    tryItOutEnabled: true,
  });
</script>
</body>
</html>`));

  app.route('/api/auth', authRouter);
  app.route('/api/projects', projectsRouter);
  app.route('/api/assets', assetsRouter);
  app.route('/api/checkpoints', checkpointsRouter);
  app.route('/api/versions', versionsRouter);
  app.route('/api/payments', paymentsRouter);
  app.route('/api/link', linkRouter);
  app.route('/api/account', accountRouter);

  // Gestion centralisée des erreurs : les HTTPException gardent leur réponse
  // (4xx/5xx intentionnelles) ; toute autre erreur non gérée est remontée à
  // Sentry puis renvoyée en 500 générique (pas de fuite de stack au client).
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    Sentry.captureException(err);
    return c.json({ error: 'Internal Server Error' }, 500);
  });

  return app;
}

