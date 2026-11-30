import { mkdir, readFile, writeFile, rm, rename, readdir } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { ICP_LEDGER_CANISTER_ID } from './src/app/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const assetsDir = path.join(repoRoot, 'canisters', 'frontend', 'public');
const outDir = path.join(assetsDir, 'generated');
const entryPoint = path.join(__dirname, 'src', 'main.js');
const widgetEntry = path.join(__dirname, 'src', 'tracker-widget.js');
const widgetSource = path.join(__dirname, 'widget');
const manifestPath = path.join(outDir, 'frontend-bundle.json');
const tempOutfile = path.join(outDir, '__app-build.js');
const chunksDir = path.join(outDir, 'chunks');

const acceptanceBuild = [process.env.JUPITER_BUILD_ENVIRONMENT, process.env.ICP_CLI_ENVIRONMENT,
  process.env.ICP_ENVIRONMENT, process.env.JUPITER_FRONTEND_NETWORK].includes('acceptance');
if (acceptanceBuild && [process.env.JUPITER_FRONTEND_NETWORK, process.env.JUPITER_BUILD_ENVIRONMENT,
  process.env.ICP_CLI_ENVIRONMENT, process.env.ICP_ENVIRONMENT].some((value) => value && value !== 'acceptance')) {
  throw new Error('acceptance frontend network configuration conflict');
}
const network = acceptanceBuild ? 'acceptance' : process.env.JUPITER_FRONTEND_NETWORK
  || process.env.JUPITER_BUILD_ENVIRONMENT || process.env.ICP_CLI_ENVIRONMENT || process.env.ICP_ENVIRONMENT || process.env.ICP_NETWORK || 'ic';
const mappingPath = path.join(
  repoRoot,
  '.icp',
  network === 'local' ? 'cache' : 'data',
  'mappings',
  `${network}.ids.json`
);
let canisterIds = {};
try {
  canisterIds = JSON.parse(await readFile(mappingPath, 'utf8'));
} catch {
  canisterIds = {};
}

const resolveCanisterId = (name) => {
  return process.env[`CANISTER_ID_${name.toUpperCase()}`] || canisterIds?.[name] || '';
};

const runtimeConfig = network === 'acceptance' ? JSON.parse(execFileSync('python3', [
  path.join(repoRoot, 'tools/acceptance/profile.py'), 'frontend',
  process.env.JUPITER_ACCEPTANCE_PROFILE || path.join(repoRoot, 'deploy/acceptance/profile.json'),
], { encoding: 'utf8' })) : {
  network,
  historianCanisterId: resolveCanisterId('jupiter_historian'),
  // Explicit trusted build configuration, never public-status/query or URL data.
  ledgerCanisterId: network === 'local' ? resolveCanisterId('mock_icrc_ledger') : ICP_LEDGER_CANISTER_ID,
  frontendCanisterId: resolveCanisterId('jupiter_faucet_frontend'),
};

await mkdir(outDir, { recursive: true });
for (const oldName of await readdir(outDir)) {
  if (/^app(?:\.[a-f0-9]{12})?\.js$/.test(oldName) || oldName === '__app-build.js' || /^(?:__tracker-build\.js|tracker\.[a-f0-9]{12}\.(?:js|css))$/.test(oldName)) {
    await rm(path.join(outDir, oldName), { force: true });
  }
}
await rm(chunksDir, { recursive: true, force: true });

await build({
  entryPoints: { '__app-build': entryPoint, '__tracker-build': widgetEntry },
  bundle: true,
  outdir: outDir,
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  splitting: true,
  sourcemap: false,
  minify: true,
  legalComments: 'none',
  define: {
    __JUPITER_FRONTEND_CONFIG__: JSON.stringify(runtimeConfig),
    global: 'globalThis',
  },
});

const bytes = await readFile(tempOutfile);
const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12);
const finalName = `app.${hash}.js`;
const finalPath = path.join(outDir, finalName);
await rename(tempOutfile, finalPath);
await writeFile(manifestPath, JSON.stringify({ bundlePath: `generated/${finalName}` }, null, 2) + '\n');

console.log(`Built frontend bundle for ${network} -> ${path.relative(repoRoot, finalPath)}`);

const assetHash = bytes => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12);
const trackerOutput = path.join(outDir, '__tracker-build.js');
const trackerName = `tracker.${assetHash(await readFile(trackerOutput))}.js`;
await rename(trackerOutput, path.join(outDir, trackerName));
const styles = await readFile(path.join(widgetSource, 'widget.css'));
const stylesName = `tracker.${assetHash(styles)}.css`;
await writeFile(path.join(outDir, stylesName), styles);
const metricsVersion = assetHash(await readFile(path.join(assetsDir, 'metrics.css')));
for (const document of ['memo-tracker', 'canister-watchlist']) {
  const source = await readFile(path.join(widgetSource, `${document}.html`), 'utf8');
  await writeFile(path.join(outDir, `${document}.html`), source
    .replaceAll('__WIDGET_BUNDLE__', `generated/${trackerName}`)
    .replaceAll('__WIDGET_STYLES__', `generated/${stylesName}`)
    .replaceAll('__METRICS_VERSION__', metricsVersion));
}
