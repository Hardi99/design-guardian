import type { SupabaseClient } from '@supabase/supabase-js';
import type { FigmaSnapshot, DeltaJSON } from '../types/figma.js';
import { getSupabaseStorage } from '../config/supabase.js';
import { renderPathFor } from './versioning.service.js';
import { generateSvgFromSnapshot } from './svg-generator.service.js';

const SNAPSHOTS_BUCKET = 'snapshots';

export interface RenderUrl { url: string; kind: 'svg' | 'png'; source: 'blob' | 'legacy' | 'reconstruction' }

function toFullSvgB64(snapshot: FigmaSnapshot | null): string | null {
  if (!snapshot) return null;
  try {
    return Buffer.from(generateSvgFromSnapshot(snapshot)).toString('base64');
  } catch { return null; }
}

// Résout l'URL signée du blob render (PNG > SVG) ou un data-URL legacy, sans download.
// `source` indique l'origine du rendu : 'blob' = fichier binaire réel, 'legacy' = ancien JSON,
// 'reconstruction' = SVG reconstruit depuis les propriétés natives (pas un export Figma).
// Page-centric : `frame` = clé de la frame dont on veut le rendu.
export async function resolveRenderUrl(
  storagePath: string | null, snapshot: FigmaSnapshot | null, frame: string | null,
): Promise<RenderUrl | null> {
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
}

// Page-centric : une frame n'est rendue qu'aux versions où elle apparaît ou change. Son image
// « avant » est donc celle de la DERNIÈRE version antérieure où elle a été rendue (remontée
// bornée de la chaîne parent_id), pas forcément la parente directe. Les versions où elle n'était
// pas suivie sont sautées : elle a pu être retirée du suivi puis suivie à nouveau.
export async function frameRenderSource(
  supabase: SupabaseClient, parentId: string | null, frame: string,
): Promise<{ storagePath: string | null; frame: { w: number; h: number } | null } | null> {
  let id = parentId;
  for (let i = 0; id && i < 50; i++) {
    const { data: v } = await supabase
      .from('versions').select('id, parent_id, storage_path, analysis_json').eq('id', id).single();
    if (!v) return null;
    const f = (v.analysis_json as DeltaJSON | null)?.frames?.find(x => x.key === frame);
    if (f && f.status !== 'unchanged') return { storagePath: (v.storage_path as string | null) ?? null, frame: f.frame ?? null };
    id = (v.parent_id as string | null) ?? null;
  }
  return null;
}
