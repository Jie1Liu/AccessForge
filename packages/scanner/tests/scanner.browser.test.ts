import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateJourneyPlan } from '../src/journey.js';
import { scanUrl } from '../src/scanner.js';

describe('full browser scan', () => {
  let server: Server;
  let targetUrl: string;
  let artifactRoot: string;

  beforeAll(async () => {
    artifactRoot = await mkdtemp(join(tmpdir(), 'accessforge-browser-test-'));
    const document = `<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8"><title>Checkout test</title></head>
        <body>
          <main>
            <h1>Checkout</h1>
            <label for="email">Email</label>
            <input id="email" type="email">
            <button id="submit" type="button">Place order</button>
            <p id="status" role="status">Waiting for order</p>
          </main>
          <script>
            document.querySelector('#submit').addEventListener('click', () => {
              document.querySelector('#status').textContent = 'Order complete';
              history.pushState({}, '', '/complete?result=success');
            });
          </script>
        </body>
      </html>`;
    server = createServer((_request, response) => {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(document),
      });
      response.end(document);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address() as AddressInfo;
    targetUrl = `http://127.0.0.1:${address.port}/checkout`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await rm(artifactRoot, { recursive: true, force: true });
  });

  it('replays a task, proves its final outcome, and writes bounded evidence', async () => {
    const journeyPlan = validateJourneyPlan({
      version: '1.0',
      steps: [
        {
          id: 'email',
          action: 'fill',
          selector: '#email',
          value: 'synthetic@example.invalid',
        },
        { id: 'submit', action: 'click', selector: '#submit' },
        {
          id: 'complete-text',
          action: 'assert_text',
          selector: '#status',
          text: 'Order complete',
          match: 'equals',
        },
        { id: 'complete-url', action: 'assert_url', url: '/complete?result=success' },
      ],
    });

    const report = await scanUrl(targetUrl, {
      artifactRoot,
      allowPrivateNetwork: true,
      journeyPlan,
      navigationTimeoutMs: 5_000,
      totalTimeoutMs: 20_000,
      focusSteps: 3,
    });

    expect(report.journey.taskCompleted).toBe(true);
    expect(report.journey.trace.at(-1)).toMatchObject({
      id: 'complete-url',
      status: 'passed',
      assertion: true,
    });
    expect(report.finalUrl).toContain('/complete?result=success');
    expect(report.page.dom.interactiveElements.map((element) => element.selector)).toContain(
      '#submit',
    );
    expect((await stat(report.artifacts.screenshot)).isFile()).toBe(true);
    expect(JSON.stringify(report)).not.toContain('synthetic@example.invalid');
  });
});
