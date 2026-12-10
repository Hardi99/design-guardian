import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { getSupabaseClient, getSupabaseStorage } from '../config/supabase.js';
import { captureMeta, deleteVersion, type DeletedVersion } from '../services/version-delete.service.js';
import { pluginMiddleware } from '../middleware/plugin.middleware.js';
import { checkpointsCreatedTotal } from '../services/metrics.service.js';
import { generateAndStoreSummary } from '../services/checkpoint-ai.service.js';
import { sendCheckpointNotification } from '../services/notification.service.js';
import { createCheckpointSchema, uploadRenderSchema } from '../types/api.js';
import { isNodeMismatch } from '../services/node-match.js';
import { createVersionAtomic, downloadSnapshot, uploadRender } from '../services/versioning.service.js';
import { withReturningFrames } from '../services/continuity.service.js';
import { framesToRender } from '../services/frames.service.js';
import type { CheckpointResponse, ErrorResponse } from '../types/api.js';
import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';
import type { ProjectEnv } from '../types/hono.js';

const checkpointsRouter = new Hono<ProjectEnv>();

checkpointsRouter.post('/', pluginMiddleware, zValidator('json', createCheckpointSchema), async (c) => {
  const supabase = getSupabaseClient();
  const storage = getSupabaseStorage();
  const projectId = c.get('projectId');
  const body = c.req.valid('json');

  // 1. L'asset appartient-il à ce projet ?
  const { data: asset, error: assetError } = await supabase
    .from('assets').select('id, project_id, name').eq('id', body.asset_id).eq('project_id', projectId).single();
  if (assetError || !asset) return c.json<ErrorResponse>({ error: 'Asset not found' }, 404);

  // 2. Cohérence de nœud (dg_id stable vs id Figma volatil après restore-par-clone).
  if (body.figma_node_id) {
    const { data: prevOnBranch } = await supabase
      .from('versions').select('figma_node_id, storage_path')
      .eq('asset_id', body.asset_id).eq('branch_name', body.branch_name)
      .not('figma_node_id', 'is', null).limit(1).maybeSingle();
    if (prevOnBranch?.figma_node_id && prevOnBranch.figma_node_id !== body.figma_node_id) {
      const incomingDgId = (body.snapshot_json as FigmaSnapshot).root.dg_id;
      let prevDgId: string | undefined;
      if (prevOnBranch.storage_path) prevDgId = (await downloadSnapshot(storage, prevOnBranch.storage_path))?.root.dg_id;
      if (isNodeMismatch(
        { figmaNodeId: prevOnBranch.figma_node_id, dgId: prevDgId },
        { figmaNodeId: body.figma_node_id, dgId: incomingDgId },
      )) {
        return c.json<ErrorResponse>({ error: 'Node mismatch: this branch already tracks a different Figma element.' }, 409);
      }
    }
  }

  // 3. Création atomique. Le diff (synchrone) est calculé dans computeMeta contre le prev réel.
  let pendingDelta: DeltaJSON | null = null;
  const result = await createVersionAtomic(supabase, storage, {
    assetId: body.asset_id,
    branchName: body.branch_name,
    snapshot: body.snapshot_json as FigmaSnapshot,
    renderB64: body.render_svg_b64 ?? null,
    renderKind: body.render_kind ?? 'svg',
    figmaNodeId: body.figma_node_id ?? null,
    author: body.author,
    computeMeta: async (prev) => {
      pendingDelta = null; // reset par tentative : sur retry 23505, seul le dernier slot fait foi
      const downloaded = prev?.storage_path ? await downloadSnapshot(storage, prev.storage_path) : null;
      if (prev?.storage_path && !downloaded) return { analysisJson: null, aiSummary: null };
      // Une frame qui revient dans le suivi est comparée à son dernier état connu (continuité).
      const snap = body.snapshot_json as FigmaSnapshot;
      const prevSnapshot = downloaded
        ? await withReturningFrames(supabase, storage, { assetId: body.asset_id, branchName: body.branch_name }, downloaded, snap)
        : null;
      const a = captureMeta(prevSnapshot, snap, body.skip_unchanged === true, body.restored_from);
      if ('skip' in a) return a;
      pendingDelta = a.needsAi;
      return { analysisJson: a.analysisJson, aiSummary: a.aiSummary };
    },
  });

  if (!result.ok) return c.json<ErrorResponse>({ error: result.error }, result.status);
  // Rien n'a changé depuis la dernière itération : aucune ligne créée.
  if (result.skipped) return c.json({ unchanged: true, since: result.prev.version_number }, 200);
  const { version, analysisJson } = result;

  checkpointsCreatedTotal.inc();

  // 3b. 1re capture d'une page : l'historique prend son nom. Le plugin réutilise un historique
  // vide créé en visitant une autre page, qui en gardait le nom. Best-effort (cosmétique).
  const snap = body.snapshot_json as FigmaSnapshot;
  if (version.version_number === 1 && snap.root.type === 'PAGE' && snap.figmaNodeName && snap.figmaNodeName !== asset.name) {
    const { error: renameError } = await supabase.from('assets').update({ name: snap.figmaNodeName }).eq('id', body.asset_id);
    if (renameError) console.warn('[checkpoints] renommage de l’historique impossible', renameError.message);
  }

  // 4. Patch Note IA en arrière-plan (fire-and-forget) ; sinon email best-effort.
  if (pendingDelta) {
    void generateAndStoreSummary({
      versionId: version.id, delta: pendingDelta, authorName: body.author.name,
      branchName: body.branch_name, versionNumber: version.version_number,
      projectName: asset.name ?? 'Design Guardian', notifyEmail: body.notify_email ?? null,
    });
  } else if (body.notify_email) {
    sendCheckpointNotification({
      to: body.notify_email, authorName: body.author.name, projectName: asset.name ?? 'Design Guardian',
      branchName: body.branch_name, versionNumber: version.version_number, aiSummary: version.ai_summary,
    }).catch(() => { /* best-effort */ });
  }

  return c.json<CheckpointResponse>({
    version, analysis: analysisJson, ai_summary: version.ai_summary,
    // Frames dont le plugin doit exporter un rendu (nouvelles + modifiées, plafonnées).
    render_frames: framesToRender(analysisJson?.frames ?? []),
  }, 201);
});

// GET /api/checkpoints/:id — récupère une version (pour le polling du Patch Note).
// Ownership : la version doit appartenir à un asset du projet courant.
checkpointsRouter.get('/:id', pluginMiddleware, async (c) => {
  const id = c.req.param('id');
  if (!id) return c.json<ErrorResponse>({ error: 'Checkpoint id is required' }, 400);

  const { data, error } = await getSupabaseClient()
    .from('versions')
    .select('*, assets!inner(project_id)')
    .eq('id', id)
    .eq('assets.project_id', c.get('projectId'))
    .single();

  if (error || !data) return c.json<ErrorResponse>({ error: 'Checkpoint not found' }, 404);
  return c.json({ version: data });
});

// DELETE /api/checkpoints/:id — supprime une version (Gold comprise). La suivante est comparée
// à la précédente : la réponse liste ses frames à rendre (le plugin les rend depuis ses copies).
checkpointsRouter.delete('/:id', pluginMiddleware, async (c) => {
  const db = getSupabaseClient();
  const { data, error } = await db
    .from('versions')
    .select('id, asset_id, branch_name, parent_id, version_number, storage_path, assets!inner(project_id, name)')
    .eq('id', c.req.param('id'))
    .eq('assets.project_id', c.get('projectId'))
    .single();
  if (error || !data) return c.json<ErrorResponse>({ error: 'Version not found' }, 404);

  const { assets, ...version } = data as unknown as DeletedVersion & { assets: { name: string | null } };
  let result: Awaited<ReturnType<typeof deleteVersion>>;
  try { result = await deleteVersion(db, getSupabaseStorage(), version); }
  catch (e) { return c.json<ErrorResponse>({ error: (e as Error).message }, 500); }

  // Résumé IA des versions dont le diff a changé (arrière-plan, comme à la capture).
  for (const child of result.children) {
    if (!child.needsAi) continue;
    const { data: v } = await db.from('versions').select('version_number, author_name').eq('id', child.versionId).single();
    void generateAndStoreSummary({
      versionId: child.versionId, delta: child.needsAi, authorName: v?.author_name ?? 'Anonyme',
      branchName: version.branch_name, versionNumber: v?.version_number ?? 0, projectName: assets?.name ?? 'Design Guardian',
    });
  }
  return c.json({ rerender: result.children.map(ch => ({ version_id: ch.versionId, frames: ch.renderFrames })) });
});

// POST /api/checkpoints/:id/render — upload différé du rendu (option A). Le nouveau plugin
// pousse le rendu ici après le POST /checkpoints, hors du chemin critique de la capture.
// Ownership : la version doit appartenir à un asset du projet courant.
checkpointsRouter.post('/:id/render', pluginMiddleware, zValidator('json', uploadRenderSchema), async (c) => {
  const id = c.req.param('id');
  if (!id) return c.json<ErrorResponse>({ error: 'Checkpoint id is required' }, 400);
  const { render_svg_b64, render_kind, frame_key } = c.req.valid('json');

  const { data: version, error } = await getSupabaseClient()
    .from('versions')
    .select('storage_path, assets!inner(project_id)')
    .eq('id', id)
    .eq('assets.project_id', c.get('projectId'))
    .single();

  if (error || !version) return c.json<ErrorResponse>({ error: 'Checkpoint not found' }, 404);
  if (!version.storage_path) return c.json<ErrorResponse>({ error: 'Version has no snapshot to attach a render to' }, 400);

  const { error: upErr } = await uploadRender(getSupabaseStorage(), version.storage_path as string, render_svg_b64, render_kind, frame_key);
  if (upErr) return c.json<ErrorResponse>({ error: upErr.message }, 502);
  return c.json({ ok: true });
});

// POST /api/checkpoints/:id/regenerate — relance la génération du Patch Note
// à partir de l'analysis_json déjà stocké (pas de re-diff). Filet en cas d'échec async.
checkpointsRouter.post('/:id/regenerate', pluginMiddleware, async (c) => {
  const id = c.req.param('id');
  if (!id) return c.json<ErrorResponse>({ error: 'Checkpoint id is required' }, 400);

  const { data: version, error } = await getSupabaseClient()
    .from('versions')
    .select('id, analysis_json, branch_name, version_number, author_name, assets!inner(project_id, name)')
    .eq('id', id)
    .eq('assets.project_id', c.get('projectId'))
    .single();

  if (error || !version) return c.json<ErrorResponse>({ error: 'Checkpoint not found' }, 404);
  if (!version.analysis_json) return c.json<ErrorResponse>({ error: 'Nothing to regenerate' }, 400);

  const assetRel = version.assets as unknown as { name: string | null };
  const ok = await generateAndStoreSummary({
    versionId: version.id,
    delta: version.analysis_json as DeltaJSON,
    authorName: version.author_name ?? 'Anonyme',
    branchName: version.branch_name,
    versionNumber: version.version_number,
    projectName: assetRel?.name ?? 'Design Guardian',
  });
  if (!ok) return c.json<ErrorResponse>({ error: 'Regeneration failed' }, 502);

  const { data: updated } = await getSupabaseClient()
    .from('versions').select('*').eq('id', id).single();
  return c.json({ version: updated });
});

export { checkpointsRouter };
