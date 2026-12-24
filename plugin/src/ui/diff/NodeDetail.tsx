import type { NodeDiffVisual } from '../../diffReducer.js';
import { NodeCrop } from './DiffCanvas.js';
import { hexColors, moveText, num, swatch } from '../../changeValues.js';

// Pastille + code(s) couleur ; un dégradé a une pastille plus large, dans ses couleurs.
function ColorValue({ value, muted = false }: { value: string; muted?: boolean }) {
  const colors = hexColors(value) ?? [value];
  return (
    <span class="inline-flex items-center gap-1.5">
      <span class={`inline-block h-3 flex-shrink-0 rounded-sm border border-dg-border ${colors.length > 1 ? 'w-8' : 'w-3'}`} style={{ background: swatch(colors) }} />
      <span class={`font-mono ${muted ? 'text-dg-text-2' : ''}`}>{value}</span>
    </span>
  );
}

export function NodeDetail({ node, renderUrl, prevRenderUrl, currentFrame, prevFrame }: {
  node: NodeDiffVisual | null;
  renderUrl: string | null; prevRenderUrl: string | null;
  currentFrame: { w: number; h: number } | null; prevFrame: { w: number; h: number } | null;
}) {
  if (!node) return (
    <div class="flex-1 flex items-center justify-center p-6 text-center">
      <p class="text-dg-text-2 text-[12px] leading-snug">Clique un calque encadré pour voir ce qui a changé.</p>
    </div>
  );
  return (
    <div class="flex flex-col overflow-y-auto">
      <div class="px-4 py-3 border-b border-dg-border">
        <p class="text-[13px] font-semibold text-dg-text truncate" title={node.nodeName}>{node.nodeName}
          <span class="text-dg-text-3 font-mono ml-1 text-[11px]">{node.nodeType}</span></p>
      </div>
      <div class="flex border-b border-dg-border">
        <div class="flex-1 min-h-[96px] max-h-32 p-2 border-r border-dg-border overflow-hidden flex flex-col items-center justify-center gap-1">
          {node.before_bbox && prevRenderUrl && prevFrame
            ? <NodeCrop url={prevRenderUrl} frameW={prevFrame.w} frameH={prevFrame.h} bbox={node.before_bbox} alt={`Aperçu avant de ${node.nodeName}`} />
            : <span class="text-dg-text-3 text-[11px]">—</span>}
          <span class="text-[11px] text-dg-text-2">avant</span>
        </div>
        <div class="flex-1 min-h-[96px] max-h-32 p-2 overflow-hidden flex flex-col items-center justify-center gap-1">
          {node.after_bbox && renderUrl && currentFrame
            ? <NodeCrop url={renderUrl} frameW={currentFrame.w} frameH={currentFrame.h} bbox={node.after_bbox} alt={`Aperçu après de ${node.nodeName}`} />
            : <span class="text-dg-text-3 text-[11px]">—</span>}
          <span class="text-[11px] text-dg-text-2">après</span>
        </div>
      </div>
      {(node.readable && node.readable.length > 0) ? (
        <div class="px-3 py-2 border-t border-dg-border flex flex-col gap-1">
          {node.readable.map((r, i) => (
            <div key={i} class="flex items-center gap-2 text-[12px]">
              <span class="text-dg-text-2 w-16 flex-shrink-0">{r.label}</span>
              <span class="text-dg-text flex items-center gap-1.5 leading-tight">
                {r.kind === 'color' || (r.kind === 'text' && hexColors(r.from) && hexColors(r.to)) ? (
                  <span class="flex flex-wrap items-center gap-1.5">
                    <ColorValue value={r.from} muted />
                    <span class="text-dg-text-3">→</span>
                    <ColorValue value={r.to} />
                  </span>
                ) : (r.kind === 'weight' || r.kind === 'text') ? (
                  <span><span class="text-dg-text-2">{r.from}</span> → {r.to}</span>
                ) : r.kind === 'rotation' ? (
                  <span>↻ {num(r.degrees, true)}°</span>
                ) : r.kind === 'move' ? (
                  <span>{moveText(r.dx, r.dy)}</span>
                ) : r.kind === 'resize' ? (
                  <span>⤢ {num(r.dw, true)}px, {num(r.dh, true)}px</span>
                ) : r.kind === 'opacity' ? (
                  <span>{r.from}% → {r.to}%</span>
                ) : r.kind === 'visibility' ? (
                  <span>{r.visible ? 'Affiché' : 'Masqué'}</span>
                ) : (
                  <span class="font-mono text-dg-text-2">{r.detail}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : node.changes.length > 0 && (
        <div class="px-3 py-2 border-t border-dg-border flex flex-col gap-0.5">
          {node.changes.map((ch, i) => (
            <div key={i} class="flex items-start gap-2">
              <span class="text-[11px] font-mono text-dg-text-2 w-20 flex-shrink-0 truncate">{ch.property}</span>
              <span class="text-[11px] text-dg-info font-mono leading-tight">{ch.delta ?? `${String(ch.oldValue)} → ${String(ch.newValue)}`}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
