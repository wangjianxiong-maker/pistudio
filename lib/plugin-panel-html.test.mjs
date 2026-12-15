import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { preparePluginPanelHtml } from './plugin-panel-html.ts';

function loadPanel(crypto) {
  const html = preparePluginPanelHtml('<!doctype html><head><SCRIPT type="module">globalThis.id = crypto.randomUUID()</SCRIPT></head>');
  const context = { crypto };
  for (const [, source] of html.matchAll(/<script[^>]*>(.*?)<\/script>/gis)) runInNewContext(source, context);
  return context.id;
}

test('HTTP panels get UUID v4 before plugin startup', () => {
  const crypto = { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) };
  const id = loadPanel(crypto);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(id, crypto.randomUUID());
});

test('panels keep native randomUUID when available', () => {
  const crypto = { randomUUID: () => 'native', getRandomValues: () => assert.fail() };
  assert.equal(loadPanel(crypto), 'native');
});
