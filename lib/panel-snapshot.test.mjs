import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePanel, encodePanel, trackViewer } from './panel-snapshot.ts';
import { toolActivity } from './tool-activity.ts';
import { panelAction } from './diagram-panel.ts';

test('reload preserves file position, layout and app identity without serializing a document or editor lease', () => {
  const untrack = trackViewer('/a.md', { displayMode:'preview', scrollTop:375, scrollLeft:0 });
  const raw = encodePanel({ tabs:[{id:'file:/a.md',label:'a.md',filePath:'/a.md'}],
    apps:[{sessionId:'other',title:'Word',server:'documents',resourceUri:'ui://documents/panel.html',filePath:'/work/a.docx',toolResult:'secret',toolInput:'token'}],
    active:'file:/a.md',leftWidth:320,rightWidth:590,sidebar:false,open:true });
  untrack();
  assert.doesNotMatch(raw,/secret|token|other/);
  const panel = decodePanel(raw,'here','/work');
  assert.equal(panel.tabs[0].viewerState.scrollTop,375);
  assert.equal(panel.apps[0].sessionId,'here');
  assert.equal(panel.apps[0].restore,true);
  assert.equal(panel.leftWidth,320);
  assert.equal(panel.sidebar,false);
  assert.equal(decodePanel('{','here','/work'),null);
});

test('reads and saves never open editors, actual script calls take priority over code', () => {
  for (const [server,tool] of [['wordcraft','save_document'],['documents','get_selection'],['pdf','search_document'],['spreadsheets','read_sheet']]) assert.equal(panelAction(server,tool),'ignore');
  assert.equal(panelAction('documents','open_document'),'open');
  assert.equal(toolActivity([{name:'mcp__excalidraw__read_scene'}], 'tools.write({})'),'读取画板内容');
  assert.equal(toolActivity([{name:'bash',args:JSON.stringify({displaySummary:'检查文档结构'})}]),'检查文档结构');
});

test('plan detail restores independently of a source editor at the same path', () => {
  const filePath = '/work/plan.md';
  const active = `plan-detail:${filePath}`;
  const releasePlan = trackViewer(active, { displayMode: 'preview', scrollTop: 147, scrollLeft: 0 });
  const releaseFile = trackViewer(filePath, { displayMode: 'source', scrollTop: 35, scrollLeft: 0 });
  const raw = encodePanel({ active, apps: [], tabs: [
    { id: active, label: '计划', filePath }, { id: `file:${filePath}`, label: 'plan.md', filePath },
  ] });
  releasePlan(); releaseFile();
  const restored = decodePanel(raw, 'here', '/work');
  assert.equal(restored.active, active);
  assert.deepEqual(restored.tabs.map(t => t.viewerState.scrollTop), [147, 35]);
});

test('restores an active browser tab only for the session that owns it', () => {
  const browser = decodePanel(JSON.stringify({ active: 'browser:here', apps: [], tabs: [] }), 'here', '/work');
  assert.equal(browser.active, 'browser:here');
  const other = decodePanel(JSON.stringify({ active: 'browser:other', apps: [], tabs: [] }), 'here', '/work');
  assert.equal(other.active, null);
});
