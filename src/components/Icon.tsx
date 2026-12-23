const PATHS = {
  undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12', redo: 'm15 7 5 5-5 5M20 12H10a6 6 0 0 0 0 12',
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z', italic: 'M10 5h8M6 19h8M14 5l-4 14', underline: 'M7 4v7a5 5 0 0 0 10 0V4M6 20h12',
  strike: 'M5 12h14M16 7c-1-2-7-3-8 1 0 2 2 3 4 4M8 17c1 3 8 3 8-1',
  left: 'M4 6h16M4 12h9M4 18h13', center: 'M4 6h16M8 12h8M6 18h12', right: 'M4 6h16M11 12h9M7 18h13',
  chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8', sum: 'M17 6H7l6 6-6 6h10', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4',
  plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18', more: 'M12 5h.01M12 12h.01M12 19h.01', link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  fill: 'm5 12 7-7 7 7-7 7zM5 12h14', text: 'M6 18 12 5l6 13M8 14h8', clear: 'm7 19-3-3 9-9 6 6-6 6zM12 19h8', down: 'm7 10 5 5 5-5', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', help: 'M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 17.5h.01',
};
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const tall = name === 'undo' || name === 'redo';
  return (
    <svg width={size} height={size} viewBox={tall ? '0 4 24 24' : '0 0 24 24'} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <rect width="28" height="28" rx="7" fill="#7a1f3d" />
      <path d="M7 7h6v6H7zM15 7h6v6h-6zM7 15h6v6H7z" fill="#fff" opacity=".45" />
      <path d="M15 15h6v6h-6z" fill="#f2b84b" />
    </svg>
  );
}
