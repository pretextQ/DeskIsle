import { isMap, isNode, isScalar, isSeq, parseDocument } from 'yaml';

export interface ParsedMarkdownFile {
  frontmatter: Record<string, unknown>;
  body: string;
  title: string;
  tags: string[];
  pinned: boolean;
  createdAt?: string;
  updatedAt?: string;
  links: string[];
  excerpt: string;
  wordCount: number;
}

function escapeYamlString(val: string): string {
  return JSON.stringify(String(val)).slice(1, -1);
}

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

// 标签是标识符。YAML 数字转为 JS number 后会丢失前导零和长数字的精度。
function readTag(node: unknown, value: unknown): unknown {
  return isScalar(node) && typeof node.value === 'number' ? node.source ?? value : value;
}

function readTags(node: unknown, value: unknown): unknown {
  if (isSeq(node) && Array.isArray(value)) {
    return value.map((tag, i) => readTag(node.items[i], tag));
  }
  return readTag(node, value);
}

function parseFrontmatter(source: string): Record<string, unknown> {
  try {
    const doc = parseDocument(source);
    if (!doc.errors.length && isMap(doc.contents)) {
      const data = doc.toJS({ maxAliasCount: 50 });
      if ('tags' in data) data.tags = readTags(doc.get('tags', true), data.tags);
      return data;
    }
  } catch {
    // 无法解析时仍可阅读正文，写回前会再次检查原文。
  }
  return {};
}

// 仅替换托管字段的值，避免重新序列化用户的注释、嵌套字段和多行字符串。
function patchFrontmatter(original: string, fields: string[]): string {
  const doc = parseDocument(original);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) {
    throw new Error('笔记头部 YAML 格式无效，请修正后再保存，原文件已保留');
  }
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const additions: string[] = [];
  for (const field of fields) {
    const split = field.indexOf(':');
    const key = field.slice(0, split);
    const value = field.slice(split + 2);
    if (isMap(doc.contents) && doc.contents.flow) {
      doc.set(key, JSON.parse(value));
      continue;
    }
    const node = doc.get(key, true);
    if (!isNode(node) || !node.range) {
      additions.push(field);
      continue;
    }
    if (key === 'tags') {
      const tags = readTags(node, node.toJSON());
      const items = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
      if (JSON.stringify(items.map(t => String(t).trim()).filter(Boolean)) === JSON.stringify(JSON.parse(value))) continue;
    }
    const [start, end] = node.range;
    const current = original.slice(start, end);
    if (current === value || JSON.stringify(node.toJSON()) === JSON.stringify(JSON.parse(value))) continue;
    const prefix = original[start - 1] === ':' ? ' ' : '';
    edits.push({ start, end, text: prefix + value + (current.match(/\r?\n$/)?.[0] ?? '') });
  }
  if (isMap(doc.contents) && doc.contents.flow) return doc.toString({ lineWidth: 0 }).trimEnd();
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    original = original.slice(0, start) + text + original.slice(end);
  }
  const result = [original, ...additions].join(original.includes('\r\n') ? '\r\n' : '\n');
  if (parseDocument(result).errors.length) throw new Error('无法安全更新 YAML，原文件已保留');
  return result;
}

const MANAGED_FRONTMATTER_KEYS = new Set([
  'title',
  'tags',
  'pinned',
  'created_at',
  'updated_at',
]);

function serializeYamlScalar(val: unknown): string {
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (val === null || val === undefined) return '""';
  return `"${escapeYamlString(String(val))}"`;
}

export function serializeFrontmatter(meta: {
  title: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  original?: string;
  extra?: Record<string, unknown>;
}): string {
  const escapedTitle = escapeYamlString(meta.title);
  const tagsYaml =
    meta.tags.length > 0
      ? `[${meta.tags.map((t) => `"${escapeYamlString(t)}"`).join(', ')}]`
      : '[]';
  const lines = [
    '---',
    `title: "${escapedTitle}"`,
    `tags: ${tagsYaml}`,
    `pinned: ${meta.pinned ? 'true' : 'false'}`,
    `created_at: "${escapeYamlString(meta.createdAt)}"`,
    `updated_at: "${escapeYamlString(meta.updatedAt)}"`,
  ];

  const existing = meta.original?.match(FRONTMATTER);
  if (existing) {
    const eol = existing[0].includes('\r\n') ? '\r\n' : '\n';
    return (existing[0].startsWith('\uFEFF') ? '\uFEFF' : '') +
      ['---', patchFrontmatter(existing[1], lines.slice(1)), '---', ''].join(eol);
  }

  if (meta.extra && typeof meta.extra === 'object') {
    for (const [key, value] of Object.entries(meta.extra)) {
      if (MANAGED_FRONTMATTER_KEYS.has(key) || value === undefined) continue;
      if (!/^[A-Za-z0-9_\-\u4e00-\u9fff]+$/.test(key)) continue;
      if (Array.isArray(value)) {
        const arrYaml =
          value.length > 0
            ? `[${value.map((item) => serializeYamlScalar(item)).join(', ')}]`
            : '[]';
        lines.push(`${key}: ${arrYaml}`);
      } else if (typeof value === 'object' && value !== null) {
        lines.push(`${key}: "${escapeYamlString(JSON.stringify(value))}"`);
      } else {
        lines.push(`${key}: ${serializeYamlScalar(value)}`);
      }
    }
  }

  lines.push('---', '');
  return lines.join('\n');
}

export function extractWikiLinks(content: string): string[] {
  const links = new Set<string>();
  const re = /\[\[([^\[\]]+?)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    const target = raw.split('|')[0].trim();
    if (target) links.add(target);
  }
  return Array.from(links);
}

export function extractExcerpt(content: string, maxLen = 140): string {
  const plain = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, label) => label || t)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~`>-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

export function countWords(content: string): number {
  const cjk = (content.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (content.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  return cjk + latin;
}

export function parseMarkdownFile(raw: string, fallbackTitle: string): ParsedMarkdownFile {
  let frontmatter: Record<string, unknown> = {};
  let body = raw;

  const fmMatch = raw.match(FRONTMATTER);
  if (fmMatch) {
    frontmatter = parseFrontmatter(fmMatch[1]);
    body = raw.slice(fmMatch[0].length);
  }

  let title = typeof frontmatter.title === 'string' && frontmatter.title.trim()
    ? frontmatter.title.trim()
    : '';
  if (!title) {
    const h1 = body.match(/^#\s+(.+)$/m);
    title = h1 ? h1[1].trim() : fallbackTitle;
  }

  const tags = Array.isArray(frontmatter.tags)
    ? frontmatter.tags.map((t) => String(t).trim()).filter(Boolean)
    : typeof frontmatter.tags === 'string' && frontmatter.tags.trim()
      ? frontmatter.tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];

  const pinned = Boolean(frontmatter.pinned);
  const createdAt = typeof frontmatter.created_at === 'string' ? frontmatter.created_at : undefined;
  const updatedAt = typeof frontmatter.updated_at === 'string' ? frontmatter.updated_at : undefined;

  return {
    frontmatter,
    body,
    title,
    tags,
    pinned,
    createdAt,
    updatedAt,
    links: extractWikiLinks(body),
    excerpt: extractExcerpt(body),
    wordCount: countWords(body),
  };
}
