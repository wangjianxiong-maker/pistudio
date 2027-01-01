import { getFileExt, isAudioPath, isImagePath, VIDEO_FILE_EXTENSIONS } from "./file-types";

export interface Material {
  id: string;
  name: string;
  path: string;
  cwd: string;
  size: number;
  modified: number;
  uploaded: boolean;
  favorite: boolean;
  hidden: boolean;
  sources: { id: string; title: string }[];
}

export const materialTypes = ["文档", "表格", "演示文稿", "图片", "音视频", "网页", "设计与 3D", "其他"];
export function materialType(name: string) {
  const ext = getFileExt(name);
  if (isImagePath(name) || /^(tiff?|heic|exr)$/.test(ext)) return "图片";
  if (isAudioPath(name) || VIDEO_FILE_EXTENSIONS.has(ext)) return "音视频";
  if (/^(pdf|docx?|mdx?|markdown|txt|odt|rtf|tex|typ|epub|pages)$/.test(ext)) return "文档";
  if (/^(xlsx?|xlsm|xlsb|csv|tsv|ods|numbers|parquet)$/.test(ext)) return "表格";
  if (/^(pptx?|odp|key|deckcraft)$/.test(ext)) return "演示文稿";
  if (/^html?$/.test(ext)) return "网页";
  if (/^(blend|glb|gltf|obj|fbx|stl|3mf|step|stp|dwg|dxf|psd|fig|sketch|ai|excalidraw|\w*craft)$/.test(ext))
    return "设计与 3D";
  return "其他";
}

export function filterMaterials(files: Material[], query: string, tab: string, kind: string, sort: string) {
  const term = query.trim().toLowerCase();
  return files
    .filter(
      (f) =>
        f.hidden === (tab === "已隐藏") &&
        (tab !== "收藏" || f.favorite) &&
        (tab !== "我上传的" || f.uploaded) &&
        (tab !== "对话生成" || f.sources.length > 0) &&
        (!kind || materialType(f.name) === kind) &&
        (!term || [f.name, ...f.sources.map((s) => s.title)].some((s) => s.toLowerCase().includes(term))),
    )
    .sort((a, b) =>
      sort === "名称"
        ? a.name.localeCompare(b.name, "zh-CN", { numeric: true })
        : sort === "大小"
          ? b.size - a.size
          : b.modified - a.modified,
    );
}

export function groupMaterials(filtered: Material[], tasks: boolean) {
  const groups = new Map<string, { title: string; files: Material[] }>();
  for (const file of filtered) {
    const sources = tasks ? file.sources : [{ id: "all", title: "" }];
    for (const source of sources) {
      const group = groups.get(source.id) ?? { title: source.title, files: [] };
      group.files.push(file);
      groups.set(source.id, group);
    }
  }
  return groups;
}

export function mergeMaterial(items: Map<string, Material>, item: Material) {
  const previous = items.get(item.id);
  if (!previous) {
    items.set(item.id, item);
    return;
  }
  const sources = new Map([...previous.sources, ...item.sources].map((source) => [source.id, source]));
  items.set(item.id, {
    ...previous,
    uploaded: previous.uploaded || item.uploaded,
    sources: [...sources.values()],
  });
}
