const paths = {
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 1 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6',
  mute: 'm3 3 18 18M9 5a3 3 0 0 1 6 0v6M5 10v2a7 7 0 0 0 12 5m2-4v-3M9 9v3a3 3 0 0 0 5 2M12 19v3m-3 0h6',
  wave: 'M3 10v4m4.5-8v12M12 3v18m4.5-13v8M21 10v4',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-5.5 5-5.5 15 0 20 5.5-5 5.5-15 0-20Z',
  pc: 'M4 4h16a2 2 0 0 1 2 2v10H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 16v4m-4 0h8',
  share: 'M9 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5M12 21V8m-5 5 5-5 5 5',
  down: 'm6 9 6 6 6-6',
  expand: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
  collapse: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM12 15v2',
  settings: 'm10 2-.6 2.3-2 .99L5 4.6 2.7 8.5l1.8 1.8v3.4l-1.8 1.8L5 19.4l2.4-.69 2 .99L10 22h4l.6-2.3 2-.99 2.4.69 2.3-3.9-1.8-1.8v-3.4l1.8-1.8L19 4.6l-2.4.69-2-.99L14 2z M15.4 12a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 0 1 6.8 0',
  history: 'M3 4v6h6M3.5 10a9 9 0 1 1 .8 7M12 7v5l3 2',
  stop: 'M5 5h14v14H5z',
  phone: 'M2 14c3-7 17-7 20 0v2q0 1-1 1h-4q-1 0-1-1v-3q-4-1.4-8 0v3q0 1-1 1H3q-1 0-1-1z',
  compact: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Zm8 6h7v7h-7v-7Z',
  pin: 'm15 4 5 5-4 4v4l-2 2-3-3-6 6-1-1 6-6-3-3 2-2h4l2-4Z',
  tray: 'M5 13h14M12 4v9m-4-4 4 4 4-4M4 17h16v3H4v-3Z',
};

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}
