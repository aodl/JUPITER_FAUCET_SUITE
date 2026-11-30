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
  await page.goto(host);
  await page.getByText('Canister fleet', { exact: true }).click();
  const widget = page.frameLocator('iframe[title="Jupiter Memo Tracker"]');
  const listen = page.frameLocator('iframe[title="Canister watchlist"]');
  const list = listen.getByLabel('Canister');
  const input = widget.getByLabel('Canister principal');
  const idle = async () => {
    await widget.getByRole('button', { name: 'Track', exact: true }).waitFor();
    await widget.locator('#tracker-submit:enabled').waitFor({ timeout: 65000 });
  };
  const started = Date.now();
  await widget.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  await idle();
  assert.equal(await input.inputValue(), tracked);
  await widget.getByRole('heading', { name: 'Cycles balance', exact: true }).waitFor();
  measured.initialMs = Date.now() - started;
  measured.initialMethods = [...methods];
  assert.match(await widget.locator('#tracker-result').innerText(), /NnsRootStatus/);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: resolve(directory, 'desktop.png') });
  await widget.getByRole('heading', { name: 'Cycles balance', exact: true }).evaluate(node => node.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: resolve(directory, 'cycles-chart.png') });
  console.log('Loaded the real example and recorded its charts.');
  const range = async name => {
    const before = methods.length, start = Date.now();
    await widget.getByRole('button', { name, exact: true }).click();
    await widget.getByRole('button', { name, exact: true, pressed: true }).waitFor();
    await idle();
    measured[name] = { ms: Date.now() - start, requests: methods.length - before };
  };
  await range('Latest Year');
  await range('All');
  await range('Latest Month');
  assert.equal(measured['Latest Month'].requests, 0);
  console.log('Month, year and all-history finished.');

  // Hold the old signed response until the newly selected untracked subject settles.
  hold = true;
  await widget.getByRole('button', { name: 'Refresh', exact: true }).click();
  for (let attempt = 0; !held && attempt < 150; attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(held, 'held overview reply did not arrive');
  await list.selectOption(untracked);
  await widget.getByText('This canister is not tracked by Jupiter Historian. No cycle balance is available.').waitFor();
  held(); held = undefined;
  assert.equal(await input.inputValue(), untracked);
  assert.equal(await widget.getByRole('heading', { name: 'Cycles balance', exact: true }).count(), 0);
  await list.selectOption('');
  await widget.getByText('Select a canister to see its retained Jupiter history.').waitFor();
  assert.equal(await input.inputValue(), '');
  console.log('A blocked earlier response did not replace an untracked or cleared selection.');

  fail = true;
  await list.selectOption(reviewer);
  await widget.getByText('Tracker data could not be loaded right now.').waitFor({ timeout: 65000 });
  assert.equal(await widget.getByRole('heading', { name: 'Cycles balance', exact: true }).count(), 0);
  fail = false;
  await widget.getByRole('button', { name: 'Refresh', exact: true }).click();
  await widget.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  await idle();
  assert.match(await widget.locator('#tracker-result').innerText(), /DirectCanisterStatus/);
  console.log('Source failure recovered through Refresh.');
  await page.getByRole('button', { name: 'Edit dashboard' }).click();
  await page.getByRole('button', { name: 'Save dashboard' }).click();
  await page.getByText('Dashboard saved in this browser.').waitFor();
  await page.reload();
  await list.locator(`option[value="${tracked}"]`).waitFor({ state: 'attached' });
  assert.equal(await list.inputValue(), tracked);
  await widget.getByText('Latest retained balance sample').waitFor({ timeout: 65000 });
  await idle();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('iframe[title="Jupiter Memo Tracker"]').evaluate(node => node.scrollIntoView({ block: 'start' }));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await widget.locator('html').evaluate(node => node.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: resolve(directory, 'mobile.png') });
  const fullSiteBlock = page.waitForEvent('console', { predicate: message => /frame-ancestors/.test(message.text()) });
  await page.evaluate(src => document.body.append(Object.assign(document.createElement('iframe'), { src })), jupiter + '/');
  await fullSiteBlock;
  await page.close();

  const standalone = await context.newPage();
  await standalone.goto(`${jupiter}/memo-tracker?canister=${tracked}&range=month`);
  await standalone.getByText('Latest retained balance sample').waitFor({ timeout: 65_000 });
  assert.equal(await standalone.getByLabel('Canister principal').inputValue(), tracked);
  await standalone.getByLabel('Canister principal').fill(untracked);
  await standalone.getByRole('button', { name: 'Track', exact: true }).click();
  await standalone.getByText('This canister is not tracked by Jupiter Historian. No cycle balance is available.').waitFor();
  await standalone.close();
  console.log('The standalone widget accepted a manual canister.');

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
