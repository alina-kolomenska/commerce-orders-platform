import { type AnchorHTMLAttributes, type MouseEvent, useSyncExternalStore } from 'react';

const NAVIGATE_EVENT = 'app:navigate';

/** Minimal history router: three routes do not justify a routing dependency. */
export function navigate(path: string): void {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

export type Route =
  { name: 'checkout' } | { name: 'orders' } | { name: 'order'; id: string } | { name: 'not-found' };

export function matchRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { name: 'checkout' };
  if (path === '/orders') return { name: 'orders' };
  const detail = /^\/orders\/([^/]+)$/.exec(path);
  if (detail?.[1]) {
    const id = safeDecode(detail[1]);
    return id === null ? { name: 'not-found' } : { name: 'order', id };
  }
  return { name: 'not-found' };
}

function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null; // e.g. "%E0": a malformed escape must not crash the app
  }
}

/** An anchor that navigates client-side on a plain left click and behaves natively otherwise. */
export function Link({
  href,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    const otherTarget = props.target !== undefined && props.target !== '_self';
    if (event.defaultPrevented || event.button !== 0 || modified || otherTarget) return;
    event.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handleClick} {...props} />;
}
