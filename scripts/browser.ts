import { chromium, firefox, webkit } from 'playwright-core';
import { preview } from 'vite';

export type BrowserName = 'chrome' | 'firefox' | 'webkit';

// One port each, so that the browsers can be tried at the same time.
const PORTS: Record<BrowserName, number> = { chrome: 4799, firefox: 4798, webkit: 4797 };

/**
 * Serves dist/ on this machine only and opens a browser. Chrome is the installed one.
 * Firefox and WebKit are Playwright's own builds, which must be downloaded first (see README.md).
 */
export async function openBuiltApp(name: BrowserName = 'chrome') {
  const server = await preview({ preview: { host: '127.0.0.1', port: PORTS[name], strictPort: true }, logLevel: 'error' });
  const browser =
    name === 'firefox' ? await firefox.launch() : name === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  const close = async () => {
    await browser.close();
    await server.close();
  };
  return { url: `http://127.0.0.1:${PORTS[name]}/`, browser, close };
}
