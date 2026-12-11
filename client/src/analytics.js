// Google Analytics for the app: page views only, with every address reduced to the kind of page
// (see analytics-path.mjs). The measurement ID comes from the server, which turns it on only for
// app.ourhoaoffice.com unless GA_MEASUREMENT_ID is set. Nothing about who is signed in goes to Google.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { analyticsPage } from './analytics-path.mjs';

let loadedId = null;
function load(id) {
  if (loadedId) return;
  loadedId = id;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

export function useAnalytics(id) {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!id || !/^G-[A-Z0-9]+$/.test(id)) return;
    const page = analyticsPage(pathname);
    if (!page) return;
    load(id);
    const fields = { page_location: `${window.location.origin}${page.path}`, page_title: `Our HOA Office · ${page.title}`, page_referrer: '' };
    window.gtag('set', fields);
    window.gtag('event', 'page_view', fields);
  }, [id, pathname]);
}
