import React, { useState } from 'react';

// "Add to your home screen" help for the sign-in page: iPhone and Android, with the right tab chosen automatically.
// Hidden once the app is already running from the home screen.
const I = (p) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p} />;
const ShareIcon = () => <I><path d="M12 15V3" /><path d="M8 7l4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></I>;
const PlusIcon = () => <I><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M12 8v8M8 12h8" /></I>;
const DotsIcon = () => <I><circle cx="12" cy="5" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="19" r="1.4" fill="currentColor" /></I>;
const GlobeIcon = () => <I><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></I>;
const PhoneIcon = () => <I><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></I>;
const CheckIcon = () => <I><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.7 2.7L16 9.5" /></I>;

const GUIDES = {
  iphone: {
    label: 'iPhone',
    note: 'Works in Safari. If you opened this link from an email or text, tap the link, then choose Open in Safari.',
    steps: [
      { icon: <GlobeIcon />, title: 'Open this page in Safari', text: 'Go to the Our HOA Office address in the Safari app.' },
      { icon: <ShareIcon />, title: 'Tap the Share button', text: 'The square with an arrow pointing up, in the bar at the bottom of the screen.' },
      { icon: <PlusIcon />, title: 'Tap "Add to Home Screen"', text: 'Scroll down the list of options to find it.' },
      { icon: <CheckIcon />, title: 'Tap "Add"', text: 'Our HOA Office now sits on your home screen like any other app.' },
    ],
  },
  android: {
    label: 'Android',
    note: 'Works in Chrome. On Samsung phones, Samsung Internet has the same option in its menu.',
    steps: [
      { icon: <GlobeIcon />, title: 'Open this page in Chrome', text: 'Go to the Our HOA Office address in the Chrome app.' },
      { icon: <DotsIcon />, title: 'Tap the menu', text: 'The three dots in the top right corner.' },
      { icon: <PlusIcon />, title: 'Tap "Install app" or "Add to Home screen"', text: 'Whichever one your phone shows.' },
      { icon: <CheckIcon />, title: 'Tap "Install"', text: 'Our HOA Office now sits on your home screen like any other app.' },
    ],
  },
};

function detect() {
  if (typeof navigator === 'undefined') return 'iphone';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  return 'iphone';
}
function installed() {
  try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch { return false; }
}

const CSS = `
.a2h{margin-top:20px;background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.a2h-head{display:flex;align-items:center;gap:12px;width:100%;background:none;border:0;padding:14px;text-align:left;cursor:pointer;min-height:64px}
.a2h-badge{flex:none;width:42px;height:42px;border-radius:12px;background:var(--ink);color:#5EEAD4;display:flex;align-items:center;justify-content:center}
.a2h-head b{display:block;font-size:15px;color:var(--ink)}
.a2h-head span.s{display:block;font-size:13px;color:var(--sub);line-height:1.35}
.a2h-chev{margin-left:auto;flex:none;color:var(--muted);transition:transform .2s}
.a2h[data-open=true] .a2h-chev{transform:rotate(180deg)}
.a2h-body{padding:0 14px 16px;border-top:1px solid var(--line)}
.a2h-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:var(--mute-bg);border-radius:11px;padding:4px;margin:14px 0}
.a2h-tabs button{border:0;background:transparent;border-radius:8px;padding:9px;font-weight:700;font-size:14px;color:var(--mute);cursor:pointer;min-height:40px}
.a2h-tabs button[aria-selected=true]{background:#fff;color:var(--ink);box-shadow:0 1px 3px rgba(20,33,61,.15)}
.a2h ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.a2h li{display:flex;gap:12px;align-items:flex-start;background:var(--bg);border-radius:12px;padding:12px}
.a2h-n{flex:none;width:26px;height:26px;border-radius:50%;background:var(--accent);color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center;margin-top:1px}
.a2h-t{flex:1;min-width:0}
.a2h-t b{display:block;font-size:14.5px;color:var(--ink);line-height:1.3}
.a2h-t span{display:block;font-size:13px;color:var(--sub);line-height:1.4;margin-top:2px}
.a2h-i{flex:none;width:38px;height:38px;border-radius:10px;background:#fff;border:1px solid var(--line);color:var(--accent);display:flex;align-items:center;justify-content:center}
.a2h-note{font-size:12.5px;color:var(--sub);line-height:1.45;margin:12px 2px 0}
`;

export default function AddToHome() {
  const [open, setOpen] = useState(false);
  const [os, setOs] = useState(detect);
  if (installed()) return null;
  const g = GUIDES[os];
  return (
    <div className="a2h" data-open={open}>
      <style>{CSS}</style>
      <button type="button" className="a2h-head" aria-expanded={open} aria-controls="a2h-body" onClick={() => setOpen(!open)}>
        <span className="a2h-badge"><PhoneIcon /></span>
        <span><b>Put Our HOA Office on your phone</b><span className="s">Opens like an app. No app store, no download.</span></span>
        <svg className="a2h-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="a2h-body" id="a2h-body">
          <div className="a2h-tabs" role="tablist" aria-label="Phone type">
            {Object.entries(GUIDES).map(([k, v]) => (
              <button key={k} type="button" role="tab" aria-selected={os === k} onClick={() => setOs(k)}>{v.label}</button>
            ))}
          </div>
          <ol>
            {g.steps.map((s, i) => (
              <li key={i}>
                <span className="a2h-n">{i + 1}</span>
                <span className="a2h-t"><b>{s.title}</b><span>{s.text}</span></span>
                <span className="a2h-i">{s.icon}</span>
              </li>
            ))}
          </ol>
          <p className="a2h-note">{g.note}</p>
        </div>
      )}
    </div>
  );
}
