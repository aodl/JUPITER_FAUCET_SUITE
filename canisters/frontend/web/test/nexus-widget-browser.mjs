import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Cbor } from '@icp-sdk/core/agent';

const [gateway, hostCanister, widgetCanister, directory] = process.argv.slice(2);
if (!gateway || !hostCanister || !widgetCanister || !directory) throw new Error('Pass the disposable gateway, both local canisters and an output directory.');
await mkdir(directory, { recursive: true });
const host = 'https://5i3qr-tyaaa-aaaar-qcjaq-cai.icp.net';
const jupiter = 'https://jufzc-caaaa-aaaar-qb5da-cai.icp.net';
const untouched = 'https://outside.invalid';
const tracked = 'ss2fx-dyaaa-aaaar-qacoq-cai';
const untracked = 'mdoiw-yaaaa-aaaas-am2ca-cai';
const reviewer = 's34gv-3qaaa-aaaar-qcifa-cai';
const local = canister => `http://${canister}.localhost:${new URL(gateway).port}`;
const methods = [], denied = [], errors = [], measured = {};
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-background-networking', '--disk-cache-size=1048576'] });
const context = await browser.newContext({ viewport: { width: 1360, height: 1050 }, serviceWorkers: 'block' });
let fail = false, held, hold = false, closing = false;
try {
  await context.route('**/*', async route => {
    try {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === untouched) return route.fulfill({ contentType: 'text/html', body: `<iframe src="${jupiter}/memo-tracker"></iframe>` });
      if (url.origin === host || url.origin === jupiter) {
        if (url.origin === jupiter && url.pathname.startsWith('/api/')) {
          const body = request.postDataBuffer();
          const method = body ? Cbor.decode(body)?.content?.method_name : undefined;
          if (!/^\/api\/v[234]\/(?:status|canister\/[a-z0-9-]+\/(?:query|read_state))$/.test(url.pathname)) {
            denied.push(request.url());
            return route.abort();
          }
          if (method) methods.push(method);
          if (method === 'get_canister_overview' && fail) return route.fulfill({ status: 503, body: 'Injected source failure' });
          const response = await route.fetch({ url: 'https://icp-api.io' + url.pathname, timeout: 35_000 });
          if (method === 'get_canister_overview' && hold) {
            hold = false;
            await new Promise(resolve => { held = resolve; });
          }
          return route.fulfill({ response });
        }
        const target = local(url.origin === host ? hostCanister : widgetCanister);
        const response = await route.fetch({ url: target + url.pathname + url.search, maxRedirects: 0, timeout: 15_000 });
        return route.fulfill({ response });
      }
      return route.abort();
    } catch (error) {
      if (!closing) { errors.push(error.message); await route.abort().catch(() => {}); }
    }
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const stopwatch = () => {
    const started = Date.now(), index = methods.length;
    return () => ({ ms: Date.now() - started, requests: methods.slice(index) });
  };
  const chartReady = widget => widget.locator('#thumbnail-chart svg').waitFor({ state: 'visible', timeout: 65000 });
  const widgetFrame = title => page.frameLocator('.widgets.gallery:visible iframe[title="' + title + '"]');
  const idle = widget => widget.locator('#tracker-submit:enabled').waitFor({ state: 'attached', timeout: 65000 });
  await page.goto(host);
  const fleetStart = stopwatch();
  await page.getByRole('button', { name: 'Canister fleet', exact: true }).click();
  const cards = page.locator('.widgets.gallery article:visible');
  const titles = await cards.locator('h3').allTextContents();
  assert.equal(titles.length, 7);
  for (const title of titles) {
    await widgetFrame(title).locator('#thumbnail-status').filter({ hasText: /Latest sample|Stale sample|Not tracked|No retained|unavailable/ }).waitFor({ timeout: 65000 });
  }
  measured.fleet = { ...fleetStart(), statuses: Object.fromEntries(await Promise.all(titles.map(async title =>
    [title, await widgetFrame(title).locator('#thumbnail-status').textContent()])) ) };
  assert.equal(measured.fleet.requests.filter(method => method === 'get_canister_overview').length, 7);
  assert.ok(measured.fleet.requests.every(method => ['get_canister_overview', 'get_cycles_history'].includes(method)));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: resolve(directory, 'fleet-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.screenshot({ path: resolve(directory, 'fleet-390.png') });
  await widgetFrame('IC Widgets standalone').locator('#thumbnail-status').waitFor();
  await page.locator('.widgets.gallery:visible iframe[title="IC Widgets standalone"]').scrollIntoViewIfNeeded();
  await chartReady(widgetFrame('IC Widgets standalone'));
  await page.screenshot({ path: resolve(directory, 'fleet-390-charts.png') });
  await page.setViewportSize({ width: 1360, height: 1050 });

  const initial = stopwatch();
  await page.getByRole('button', { name: 'Tracker example', exact: true }).click();
  const title = await page.locator('.widgets.gallery article:visible h3').innerText();
  const widget = widgetFrame(title);
  const frame = page.locator('.widgets.gallery:visible iframe[title="' + title + '"]');
  const input = widget.getByLabel('Canister principal');
  await chartReady(widget);
  assert.equal(await widget.locator('form:visible, #tracker-result:visible').count(), 0);
  measured.oneThumbnail = initial();
  assert.deepEqual(measured.oneThumbnail.requests, ['get_canister_overview', 'get_cycles_history']);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: resolve(directory, 'example-thumbnail.png') });
  await frame.evaluate(node => { node.dataset.sameFrame = 'yes'; });
  const expand = page.getByRole('button', { name: 'Expand ' + title, exact: true });
  const firstExpand = stopwatch();
  await expand.press('Enter');
  await widget.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  await idle(widget);
  measured.expansion = firstExpand();
  assert.equal(measured.expansion.requests.includes('get_canister_overview'), false);
  assert.equal(measured.expansion.requests.includes('get_cycles_history'), false);
  assert.equal(await input.inputValue(), tracked);
  assert.match(await widget.locator('#tracker-result').innerText(), /NnsRootStatus/);
  await page.screenshot({ path: resolve(directory, 'example-expanded.png') });
  const collapse = page.getByRole('button', { name: 'Return to gallery from ' + title, exact: true });
  const collapsed = stopwatch();
  await collapse.press('Enter');
  await chartReady(widget);
  assert.equal(await expand.evaluate(button => button === document.activeElement), true);
  measured.collapse = collapsed();
  assert.deepEqual(measured.collapse.requests, []);
  const reopen = stopwatch();
  await expand.click();
  await widget.getByText('Latest retained balance sample').waitFor();
  assert.equal(await frame.getAttribute('data-same-frame'), 'yes');
  assert.equal(await input.inputValue(), tracked);
  measured.reopen = reopen();
  assert.deepEqual(measured.reopen.requests, []);

  for (const name of ['Latest Year', 'All', 'Latest Month']) {
    const measure = stopwatch();
    await widget.getByRole('button', { name, exact: true }).click();
    await widget.getByRole('button', { name, exact: true, pressed: true }).waitFor({ timeout: 65000 });
    await idle(widget);
    measured[name] = measure();
  }

  // Hold the old signed response across configuration replacement.
  hold = true;
  await widget.getByRole('button', { name: 'Refresh', exact: true }).click();
  for (let attempt = 0; !held && attempt < 150; attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(held, 'held overview reply did not arrive');
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  const card = page.locator('.widgets.gallery article:visible');
  await card.getByText('Widget settings').click();
  const apply = async value => {
    await card.getByLabel('Configuration (JSON)').fill(JSON.stringify(value));
    await card.getByRole('button', { name: 'Apply configuration' }).click();
  };
  await apply({ initial: untracked });
  await widget.getByText('This canister is not tracked by Jupiter Historian. No cycle balance is available.').waitFor();
  held(); held = undefined;
  assert.equal(await input.inputValue(), untracked);
  assert.equal(await widget.getByRole('heading', { name: 'Cycles balance', exact: true }).count(), 0);
  await apply({});
  await widget.getByText('Select a canister to see its retained Jupiter history.').waitFor();
  assert.equal(await input.inputValue(), '');

  fail = true;
  await collapse.click();
  await apply({ initial: reviewer });
  await widget.getByText('Balance history unavailable. Expand to retry.').waitFor();
  assert.equal(await widget.locator('#thumbnail-chart svg').count(), 0);
  fail = false;
  await expand.click();
  await widget.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  assert.equal(await input.inputValue(), reviewer);

  await card.getByLabel('Widget title').fill('Saved tracker');
  await card.getByRole('button', { name: 'Apply title' }).click();
  await page.getByRole('button', { name: 'Save dashboard' }).click();
  await page.getByText('Dashboard saved in this browser.').waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Tracker example', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Saved tracker', exact: true }).waitFor();
  await chartReady(widgetFrame('Saved tracker'));
  const fullSiteBlock = page.waitForEvent('console', { predicate: message => /frame-ancestors/.test(message.text()) });
  await page.evaluate(src => document.body.append(Object.assign(document.createElement('iframe'), { src })), jupiter + '/');
  await fullSiteBlock;
  await page.close();

  const standalone = await context.newPage();
  await standalone.goto(jupiter + '/memo-tracker?canister=' + tracked + '&range=month');
  await standalone.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  assert.equal(await standalone.getByLabel('Canister principal').inputValue(), tracked);
  await standalone.getByLabel('Canister principal').fill(untracked);
  await standalone.getByRole('button', { name: 'Track', exact: true }).click();
  await standalone.getByText('This canister is not tracked by Jupiter Historian. No cycle balance is available.').waitFor();
  await standalone.close();

  const wrong = await context.newPage();
  const csp = wrong.waitForEvent('console', { predicate: message => /frame-ancestors/.test(message.text()) });
  await wrong.goto(untouched);
  await csp;
  assert.equal(await wrong.frameLocator('iframe').getByRole('heading', { name: 'Memo Tracker' }).count(), 0);
  await wrong.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(denied, []);
  await writeFile(resolve(directory, 'browser.json'), JSON.stringify({ measured, methods, errors, denied, unauthorizedFrameBlocked: true }, null, 2) + '\n');
} finally {
  closing = true;
  held?.();
  await browser.close();
}
