import assert from 'node:assert/strict';
import test from 'node:test';
import { pluginOpenerFor, pluginOpenersFor } from './plugin-file-openers.ts';

test('Office and PDF files go directly to the full document viewer on ordinary clicks', () => {
  for (const [path, server] of [['报告.DoCx', 'documents'], ['文件.PDF', 'pdf'], ['报告.PpTx', 'presentations'], ['dir.v2/表格.xlsx', 'spreadsheets']]) {
    assert.deepEqual(pluginOpenerFor(path), { server, tool: 'open_document', openByDefault: true });
  }
  assert.equal(pluginOpenerFor('project.pcraft').openByDefault, true);
  for (const path of ['notes.ipynb', 'image.png', 'readme.md']) {
    assert.ok(!pluginOpenerFor(path)?.openByDefault);
  }
  for (const path of ['xlsx', 'a.xlsx/file', 'a.xlsx.tmp', 'a.constructor']) {
    assert.equal(pluginOpenerFor(path), null);
  }
});

test('ordinary image previews offer the PhotoCraft editor as an explicit secondary action', () => {
  for (const ext of ['png', 'JPG', 'jpeg']) {
    assert.deepEqual(pluginOpenerFor(`日落.${ext}`), { server: 'photocraft', tool: 'open_editor' });
  }
});

test('every matching viewer and editor can be selected explicitly without changing defaults', () => {
  for (const [extension, servers] of Object.entries({
    docx: ['documents', 'wordcraft'], xlsx: ['spreadsheets', 'gridcraft'],
    pptx: ['presentations', 'deckcraft'], pdf: ['pdf', 'pdfcraft', 'vectorcraft'],
    dxf: ['cadcraft', 'vectorcraft'], png: ['photocraft', 'vectorcraft'],
    designcraft: ['designcraft'], mp3: ['soundcraft'], typ: ['typst'],
  })) {
    const path = `Folder.Name/报告.${extension.toUpperCase()}`;
    assert.deepEqual(pluginOpenersFor(path).map(x => x.server), servers);
    for (const server of servers) assert.equal(pluginOpenerFor(path, server).server, server);
    assert.equal(pluginOpenerFor(path).server, servers[0]);
    assert.equal(pluginOpenerFor(path, 'unrelated'), null);
  }
  assert.equal(pluginOpenerFor('a.docx', 'spreadsheets'), null);
  assert.equal(pluginOpenerFor('a.docx', 'wordcraft').tool, 'open_editor');
  assert.equal(pluginOpenerFor('a.typ').tool, 'set_main');
});
