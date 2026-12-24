/*
  The live half of the station-palette check: the computed values on the
  deployed page. Run it in a signed-in tab on /admin/whatsapp - paste into the
  console, or run it with the cloud browser's execute-js. Returns an object;
  `ok: false` means the palette is inert, whatever the CSS source says.

  Kept as a snippet rather than a crawl on purpose: the page is behind the admin
  login, so fetching it over HTTP lands on the login screen and would pass a
  check on a page nobody is looking at.
*/
(() => {
  const root = document.querySelector('.iq-six-content .iq-root') || document.querySelector('.iq-root');
  if (!root) return { ok: false, why: 'no console root on the page' };
  const cs = getComputedStyle(root);
  const qr = document.querySelector('.iq-qr-frame');
  const panel = document.querySelector('.iq-panel-inner');
  const got = {
    '--iq-bg': cs.getPropertyValue('--iq-bg').trim(),
    '--iq-gold': cs.getPropertyValue('--iq-gold').trim(),
    '--iq-panel': cs.getPropertyValue('--iq-panel').trim(),
    qrFrame: qr ? getComputedStyle(qr).backgroundColor : null,
    rootGround: cs.backgroundColor,
    panelFirstStop: panel ? getComputedStyle(panel).backgroundImage.match(/rgb\([^)]+\)/)?.[0] ?? null : null,
  };
  const want = {
    '--iq-bg': '#0a1930',
    '--iq-gold': '#d6c388',
    '--iq-panel': '#272952',
    qrFrame: 'rgb(255, 255, 255)',
  };
  const bad = Object.entries(want).filter(([k, v]) => String(got[k]).toLowerCase() !== v);
  return { ok: bad.length === 0, got, want, mismatched: bad.map(([k]) => k) };
})();
