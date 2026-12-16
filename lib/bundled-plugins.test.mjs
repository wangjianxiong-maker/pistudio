import { createHash } from "node:crypto";
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJiti } from 'jiti';
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { installClaudePlugin, listAllPluginsOverview, setClaudePluginEnabled, uninstallClaudePlugin } = await jiti.import('./claude-plugins.ts');
const { bundledPlugins, extractBundledPlugin } = await jiti.import('./bundled-plugins.ts');

test('offline catalog, registration and removal in a clean profile', async t => {
  const home = mkdtempSync(path.join(tmpdir(), 'pistudio-offline-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const agent = path.join(home, 'agent');
  t.mock.method(globalThis, 'fetch', () => { throw Error('offline'); });
  const overview = await listAllPluginsOverview(agent, home);
  assert.equal(overview.marketplace.length, 72);
  assert.equal(bundledPlugins.size, 72);
  assert.deepEqual(overview.marketplace.filter(x => x.onDemand).map(x => x.id).sort(),
    ['documents', 'pdf', 'presentations', 'spreadsheets']);
  const pdf = bundledPlugins.get('pdf');
  bundledPlugins.set('pdf', { ...pdf, sha256: '0'.repeat(64) });
  try {
    await assert.rejects(extractBundledPlugin('pdf', path.join(home, 'broken')), /校验失败/);
    assert.equal(existsSync(path.join(home, 'broken')), false);
  } finally {
    bundledPlugins.set('pdf', pdf);
  }
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  await assert.rejects(extractBundledPlugin('../outside', home));
  process.env.PISTUDIO_MCP_ORIGIN = 'https://example.invalid';
  process.env.PISTUDIO_MCP_AUTHORIZATION = 'test-placeholder';
  for (const { id, source, icon } of overview.marketplace) {
    await t.test(id, async () => {
      assert.equal(source.type, 'bundled');
      if (['design', 'ruic-card', 'jev-decisions'].includes(id)) {
        assert.equal(icon, undefined);
      } else {
        assert.equal(icon, `/plugin-icons/${id}.png`);
        const image = readFileSync('public' + icon);
        assert.equal(createHash('sha256').update(image).digest('hex'), bundledPlugins.get(id).iconSha256);
      }
      if ((id === 'ios-simulator' && process.platform !== 'darwin') ||
          (id === 'computer-use' && (process.platform !== 'darwin' || process.arch !== 'arm64'))) {
        await extractBundledPlugin(id, path.join(home, id));
        return;
      }
      const install = () => installClaudePlugin({ source }, agent);
      const item = await install();
      assert.equal(item.id, id);
      assert.ok(Object.values(item.resources).flat().length, 'no registered resources');
      if (id === 'pdf') {
        const copies = await Promise.all([install(), install()]);
        assert.ok(copies.every(x => x.installedAt === item.installedAt));
        await setClaudePluginEnabled(id, false, agent);
        assert.equal((await install()).enabled, false);
      }
      if (existsSync(path.join(agent, 'mcp.json'))) assert.ok(!readFileSync(path.join(agent, 'mcp.json'), 'utf8').includes('test-placeholder'));
      await uninstallClaudePlugin(id, agent);
      if (id === 'pdf') {
        const next = await listAllPluginsOverview(agent, home);
        assert.equal(next.marketplace.find(entry => entry.id === id).onDemand, false);
      }
    });
  }
});
