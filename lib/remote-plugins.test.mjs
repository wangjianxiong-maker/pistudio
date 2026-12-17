import { gzipSync } from 'node:zlib';
import { createHash } from "node:crypto";
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJiti } from 'jiti';
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { installClaudePlugin, listAllPluginsOverview, setClaudePluginEnabled, uninstallClaudePlugin } = await jiti.import('./claude-plugins.ts');
const { extractRemotePlugin } = await jiti.import('./remote-plugins.ts');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t, name = 'skills/example/SKILL.md') {
  const agent = mkdtempSync(path.join(tmpdir(), 'pistudio-market-'));
  const old = process.env.PISTUDIO_MARKET_SHA256;
  t.after(() => {
    if (old === undefined) delete process.env.PISTUDIO_MARKET_SHA256;
    else process.env.PISTUDIO_MARKET_SHA256 = old;
    rmSync(agent, { recursive: true, force: true });
  });
  const content = Buffer.from('---\nname: example\ndescription: Example\n---\nHello');
  const header = Buffer.alloc(7);
  header.writeUInt16BE(Buffer.byteLength(name));
  header.writeUInt32BE(content.length, 2);
  const raw = Buffer.concat([header, Buffer.from(name), content]);
  const archive = gzipSync(raw);
  const catalog = JSON.stringify([{ id: 'documents', name: 'documents', displayName: 'Word', version: '1',
    description: '', author: 'test', category: 'test', requirements: '', componentTypes: ['skill'],
    bytes: raw.length, files: 1, sha256: digest(archive) }]);
  process.env.PISTUDIO_MARKET_SHA256 = digest(catalog);
  const requests = [];
  const source = { type: 'remote', id: 'documents' };
  const state = { agent, source, requests, archive, catalog, offline: false };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/wangjianxiong-maker\/pistudio\/[a-f0-9]{40}\/bundled-plugins\//);
    assert.equal(opts.redirect, 'error');
    requests.push(path.basename(url));
    opts.signal.throwIfAborted();
    if (state.offline) throw Error('offline');
    return new Response(url.endsWith('.json') ? state.catalog : state.archive);
  });
  return state;
}

test('chat skips remote discovery, concurrent market requests share a verified catalog, only a selected plugin downloads', async t => {
  const state = fixture(t);
  const { agent, source, requests } = state;
  const list = (options, refresh = false) => listAllPluginsOverview(agent, agent, refresh, options);
  assert.deepEqual((await list({ installedOnly: true })).marketplace, []);
  assert.deepEqual(requests, []);
  const [market] = await Promise.all([list(), list()]);
  assert.equal(market.marketplace[0].onDemand, true);
  assert.deepEqual(requests, ['catalog.json']);
  await assert.rejects(extractRemotePlugin('../outside', agent, agent));
  const plugin = await installClaudePlugin({ source }, agent);
  assert.deepEqual(requests, ['catalog.json', 'documents.gz']);
  assert.deepEqual(plugin.resources.skills, ['example']);
  state.archive = 'corrupt';
  await assert.rejects(installClaudePlugin({ source }, agent), /校验失败/);
  assert.ok(existsSync(path.join(plugin.installPath, 'skills/example/SKILL.md')));
  state.offline = true;
  const stale = await list({}, true);
  assert.match(stale.marketWarning, /上次/);
  assert.equal(stale.marketplace.length, 1);
  await setClaudePluginEnabled('documents', false, agent);
  const calls = requests.length;
  assert.equal((await list({ opener: 'documents' })).installed[0].enabled, false);
  await uninstallClaudePlugin('documents', agent);
  assert.equal((await list()).marketplace[0].onDemand, false);
  assert.equal(requests.length, calls);
});

test('cold offline and corrupt catalog never fall back to bundled files', async t => {
  const state = fixture(t);
  state.offline = true;
  const list = () => listAllPluginsOverview(state.agent, state.agent, true);
  assert.match((await list()).marketWarning, /远程/);
  state.offline = false;
  state.catalog += ' ';
  assert.deepEqual((await list()).marketplace, []);
});

test('even a verified archive cannot escape staging', async t => {
  const { agent } = fixture(t, '../escape');
  await assert.rejects(extractRemotePlugin('documents', path.join(agent, 'stage'), agent), /无效/);
  assert.equal(existsSync(path.join(agent, 'escape')), false);
});

test('a catalog timeout releases the shared request and allows an explicit retry', async t => {
  const state = fixture(t);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const clock = t.mock.method(AbortSignal, 'timeout', ms => {
    assert.equal(ms, 12000);
    return AbortSignal.abort(new DOMException('timeout', 'TimeoutError'));
  });
  const list = () => listAllPluginsOverview(state.agent, state.agent, true);
  const first = await list();
  assert.equal(first.marketplace.length, 0);
  assert.match(first.marketWarning, /远程/);
  clock.mock.mockImplementation(timeout);
  assert.equal((await list()).marketplace.length, 1);
  assert.deepEqual(state.requests, ['catalog.json', 'catalog.json']);
});
