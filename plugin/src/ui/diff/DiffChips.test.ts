import { describe, it, expect } from 'vitest';
import { toChildArray, type VNode } from 'preact';
import { DiffChips } from './DiffChips.js';

type Node = VNode<{ class?: string; children?: preact.ComponentChildren }>;
const nodes = (n: Node): Node[] => [n, ...toChildArray(n.props.children).filter((c): c is Node => typeof c === 'object').flatMap(nodes)];

// Le bandeau est posé sur l'image, sur toute sa largeur : il bloquait la molette (zoom), le
// glisser et le clic sur les calques encadrés en haut de la frame.
describe('DiffChips — ne bloque pas l’image en dessous', () => {
  const root = DiffChips({
    counts: { modified: 1, added: 1, removed: 1, derived: 1 }, beforeMode: false, showDerived: false, approximate: false,
    onToggleBefore: () => {}, onToggleDerived: () => {},
  }) as Node;

  it('bandeau transparent aux gestes', () => expect(root.props.class).toContain('pointer-events-none'));
  it('ses boutons restent cliquables', () => {
    const reachable = (n: Node, on: boolean): boolean[] => {
      const here = on || !!n.props.class?.includes('pointer-events-auto');
      return [...(n.type === 'button' ? [here] : []), ...toChildArray(n.props.children).filter((c): c is Node => typeof c === 'object').flatMap(c => reachable(c, here))];
    };
    expect(nodes(root).filter(n => n.type === 'button')).toHaveLength(3);
    expect(reachable(root, false)).toEqual([true, true, true]);
  });
});
