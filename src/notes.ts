import type { Root } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';
import { parse as parseYaml, stringify } from 'yaml';
import { nodeMetadata, nodeSchema, type ContextAnchor, type Neuron3DNode, type Vec3 } from './model.ts';

const parser = unified().use(remarkParse).use(remarkMath);
export const tidyLatex = (latex: string) => latex.trim().replace(/\s+/g, ' ');

function hash(input: string) {
  let value = 2166136261;
  for (let i = 0; i < input.length; i++) value = Math.imul(value ^ input.charCodeAt(i), 16777619);
  return (value >>> 0).toString(36);
}

type FormulaBlock = { value: string; section: string; context: string; anchor?: ContextAnchor };

function formulaBlocks(markdown: string) {
  const tree: Root = parser.parse(markdown);
  const blocks: FormulaBlock[] = [];
  const headings: string[] = [];
  let section = '', context = '';
  visit(tree, node => {
    if (node.type === 'math') blocks.push({ value: node.value, section, context });
    if (node.type !== 'heading' && node.type !== 'paragraph') return;
    const text = markdown.slice(node.position?.start.offset, node.position?.end.offset).trim();
    if (node.type === 'heading') {
      headings.length = node.depth - 1;
      headings.push(text);
      section = headings.join('\n');
      context = section;
    } else context = `${section}\0${text}`;
  });
  return blocks;
}

function byFormula<T>(items: T[], source: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = tidyLatex(source(item));
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return groups;
}

function uniquePositions(blocks: FormulaBlock[], field: 'section' | 'context') {
  const positions = new Map<string, number>();
  blocks.forEach((block, i) => positions.set(block[field], positions.has(block[field]) ? -1 : i));
  return positions;
}

function matchRepeatedFormula(before: FormulaBlock[], after: FormulaBlock[], known: ContextAnchor[], ambiguous?: (id: string) => void) {
  const remaining = new Set(known);
  // Match unique contexts before handing out IDs in document order, so an insertion cannot claim a later match.
  for (const field of ['section', 'context'] as const) {
    const next = uniquePositions(after, field);
    for (const [text, i] of uniquePositions(before, field)) {
      const j = next.get(text);
      if (i < 0 || j === undefined || j < 0 || after[j].anchor || !remaining.has(known[i])) continue;
      after[j].anchor = known[i];
      remaining.delete(known[i]);
    }
  }
  const rest = remaining.values();
  for (const block of after) {
    if (block.anchor) continue;
    const match = rest.next();
    if (match.done) break;
    block.anchor = match.value;
    ambiguous?.(match.value.id);
  }
}

export function withMarkdown(node: Neuron3DNode, markdown: string, ambiguous?: (id: string) => void): Neuron3DNode {
  const blocks = formulaBlocks(markdown);
  const groups = byFormula(blocks, block => block.value);
  const known = byFormula(node.anchors.filter(anchor => anchor.type === 'formula' && anchor.latexSource),
    anchor => anchor.latexSource!);
  let previous: Map<string, FormulaBlock[]> | undefined;
  for (const [key, current] of groups) {
    const existing = known.get(key);
    if (!existing) continue;
    if (node.markdownContent !== undefined && node.markdownContent !== markdown && (existing.length > 1 || current.length > 1)) {
      previous ??= byFormula(formulaBlocks(node.markdownContent), block => block.value);
      const before = previous.get(key) ?? [];
      if (before.length !== current.length || before.some((block, i) => block.context !== current[i].context)) {
        matchRepeatedFormula(before, current, existing, ambiguous);
        continue;
      }
    }
    current.forEach((block, i) => { block.anchor = existing[i]; });
  }
  const anchors = node.anchors.filter((anchor) => anchor.type !== 'formula');
  const ids = new Set(node.anchors.map((anchor) => anchor.id));
  for (const { value, anchor } of blocks) {
    if (anchor) {
      anchors.push({ ...anchor, latexSource: value });
      continue;
    }
    const stem = `${node.id.slice(0, 100)}__anchor_${hash(tidyLatex(value))}`;
    let id = stem;
    for (let n = 2; ids.has(id); n++) id = `${stem}_${n}`;
    ids.add(id);
    anchors.push({ id, type: 'formula', latexSource: value });
  }
  return nodeSchema.parse({ ...node, markdownContent: markdown, anchors });
}

export function serializeNote({ markdownContent, pdfId: _localOnly, ...metadata }: Neuron3DNode) {
  return `---\n${stringify(metadata)}---\n${markdownContent ?? ''}`;
}

export function parseNote(raw: string, defaults?: { title: string; position: Vec3 }) {
  const input = raw.replace(/^\uFEFF/, '');
  const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(input);
  let fields: unknown = {};
  if (frontmatter?.index === 0) {
    fields = parseYaml(frontmatter[1], { maxAliasCount: 0, uniqueKeys: true }) ?? {};
  } else if (!defaults || /^---[ \t]*\r?\n/.test(input)) {
    throw new Error('未找到完整的 YAML frontmatter。');
  }
  const body = frontmatter?.index === 0 ? input.slice(frontmatter[0].length) : input;
  const base = defaults ? {
    id: crypto.randomUUID(), type: 'paper', title: defaults.title, shortName: defaults.title.slice(0, 45),
    family: 'general', position: defaults.position, velocity: [0, 0, 0], radius: 0.9, anchors: [],
  } : {};
  const metadata = nodeMetadata.parse({ ...base, ...nodeMetadata.omit({ pdfId: true }).partial().parse(fields) });
  return withMarkdown(metadata, body);
}
