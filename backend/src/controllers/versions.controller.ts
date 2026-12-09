import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { getSupabaseClient, getSupabaseStorage } from '../config/supabase.js';
import { pluginMiddleware } from '../middleware/plugin.middleware.js';
import { generateSvgFromSnapshot } from '../services/svg-generator.service.js';
import type { VersionTreeResponse, ApproveVersionResponse, ErrorResponse } from '../types/api.js';
import { statusSchema, restoreSchema } from '../types/api.js';
import { createVersionAtomic, resolveSnapshot, downloadSnapshot, renderPathFor } from '../services/versioning.service.js';
import { netDelta } from '../services/net-delta.service.js';
import { nodeBboxRelative, renderFrame } from '../services/geometry.service.js';
import { generateAndStoreSummary, summarizeDelta } from '../services/checkpoint-ai.service.js';
import type { Version } from '../types/database.js';
import type { ProjectEnv } from '../types/hono.js';
import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';
import { derivedMoveIds, rankDelta } from '../services/significance.service.js';
import { formatNodeChanges, type ReadableChange } from '../services/change-format.service.js';
import { buildTreeMaps } from '../services/tree.service.js';
import { loadOwnedVersion } from '../services/ownership.service.js';

const versionsRouter = new Hono<ProjectEnv>();

const SNAPSHOTS_BUCKET = 'snapshots';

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
    .select('id, version_number, branch_name, status, ai_summary, author_name, author_figma_id, author_avatar_url, created_at, parent_id, asset_id, figma_node_id, approved_at, approved_by, frames:analysis_json->frames, total_changes:analysis_json->totalChanges, scope_in:analysis_json->scopeIn, scope_out:analysis_json->scopeOut')
    .eq('asset_id', asset_id)
    .order('created_at', { ascending: true });

  if (error) return c.json<ErrorResponse>({ error: 'Failed to fetch versions', details: error.message }, 500);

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

  const toFullSvgB64 = (snapshot: FigmaSnapshot | null): string | null => {
    if (!snapshot) return null;
    try {
      return Buffer.from(generateSvgFromSnapshot(snapshot)).toString('base64');
    } catch { return null; }
  };

  // Résout l'URL signée du blob render (PNG > SVG) ou un data-URL legacy, sans download.
  // `source` indique l'origine du rendu : 'blob' = fichier binaire réel, 'legacy' = ancien JSON,
  // 'reconstruction' = SVG reconstruit depuis les propriétés natives (pas un export Figma).
  // Page-centric : diff d'UNE frame (clé) — rendu, changements et cadres de cette frame.
  const frame = c.req.query('frame') || null;

  const resolveRenderUrl = async (storagePath: string | null, snapshot: FigmaSnapshot | null): Promise<{ url: string; kind: 'svg' | 'png'; source: 'blob' | 'legacy' | 'reconstruction' } | null> => {
    if (storagePath) {
      const store = getSupabaseStorage().from(SNAPSHOTS_BUCKET);
      for (const kind of ['png', 'svg'] as const) {
        const { data } = await store.createSignedUrl(renderPathFor(storagePath, kind, frame ?? undefined), 3600);
        if (data?.signedUrl) return { url: data.signedUrl, kind, source: 'blob' };
      }
      // Rendu de frame absent : on le dit (« Rendu indisponible. »), sans repli sur le rendu
      // d'une autre frame ni sur une reconstruction approximative (spec page-centric D6).
      if (frame) return null;
      const { data: legacy } = await store.download(storagePath.replace('.json', '_render.json'));
      if (legacy) {
        try {
          const j = JSON.parse(await legacy.text()) as { svg_b64?: string; png_b64?: string };
          if (j.png_b64) return { url: `data:image/png;base64,${j.png_b64}`, kind: 'png', source: 'legacy' };
          if (j.svg_b64) return { url: `data:image/svg+xml;base64,${j.svg_b64}`, kind: 'svg', source: 'legacy' };
        } catch { /* fallback */ }
      }
    }
    const recon = toFullSvgB64(snapshot);
    return recon ? { url: `data:image/svg+xml;base64,${recon}`, kind: 'svg', source: 'reconstruction' } : null;
  };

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

  // Page-centric : une frame n'est rendue qu'aux versions où elle apparaît ou change. Son image
  // « avant » est donc celle de la DERNIÈRE version antérieure où elle a été rendue (remontée
  // bornée de la chaîne parent_id), pas forcément la parente directe.
  const frameRenderSource = async (): Promise<string | null> => {
    let id = (versionData.parent_id as string | null) ?? null;
    for (let i = 0; id && i < 50; i++) {
      const { data: v } = await supabase
        .from('versions').select('id, parent_id, storage_path, analysis_json').eq('id', id).single();
      if (!v) return null;
      const f = (v.analysis_json as DeltaJSON | null)?.frames?.find(x => x.key === frame);
      if (!f) return null; // frame pas suivie à cette version : pas d'état « avant »
      if (f.status !== 'unchanged') return (v.storage_path as string | null) ?? null;
      id = (v.parent_id as string | null) ?? null;
    }
    return null;
  };

  const [curUrl, prevUrl] = wantThumbs
    ? await Promise.all([
        resolveRenderUrl(versionData.storage_path, currentSnap),
        resolveRenderUrl(frame ? await frameRenderSource() : prevVersion?.storage_path ?? null, prevSnap),
      ])
    : [null, null];

  const nodeDiffs: Array<{
    nodeId: string; nodeName: string; nodeType: string;
    changes: unknown[]; kind: 'modified' | 'added' | 'removed';
    readable: ReadableChange[];
    significance: 'notable' | 'minor';
    before_bbox: { x: number; y: number; w: number; h: number } | null;
    after_bbox:  { x: number; y: number; w: number; h: number } | null;
    // Regroupement icône/composant : les nœuds internes d'une INSTANCE partagent le même
    // instance_root → le plugin les replie en 1 seul élément (boîte = instance_*_bbox).
    instance_root: string | null;
    instance_name: string | null;
    instance_before_bbox: { x: number; y: number; w: number; h: number } | null;
    instance_after_bbox:  { x: number; y: number; w: number; h: number } | null;
    // Page-centric : viewport (enfant de premier niveau) auquel ce nœud appartient.
    // C'est l'unité de rendu ET le repère de before_bbox/after_bbox.
    viewport: string | null;
  }> = [];

  // Significativité PAR NŒUD : stockée à la capture (stampSignificance, cf. significance.service)
  // en priorité — l'arbre complet (nécessaire à la détection des moves « portés » en cascade)
  // n'existe qu'au moment de la capture, donc on ne le reconstruit PAS ici sur le chemin
  // nominal. 'derived' (ids dont le move est une conséquence du parent, pas authored) est
  // déduit du stockage (nd.significance === 'minor') ou, en repli legacy, de l'arbre
  // reconstruit à partir d'un snapshot déjà téléchargé plus haut (currentSnap).
  const hasStoredSig = !!delta && delta.modified.some(n => n.significance !== undefined);
  let derived = new Set<string>();
  let notableModIds = new Set<string>();
  if (delta && hasStoredSig) {
    derived = new Set(delta.modified.filter(n => n.significance === 'minor').map(n => n.nodeId));
    notableModIds = new Set(delta.modified.filter(n => n.significance === 'notable').map(n => n.nodeId));
  } else if (delta && currentSnap) {
    const tree = buildTreeMaps(currentSnap.root);
    derived = derivedMoveIds(delta, tree.parent);
    notableModIds = new Set(rankDelta(delta, derived).notableModified.map(n => n.nodeId));
  }

  if (delta) {
    // Bbox par-nœud (position, 4 nombres) : stockée à la capture (enrichDeltaGeometry) pour
    // TOUS les nœuds → on la renvoie systématiquement, **dérivés inclus**. Sans ça, le toggle
    // « dérivés » ne pouvait rien surligner et les déplacements portés étaient invisibles ;
    // et les highlights dépendaient du chargement des vignettes (disparition à la nav ◀▶).
    // Les IMAGES (crops) restent composées côté client à partir de la frame + bbox — aucune
    // génération serveur ici. Repli nodeBboxRelative(currentSnap) seulement pour les versions
    // legacy sans géométrie stockée (currentSnap alors téléchargé plus haut).
    for (const nd of delta.modified) {
      nodeDiffs.push({
        nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
        changes: nd.changes, kind: 'modified',
        readable: formatNodeChanges(nd),
        significance: nd.significance ?? (notableModIds.has(nd.nodeId) ? 'notable' : 'minor'),
        // Le delta courant ne porte pas de bbox « avant » pour les modified : repli
        // prevSnap seulement si téléchargé (legacy) ; sinon null (crop avant = secondaire).
        before_bbox: prevSnap ? nodeBboxRelative(prevSnap, nd.nodeId) : null,
        after_bbox:  nd.bbox ?? (currentSnap ? nodeBboxRelative(currentSnap, nd.nodeId) : null),
        instance_root: nd.instanceRoot ?? null,
        instance_name: nd.instanceName ?? null,
        instance_before_bbox: null, // avant = null sur le chemin nominal (comme before_bbox)
        instance_after_bbox:  nd.instanceBbox ?? null,
        viewport: nd.viewport ?? null,
      });
    }
    for (const nd of delta.added) {
      nodeDiffs.push({
        nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
        changes: [], kind: 'added', readable: [], significance: 'notable',
        before_bbox: null,
        after_bbox:  nd.bbox ?? (currentSnap ? nodeBboxRelative(currentSnap, nd.nodeId) : null),
        instance_root: nd.instanceRoot ?? null,
        instance_name: nd.instanceName ?? null,
        instance_before_bbox: null,
        instance_after_bbox:  nd.instanceBbox ?? null,
        viewport: nd.viewport ?? null,
      });
    }
    for (const nd of delta.removed) {
      nodeDiffs.push({
        nodeId: nd.nodeId, nodeName: nd.nodeName, nodeType: nd.nodeType,
        changes: [], kind: 'removed', readable: [], significance: 'notable',
        before_bbox: nd.bbox ?? (prevSnap ? nodeBboxRelative(prevSnap, nd.nodeId) : null),
        after_bbox:  null,
        instance_root: nd.instanceRoot ?? null,
        instance_name: nd.instanceName ?? null,
        instance_before_bbox: nd.instanceBbox ?? null,
        instance_after_bbox:  null,
        viewport: nd.viewport ?? null,
      });
    }
  }

  // Page-centric, diff d'une frame : ses dimensions sont dans le résumé frames[] de la version
  // et de sa parente (aucun snapshot à télécharger).
  const frameDims = (d: DeltaJSON | null | undefined) => (frame ? d?.frames?.find(f => f.key === frame)?.frame ?? null : null);
  // Frame courante : géométrie stockée en priorité, repli snapshot (legacy) sinon.
  const current_frame = frame ? frameDims(delta) : storedFrame ?? (currentSnap ? renderFrame(currentSnap) : null);
  // Frame précédente : celle que le parent a stockée à sa propre capture, sinon repli
  // snapshot (legacy, ou v1 : pas de delta donc pas de frame stockée).
  const prev_frame = frame
    ? frameDims(prevVersion?.analysis_json as DeltaJSON | null)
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
    scope_in:  delta?.scopeIn  ?? null,
    scope_out: delta?.scopeOut ?? null,
    node_diffs: frame ? nodeDiffs.filter(n => n.viewport === frame) : nodeDiffs,
  });
});

/**
 * POST /api/versions/versions/:id/restore
 * Creates a new checkpoint on the given branch using an older version's snapshot.
 * The snapshot is fetched from Storage server-side — the frontend never needs to send it.
 * EXPLICABLE : diffs the restored state against the target branch's current head and
 * fires an AI patch note (fire-and-forget).
 */
versionsRouter.post('/versions/:id/restore', pluginMiddleware, zValidator('json', restoreSchema), async (c) => {
  const supabase = getSupabaseClient();
  const storage = getSupabaseStorage();
  const { branch_name, author } = c.req.valid('json');

  // Charger la version source + vérifier l'ownership (garde partagé).
  const owned = await loadOwnedVersion(supabase, c.req.param('id'), c.get('projectId'));
  if ('error' in owned) {
    return owned.error === 'forbidden'
      ? c.json<ErrorResponse>({ error: 'Forbidden' }, 403)
      : c.json<ErrorResponse>({ error: 'Version not found' }, 404);
  }
  const src = owned.version as unknown as {
    asset_id: string; version_number: number; branch_name: string;
    figma_node_id: string | null; storage_path: string | null;
  };

  const snapshot = await resolveSnapshot(storage, src);
  if (!snapshot) return c.json<ErrorResponse>({ error: 'Snapshot not found in storage' }, 404);

  // Création atomique sur la branche cible. Restore EXPLICABLE : on diffe l'état
  // restauré contre le head courant de la branche cible (ce que le restore change).
  let pendingDelta: DeltaJSON | null = null;
  const result = await createVersionAtomic(supabase, storage, {
    assetId: src.asset_id,
    branchName: branch_name,
    snapshot,
    renderB64: null, // le render pixel-perfect est copié depuis la source ci-dessous
    figmaNodeId: src.figma_node_id,
    author,
    computeMeta: async (prev) => {
      pendingDelta = null; // reset par tentative : sur retry 23505, seul le dernier slot fait foi
      const baseSummary = `Restauration depuis v${src.version_number} (${src.branch_name})`;
      if (!prev?.storage_path) return { analysisJson: null, aiSummary: baseSummary };
      const headSnap = await downloadSnapshot(storage, prev.storage_path);
      if (!headSnap) return { analysisJson: null, aiSummary: baseSummary };
      const delta = netDelta(headSnap, snapshot);
      if (delta.totalChanges > 0) pendingDelta = delta;
      return { analysisJson: delta.totalChanges > 0 ? delta : null, aiSummary: baseSummary };
    },
  });

  if (!result.ok) return c.json<ErrorResponse>({ error: result.error }, result.status);
  if (result.skipped) return c.json<ErrorResponse>({ error: 'Restore produced no version' }, 500); // computeMeta ne saute jamais ici
  const { version } = result;

  // Copier le render pixel-perfect de la source si présent (best-effort) — blob binaire,
  // avec repli sur l'ancien `_render.json` (versions pré-migration) pour ne pas perdre le rendu.
  if (src.storage_path && version.storage_path) {
    const store = storage.from(SNAPSHOTS_BUCKET);
    const copies: { ext: string; ctype: string }[] = [
      { ext: 'png',  ctype: 'image/png' },
      { ext: 'svg',  ctype: 'image/svg+xml' },
      { ext: 'json', ctype: 'application/json' }, // legacy
    ];
    for (const { ext, ctype } of copies) {
      const { data: renderData } = await store.download(src.storage_path.replace('.json', `_render.${ext}`));
      if (renderData) {
        await store.upload(version.storage_path.replace('.json', `_render.${ext}`), await renderData.arrayBuffer(), { contentType: ctype, upsert: true });
        break;
      }
    }
  }

  // Patch Note IA expliquant ce que le restore a changé (fire-and-forget) ; remplace
  // l'ai_summary constant par un résumé du delta dès qu'il est généré.
  if (pendingDelta) {
    void generateAndStoreSummary({
      versionId: version.id, delta: pendingDelta, authorName: author.name,
      branchName: branch_name, versionNumber: version.version_number, projectName: 'Design Guardian',
    });
  }

  return c.json({ version }, 201);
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

  const update: Partial<Version> = {
    status,
    approved_by: status === 'approved' ? c.get('projectId') : null,
    approved_at: status === 'approved' ? new Date().toISOString() : null,
  };

  const { data, error } = await getSupabaseClient()
    .from('versions').update(update).eq('id', id).select().single();

  if (error || !data) return c.json<ErrorResponse>({ error: 'Version not found', details: error?.message }, 404);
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
