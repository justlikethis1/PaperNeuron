const paths = {
  add: 'M12 5v14M5 12h14',
  backup: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  hypothesis: 'M8 16c0-3-3-3-3-7a7 7 0 0 1 14 0c0 4-3 4-3 7ZM9 20h6M11 22h2',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  down: 'm6 9 6 6 6-6',
  board: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z',
  cube: 'm12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  panel: 'M3 4h18v16H3zM14 4v16',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15.5 15.5 21 21',
  close: 'M6 6l12 12M6 18 18 6',
  open: 'M5 19 18 6M7 6h11v11',
  upload: 'M12 16V3M6 9l6-6 6 6M4 15v5h16v-5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  reset: 'M3 5v6h6M3.5 10a9 9 0 1 1 2 8',
  expand: 'M4 10V4h6M14 4h6v6M4 14v6h6M14 20h6v-6',
  shrink: 'M10 4v6H4M20 10h-6V4M4 14h6v6M14 20v-6h6',
};

export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
