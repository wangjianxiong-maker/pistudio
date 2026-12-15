import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagramPanelAction } from './diagram-panel.ts';

test('a diagram export retry only opens the panel once', () => {
  const calls = ['create_diagram', 'export_diagram', 'read_scene', 'export_diagram'];
  assert.deepEqual(calls.map(diagramPanelAction), ['open', 'ignore', 'ignore', 'ignore']);
});

test('only explicit opens and creations bring the diagram to the foreground', () => {
  assert.equal(diagramPanelAction('open_diagram'), 'open');
  assert.equal(diagramPanelAction('apply_operations'), 'update');
  for (const tool of ['commit_scene', 'save_image', 'list_diagrams', 'save_copy']) {
    assert.equal(diagramPanelAction(tool), 'ignore');
  }
});
