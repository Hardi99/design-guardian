import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { menuKeyIndex, menuOpensUp } from '../menuNav.js';
import { IconMore } from './icons.js';

// Menu « ⋯ » d'une ligne (itération, frame).
// Clavier : le 1er choix prend le focus, ↑↓ Début Fin naviguent, Échap referme et rend le focus à ⋯.
// S'ouvre vers le haut s'il dépasserait le bas de la liste (dernières itérations).
export interface MenuItem { label: string; run: () => void; danger?: boolean }

export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const close = (refocus: boolean) => { setOpen(false); if (refocus) trigger.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !menu.current || !trigger.current) return;
    const area = root.current?.closest('[data-scroll-area]')?.getBoundingClientRect().bottom ?? window.innerHeight;
    setUp(menuOpensUp(trigger.current.getBoundingClientRect().bottom, menu.current.offsetHeight + 4, area));
    menuItems()[0]?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
    if (e.key === 'Tab') { close(false); return; }
    const list = menuItems();
    const i = menuKeyIndex(e.key, list.indexOf(document.activeElement as HTMLButtonElement), list.length);
    if (i !== null) { e.preventDefault(); list[i].focus(); }
  };
  const item = (text: string, run: () => void, danger = false) => (
    <button key={text} role="menuitem" tabIndex={-1} class={`text-left px-2.5 py-1.5 rounded-dg text-[12px] transition-colors focus:outline-none ${danger ? 'text-dg-danger hover:bg-dg-danger/15 focus:bg-dg-danger/15' : 'hover:bg-dg-hover focus:bg-dg-hover'}`}
      onClick={() => { close(true); run(); }}>{text}</button>
  );
  return (
    <div class="relative flex-shrink-0" ref={root}>
      <button ref={trigger} aria-label={`Actions : ${label}`} aria-haspopup="menu" aria-expanded={open}
        class={`icon-btn ${open ? 'bg-dg-hover text-dg-text' : ''}`} onClick={() => setOpen(o => !o)}><IconMore /></button>
      {open && (
        <div ref={menu} role="menu" aria-label={label} onKeyDown={onKeyDown}
          class={`absolute right-0 z-50 w-48 p-1 bg-dg-bg border border-dg-border rounded-dg shadow-xl flex flex-col ${up ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
          {items.map(i => item(i.label, i.run, i.danger))}
        </div>
      )}
    </div>
  );
}
