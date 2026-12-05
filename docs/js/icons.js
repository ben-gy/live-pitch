// Live Pitch's own icon set: 24px grid, 1.8 stroke, round joins. Original drawings.

const S = (body, { fill = false, vb = '0 0 24 24' } = {}) =>
  `<svg class="ic" viewBox="${vb}" aria-hidden="true" focusable="false" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const icons = {
  play: S('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  pause: S('<rect x="6.5" y="5.5" width="3.6" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.9" y="5.5" width="3.6" height="13" rx="1" fill="currentColor" stroke="none"/>'),
  start: S('<path d="M6 5.5v13"/><path d="M18.5 6.2v11.6L9.5 12z" fill="currentColor"/>'),
  back30: S('<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5"/><path d="M4.2 4.3l.2 3.3 3.3-.3"/><text x="12" y="15.2" text-anchor="middle" font-size="6.6" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui">30</text>'),
  fwd30: S('<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path d="M19.8 4.3l-.2 3.3-3.3-.3"/><text x="12" y="15.2" text-anchor="middle" font-size="6.6" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui">30</text>'),
  replay: S('<path d="M5 9.5A7.5 7.5 0 1 1 4.6 14"/><path d="M4.4 5.2l.6 4.3 4.2-.8"/><path d="M10.5 9.3v5.4l4.3-2.7z" fill="currentColor" stroke="none"/>'),
  skip: S('<path d="M5 6.2v11.6l8-5.8z" fill="currentColor"/><path d="M12 6.2v11.6l8-5.8z" fill="currentColor"/>'),
  latest: S('<path d="M5 6.2v11.6l8.5-5.8z" fill="currentColor"/><path d="M18 5.5v13"/>'),
  live: S('<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M5 5a9.9 9.9 0 0 0 0 14M19 5a9.9 9.9 0 0 1 0 14"/>'),
  settings: S('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9"/><circle cx="12" cy="12" r="6.4"/>'),
  fixtures: S('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2"/>'),
  soundOn: S('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke-linejoin="round"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  soundOff: S('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke-linejoin="round"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
  bell: S('<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.2a2.2 2.2 0 0 0 4 0"/>'),
  bellOn: S('<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" fill="currentColor"/><path d="M10 20.2a2.2 2.2 0 0 0 4 0"/><path d="M3.5 8.5a8.5 8.5 0 0 1 2.4-4.4M20.5 8.5a8.5 8.5 0 0 0-2.4-4.4"/>'),
  close: S('<path d="M6 6l12 12M18 6L6 18"/>'),
  chevron: S('<path d="M7 10l5 5 5-5"/>'),
  chevLeft: S('<path d="M14.5 6.5L9 12l5.5 5.5"/>'),
  chevRight: S('<path d="M9.5 6.5L15 12l-5.5 5.5"/>'),
  plus: S('<path d="M12 5.5v13M5.5 12h13"/>'),
  target: S('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>'),
  flag: S('<path d="M6 21V4"/><path d="M6 4.5h11l-2.5 3.8L17 12H6" fill="currentColor"/>'),
  reel: S('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor"/><path d="M3.5 8.5h3M3.5 15.5h3M17.5 8.5h3M17.5 15.5h3"/>'),
  bookmark: S('<path d="M7 4.5h10v15l-5-3.6-5 3.6z"/>'),
  check: S('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  ball: S('<circle cx="12" cy="12" r="8.6"/><path d="M12 8.2l3.4 2.5-1.3 4h-4.2l-1.3-4z" fill="currentColor"/><path d="M12 8.2V3.5M15.4 10.7l4.3-1.4M14.1 14.7l2.7 3.8M9.9 14.7l-2.7 3.8M8.6 10.7L4.3 9.3"/>'),
  sub: S('<path d="M7 4.5v13M3.8 14.5L7 17.8l3.2-3.3"/><path d="M17 19.5v-13M13.8 9.5L17 6.2l3.2 3.3"/>'),
  card: (color) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="4" width="10" height="15" rx="1.6" fill="${color}" transform="rotate(8 12 11.5)"/></svg>`,
  up: S('<path d="M6 15l6-7 6 7z" fill="currentColor" stroke="none"/>'),
  down: S('<path d="M6 9l6 7 6-7z" fill="currentColor" stroke="none"/>'),
  dot: S('<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>'),
  var: S('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M7.5 9l2 4.5 2-4.5M13.5 13.5V9h2a1.4 1.4 0 0 1 0 2.8h-2"/>'),
  whistle: S('<circle cx="9" cy="14" r="5"/><path d="M12.5 10.5L20 7v4.5l-5 1.5"/>'),
  more: S('<circle cx="5.5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.7" fill="currentColor" stroke="none"/>'),
  stats: S('<path d="M5 19.5V11M10 19.5V5M15 19.5v-6M20 19.5V8"/>'),
  camera: S('<path d="M3.5 8h3l1.8-2.5h7.4L17.5 8h3v11h-17z"/><circle cx="12" cy="13.3" r="3.4"/>'),
  injury: S('<rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="#fff" stroke="none"/><path d="M12 7.5v9M7.5 12h9" stroke="#e5383b" stroke-width="3"/>'),
};

// Canvas versions for things drawn on the pitch and graphs.
export function drawBallIcon(g, x, y, r, colour = '#fff') {
  g.save();
  g.lineWidth = Math.max(1, r * 0.16);
  g.strokeStyle = colour;
  g.fillStyle = colour;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  g.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const px = x + Math.cos(a) * r * 0.42, py = y + Math.sin(a) * r * 0.42;
    if (i) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.closePath(); g.fill();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r * 0.42, y + Math.sin(a) * r * 0.42);
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    g.stroke();
  }
  g.restore();
}
