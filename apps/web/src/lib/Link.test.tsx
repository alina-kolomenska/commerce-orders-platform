// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Link } from './router.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const clickLink = (init: MouseEventInit = {}) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  fireEvent(screen.getByRole('link'), event);
  return event;
};

describe('Link', () => {
  it('navigates client-side on a plain left click', () => {
    render(<Link href="/orders">Orders</Link>);
    const event = clickLink();
    expect(event.defaultPrevented).toBe(true);
    expect(window.location.pathname).toBe('/orders');
  });

  it('leaves modified clicks (new tab, new window, download) to the browser', () => {
    render(<Link href="/orders">Orders</Link>);
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const) {
      const event = clickLink({ [modifier]: true });
      expect(event.defaultPrevented, modifier).toBe(false);
    }
    expect(window.location.pathname).toBe('/');
  });

  it('leaves links with a target other than _self to the browser', () => {
    render(
      <Link href="/orders" target="_blank" rel="noreferrer">
        Orders
      </Link>,
    );
    expect(clickLink().defaultPrevented).toBe(false);
    expect(window.location.pathname).toBe('/');
  });
});
