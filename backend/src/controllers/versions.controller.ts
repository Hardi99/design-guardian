import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { getSupabaseClient, getSupabaseStorage } from '../config/supabase.js';
import { pluginMiddleware } from '../middleware/plugin.middleware.js';
import type { VersionTreeResponse, ApproveVersionResponse, ErrorResponse } from '../types/api.js';
import { statusSchema } from '../types/api.js';
import { resolveSnapshot } from '../services/versioning.service.js';
import { netDelta } from '../services/net-delta.service.js';
import { renderFrame } from '../services/geometry.service.js';
import { summarizeDelta } from '../services/checkpoint-ai.service.js';
import type { Version } from '../types/database.js';
import type { ProjectEnv } from '../types/hono.js';
import type { DeltaJSON } from '../types/figma.js';
import { loadOwnedVersion } from '../services/ownership.service.js';
import { buildNodeDiffs } from '../services/node-diffs.service.js';
import { resolveRenderUrl, frameRenderSource } from '../services/version-render.service.js';
import { dbError } from '../lib/db-error.js';

const versionsRouter = new Hono<ProjectEnv>();

/**
 * GET /api/versions/tree?asset_id=...
 * Returns all versions for an asset, flat list sorted by created_at.
 */
versionsRouter.get('/tree', pluginMiddleware, async (c) => {
  const { asset_id } = c.req.query();
  if (!asset_id) return c.json<ErrorResponse>({ error: 'asset_id required' }, 400);

  const supabase = getSupabaseClient();

  const { data: asset } = await supabase
    .from('assets').select('id').eq('id', asset_id).eq('project_id', c.get('projectId')).single();
  if (!asset) return c.json<ErrorResponse>({ error: 'Asset not found' }, 404);

  const { data, error } = await supabase
    .from('versions')
    // frames : extrait JSON du résumé par frame (page-centric), pas le delta entier.
    .select('id, version_number, branch_name, status, ai_summary, author_name, author_figma_id, author_avatar_url, created_at, parent_id, asset_id, figma_node_id, approved_at, approved_by, frames:analysis_json->frames, total_changes:analysis_json->totalChanges, scope_out:analysis_json->scopeOut')
    .eq('asset_id', asset_id)
    .order('created_at', { ascending: true });

  if (error) return dbError(c, 'Failed to fetch versions', error);

  const versions = (data ?? []) as unknown as Version[];
  const branches = [...new Set(versions.map(v => v.branch_name))].sort();
  if (!branches.includes('main')) branches.unshift('main');

  return c.json<VersionTreeResponse>({ versions, branches });
});

/**
 * GET /api/versions/versions/:id
 * Returns a single version with snapshot + analysis + inline SVGs (full frame + per-node diffs)
 */
versionsRouter.get('/versions/:id', pluginMiddleware, async (c) => {
  const supabase = getSupabaseClient();

  const { data: version, error } = await supabase
    .from('versions')
    .select('*, assets!inner(project_id)')
    .eq('id', c.req.param('id'))
    .single();

  if (error || !version) return c.json<ErrorResponse>({ error: 'Version not found' }, 404);
  if ((version.assets as { project_id: string }).project_id !== c.get('projectId'))
    return c.json<ErrorResponse>({ error: 'Forbidden' }, 403);

  const { assets: _assets, ...versionData } = version;

  const frame = c.req.query('frame') || null;

  // Frames entières ET crops par-nœud ne sont produits que sur demande (?thumbs=1) :
  // l'appel par défaut renvoie le changelog (texte) instantané ; le plugin recharge
  // le lourd (frames + vignettes) en différé. Défaut Nodes = zéro SVG.
  const wantThumbs = c.req.query('thumbs') === '1';

  // Mini SVGs par nœud pour la vue node-diff — géométrie (frame + bbox par-nœud) stockée
  // par T3/T4 dans analysis_json depuis la capture. Calculée avant les downloads pour
  // décider si un snapshot est réellement nécessaire (versions legacy uniquement).
  const delta = versionData.analysis_json as DeltaJSON | null;
  // Un cadre vide (0×0 : versions page enregistrées avant renderFrame) = absent → recalculé.
  const usableFrame = (f?: { w: number; h: number } | null) => (f && f.w > 0 && f.h > 0 ? f : null);
  const storedFrame = usableFrame(delta?.frame);
  // Version legacy (pré-géométrie stockée) ssi au moins un nœud du delta n'a pas de bbox.
  const needSnapForBbox = wantThumbs && !!delta &&
    [...delta.modified, ...delta.added, ...delta.removed].some(n => n.bbox === undefined);

  // Fetch parent version (storage_path pour le repli legacy éventuel).
  let prevVersion = null;

  if (versionData.parent_id) {
    const { data: prev } = await supabase
      .from('versions')
      .select('id, version_number, branch_name, status, author_name, created_at, analysis_json, storage_path')
      .eq('id', versionData.parent_id)
      .single();

    if (prev) prevVersion = prev;
  }

  // Snapshots téléchargés SEULEMENT en repli legacy (géométrie manquante en base) :
  // le chemin nominal (frame + bbox stockés) ne fait plus aucun download Storage.
  const currentSnap = (needSnapForBbox || (wantThumbs && !storedFrame))
    ? await resolveSnapshot(getSupabaseStorage(), versionData)
    : null;
  const storedPrevFrame = usableFrame((prevVersion?.analysis_json as DeltaJSON | null)?.frame);
  const prevSnap = (wantThumbs && prevVersion && (needSnapForBbox || !storedPrevFrame))
    ? await resolveSnapshot(getSupabaseStorage(), prevVersion)
    : null;

  // Page-centric : dernier rendu antérieur de la frame. Nouvelle à cette version = pas d'« avant ».
  const isNewFrame = !!frame && delta?.frames?.find(f => f.key === frame)?.status === 'initial';
  const prevSource = wantThumbs && frame && !isNewFrame
    ? await frameRenderSource(supabase, (versionData.parent_id as string | null) ?? null, frame)
    : null;

  const [curUrl, prevUrl] = wantThumbs
    ? await Promise.all([
        resolveRenderUrl(versionData.storage_path, currentSnap, frame),
        resolveRenderUrl(frame ? prevSource?.storagePath ?? null : prevVersion?.storage_path ?? null, prevSnap, frame),
      ])
    : [null, null];

  const nodeDiffs = buildNodeDiffs(delta, currentSnap, prevSnap);

  // Page-centric, diff d'une frame : ses dimensions sont dans le résumé frames[] de la version
  // et de celle d'où vient l'image « avant », sinon la parente (aucun snapshot à télécharger).
  const frameDims = (d: DeltaJSON | null | undefined) => (frame ? d?.frames?.find(f => f.key === frame)?.frame ?? null : null);
  // Frame courante : géométrie stockée en priorité, repli snapshot (legacy) sinon.
  const current_frame = frame ? frameDims(delta) : storedFrame ?? (currentSnap ? renderFrame(currentSnap) : null);
  // Frame précédente : celle que le parent a stockée à sa propre capture, sinon repli
  // snapshot (legacy, ou v1 : pas de delta donc pas de frame stockée).
  const prev_frame = frame
    ? prevSource?.frame ?? frameDims(prevVersion?.analysis_json as DeltaJSON | null)
    : storedPrevFrame ?? (prevSnap ? renderFrame(prevSnap) : null);

  return c.json({
    version: versionData, prev_version: prevVersion,
    render_url: curUrl?.url ?? null,             render_kind: curUrl?.kind ?? null,
    render_source: curUrl?.source ?? null,
    prev_render_url: prevUrl?.url ?? null,        prev_render_kind: prevUrl?.kind ?? null,
    prev_render_source: prevUrl?.source ?? null,
    current_frame, prev_frame,
    // Page-centric : cadres navigables (frames touchées). null pour les versions frame.
    viewports: delta?.viewports ?? null,
    // Entrées/sorties de périmètre : à afficher À PART, jamais mêlées aux vrais ajouts
    // et suppressions — sinon le changelog présente un changement de suivi comme un
    // changement de design.
    scope_out: delta?.scopeOut ?? null,
    node_diffs: frame ? nodeDiffs.filter(n => n.viewport === frame) : nodeDiffs,
  });
});

/**
 * GET /api/versions/versions/:id/snapshot
 * Returns the raw snapshot JSON for a version (fetched from Storage).
 * Used by the plugin to get the data needed for canvas restore.
 */
versionsRouter.get('/versions/:id/snapshot', pluginMiddleware, async (c) => {
  const supabase = getSupabaseClient();
  const { data: version } = await supabase
    .from('versions')
    .select('*, assets!inner(project_id)')
    .eq('id', c.req.param('id'))
    .single();

  if (!version) return c.json<ErrorResponse>({ error: 'Version not found' }, 404);
  if ((version.assets as { project_id: string }).project_id !== c.get('projectId'))
    return c.json<ErrorResponse>({ error: 'Forbidden' }, 403);

  const snapshot = await resolveSnapshot(getSupabaseStorage(), version);
  if (!snapshot) return c.json<ErrorResponse>({ error: 'Snapshot not found in storage' }, 404);

  return c.json({ snapshot });
});

/**
 * PUT /api/versions/versions/:id/status
 * Update version status: draft | review | approved
 */
versionsRouter.put('/versions/:id/status', pluginMiddleware, zValidator('json', statusSchema), async (c) => {
  const id = c.req.param('id');
  const { status } = c.req.valid('json');

  const owned = await loadOwnedVersion(getSupabaseClient(), id, c.get('projectId'));
  if ('error' in owned) {
    return owned.error === 'forbidden'
      ? c.json<ErrorResponse>({ error: 'Forbidden' }, 403)
      : c.json<ErrorResponse>({ error: 'Version not found' }, 404);
  }

  // Pas d'approved_by : il référence un compte (profiles), or le plugin n'identifie qu'un projet.
  const update: Partial<Version> = {
    status,
    approved_at: status === 'approved' ? new Date().toISOString() : null,
  };

  const { data, error } = await getSupabaseClient()
    .from('versions').update(update).eq('id', id).select().single();

  if (error || !data) return dbError(c, 'Failed to update status', error);
  return c.json<ApproveVersionResponse>({ version: data });
});

/**
 * GET /api/versions/compare?from=<id>&to=<id>
 * « Depuis ta dernière visite » : changement NET entre deux versions d'un même historique
 * (diff direct, pas la somme des étapes) résumé par l'IA. Rien n'est stocké.
 */
versionsRouter.get('/compare', pluginMiddleware, async (c) => {
  const supabase = getSupabaseClient();
  const storage = getSupabaseStorage();
  const load = (id?: string) => loadOwnedVersion(supabase, id ?? '', c.get('projectId'));
  const [f, t] = await Promise.all([load(c.req.query('from')), load(c.req.query('to'))]);
  if ('error' in f || 'error' in t) {
    const forbidden = ('error' in f && f.error === 'forbidden') || ('error' in t && t.error === 'forbidden');
    return forbidden ? c.json<ErrorResponse>({ error: 'Forbidden' }, 403) : c.json<ErrorResponse>({ error: 'Version not found' }, 404);
  }
  type Row = { asset_id: string; storage_path: string | null; author_name: string | null };
  const from = f.version as unknown as Row, to = t.version as unknown as Row;
  if (from.asset_id !== to.asset_id) return c.json<ErrorResponse>({ error: 'Versions from different histories' }, 400);

  const [a, b] = await Promise.all([resolveSnapshot(storage, from), resolveSnapshot(storage, to)]);
  if (!a || !b) return c.json<ErrorResponse>({ error: 'Snapshot not found in storage' }, 404);
  const delta = netDelta(a, b);
  const summary = await summarizeDelta(delta, to.author_name ?? 'l’équipe');
  return c.json({ summary, totalChanges: delta.totalChanges });
});

export { versionsRouter };
