import { useEffect } from 'react';

/**
 * Injects the tags needed to install the current page as a standalone app
 * (manifest link, apple touch icon, theme-color, iOS web-app meta) and
 * registers a scoped service worker, all for as long as the calling
 * component stays mounted. Everything is removed on unmount so other
 * routes in this SPA are unaffected.
 */
export function usePwaPageMeta({
  manifestHref,
  appleTouchIconHref,
  appTitle,
  themeColor,
  serviceWorkerHref,
  scope,
}: {
  manifestHref: string;
  appleTouchIconHref: string;
  appTitle: string;
  themeColor: string;
  serviceWorkerHref: string;
  scope: string;
}) {
  useEffect(() => {
    const addedElements: HTMLElement[] = [];

    function addLink(rel: string, href: string) {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      document.head.appendChild(link);
      addedElements.push(link);
    }

    function addMeta(name: string, content: string) {
      const meta = document.createElement('meta');
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
      addedElements.push(meta);
    }

    addLink('manifest', manifestHref);
    addLink('apple-touch-icon', appleTouchIconHref);
    addMeta('theme-color', themeColor);
    addMeta('apple-mobile-web-app-capable', 'yes');
    addMeta('apple-mobile-web-app-title', appTitle);
    addMeta('apple-mobile-web-app-status-bar-style', 'black-translucent');

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(serviceWorkerHref, { scope }).catch(() => {
        // Installability is a progressive enhancement — a failed registration
        // (e.g. dev server without HTTPS) shouldn't break the page.
      });
    }

    return () => {
      for (const el of addedElements) el.remove();
    };
  }, [manifestHref, appleTouchIconHref, appTitle, themeColor, serviceWorkerHref, scope]);
}
