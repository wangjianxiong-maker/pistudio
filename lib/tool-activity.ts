const operations = new Map(Object.entries({
  create_diagram: '创建画板', open_diagram: '打开画板', read_scene: '读取画板内容',
  apply_operations: '修改画板元素', commit_scene: '保存画板', export_diagram: '导出可编辑图形',
  save_image: '导出图片', list_diagrams: '查找画板', open_editor: '打开编辑器',
  open_document: '打开文档', show_in_viewer: '定位文档内容', read_document: '读取文档',
  get_selection: '读取选区', get_view: '查看当前页面', search_document: '搜索文档',
  new_document: '新建文档', save_document: '保存文档', doc_new: '新建文档', doc_export: '导出文件',
  doc_save: '保存文档', doc_open: '打开文档', render_pages: '渲染页面', set_main: '设置主文档',
  export_pdf: '导出 PDF', open_notebook: '打开笔记本', read_notebook: '读取笔记本',
  start_server: '启动笔记本服务', execute_cells: '运行单元格', edit_notebook: '编辑笔记本',
  save_notebook: '保存笔记本', list_servers: '检查笔记本服务', search_library: '检索文献',
  read: '读取文件', write: '写入文件', edit: '修改文件', grep: '搜索内容', find: '查找文件',
  ls: '查看目录', bash: '运行命令', powershell: '运行命令', apply_patch: '应用文件修改',
}));
const apps = new Map(Object.entries({ documents: 'Word', spreadsheets: 'Excel', presentations: 'PowerPoint',
  pdf: 'PDF', excalidraw: 'Excalidraw', 'jupyter-notebook': 'Jupyter', typst: 'Typst',
  ...Object.fromEntries(['Word','Grid','Deck','Pdf','Photo','Design','Vector','CAD','Sound'].map(n => [`${n.toLowerCase()}craft`, `${n}Craft`])),
}));
function activity(name: string, args?: string) {
  const [, server, tool] = /^(?:tools\.)?mcp__(.+?)__(.+)$/.exec(name) ?? [];
  const op = tool || name.replace(/^tools\./, '');
  let input;
  try { input = args && JSON.parse(args); } catch { /* pi can truncate nested arguments */ }
  if (op === 'bash' && typeof input?.displaySummary === 'string') return input.displaySummary.trim().slice(0, 90);
  const file = typeof input?.path === 'string' ? input.path.split(/[\\/]/).pop() : '';
  if (op === 'read' && file === 'SKILL.md') return '读取操作指南';
  if (op === 'create_diagram' && typeof input?.title === 'string') return `创建${input.title.slice(0, 42)}`;
  const action = operations.get(op);
  const app = apps.get(server) ?? server;
  if (action) return `${action}${file ? ` ${file}` : app && op === 'open_editor' ? ` ${app}` : ''}`;
  return app ? `使用 ${app}` : '处理数据';
}

/** Prefer the actual nested calls. A script can contain branches that never ran. */
export function toolActivity(calls: readonly { name: string; args?: string }[], code = ''): string {
  if (!calls.length) {
    const tool = /\btools\.(mcp__[\w-]+|read|write|edit|bash|find|grep|ls)\s*\(/.exec(code)?.[1];
    return tool ? activity(tool) : '处理数据';
  }
  const labels = [...new Set(calls.map(call => activity(call.name, call.args)))];
  return labels.slice(0, 2).join('、') + (labels.length > 2 ? '等' : '');
}
