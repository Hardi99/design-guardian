import { describe, it, expect } from 'vitest';
import { DiffService } from '../services/diff.service.js';
import type { FigmaSnapshot, NodeSnapshot } from '../types/figma.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeRoot(overrides: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return {
    id: 'node-1',
    name: 'Test Node',
    type: 'RECTANGLE',
    x: 0, y: 0, width: 100, height: 100,
    opacity: 1,
    fills: [{ type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8, a: 1 } }],
    strokes: [],
    ...overrides,
  };
}

function makeSnapshot(rootOverrides: Partial<NodeSnapshot> = {}): FigmaSnapshot {
  return {
    figmaNodeId: 'node-1',
    figmaNodeName: 'Test Node',
    capturedAt: new Date().toISOString(),
    root: makeRoot(rootOverrides),
  };
}

const svc = new DiffService();

// ─── Basic (no change) ────────────────────────────────────────────────────────

describe('DiffService – no changes', () => {
  it('returns zero changes for identical snapshots', () => {
    const s = makeSnapshot();
    const result = svc.compareSnapshots(s, s);
    expect(result.totalChanges).toBe(0);
    expect(result.modified).toHaveLength(0);
    expect(result.added).toHaveLength(0);
    expect(result.removed).toHaveLength(0);
  });

  it('includes correct metadata', () => {
    const s = makeSnapshot();
    const result = svc.compareSnapshots(s, s);
    expect(result.metadata.epsilon).toBe(0.01);
    expect(result.metadata.processingTimeMs).toBeGreaterThanOrEqual(0);
    expect(result.metadata.v1CapturedAt).toBe(s.capturedAt);
    expect(result.metadata.v2CapturedAt).toBe(s.capturedAt);
  });
});

// ─── Geometry ─────────────────────────────────────────────────────────────────

describe('DiffService – geometry changes', () => {
  it('detects x position change above epsilon', () => {
    const v1 = makeSnapshot({ x: 10 });
    const v2 = makeSnapshot({ x: 12.5 });
    const result = svc.compareSnapshots(v1, v2);
    const xChange = result.modified[0]?.changes.find(c => c.property === 'x');
    expect(xChange).toBeDefined();
    expect(xChange?.delta).toBe('+2.50px');
    expect(xChange?.oldValue).toBe(10);
    expect(xChange?.newValue).toBe(12.5);
  });

  it('detects y position change', () => {
    const v1 = makeSnapshot({ y: 0 });
    const v2 = makeSnapshot({ y: -5 });
    const result = svc.compareSnapshots(v1, v2);
    const yChange = result.modified[0]?.changes.find(c => c.property === 'y');
    expect(yChange).toBeDefined();
    expect(yChange?.delta).toBe('-5.00px');
  });

  it('detects width resize', () => {
    const v1 = makeSnapshot({ width: 100 });
    const v2 = makeSnapshot({ width: 200 });
    const result = svc.compareSnapshots(v1, v2);
    const wChange = result.modified[0]?.changes.find(c => c.property === 'width');
    expect(wChange).toBeDefined();
    expect(wChange?.delta).toBe('+100.00px');
  });

  it('detects height resize', () => {
    const v1 = makeSnapshot({ height: 50 });
    const v2 = makeSnapshot({ height: 80 });
    const result = svc.compareSnapshots(v1, v2);
    const hChange = result.modified[0]?.changes.find(c => c.property === 'height');
    expect(hChange).toBeDefined();
    expect(hChange?.delta).toBe('+30.00px');
  });

  it('ignores changes at or below epsilon (0.01px)', () => {
    const v1 = makeSnapshot({ x: 10 });
    const v2 = makeSnapshot({ x: 10.005 });
    const result = svc.compareSnapshots(v1, v2);
    expect(result.totalChanges).toBe(0);
  });

  it('detects change exactly above epsilon', () => {
    const v1 = makeSnapshot({ x: 0 });
    const v2 = makeSnapshot({ x: 0.011 });
    const result = svc.compareSnapshots(v1, v2);
    const xChange = result.modified[0]?.changes.find(c => c.property === 'x');
    expect(xChange).toBeDefined();
  });
});

// ─── Visual properties ────────────────────────────────────────────────────────

describe('DiffService – visual property changes', () => {
  it('detects opacity change', () => {
    const v1 = makeSnapshot({ opacity: 1 });
    const v2 = makeSnapshot({ opacity: 0.5 });
    const result = svc.compareSnapshots(v1, v2);
    const opChange = result.modified[0]?.changes.find(c => c.property === 'opacity');
    expect(opChange).toBeDefined();
    expect(opChange?.delta).toBe('100% -> 50%');
  });

  it('ignores negligible opacity difference', () => {
    const v1 = makeSnapshot({ opacity: 1 });
    const v2 = makeSnapshot({ opacity: 1.0005 });
    const result = svc.compareSnapshots(v1, v2);
    const opChange = result.modified[0]?.changes.find(c => c.property === 'opacity');
    expect(opChange).toBeUndefined();
  });

  it('detects cornerRadius change', () => {
    const v1 = makeSnapshot({ cornerRadius: 4 });
    const v2 = makeSnapshot({ cornerRadius: 12 });
    const result = svc.compareSnapshots(v1, v2);
    const crChange = result.modified[0]?.changes.find(c => c.property === 'cornerRadius');
    expect(crChange).toBeDefined();
    expect(crChange?.delta).toBe('+8.00px');
  });

  it('ignores cornerRadius when only one side has it defined', () => {
    // If v1 has no cornerRadius and v2 adds one, the service only compares when BOTH are defined
    const v1 = makeSnapshot({});
    const v2 = makeSnapshot({ cornerRadius: 8 });
    const result = svc.compareSnapshots(v1, v2);
    const crChange = result.modified[0]?.changes.find(c => c.property === 'cornerRadius');
    expect(crChange).toBeUndefined();
  });

  it('detects strokeWeight change', () => {
    const v1 = makeSnapshot({ strokeWeight: 1 });
    const v2 = makeSnapshot({ strokeWeight: 3 });
    const result = svc.compareSnapshots(v1, v2);
    const swChange = result.modified[0]?.changes.find(c => c.property === 'strokeWeight');
    expect(swChange).toBeDefined();
    expect(swChange?.delta).toBe('+2.00px');
  });
});

// ─── Fill changes ─────────────────────────────────────────────────────────────

describe('DiffService – fill changes', () => {
  it('detects solid fill color change', () => {
    const v1 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8, a: 1 } }] });
    const v2 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 0.33, g: 0.33, b: 0.33, a: 1 } }] });
    const result = svc.compareSnapshots(v1, v2);
    const fillChange = result.modified[0]?.changes.find(c => c.property === 'fill');
    expect(fillChange).toBeDefined();
    expect(fillChange?.oldValue).toBe('#CCCCCC');
    expect(fillChange?.newValue).toBe('#545454');
  });

  it('detects fill color change with alpha', () => {
    const v1 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 0.5 } }] });
    const v2 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 0.5 } }] });
    const result = svc.compareSnapshots(v1, v2);
    const fillChange = result.modified[0]?.changes.find(c => c.property === 'fill');
    expect(fillChange).toBeDefined();
    // Alpha < 1 → appended as hex in colorToHex
    expect((fillChange?.oldValue as string).startsWith('#FF0000')).toBe(true);
    expect((fillChange?.newValue as string).startsWith('#0000FF')).toBe(true);
  });

  it('does not report fill change for identical colors', () => {
    const color = { r: 0.5, g: 0.25, b: 0.75, a: 1 };
    const v1 = makeSnapshot({ fills: [{ type: 'SOLID', color }] });
    const v2 = makeSnapshot({ fills: [{ type: 'SOLID', color: { ...color } }] });
    const result = svc.compareSnapshots(v1, v2);
    const fillChange = result.modified[0]?.changes.find(c => c.property === 'fill');
    expect(fillChange).toBeUndefined();
  });

  it('detects fill count change (fill added)', () => {
    const v1 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] });
    const v2 = makeSnapshot({
      fills: [
        { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } },
        { type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 } },
      ],
    });
    const result = svc.compareSnapshots(v1, v2);
    const fillsChange = result.modified[0]?.changes.find(c => c.property === 'fills');
    expect(fillsChange).toBeDefined();
    expect(fillsChange?.oldValue).toBe('1 fill(s)');
    expect(fillsChange?.newValue).toBe('2 fill(s)');
  });

  it('detects fill count change (fill removed)', () => {
    const v1 = makeSnapshot({ fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }, { type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 } }] });
    const v2 = makeSnapshot({ fills: [] });
    const result = svc.compareSnapshots(v1, v2);
    const fillsChange = result.modified[0]?.changes.find(c => c.property === 'fills');
    expect(fillsChange).toBeDefined();
    expect(fillsChange?.oldValue).toBe('2 fill(s)');
    expect(fillsChange?.newValue).toBe('0 fill(s)');
  });
});

// ─── Stroke changes ───────────────────────────────────────────────────────────

describe('DiffService – stroke changes', () => {
  it('detects stroke color change', () => {
    const v1 = makeSnapshot({ strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }] });
    const v2 = makeSnapshot({ strokes: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] });
    const result = svc.compareSnapshots(v1, v2);
    const strokeChange = result.modified[0]?.changes.find(c => c.property === 'stroke');
    expect(strokeChange).toBeDefined();
    expect(strokeChange?.oldValue).toBe('#000000');
    expect(strokeChange?.newValue).toBe('#FF0000');
  });

  it('does not report stroke change when both have no stroke', () => {
    const v1 = makeSnapshot({ strokes: [] });
    const v2 = makeSnapshot({ strokes: [] });
    const result = svc.compareSnapshots(v1, v2);
    const strokeChange = result.modified[0]?.changes.find(c => c.property === 'stroke');
    expect(strokeChange).toBeUndefined();
  });
});

// ─── Vector paths ─────────────────────────────────────────────────────────────

describe('DiffService – vector path changes', () => {
  it('detects vector path geometry change', () => {
    const v1 = makeSnapshot({
      type: 'VECTOR',
      vectorPaths: [{ windingRule: 'NONZERO', data: 'M 0 0 L 100 0 L 50 100 Z' }],
    });
    const v2 = makeSnapshot({
      type: 'VECTOR',
      vectorPaths: [{ windingRule: 'NONZERO', data: 'M 0 0 L 100 0 L 60 80 Z' }],
    });
    const result = svc.compareSnapshots(v1, v2);
    const vpChange = result.modified[0]?.changes.find(c => c.property === 'vectorPaths');
    expect(vpChange).toBeDefined();
    expect(vpChange?.delta).toBe('Path geometry modified');
  });

  it('does not report vector path change for identical paths', () => {
    const paths = [{ windingRule: 'NONZERO' as const, data: 'M 0 0 L 100 100 Z' }];
    const v1 = makeSnapshot({ type: 'VECTOR', vectorPaths: paths });
    const v2 = makeSnapshot({ type: 'VECTOR', vectorPaths: [...paths] });
    const result = svc.compareSnapshots(v1, v2);
    const vpChange = result.modified[0]?.changes.find(c => c.property === 'vectorPaths');
    expect(vpChange).toBeUndefined();
  });

  it('does not report vector path when both nodes have no paths', () => {
    const v1 = makeSnapshot({});
    const v2 = makeSnapshot({});
    const result = svc.compareSnapshots(v1, v2);
    const vpChange = result.modified[0]?.changes.find(c => c.property === 'vectorPaths');
    expect(vpChange).toBeUndefined();
  });
});

// ─── Structural changes (add/remove nodes) ────────────────────────────────────

describe('DiffService – structural changes', () => {
  function makeFrame(children: NodeSnapshot[] = []): FigmaSnapshot {
    return {
      figmaNodeId: 'root',
      figmaNodeName: 'Frame',
      capturedAt: new Date().toISOString(),
      root: {
        id: 'root', name: 'Frame', type: 'FRAME',
        x: 0, y: 0, width: 200, height: 200,
        opacity: 1, fills: [], strokes: [],
        children,
      },
    };
  }

  const childNode: NodeSnapshot = {
    id: 'child-1', name: 'Circle', type: 'ELLIPSE',
    x: 50, y: 50, width: 40, height: 40,
    opacity: 1, fills: [], strokes: [],
  };

  it('detects added node', () => {
    const v1 = makeFrame([]);
    const v2 = makeFrame([childNode]);
    const result = svc.compareSnapshots(v1, v2);
    expect(result.added).toHaveLength(1);
    expect(result.added[0]?.nodeName).toBe('Circle');
    expect(result.added[0]?.nodeType).toBe('ELLIPSE');
    expect(result.totalChanges).toBe(1);
  });

  it('detects removed node', () => {
    const v1 = makeFrame([childNode]);
    const v2 = makeFrame([]);
    const result = svc.compareSnapshots(v1, v2);
    expect(result.removed).toHaveLength(1);
    expect(result.removed[0]?.nodeName).toBe('Circle');
    expect(result.totalChanges).toBe(1);
  });

  it('detects both added and removed in same operation', () => {
    const nodeA: NodeSnapshot = { id: 'a', name: 'A', type: 'RECTANGLE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] };
    const nodeB: NodeSnapshot = { id: 'b', name: 'B', type: 'ELLIPSE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] };
    const v1 = makeFrame([nodeA]);
    const v2 = makeFrame([nodeB]);
    const result = svc.compareSnapshots(v1, v2);
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.totalChanges).toBe(2);
  });

  it('traverses deeply nested children', () => {
    const grandchild: NodeSnapshot = {
      id: 'grandchild', name: 'Icon', type: 'VECTOR',
      x: 0, y: 0, width: 20, height: 20,
      opacity: 1, fills: [], strokes: [],
    };
    const child: NodeSnapshot = {
      id: 'child', name: 'Group', type: 'GROUP',
      x: 0, y: 0, width: 40, height: 40,
      opacity: 1, fills: [], strokes: [],
      children: [grandchild],
    };
    const v1 = makeFrame([child]);
    const v2 = makeFrame([{ ...child, children: [] }]); // grandchild removed
    const result = svc.compareSnapshots(v1, v2);
    expect(result.removed).toHaveLength(1);
    expect(result.removed[0]?.nodeName).toBe('Icon');
  });

  it('detects property change in child node', () => {
    const child: NodeSnapshot = { id: 'child', name: 'Box', type: 'RECTANGLE', x: 10, y: 10, width: 50, height: 50, opacity: 1, fills: [], strokes: [] };
    const v1 = makeFrame([child]);
    const v2 = makeFrame([{ ...child, x: 20 }]);
    const result = svc.compareSnapshots(v1, v2);
    expect(result.modified).toHaveLength(1);
    expect(result.modified[0]?.nodeName).toBe('Box');
    const xChange = result.modified[0]?.changes.find(c => c.property === 'x');
    expect(xChange?.delta).toBe('+10.00px');
  });
});

// ─── Matcher en couches (dg_id) ───────────────────────────────────────────────

describe('matcher en couches (dg_id)', () => {
  it('reconnaît un nœud renommé+déplacé par dg_id (modified, pas add+remove)', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({
      id: 'r1', dg_id: 'root-dg', type: 'FRAME',
      children: [makeRoot({ id: 'a1', dg_id: 'leaf-1', name: 'Ancien', x: 0 })],
    });
    const v2 = makeSnapshot({
      id: 'r2', dg_id: 'root-dg', type: 'FRAME',
      children: [makeRoot({ id: 'a2', dg_id: 'leaf-1', name: 'Nouveau', x: 5 })],
    });
    const delta = diff.compareSnapshots(v1, v2);
    expect(delta.added).toHaveLength(0);
    expect(delta.removed).toHaveLength(0);
    // Matched by dg_id, but the emitted nodeId stays the raw v2 Figma id.
    expect(delta.modified.some(m => m.nodeId === 'a2' && m.nodeName === 'Nouveau')).toBe(true);
  });

  it('apparie par dg_id malgré réordonnancement ET ids Figma changés (pas add+remove)', () => {
    const diff = new DiffService();
    // ids Figma différents entre v1 et v2 → SEUL le dg_id peut apparier ces nœuds.
    // (un matching par id échouerait → tout en add/remove ; un matching par chemin
    //  échouerait aussi à cause du réordonnancement.) On y ajoute un changement de
    //  propriété sur A pour vérifier qu'il ressort en `modified` avec son id Figma brut.
    const v1 = makeSnapshot({
      id: 'r1', dg_id: 'root-dg', type: 'FRAME',
      children: [
        makeRoot({ id: 'a1', dg_id: 'A', name: 'A', x: 0 }),
        makeRoot({ id: 'b1', dg_id: 'B', name: 'B' }),
      ],
    });
    const v2 = makeSnapshot({
      id: 'r1', dg_id: 'root-dg', type: 'FRAME',
      children: [
        makeRoot({ id: 'b2', dg_id: 'B', name: 'B' }),
        makeRoot({ id: 'a2', dg_id: 'A', name: 'A', x: 5 }),
      ],
    });
    const delta = diff.compareSnapshots(v1, v2);
    expect(delta.added).toHaveLength(0);
    expect(delta.removed).toHaveLength(0);
    // Apparié par dg_id ; le nodeId émis est l'id Figma brut côté v2 (pas la clé `dg:A`).
    expect(delta.modified.some(m => m.nodeId === 'a2')).toBe(true);
  });

  it('fallback legacy : sans dg_id, le matching par chemin/ id fonctionne encore', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 'r1', children: [makeRoot({ id: 'c1', name: 'Box', x: 0 })] });
    const v2 = makeSnapshot({ id: 'r1', children: [makeRoot({ id: 'c1', name: 'Box', x: 10 })] });
    const delta = diff.compareSnapshots(v1, v2);
    expect(delta.added).toHaveLength(0);
    expect(delta.removed).toHaveLength(0);
    expect(delta.modified.some(m => m.nodeId === 'c1')).toBe(true);
  });
});

// ─── rayons par-coin (cornerRadii) ───────────────────────────────────────────

describe('rayons par-coin (cornerRadii)', () => {
  it('détecte un changement de coin (mixed), propriété cornerRadius, sans add/remove', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadii: [8, 8, 8, 8] });
    const v2 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadii: [8, 8.5, 8, 8] });
    const delta = diff.compareSnapshots(v1, v2);
    const node = delta.modified.find(m => m.nodeId === 'r');
    expect(node).toBeDefined();
    const ch = node!.changes.find(c => c.property === 'cornerRadius');
    expect(ch).toBeDefined();
    expect(ch!.delta).toBe('8/8/8/8 → 8/8.5/8/8 px');
  });

  it('coins uniformes : comportement scalaire inchangé (+1.00px)', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadius: 8 });
    const v2 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadius: 9 });
    const delta = diff.compareSnapshots(v1, v2);
    const ch = delta.modified.find(m => m.nodeId === 'r')!.changes.find(c => c.property === 'cornerRadius');
    expect(ch!.delta).toBe('+1.00px');
  });

  it('uniforme vs par-coin équivalents : aucun changement', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadius: 8 });
    const v2 = makeSnapshot({ id: 'r', type: 'RECTANGLE', cornerRadii: [8, 8, 8, 8] });
    const delta = diff.compareSnapshots(v1, v2);
    const node = delta.modified.find(m => m.nodeId === 'r');
    expect(node).toBeUndefined();
  });
});

// ─── micro-typo (letterSpacing / lineHeight) ─────────────────────────────────

describe('micro-typo (letterSpacing / lineHeight)', () => {
  it('détecte un changement d\'interlettrage', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 't', type: 'TEXT', letterSpacing: 0 });
    const v2 = makeSnapshot({ id: 't', type: 'TEXT', letterSpacing: 1.5 });
    const ch = diff.compareSnapshots(v1, v2).modified.find(m => m.nodeId === 't')!.changes.find(c => c.property === 'letterSpacing');
    expect(ch!.delta).toBe('+1.50px');
  });
  it('détecte un changement d\'interligne', () => {
    const diff = new DiffService();
    const v1 = makeSnapshot({ id: 't', type: 'TEXT', lineHeight: 20 });
    const v2 = makeSnapshot({ id: 't', type: 'TEXT', lineHeight: 24 });
    const ch = diff.compareSnapshots(v1, v2).modified.find(m => m.nodeId === 't')!.changes.find(c => c.property === 'lineHeight');
    expect(ch!.delta).toBe('+4.00px');
  });
});

// ─── totalChanges accounting ──────────────────────────────────────────────────

describe('DiffService – totalChanges', () => {
  it('counts modified + added + removed correctly', () => {
    const v1: FigmaSnapshot = {
      figmaNodeId: 'root',
      figmaNodeName: 'Frame',
      capturedAt: new Date().toISOString(),
      root: {
        id: 'root', name: 'Frame', type: 'FRAME',
        x: 0, y: 0, width: 200, height: 200,
        opacity: 1, fills: [], strokes: [],
        children: [
          { id: 'stay', name: 'Stay', type: 'RECTANGLE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] },
          { id: 'gone', name: 'Gone', type: 'RECTANGLE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] },
        ],
      },
    };
    const v2: FigmaSnapshot = {
      ...v1,
      root: {
        ...v1.root,
        children: [
          { id: 'stay', name: 'Stay', type: 'RECTANGLE', x: 5, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] }, // modified
          { id: 'new', name: 'New', type: 'ELLIPSE', x: 0, y: 0, width: 10, height: 10, opacity: 1, fills: [], strokes: [] },   // added
          // 'gone' removed
        ],
      },
    };
    const result = svc.compareSnapshots(v1, v2);
    expect(result.modified).toHaveLength(1);
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.totalChanges).toBe(3);
  });
});

describe('racine synthétique page-centric', () => {
  const pageSnap = (pageName: string, logoX: number): FigmaSnapshot => ({
    figmaNodeId: 'page', figmaNodeName: pageName, capturedAt: '2026-01-01T00:00:00Z',
    root: {
      id: 'page', name: pageName, type: 'PAGE', dg_id: 'dg-page',
      x: 0, y: 0, width: 0, height: 0, opacity: 1, fills: [], strokes: [],
      children: [{
        id: 'accueil', name: 'Accueil', type: 'FRAME', dg_id: 'dg-accueil',
        x: 0, y: 0, width: 400, height: 800, opacity: 1, fills: [], strokes: [],
        children: [{
          id: 'logo', name: 'Logo', type: 'VECTOR', dg_id: 'dg-logo',
          x: logoX, y: 10, width: 10, height: 10, opacity: 1, fills: [], strokes: [], children: [],
        }],
      }],
    },
  } as unknown as FigmaSnapshot);

  // La racine synthetique porte une geometrie CONSTANTE et `name` n'est pas compare :
  // elle ne peut donc produire aucun changement. Ce test transforme cette propriete
  // (vraie par construction) en contrat — une comparaison de `name` ajoutee plus tard
  // ferait apparaitre un faux « la page a change » a chaque renommage.
  it('page renommée sans changement de design → aucun diff sur la racine', () => {
    const delta = new DiffService().compareSnapshots(pageSnap('Écrans', 10), pageSnap('Écrans v2', 10));
    expect(delta.totalChanges).toBe(0);
    expect(delta.modified.find(n => n.nodeId === 'page')).toBeUndefined();
  });

  it('un vrai changement interne est détecté, et la racine reste absente', () => {
    const delta = new DiffService().compareSnapshots(pageSnap('Écrans', 10), pageSnap('Écrans', 50));
    expect(delta.modified.map(n => n.nodeId)).toEqual(['logo']);
    expect(delta.modified.find(n => n.nodeId === 'page')).toBeUndefined();
  });
});

// ─── Positions relatives au parent ───────────────────────────────────────────
// Les snapshots portent des coordonnées ABSOLUES (absoluteTransform). Le diff doit
// comparer la position de chaque nœud DANS SON PARENT (comme le panneau Figma) :
// déplacer un cadre ne déplace pas « à la main » tout ce qu'il contient.

describe('positions relatives au parent', () => {
  const node = (
    id: string, type: string, x: number, y: number,
    children?: NodeSnapshot[], extra: Partial<NodeSnapshot> = {},
  ): NodeSnapshot => ({
    id, name: id, type, x, y, width: 50, height: 50, opacity: 1, fills: [], strokes: [],
    ...(children ? { children } : {}), ...extra,
  });
  const snap = (root: NodeSnapshot): FigmaSnapshot =>
    ({ figmaNodeId: root.id, figmaNodeName: root.name, capturedAt: '2026-09-30T00:00:00Z', root });
  const svc = new DiffService();
  const ids = (d: ReturnType<DiffService['compareSnapshots']>) => d.modified.map(n => n.nodeId).sort();
  const change = (d: ReturnType<DiffService['compareSnapshots']>, id: string, p: string) =>
    d.modified.find(n => n.nodeId === id)?.changes.find(c => c.property === p);

  it('cadre déplacé → seul le cadre est signalé, pas ses descendants', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [
      node('card', 'FRAME', 100, 40, [node('label', 'TEXT', 110, 50), node('icon', 'VECTOR', 130, 50)]),
    ]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [
      node('card', 'FRAME', 200, 40, [node('label', 'TEXT', 210, 50), node('icon', 'VECTOR', 230, 50)]),
    ]));
    const d = svc.compareSnapshots(v1, v2);
    expect(ids(d)).toEqual(['card']);
    expect(change(d, 'card', 'x')?.delta).toBe('+100.00px');
  });

  it('cadre déplacé ET enfant ajusté → l\'enfant est signalé pour SON seul déplacement', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [node('card', 'FRAME', 100, 40, [node('label', 'TEXT', 110, 50)])]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [node('card', 'FRAME', 200, 40, [node('label', 'TEXT', 220, 50)])]));
    const d = svc.compareSnapshots(v1, v2);
    const x = change(d, 'label', 'x');
    expect(x?.delta).toBe('+10.00px');
    expect(x?.oldValue).toBe(10); // position dans le parent, comme le panneau Figma
    expect(x?.newValue).toBe(20);
    expect(change(d, 'label', 'y')).toBeUndefined();
  });

  it('frame capturée déplacée sur le canevas → la racine est signalée une fois, rien d\'autre', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [node('btn', 'RECTANGLE', 20, 20, [node('txt', 'TEXT', 30, 25)])]));
    const v2 = snap(node('root', 'FRAME', 500, 300, [node('btn', 'RECTANGLE', 520, 320, [node('txt', 'TEXT', 530, 325)])]));
    const d = svc.compareSnapshots(v1, v2);
    expect(ids(d)).toEqual(['root']);
  });

  // Un groupe n'est pas un repère dans Figma : ses bornes suivent ses enfants. Mesurer les
  // enfants par rapport au groupe ferait « bouger » les frères quand un enfant élargit le groupe.
  it('groupe : un enfant qui élargit le groupe ne déplace pas ses frères', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [
      node('grp', 'GROUP', 10, 10, [node('a', 'RECTANGLE', 10, 10), node('b', 'RECTANGLE', 50, 10)]),
    ]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [
      node('grp', 'GROUP', 0, 10, [node('a', 'RECTANGLE', 0, 10), node('b', 'RECTANGLE', 50, 10)]),
    ]));
    const d = svc.compareSnapshots(v1, v2);
    expect(d.modified.find(n => n.nodeId === 'b')).toBeUndefined();
    expect(change(d, 'a', 'x')?.delta).toBe('-10.00px');
  });

  it('groupe déplacé en bloc → ses enfants restent signalés (comme dans Figma, repère = le cadre)', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [node('grp', 'GROUP', 10, 10, [node('a', 'RECTANGLE', 10, 10)])]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [node('grp', 'GROUP', 40, 10, [node('a', 'RECTANGLE', 40, 10)])]));
    const d = svc.compareSnapshots(v1, v2);
    expect(change(d, 'a', 'x')?.delta).toBe('+30.00px');
  });

  // Parent tourné : la position de l'enfant se lit dans le repère du parent. `rotation`
  // suit la convention de capture (extractRotation) : -90 ↔ matrice [[0,1],[-1,0]],
  // donc un enfant en (10,0) local est à (0,-10) du parent en absolu.
  it('parent tourné puis déplacé → l\'enfant n\'est pas signalé', () => {
    const v1 = snap(node('root', 'FRAME', 0, 0, [
      node('rot', 'FRAME', 100, 100, [node('kid', 'RECTANGLE', 100, 90, undefined, { rotation: -90 })], { rotation: -90 }),
    ]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [
      node('rot', 'FRAME', 150, 100, [node('kid', 'RECTANGLE', 150, 90, undefined, { rotation: -90 })], { rotation: -90 }),
    ]));
    const d = svc.compareSnapshots(v1, v2);
    expect(ids(d)).toEqual(['rot']);
  });

  it('parent tourné → un déplacement local de l\'enfant est mesuré dans le repère du parent', () => {
    // local (10,0) → (15,0) : +5 sur x local ; en absolu c'est -5 sur y.
    const v1 = snap(node('root', 'FRAME', 0, 0, [node('rot', 'FRAME', 100, 100, [node('kid', 'RECTANGLE', 100, 90)], { rotation: -90 })]));
    const v2 = snap(node('root', 'FRAME', 0, 0, [node('rot', 'FRAME', 100, 100, [node('kid', 'RECTANGLE', 100, 85)], { rotation: -90 })]));
    const d = svc.compareSnapshots(v1, v2);
    expect(change(d, 'kid', 'x')?.delta).toBe('+5.00px');
    expect(change(d, 'kid', 'y')).toBeUndefined();
  });
});

// ─── Appariement par dg_id NŒUD PAR NŒUD ─────────────────────────────────────
// Le dg_id apparie dès que les DEUX versions le portent, sans dépendre de la racine :
// une racine non stampée (viewer read-only, racine synthétique oubliée) ne doit pas
// faire retomber toute la capture sur l'id Figma / le chemin.

describe('appariement dg_id nœud par nœud', () => {
  it('racine sans dg_id : les enfants restent appariés par dg_id (ids changés + réordonnés)', () => {
    const v1 = makeSnapshot({
      id: 'r1', type: 'FRAME',
      children: [makeRoot({ id: 'a1', dg_id: 'A', name: 'A' }), makeRoot({ id: 'b1', dg_id: 'B', name: 'B' })],
    });
    const v2 = makeSnapshot({
      id: 'r1', type: 'FRAME',
      children: [makeRoot({ id: 'b2', dg_id: 'B', name: 'B' }), makeRoot({ id: 'a2', dg_id: 'A', name: 'A', x: 5 })],
    });
    const delta = new DiffService().compareSnapshots(v1, v2);
    expect(delta.added).toHaveLength(0);
    expect(delta.removed).toHaveLength(0);
    expect(delta.modified.map(m => m.nodeId)).toEqual(['a2']);
  });

  it('nœud sans dg_id au milieu de nœuds stampés → apparié par id Figma', () => {
    const v1 = makeSnapshot({ id: 'r1', dg_id: 'R', type: 'FRAME', children: [makeRoot({ id: 'c1', name: 'Box', x: 0 })] });
    const v2 = makeSnapshot({ id: 'r1', dg_id: 'R', type: 'FRAME', children: [makeRoot({ id: 'c1', name: 'Box', x: 10 })] });
    const delta = new DiffService().compareSnapshots(v1, v2);
    expect(delta.added).toHaveLength(0);
    expect(delta.removed).toHaveLength(0);
    expect(delta.modified.map(m => m.nodeId)).toEqual(['c1']);
  });
});

// ─── Changement de parent ────────────────────────────────────────────────────
// Cas réel (test-again-2) : groupe coupé dans « Frame 14061 » (y=770) et collé dans la
// frame principale (y=0). Sa position DANS son parent est identique avant/après (179, 0) :
// comparer en relatif masquait un déplacement visuel de 770 px, et le changement de
// parent lui-même n'était jamais signalé.

describe('changement de parent', () => {
  const n = (dg: string, id: string, type: string, x: number, y: number, children?: NodeSnapshot[]): NodeSnapshot => ({
    id, dg_id: dg, name: dg, type, x, y, width: 40, height: 40, opacity: 1, fills: [], strokes: [],
    ...(children ? { children } : {}),
  });
  const snap = (root: NodeSnapshot): FigmaSnapshot =>
    ({ figmaNodeId: root.id, figmaNodeName: root.name, capturedAt: '2026-09-30T00:00:00Z', root });
  const svc = new DiffService();

  const before = snap(n('Home', 'h', 'FRAME', 0, 0, [
    n('Frame 14061', 'f', 'FRAME', 0, 770, [n('Group', 'g1', 'GROUP', 179, 770, [n('Ellipse', 'e1', 'ELLIPSE', 179, 770)])]),
  ]));

  it('coupé-collé dans un autre parent → changement de parent + déplacement visuel', () => {
    const after = snap(n('Home', 'h', 'FRAME', 0, 0, [
      n('Frame 14061', 'f', 'FRAME', 0, 770),
      n('Group', 'g2', 'GROUP', 179, 0, [n('Ellipse', 'e2', 'ELLIPSE', 179, 0)]),
    ]));
    const d = svc.compareSnapshots(before, after);
    expect(d.added).toHaveLength(0);
    expect(d.removed).toHaveLength(0);
    const g = d.modified.find(m => m.nodeName === 'Group');
    const parent = g?.changes.find(c => c.property === 'parent');
    expect(parent?.oldValue).toBe('Frame 14061');
    expect(parent?.newValue).toBe('Home');
    expect(g?.changes.find(c => c.property === 'y')?.delta).toBe('-770.00px');
    // L'ellipse a suivi son groupe : ni son parent ni sa place dans le groupe n'ont changé.
    expect(d.modified.find(m => m.nodeName === 'Ellipse')).toBeUndefined();
  });

  it('changé de parent sans bouger à l\'écran → seul le changement de parent est signalé', () => {
    const after = snap(n('Home', 'h', 'FRAME', 0, 0, [
      n('Frame 14061', 'f', 'FRAME', 0, 770),
      n('Group', 'g2', 'GROUP', 179, 770, [n('Ellipse', 'e2', 'ELLIPSE', 179, 770)]),
    ]));
    const g = svc.compareSnapshots(before, after).modified.find(m => m.nodeName === 'Group');
    expect(g?.changes.map(c => c.property)).toEqual(['parent']);
  });

  it('sorti d\'un groupe dans la même frame → parent signalé, position mesurée dans la frame', () => {
    const v1 = snap(n('Home', 'h', 'FRAME', 0, 0, [n('G', 'g', 'GROUP', 10, 10, [n('R', 'r', 'RECTANGLE', 10, 10)])]));
    const v2 = snap(n('Home', 'h', 'FRAME', 0, 0, [n('G', 'g', 'GROUP', 10, 10), n('R', 'r', 'RECTANGLE', 10, 10)]));
    const r = svc.compareSnapshots(v1, v2).modified.find(m => m.nodeName === 'R');
    expect(r?.changes.map(c => c.property)).toEqual(['parent']);
  });
});

// ─── Parent en auto-layout ───────────────────────────────────────────────────
// Le diff transmet si le PARENT est en auto-layout : c'est le seul signal fiable d'une
// position recalculée par Figma (layoutSizing* est renseigné pour tous les nœuds).

describe('inAutoLayout (parent en auto-layout)', () => {
  const kid = (id: string, y: number): NodeSnapshot =>
    ({ id, dg_id: id, name: id, type: 'RECTANGLE', x: 0, y, width: 10, height: 10, opacity: 1, fills: [], strokes: [] });
  const frame = (layoutMode: NodeSnapshot['layoutMode'], y: number): FigmaSnapshot => ({
    figmaNodeId: 'f', figmaNodeName: 'f', capturedAt: '2026-09-30T00:00:00Z',
    root: { id: 'f', dg_id: 'f', name: 'f', type: 'FRAME', x: 0, y: 0, width: 100, height: 100, opacity: 1, fills: [], strokes: [],
      ...(layoutMode ? { layoutMode } : {}), children: [kid('k', y)] },
  });
  const svc = new DiffService();

  it('parent VERTICAL → inAutoLayout: true', () => {
    expect(svc.compareSnapshots(frame('VERTICAL', 0), frame('VERTICAL', 20)).modified[0]?.inAutoLayout).toBe(true);
  });

  it('parent NONE → inAutoLayout: false', () => {
    expect(svc.compareSnapshots(frame('NONE', 0), frame('NONE', 20)).modified[0]?.inAutoLayout).toBe(false);
  });

  it('capture ancienne (layoutMode inconnu) → undefined (le déplacement reste notable)', () => {
    expect(svc.compareSnapshots(frame(undefined, 0), frame(undefined, 20)).modified[0]?.inAutoLayout).toBeUndefined();
  });
});

// ─── Éléments flottants (collés sur la page, au-dessus d'une frame suivie) ───
// Le plugin les range sous la frame qu'ils recouvrent (floating: true) pour qu'ils restent
// capturés ; leur VRAI parent reste la page : le diff doit le dire.

describe('éléments flottants', () => {
  const n = (dg: string, type: string, x: number, y: number, children?: NodeSnapshot[], extra: Partial<NodeSnapshot> = {}): NodeSnapshot => ({
    id: dg, dg_id: dg, name: dg, type, x, y, width: 40, height: 40, opacity: 1, fills: [], strokes: [],
    ...(children ? { children } : {}), ...extra,
  });
  const page = (children: NodeSnapshot[]): FigmaSnapshot => ({
    figmaNodeId: 'p', figmaNodeName: 'Page 1', capturedAt: '2026-09-30T00:00:00Z',
    root: { ...n('Page 1', 'PAGE', 0, 0, children), width: 0, height: 0 },
  });
  const svc = new DiffService();
  const v1 = page([n('Home', 'FRAME', 0, 0, [n('Card', 'FRAME', 0, 770, [n('Group', 'GROUP', 179, 770)])])]);

  it('collé sur la page au même endroit → parent « Card → Page 1 », pas de déplacement, rien de supprimé', () => {
    const v2 = page([n('Home', 'FRAME', 0, 0, [n('Card', 'FRAME', 0, 770), n('Group', 'GROUP', 179, 770, undefined, { floating: true })])]);
    const d = svc.compareSnapshots(v1, v2);
    expect(d.removed).toHaveLength(0);
    const g = d.modified.find(m => m.nodeName === 'Group');
    expect(g?.changes.map(c => c.property)).toEqual(['parent']);
    expect(g?.changes[0].oldValue).toBe('Card');
    expect(g?.changes[0].newValue).toBe('Page 1');
  });

  it('collé sur la page ailleurs → parent + déplacement visuel', () => {
    const v2 = page([n('Home', 'FRAME', 0, 0, [n('Card', 'FRAME', 0, 770), n('Group', 'GROUP', 179, 100, undefined, { floating: true })])]);
    const g = svc.compareSnapshots(v1, v2).modified.find(m => m.nodeName === 'Group');
    expect(g?.changes.find(c => c.property === 'y')?.delta).toBe('-670.00px');
  });

  it('reste flottant d\'une capture à l\'autre sans bouger → aucun changement', () => {
    const v2 = page([n('Home', 'FRAME', 0, 0, [n('Group', 'GROUP', 179, 770, undefined, { floating: true })])]);
    expect(svc.compareSnapshots(v2, v2).totalChanges).toBe(0);
  });
});

// ─── Frame déplacée sur la page ──────────────────────────────────────────────
// Ranger ses frames sur le canvas n'est pas un changement de design : la position d'une frame
// de premier niveau n'est pas comparée (sa taille, sa rotation et son contenu le restent).

describe('frame déplacée sur la page', () => {
  const n = (dg: string, type: string, x: number, y: number, children?: NodeSnapshot[], extra: Partial<NodeSnapshot> = {}): NodeSnapshot => ({
    id: dg, dg_id: dg, name: dg, type, x, y, width: 100, height: 100, opacity: 1, fills: [], strokes: [],
    ...(children ? { children } : {}), ...extra,
  });
  const page = (children: NodeSnapshot[]): FigmaSnapshot => ({
    figmaNodeId: 'p', figmaNodeName: 'Page 1', capturedAt: '2026-12-10T00:00:00Z',
    root: { ...n('Page 1', 'PAGE', 0, 0, children), width: 0, height: 0 },
  });
  const svc = new DiffService();

  it('frame et contenu déplacés ensemble → aucun changement', () => {
    const v1 = page([n('Home', 'FRAME', 0, 0, [n('Rect', 'RECTANGLE', 10, 10)])]);
    const v2 = page([n('Home', 'FRAME', 500, 300, [n('Rect', 'RECTANGLE', 510, 310)])]);
    expect(svc.compareSnapshots(v1, v2).totalChanges).toBe(0);
  });

  it('frame déplacée ET redimensionnée → seule la taille compte', () => {
    const v1 = page([n('Home', 'FRAME', 0, 0)]);
    const v2 = page([n('Home', 'FRAME', 500, 0, undefined, { width: 120 })]);
    expect(svc.compareSnapshots(v1, v2).modified[0].changes.map(c => c.property)).toEqual(['width']);
  });

  it('un calque déplacé DANS la frame compte toujours', () => {
    const v1 = page([n('Home', 'FRAME', 0, 0, [n('Rect', 'RECTANGLE', 10, 10)])]);
    const v2 = page([n('Home', 'FRAME', 500, 0, [n('Rect', 'RECTANGLE', 530, 10)])]);
    const d = svc.compareSnapshots(v1, v2);
    expect(d.modified.map(m => m.nodeName)).toEqual(['Rect']);
    expect(d.modified[0].changes.find(c => c.property === 'x')?.delta).toBe('+20.00px');
  });
});

// ─── Trous de détection — peintures (remplissages ET contours) ───────────────

describe('trous de détection — peintures', () => {
  const svc = new DiffService();
  const red = { r: 1, g: 0, b: 0, a: 1 }, green = { r: 0, g: 1, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
  const grad = (c: typeof red, pos = 0.3) => ({ type: 'GRADIENT_LINEAR' as const, gradientStops: [{ position: 0, color: c }, { position: pos, color: blue }], gradientAngle: 0 });
  const props = (a: Partial<NodeSnapshot>, b: Partial<NodeSnapshot>) =>
    svc.compareSnapshots(makeSnapshot(a), makeSnapshot(b)).modified[0]?.changes.map(c => c.property) ?? [];

  it('étape de dégradé qui change de couleur → fill.gradient', () => {
    expect(props({ fills: [grad(red)] }, { fills: [grad(green)] })).toEqual(['fill.gradient']);
  });

  it('bruit flottant sur une position d\'étape → aucun changement', () => {
    expect(props({ fills: [grad(red, 0.3)] }, { fills: [grad(red, 0.300000001)] })).toEqual([]);
  });

  it('image remplacée → fill.image « image remplacée »', () => {
    const d = svc.compareSnapshots(
      makeSnapshot({ fills: [{ type: 'IMAGE', imageHash: 'a', scaleMode: 'FILL' } as never] }),
      makeSnapshot({ fills: [{ type: 'IMAGE', imageHash: 'b', scaleMode: 'FILL' } as never] }));
    const c = d.modified[0]?.changes.find(x => x.property === 'fill.image');
    expect(c?.delta).toBe('image remplacée');
  });

  it('contour ajouté → strokes (0 → 1)', () => {
    expect(props({ strokes: [] }, { strokes: [{ type: 'SOLID', color: red }] })).toEqual(['strokes']);
  });

  it('second contour qui change de couleur → stroke[1]', () => {
    expect(props(
      { strokes: [{ type: 'SOLID', color: red }, { type: 'SOLID', color: red }] },
      { strokes: [{ type: 'SOLID', color: red }, { type: 'SOLID', color: green }] },
    )).toEqual(['stroke[1]']);
  });

  it('contour masqué → stroke.visible', () => {
    expect(props({ strokes: [{ type: 'SOLID', color: red, visible: true }] }, { strokes: [{ type: 'SOLID', color: red, visible: false }] }))
      .toEqual(['stroke.visible']);
  });

  it('capture ancienne (contour sans visible d\'un côté) → aucun stroke.visible', () => {
    expect(props({ strokes: [{ type: 'SOLID', color: red }] }, { strokes: [{ type: 'SOLID', color: red, visible: true }] }))
      .toEqual([]);
  });
});

// ─── Trous de détection — ombres, auto-layout, composants ────────────────────

describe('trous de détection — ombres, auto-layout, composants', () => {
  const svc = new DiffService();
  const black = { r: 0, g: 0, b: 0, a: 0.25 };
  const shadow = (type: 'DROP_SHADOW' | 'INNER_SHADOW', y: number) => ({ type, visible: true, radius: 4, color: black, offset: { x: 0, y } });
  const al = (o: Partial<NonNullable<NodeSnapshot['autoLayout']>> = {}) => ({
    itemSpacing: 8, paddingTop: 8, paddingRight: 16, paddingBottom: 8, paddingLeft: 16,
    primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'CENTER', layoutWrap: 'NO_WRAP', ...o,
  });
  const changes = (a: Partial<NodeSnapshot>, b: Partial<NodeSnapshot>) =>
    svc.compareSnapshots(makeSnapshot(a), makeSnapshot(b)).modified[0]?.changes ?? [];
  const props = (a: Partial<NodeSnapshot>, b: Partial<NodeSnapshot>) => changes(a, b).map(c => c.property);

  it('décalage d\'ombre → effect.offset', () => {
    expect(props({ effects: [shadow('DROP_SHADOW', 2)] }, { effects: [shadow('DROP_SHADOW', 6)] })).toEqual(['effect.offset']);
  });

  it('ombre portée → intérieure → effect.type', () => {
    expect(props({ effects: [shadow('DROP_SHADOW', 2)] }, { effects: [shadow('INNER_SHADOW', 2)] })).toEqual(['effect.type']);
  });

  it('direction HORIZONTAL → VERTICAL → layoutMode', () => {
    expect(props({ layoutMode: 'HORIZONTAL', autoLayout: al() }, { layoutMode: 'VERTICAL', autoLayout: al() })).toEqual(['layoutMode']);
  });

  it('espacement 8 → 12 → itemSpacing (+4.00px)', () => {
    const c = changes({ layoutMode: 'HORIZONTAL', autoLayout: al() }, { layoutMode: 'HORIZONTAL', autoLayout: al({ itemSpacing: 12 }) });
    expect(c.map(x => x.property)).toEqual(['itemSpacing']);
    expect(c[0].delta).toBe('+4.00px');
  });

  it('marge haute 8 → 12 → une seule propriété padding', () => {
    const c = changes({ layoutMode: 'HORIZONTAL', autoLayout: al() }, { layoutMode: 'HORIZONTAL', autoLayout: al({ paddingTop: 12 }) });
    expect(c.map(x => x.property)).toEqual(['padding']);
    expect(c[0].delta).toBe('8/16/8/16 → 12/16/8/16');
  });

  // Données réalistes : dans Figma, le nom d'un composant-variante est « Prop=Valeur ».
  it('composant échangé (jeux différents) → component, libellé « jeu (variante) »', () => {
    const c = changes(
      { type: 'INSTANCE', component: { key: 'k1', name: 'Size=Large', set: 'Button', setKey: 's1', variant: { Size: 'Large' } } },
      { type: 'INSTANCE', component: { key: 'k2', name: 'Size=Large', set: 'Tag', setKey: 's2', variant: { Size: 'Large' } } });
    expect(c.map(x => x.property)).toEqual(['component']);
    expect(c[0].delta).toBe('Button (Size=Large) → Tag (Size=Large)');
  });

  it('composant sans jeu de variantes → libellé = son nom', () => {
    const c = changes({ type: 'INSTANCE', component: { key: 'k1', name: 'Logo' } }, { type: 'INSTANCE', component: { key: 'k2', name: 'Icône' } });
    expect(c[0].delta).toBe('Logo → Icône');
  });

  it('deux jeux HOMONYMES (bibliothèques différentes), mêmes variantes → component quand même', () => {
    const c = changes(
      { type: 'INSTANCE', component: { key: 'k1', name: 'Size=Large', set: 'Button', setKey: 's1', variant: { Size: 'Large' } } },
      { type: 'INSTANCE', component: { key: 'k2', name: 'Size=Large', set: 'Button', setKey: 's2', variant: { Size: 'Large' } } });
    expect(c.map(x => x.property)).toEqual(['component']);
  });

  it('même jeu, composant différent, aucune variante changée → component (dans le doute, on montre)', () => {
    const c = changes(
      { type: 'INSTANCE', component: { key: 'k1', name: 'Size=Large', set: 'Button', setKey: 's1', variant: { Size: 'Large' } } },
      { type: 'INSTANCE', component: { key: 'k2', name: 'Size=Large', set: 'Button', setKey: 's1', variant: { Size: 'Large' } } });
    expect(c.map(x => x.property)).toEqual(['component']);
  });

  it('variante changée dans le même jeu → uniquement variant.Size', () => {
    const c = changes(
      { type: 'INSTANCE', component: { key: 'k1', name: 'Size=Large', set: 'Button', setKey: 's1', variant: { Size: 'Large' } } },
      { type: 'INSTANCE', component: { key: 'k2', name: 'Size=Small', set: 'Button', setKey: 's1', variant: { Size: 'Small' } } });
    expect(c.map(x => x.property)).toEqual(['variant.Size']);
    expect(c[0].delta).toBe('Large → Small');
  });

  it('capture ancienne (ni autoLayout ni component d\'un côté) → aucun changement', () => {
    expect(props(
      { type: 'INSTANCE', layoutMode: 'HORIZONTAL' },
      { type: 'INSTANCE', layoutMode: 'HORIZONTAL', autoLayout: al({ itemSpacing: 40 }), component: { key: 'k2', name: 'Tag' } },
    )).toEqual([]);
  });
});

describe('trous de détection — dégradé dont seule la géométrie change', () => {
  const svc = new DiffService();
  const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
  const g = (angle: number, pos = 1) => ({ type: 'GRADIENT_LINEAR' as const, gradientStops: [{ position: 0, color: red }, { position: pos, color: blue }], gradientAngle: angle });
  const change = (a: number, b: number, pa = 1, pb = 1) =>
    svc.compareSnapshots(makeSnapshot({ fills: [g(a, pa)] }), makeSnapshot({ fills: [g(b, pb)] })).modified[0]?.changes.find(c => c.property === 'fill.gradient');

  it('angle seul → delta « angle 0° → 90° »', () => {
    expect(change(0, 90)?.delta).toBe('angle 0° → 90°');
  });
  it("position d'étape seule → delta « positions des couleurs modifiées »", () => {
    expect(change(0, 0, 1, 0.6)?.delta).toBe('positions des couleurs modifiées');
  });
});

describe('échange de composant — les calques internes recréés par Figma ne sont pas du bruit', () => {
  // Données réelles (v2 de « Page 2 ») : à l'échange, Figma recrée les calques de l'instance
  // avec de nouveaux ids (I<instance>;<calque du composant>).
  const inst = (key: string, kids: Array<[string, string]>) => makeRoot({
    id: 'page', type: 'PAGE', children: [makeRoot({
      id: '5:1', name: 'Swap-DG', type: 'FRAME', children: [makeRoot({
        id: '5:2', name: key === 'k1' ? 'Button' : 'Tag', type: 'INSTANCE', component: { key, name: key === 'k1' ? 'Button' : 'Tag' },
        children: kids.map(([id, name]) => makeRoot({ id, name })),
      })],
    })],
  });
  it('seul l’échange est signalé : ni suppressions ni ajouts', () => {
    const v1 = { ...makeSnapshot(), root: inst('k1', [['I5:2;1:1', 'Rectangle 1'], ['I5:2;1:2', 'Button']]) };
    const v2 = { ...makeSnapshot(), root: inst('k2', [['I5:2;3:1', 'Tag'], ['I5:2;3:2', 'Rectangle 1'], ['I5:2;3:3', 'Button']]) };
    const d = svc.compareSnapshots(v1, v2);
    expect(d.removed).toEqual([]);
    expect(d.added).toEqual([]);
    expect(d.modified.map(m => m.changes.map(c => c.delta))).toEqual([['Button → Tag']]);
  });
  it('un calque ajouté HORS de l’instance échangée reste signalé', () => {
    const v1 = { ...makeSnapshot(), root: inst('k1', []) };
    const v2root = inst('k2', []);
    v2root.children![0].children!.push(makeRoot({ id: '5:9', name: 'Badge' }));
    const d = svc.compareSnapshots(v1, { ...makeSnapshot(), root: v2root });
    expect(d.added.map(a => a.nodeName)).toEqual(['Badge']);
  });
});

// Cas réel test_oral_5 #14 : logo retourné sur place, affiché « Position ↔ 424px, 102px » (sa
// propre taille). x/y = coin d'origine, qui tourne avec le calque : on mesure le vrai déplacement.
describe('DiffService – calque tourné : déplacement réel', () => {
  const logo = (o: Partial<NodeSnapshot>): FigmaSnapshot => makeSnapshot({
    id: 'f', type: 'FRAME', width: 428, height: 926,
    children: [makeRoot({ id: 'logo', type: 'FRAME', x: 2, y: 115, width: 424, height: 102, rotation: 0, aabb: { x: 2, y: 115, w: 424, h: 102 }, ...o })],
  });
  const changes = (a: FigmaSnapshot, b: FigmaSnapshot) =>
    svc.compareSnapshots(a, b).modified.find(m => m.nodeId === 'logo')?.changes ?? [];

  it('retourné sur place : une rotation de 180°, aucun déplacement', () => {
    const c = changes(logo({}), logo({ x: 426, y: 217.00001525878906, rotation: -180, aabb: { x: 2, y: 115.000015258789, w: 424, h: 102 } }));
    expect(c).toEqual([{ property: 'rotation', oldValue: 0, newValue: 180, delta: '+180.00°' }]);
  });
  it('capture sans cadre visuel (aabb) : même résultat, calculé depuis l’angle', () => {
    const c = changes(logo({ aabb: undefined }), logo({ x: 426, y: 217, rotation: 180, aabb: undefined }));
    expect(c.map(x => x.property)).toEqual(['rotation']);
  });
  it('quart de tour sur place', () => {
    // centre (214, 166) ; coin d'origine après +90° : (214 + 51, 166 − 212)
    const c = changes(logo({}), logo({ x: 265, y: -46, rotation: 90, aabb: { x: 163, y: -46, w: 102, h: 424 } }));
    expect(c.map(x => x.property)).toEqual(['rotation']);
  });
  it('tourné ET déplacé : seul le vrai déplacement est compté', () => {
    const c = changes(logo({}), logo({ x: 436, y: 217, rotation: 180, aabb: { x: 12, y: 115, w: 424, h: 102 } }));
    expect(c.map(x => [x.property, x.delta])).toEqual([['x', '+10.00px'], ['rotation', '+180.00°']]);
  });
  it('miroir vertical (angle inchangé) : aucun déplacement', () => {
    expect(changes(logo({}), logo({ y: 217 }))).toEqual([]);
  });
  it('180° et −180° : la même position, aucun changement', () => {
    expect(changes(logo({ x: 426, y: 217, rotation: 180 }), logo({ x: 426, y: 217, rotation: -180 }))).toEqual([]);
  });
});

describe('DiffService – id du calque dans l’itération précédente', () => {
  it('retenu quand un couper-coller l’a changé (la vignette « avant » en dépend)', () => {
    const v = (id: string, width: number) => makeSnapshot({ id: 'f', type: 'FRAME', children: [makeRoot({ id, dg_id: 'dg-1', width })] });
    expect(svc.compareSnapshots(v('1:1', 100), v('9:9', 120)).modified[0]).toMatchObject({ nodeId: '9:9', prevNodeId: '1:1' });
    expect(svc.compareSnapshots(v('1:1', 100), v('1:1', 120)).modified[0].prevNodeId).toBeUndefined();
  });
});

// Cas réel test_oral_5 #14 : le logo retourné, l'image qu'il contient était aussi signalée tournée.
describe('DiffService – rotation d’un conteneur : ses calques ont seulement suivi', () => {
  // Conteneur 100×100 en (100, 100), enfant 20×20 en (10, 10) dedans ; `deg` tourne tout autour du coin.
  const at = (deg: number, x: number, y: number) => {
    const r = deg * Math.PI / 180;
    return { x: 100 + Math.cos(r) * x - Math.sin(r) * y, y: 100 + Math.sin(r) * x + Math.cos(r) * y };
  };
  const scene = (type: string, deg: number, kid: Partial<NodeSnapshot> = {}): FigmaSnapshot => makeSnapshot({
    id: 'f', type: 'FRAME', width: 400, height: 400,
    children: [makeRoot({
      id: 'box', type, ...at(deg, 0, 0), rotation: deg,
      children: [makeRoot({ id: 'kid', width: 20, height: 20, ...at(deg, 10, 10), rotation: deg, ...kid })],
    })],
  });
  const ids = (a: FigmaSnapshot, b: FigmaSnapshot) => svc.compareSnapshots(a, b).modified.map(m => m.nodeId);

  it('frame tournée : elle seule est signalée', () => expect(ids(scene('FRAME', 0), scene('FRAME', 180))).toEqual(['box']));
  it('groupe tourné : lui seul est signalé', () => expect(ids(scene('GROUP', 0), scene('GROUP', 30))).toEqual(['box']));
  it('calque tourné dans son conteneur : signalé, avec sa propre rotation', () => {
    const m = svc.compareSnapshots(scene('FRAME', 0), scene('FRAME', 180, { rotation: 225 })).modified.find(n => n.nodeId === 'kid');
    expect(m?.changes.find(c => c.property === 'rotation')?.delta).toBe('+45.00°');
  });
  it('conteneur tourné mais calque resté droit : signalé', () => {
    expect(ids(scene('FRAME', 0), scene('FRAME', 90, { rotation: 0 }))).toEqual(['box', 'kid']);
  });
});
