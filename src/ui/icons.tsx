import type { JSX } from 'react';

const P = (d: JSX.Element) => <svg viewBox="0 0 24 24">{d}</svg>;

export const Icon = {
  inspect: P(<><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>),
  resource: P(<><path d="M12 3c3 4 6 7 6 10.5A6 6 0 0 1 6 13.5C6 10 9 7 12 3z" /><path d="M12 11v7" /></>),
  terrain: P(<><path d="M3 19l6-10 4 6 3-4 5 8z" /></>),
  temperature: P(<><path d="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0z" /><path d="M12 9v7" /></>),
  organism: P(<><circle cx="8" cy="12" r="3" /><circle cx="15" cy="12" r="2.2" /><circle cx="20" cy="12" r="1.4" /><path d="M8 9V5M8 15v4" /></>),
  select: P(<><path d="M4 4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 8v0" strokeDasharray="2 2" /><rect x="4" y="4" width="16" height="16" rx="1" strokeDasharray="2 3" /></>),
  measure: P(<><path d="M4 17L17 4l3 3L7 20z" /><path d="M8 13l2 2M11 10l2 2M14 7l2 2" /></>),
  event: P(<><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /><circle cx="12" cy="12" r="3" /></>),
  analytics: P(<><path d="M4 19h16" /><path d="M5 15l4-5 4 3 6-8" /></>),
  history: P(<><circle cx="6" cy="6" r="2" /><circle cx="6" cy="18" r="2" /><circle cx="18" cy="12" r="2" /><path d="M6 8v8M8 6c6 0 8 2 8 6M8 18c6 0 8-2 8-6" /></>),
  lab: P(<><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" /><path d="M7.5 15h9" /></>),
  experiment: P(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></>),
  specimens: P(<><path d="M6 3h12v18l-6-4-6 4z" /></>),
  help: P(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14" /><path d="M12 17.5v.01" /></>),
  settings: P(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>),
  close: P(<><path d="M6 6l12 12M18 6L6 18" /></>),
  play: <svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" /></svg>,
  pause: <svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>,
  focus: P(<><circle cx="12" cy="12" r="3" /><path d="M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4" /></>),
  follow: P(<><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="1.5" /></>),
  bookmark: P(<><path d="M6 3h12v18l-6-4-6 4z" /></>),
  clone: P(<><rect x="8" y="8" width="12" height="12" rx="1.5" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>),
  download: P(<><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></>),
  upload: P(<><path d="M12 20V9M7 14l5-5 5 5M5 4h14" /></>),
  sound: P(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9.5a4 4 0 0 1 0 5M18.5 7a7.5 7.5 0 0 1 0 10" /></>),
  mute: P(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M17 10l4 4M21 10l-4 4" /></>),
  eye: P(<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  tree: P(<><path d="M12 3v18M12 8l-6 4M12 8l6 4M6 12v4M18 12v4" /></>),
};
