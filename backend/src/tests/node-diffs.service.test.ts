import { describe, it, expect } from 'vitest';
import { buildNodeDiffs } from '../services/node-diffs.service.js';
import type { DeltaJSON, NodeDelta } from '../types/figma.js';

// Changements par calque renvoyés au plugin (écran « Avant / après ») : chemin nominal sans
// snapshot (géométrie et significativité stockées à la capture).
const node = (id: string, extra: Partial<NodeDelta> = {}): NodeDelta =>
  ({ nodeId: id, nodeName: id, nodeType: 'RECTANGLE', changes: [], ...extra });

const delta = (d: Partial<DeltaJSON>): DeltaJSON => ({
  modified: [], added: [], removed: [], totalChanges: 0,
  metadata: { v1CapturedAt: '', v2CapturedAt: '', epsilon: 0.01, processingTimeMs: 0 },
  ...d,
});

const box = { x: 1, y: 2, w: 3, h: 4 };

describe('buildNodeDiffs', () => {
  it('sans delta (1re itération) : aucun changement', () => {
    expect(buildNodeDiffs(null, null, null)).toEqual([]);
  });

  it('modifié : significativité stockée, bbox « après », regroupement d’instance, viewport', () => {
    const [d] = buildNodeDiffs(delta({ modified: [node('a', {
      significance: 'minor', bbox: box, instanceRoot: 'i1', instanceName: 'Icône', instanceBbox: box, viewport: 'f1',
    })] }), null, null);
    expect(d).toMatchObject({
      nodeId: 'a', kind: 'modified', significance: 'minor',
      before_bbox: null, after_bbox: box,
      instance_root: 'i1', instance_name: 'Icône', instance_before_bbox: null, instance_after_bbox: box,
      viewport: 'f1',
    });
    expect(d.readable).toEqual([]);
  });

  it('ajouté : notable, bbox « après » seulement', () => {
    const [d] = buildNodeDiffs(delta({ added: [node('b', { bbox: box })] }), null, null);
    expect(d).toMatchObject({ kind: 'added', significance: 'notable', before_bbox: null, after_bbox: box });
  });

  it('supprimé : notable, bbox « avant » seulement', () => {
    const [d] = buildNodeDiffs(delta({ removed: [node('c', { bbox: box, instanceBbox: box })] }), null, null);
    expect(d).toMatchObject({
      kind: 'removed', significance: 'notable', before_bbox: box, after_bbox: null,
      instance_before_bbox: box, instance_after_bbox: null,
    });
  });

  it('legacy sans significativité ni snapshot : modifié = minor, sans bbox', () => {
    const [d] = buildNodeDiffs(delta({ modified: [node('a')] }), null, null);
    expect(d).toMatchObject({ significance: 'minor', after_bbox: null, viewport: null, instance_root: null });
  });

  it('ordre conservé : modifiés, puis ajoutés, puis supprimés', () => {
    const out = buildNodeDiffs(delta({ modified: [node('m')], added: [node('a')], removed: [node('r')] }), null, null);
    expect(out.map(d => d.kind)).toEqual(['modified', 'added', 'removed']);
  });
});

it('modifié : cadres « avant » stockés à la capture → vignette « avant »', () => {
  const [d] = buildNodeDiffs(delta({ modified: [node('a', { bbox: box, beforeBbox: { ...box, x: 9 }, beforeInstanceBbox: { ...box, x: 8 } })] }), null, null);
  expect(d).toMatchObject({ before_bbox: { x: 9 }, instance_before_bbox: { x: 8 } });
});
