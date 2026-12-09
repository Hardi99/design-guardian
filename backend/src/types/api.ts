import { z } from 'zod';
import type { Project, Asset, Version } from './database.js';
import type { DeltaJSON } from './figma.js';

// ── Projects (web app) ────────────────────────────────────────────────────────

export const createProjectSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
});
export type CreateProjectRequest = z.infer<typeof createProjectSchema>;
export interface ProjectResponse       { project: Project }
export interface ProjectsListResponse  { projects: Project[] }

// ── Auto-init (plugin — no auth, identified by Figma file key) ────────────────

export const autoInitSchema = z.object({
  // L'identifiant donne la clé d'API du projet : il doit être imprévisible. Seul l'id
  // aléatoire posé par le plugin dans le fichier (32 hex) est accepté — jamais la clé
  // d'URL Figma (visible dans tout lien de partage) ni un id de nœud (« 0:1 »).
  figma_file_key: z.string().regex(/^[0-9a-f]{32}$/, 'figma_file_key must be the plugin file id (32 hex)'),
  figma_file_name: z.string().min(1).max(200),
});
export type AutoInitRequest = z.infer<typeof autoInitSchema>;

// Séparation d'un fichier d'un projet partagé (cf. split.service) : même identifiant que
// l'auto-init, + les assets que le plugin a trouvés dans le fichier ouvert.
export const splitSchema = autoInitSchema.extend({
  asset_ids: z.array(z.string().uuid()).max(500),
});
export interface AutoInitResponse {
  api_key: string;
  project: { id: string; name: string; plan: string };
  // page_id : page Figma suivie (première capture) ; null = aucune capture (cf. asset-page.service).
  assets: Array<Asset & { page_id: string | null; version_count: number }>;
}

// ── Assets (plugin) ───────────────────────────────────────────────────────────

export const createAssetSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  asset_type: z.enum(['logo', 'icon', 'packaging', 'illustration', 'ui', 'other']).default('other'),
  // Unité de capture (migration 018). Déclarée par le client : un id de page Figma n'est
  // pas distinguable d'un id de nœud, le serveur ne peut donc pas la déduire.
  scope: z.enum(['frame', 'page']).optional(),
});
export type CreateAssetRequest = z.infer<typeof createAssetSchema>;
export interface AssetResponse      { asset: Asset }
export interface AssetsListResponse { assets: Asset[] }

// ── Checkpoints (plugin) ──────────────────────────────────────────────────────

const figmaColorSchema = z.object({
  r: z.number().min(0).max(1),
  g: z.number().min(0).max(1),
  b: z.number().min(0).max(1),
  a: z.number().min(0).max(1),
});
export const figmaFillSchema = z.object({
  type: z.string(),
  color: figmaColorSchema.optional(),
  opacity: z.number().optional(),
  visible: z.boolean().optional(),
  gradientStops: z.array(z.object({
    position: z.number(),
    color: figmaColorSchema,
  })).optional(),
  gradientAngle: z.number().optional(),
  // Fills IMAGE — hash de référence + mode d'échelle (octets non stockés, cf. spec)
  imageHash: z.string().optional(),
  scaleMode: z.string().optional(),
});
const figmaStrokeSchema = z.object({
  type: z.string(),
  color: figmaColorSchema.optional(),
  opacity: z.number().optional(),
  visible: z.boolean().optional(),
});
const figmaVectorPathSchema = z.object({
  windingRule: z.enum(['EVENODD', 'NONZERO']),
  data: z.string(),
});
const figmaEffectSchema = z.object({
  type: z.enum(['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR']),
  visible: z.boolean(),
  radius: z.number(),
  color: figmaColorSchema.optional(),
  offset: z.object({ x: z.number(), y: z.number() }).optional(),
  spread: z.number().optional(),
});
const nodeSnapshotSchema: z.ZodType = z.lazy(() =>
  z.object({
    dg_id: z.string().optional(),
    id: z.string(), name: z.string(), type: z.string(),
    x: z.number(), y: z.number(), width: z.number(), height: z.number(),
    opacity: z.number(),
    visible: z.boolean().optional(),
    rotation: z.number().optional(),
    fills: z.array(figmaFillSchema),
    strokes: z.array(figmaStrokeSchema),
    strokeWeight: z.number().optional(),
    cornerRadius: z.number().optional(),
    cornerRadii: z.array(z.number()).length(4).optional(),
    aabb: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
    layoutSizingHorizontal: z.enum(['FIXED', 'HUG', 'FILL']).optional(),
    layoutSizingVertical: z.enum(['FIXED', 'HUG', 'FILL']).optional(),
    layoutPositioning: z.enum(['AUTO', 'ABSOLUTE']).optional(),
    layoutMode: z.enum(['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID']).optional(),
    floating: z.boolean().optional(),
    autoLayout: z.object({
      itemSpacing: z.number(),
      paddingTop: z.number(), paddingRight: z.number(), paddingBottom: z.number(), paddingLeft: z.number(),
      primaryAxisAlignItems: z.string(),
      counterAxisAlignItems: z.string(),
      layoutWrap: z.string(),
    }).optional(),
    component: z.object({
      key: z.string(),
      name: z.string(),
      set: z.string().optional(), setKey: z.string().optional(),
      variant: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
    }).optional(),
    effects: z.array(figmaEffectSchema).optional(),
    characters: z.string().optional(),
    fontSize: z.number().optional(),
    fontFamily: z.string().optional(),
    fontWeight: z.number().optional(),
    fontStyle: z.string().optional(),
    fontStyleName: z.string().optional(),
    letterSpacing: z.number().optional(),
    lineHeight: z.number().optional(),
    vectorPaths: z.array(figmaVectorPathSchema).optional(),
    children: z.array(nodeSnapshotSchema).optional(),
  })
);
const figmaSnapshotSchema = z.object({
  figmaNodeId: z.string(), figmaNodeName: z.string(),
  capturedAt: z.string(), root: nodeSnapshotSchema,
  pageKeys: z.array(z.string().max(200)).max(20000).optional(),
});

export const createCheckpointSchema = z.object({
  asset_id: z.string().uuid(),
  branch_name: z.string().min(1).max(100).default('main'),
  snapshot_json: figmaSnapshotSchema,
  figma_node_id: z.string().optional(),
  render_svg_b64: z.string().optional(),
  render_kind: z.enum(['svg', 'png']).optional(),
  notify_email: z.string().email().optional(),
  // Le plugin récent demande de ne pas enregistrer une capture où rien n'a changé.
  skip_unchanged: z.boolean().optional(),
  author: z.object({
    figma_id: z.string(),
    name: z.string(),
    avatar_url: z.string().optional(),
  }),
});
export type CreateCheckpointRequest = z.infer<typeof createCheckpointSchema>;

// Upload différé du rendu (option A) : le nouveau plugin envoie le rendu ici, après le
// POST /checkpoints, au lieu de l'embarquer dans le chemin critique de la capture.
export const uploadRenderSchema = z.object({
  render_svg_b64: z.string().min(1),
  render_kind: z.enum(['svg', 'png']).default('svg'),
  // Page-centric : clé de la frame rendue (dg_id ou id Figma). Sert de nom de fichier :
  // caractères restreints.
  frame_key: z.string().regex(/^[A-Za-z0-9:;_-]{1,64}$/).optional(),
});
export interface CheckpointResponse {
  version: Version;
  analysis: DeltaJSON | null;
  ai_summary: string | null;
  render_frames: Array<{ key: string; id: string }>; // page-centric : frames à rendre (cf. frames.service)
}

// ── Version tree (plugin) ─────────────────────────────────────────────────────

export interface VersionTreeResponse {
  versions: Version[];
  branches: string[];
}

// ── Approve ───────────────────────────────────────────────────────────────────

export interface ApproveVersionResponse { version: Version }

// ── Generic ───────────────────────────────────────────────────────────────────

export interface ErrorResponse   { error: string; details?: string }
export interface SuccessResponse { message: string }

// ── Paiements (abonnement par compte) ─────────────────────────────────────────
export const checkoutSchema = z.object({
  plan: z.enum(['pro', 'team']),
  interval: z.enum(['monthly', 'yearly']).default('monthly'),
  success_url: z.string().url(),
  cancel_url: z.string().url(),
});
export type CheckoutRequest = z.infer<typeof checkoutSchema>;

export const portalSchema = z.object({
  return_url: z.string().url(),
});
export type PortalRequest = z.infer<typeof portalSchema>;

// ── Branches / versions (plugin) ──────────────────────────────────────────────
export const statusSchema = z.object({
  status: z.enum(['draft', 'review', 'approved']),
});
export type StatusRequest = z.infer<typeof statusSchema>;

export const restoreSchema = z.object({
  branch_name: z.string().min(1).max(100),
  author: z.object({
    figma_id: z.string(),
    name: z.string(),
    avatar_url: z.string().optional(),
  }),
});
export type RestoreRequest = z.infer<typeof restoreSchema>;

// ── Pont billing↔identité (device-code) ──────────────────────────────────────
export const linkStartSchema = z.object({
  figma_user_id: z.string().min(1).max(64),
  figma_user_name: z.string().max(120).optional(),
});
export const linkApproveSchema = z.object({ code: z.string().min(1).max(64) });
