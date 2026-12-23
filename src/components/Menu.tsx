import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface MenuItem { label: string; hint?: string; run: () => void; danger?: boolean; disabled?: boolean }
export type MenuEntry = MenuItem | 'line';

/** A list of actions at a point on the screen, kept inside the window. */
export function MenuList({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const b = ref.current!.getBoundingClientRect();
    setPos({ left: Math.max(4, Math.min(x, innerWidth - b.width - 4)), top: Math.max(4, Math.min(y, innerHeight - b.height - 4)) });
    ref.current!.querySelector('button')?.focus();
  }, [x, y]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [onClose]);
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <div ref={ref} className="menu" role="menu" style={pos} onKeyDown={key}>
      {items.map((m, i) => m === 'line' ? <hr key={i} /> : (
        <button key={i} role="menuitem" disabled={m.disabled} className={m.danger ? 'danger' : ''} onClick={() => { onClose(); m.run(); }}>
          <span>{m.label}</span>{m.hint && <kbd>{m.hint}</kbd>}
        </button>
      ))}
    </div>
  );
}

export function MenuButton({ items, children, label, className = '' }: { items: () => MenuEntry[]; children: ReactNode; label: string; className?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button className={className} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={!!at}
        onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: b.left, y: b.bottom + 4 }); }}>{children}</button>
      {at && <MenuList {...at} items={items()} onClose={() => setAt(null)} />}
    </>
  );
}
