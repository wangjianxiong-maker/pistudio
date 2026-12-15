/** Shared by file clicks, both toolbars and the workspace-checked open-file route. */
export interface PluginFileOpener {
  server: string;
  tool: string;
  openByDefault?: boolean;
}

const openers = new Map<string, PluginFileOpener[]>();
function register(server: string, extensions: string, tool = "open_editor", openByDefault = false) {
  for (const ext of extensions.split(" ")) {
    const existing = openers.get(ext) ?? [];
    existing.push({ server, tool, ...(openByDefault ? { openByDefault } : {}) });
    openers.set(ext, existing);
  }
}

// The first handler is the preferred panel. Plain images and text retain native previews.
register("documents", "docx", "open_document", true);
register("spreadsheets", "xlsx", "open_document", true);
register("presentations", "pptx", "open_document", true);
register("pdf", "pdf", "open_document", true);
register("excalidraw", "excalidraw", "open_diagram");
register("jupyter-notebook", "ipynb", "open_notebook");
register("typst", "typ", "set_main");
register("photocraft", "pcraft", "open_editor", true);
register("photocraft", "png jpg jpeg gif webp bmp tif tiff psd");
register("wordcraft", "docx md tex html htm txt json log ini");
register("wordcraft", "doc odt rtf", "open_editor", true);
register("gridcraft", "xlsx csv tsv txt json");
register("gridcraft", "xls xlsm xlsb ods", "open_editor", true);
register("deckcraft", "pptx");
register("deckcraft", "deckcraft", "open_editor", true);
register("pdfcraft", "pdf");
register("cadcraft", "dxf");
register("vectorcraft", "svg pdf png jpg jpeg gif webp bmp tif tiff psd dxf");
register("vectorcraft", "vectorcraft drawcraft svgz ai ait psb vctemplate emf wmf eps af afdesign afpub", "open_editor", true);
register("designcraft", "designcraft", "open_editor", true);
register("soundcraft", "wav aiff aif flac mp3 ogg oga aac m4a alac caf");
register("soundcraft", "scraft", "open_editor", true);

export function pluginOpenersFor(filePath: string): readonly PluginFileOpener[] {
  const ext = /\.([^./\\]+)$/.exec(filePath)?.[1].toLowerCase();
  return openers.get(ext ?? "") ?? [];
}

export function pluginOpenerFor(filePath: string, server?: string): PluginFileOpener | null {
  const choices = pluginOpenersFor(filePath);
  return (server === undefined ? choices[0] : choices.find(candidate => candidate.server === server)) ?? null;
}
