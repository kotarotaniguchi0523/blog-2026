import type { Definition, Heading, Image, Parents, PhrasingContent, RootContent, Text } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { renderMdx } from '../content/mdx.ts';

/**
 * Converts the GitHub Markdown of an issue or a comment to MDX.
 *
 * Approved text can be edited later without a new approval, also by its author, so
 * raw text must never become MDX syntax. `renderMdx` escapes it; this module first
 * replaces what only works on GitHub: HTML, relative links, and names that are
 * unique in one body but not on a page with several.
 *
 * This module is pure: no I/O, no clock, no environment reads.
 */

/** Longer text can take the parser minutes; GitHub allows 65,536 characters. */
const MAX_MARKDOWN_LENGTH = 20_000;

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const IMAGE_PROTOCOLS = new Set(['http:', 'https:']);

// Like GitHub, an unclosed comment hides everything after it.
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
// The only tags with a Markdown equivalent: GitHub inserts <img> for pasted images.
const CONVERTIBLE_TAG = /(<br\s*\/?>|<img\s(?:"[^"]*"|'[^']*'|[^>"'])*>)/i;

/** HTML directly inside these is a block, so its inline replacement needs a paragraph. */
const BLOCK_PARENTS: ReadonlySet<Parents['type']> = new Set([
  'root',
  'blockquote',
  'listItem',
  'footnoteDefinition',
]);

const githubMarkdownParser = unified().use(remarkParse).use(remarkGfm);

export interface MarkdownSource {
  /** Relative links resolve against the issue, as they do on GitHub. */
  issueUrl: string;
  /** Moves headings below those of the page, so that none can pass for a comment header. */
  headingOffset: number;
  /** Unique on the generated page, so that footnotes of two bodies stay apart. */
  footnotePrefix: string;
}

interface ConversionContext extends MarkdownSource {
  definitions: ReadonlyMap<string, Definition>;
}

export function githubMarkdownToMdx(markdown: string, source: MarkdownSource): string {
  if (markdown.length > MAX_MARKDOWN_LENGTH) {
    throw new RangeError(`Markdown is longer than ${MAX_MARKDOWN_LENGTH} characters.`);
  }
  const tree = githubMarkdownParser.parse(markdown.replaceAll('\r\n', '\n'));
  // The first definition of a name wins, so later ones must not overwrite it.
  const definitions = new Map(
    collectDefinitions(tree).reverse().map((definition) => [definition.identifier, definition]),
  );
  return renderMdx(convertChildren(tree, { ...source, definitions }));
}

function collectDefinitions(parent: Parents): Definition[] {
  return parent.children.flatMap((child) => {
    if (child.type === 'definition') return [child];
    return 'children' in child ? collectDefinitions(child) : [];
  });
}

function convertChildren<T extends Parents>(parent: T, context: ConversionContext): T {
  const children = (parent.children as RootContent[])
    .flatMap((child) => convertNode(child, parent, context));
  return { ...parent, children: trimBlankEdges(children) };
}

/** A break at the edge of a block shows nothing on GitHub but a backslash in Markdown. */
function trimBlankEdges<T extends RootContent>(nodes: T[]): T[] {
  const isContent = (node: T) =>
    node.type !== 'break' && !(node.type === 'text' && node.value.trim() === '');
  const end = nodes.findLastIndex(isContent) + 1;
  return end === 0 ? [] : nodes.slice(nodes.findIndex(isContent), end);
}

function convertNode(node: RootContent, parent: Parents, context: ConversionContext): RootContent[] {
  switch (node.type) {
    case 'html': {
      const phrasing = htmlToPhrasing(node.value.trim(), context.issueUrl);
      if (!BLOCK_PARENTS.has(parent.type)) return phrasing;
      const children = trimBlankEdges(phrasing);
      return children.length > 0 ? [{ type: 'paragraph', children }] : [];
    }
    case 'text':
      return textToPhrasing(node.value);
    case 'code':
      // GitHub ignores the text after the language; the site would read it as options.
      return [{ ...node, meta: null }];
    case 'heading': {
      const depth = Math.min(node.depth + context.headingOffset, 6) as Heading['depth'];
      return [convertChildren({ ...node, depth }, context)];
    }
    case 'link': {
      // A link that could run code leads to the GitHub page instead.
      const url = resolveUrl(node.url, context.issueUrl, LINK_PROTOCOLS) ?? context.issueUrl;
      return [convertChildren({ ...node, url }, context)];
    }
    case 'image':
      return [resolveImage(node, context.issueUrl)];
    case 'linkReference': {
      const { url, title } = findDefinition(node.identifier, context);
      return convertNode({ type: 'link', url, title, children: node.children }, parent, context);
    }
    case 'imageReference': {
      const { url, title } = findDefinition(node.identifier, context);
      return convertNode({ type: 'image', url, title, alt: node.alt }, parent, context);
    }
    case 'definition':
      return [];
    case 'footnoteReference':
      return [prefixFootnote(node, context)];
    case 'footnoteDefinition':
      return [convertChildren(prefixFootnote(node, context), context)];
    default:
      return ['children' in node ? convertChildren(node, context) : node];
  }
}

function findDefinition(identifier: string, { definitions }: ConversionContext): Definition {
  const definition = definitions.get(identifier);
  // The parser only creates a reference when its definition exists.
  if (definition === undefined) throw new TypeError(`Missing link definition: ${identifier}`);
  return definition;
}

function prefixFootnote<T extends { identifier: string }>(
  footnote: T,
  { footnotePrefix }: ConversionContext,
): T {
  const name = `${footnotePrefix}-${footnote.identifier}`;
  return { ...footnote, identifier: name, label: name };
}

/** GitHub shows every newline in an issue or a comment as a line break. */
function textToPhrasing(text: string): PhrasingContent[] {
  return text
    .split(/(\n)/)
    .filter((part) => part !== '')
    .map((part) => part === '\n' ? { type: 'break' } : { type: 'text', value: part });
}

function htmlToPhrasing(html: string, issueUrl: string): PhrasingContent[] {
  return html
    .replaceAll(HTML_COMMENT, '')
    .split(CONVERTIBLE_TAG)
    .filter((part) => part !== '')
    .flatMap((part): PhrasingContent[] => {
      if (/^<br/i.test(part)) return [{ type: 'break' }];
      const url = /^<img\s/i.test(part) ? readHtmlAttribute(part, 'src') : undefined;
      if (url === undefined) return textToPhrasing(part);
      return [resolveImage({ type: 'image', url, alt: readHtmlAttribute(part, 'alt') }, issueUrl)];
    });
}

function readHtmlAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return (match?.[1] ?? match?.[2])?.replaceAll('&amp;', '&');
}

/** An image that cannot be shown leaves its alternative text. */
function resolveImage(image: Image, issueUrl: string): Image | Text {
  const url = resolveUrl(image.url, issueUrl, IMAGE_PROTOCOLS);
  return url === null || !isDecodable(url)
    ? { type: 'text', value: image.alt ?? '' }
    : { ...image, url };
}

/** Astro decodes image URLs, so a stray `%` would fail the whole build. */
function isDecodable(url: string): boolean {
  try {
    decodeURI(url);
    return true;
  } catch {
    return false;
  }
}

/** Returns an absolute URL, or null when it is invalid or its protocol is not allowed. */
function resolveUrl(url: string, issueUrl: string, protocols: ReadonlySet<string>): string | null {
  const resolved = URL.parse(url, issueUrl);
  return resolved !== null && protocols.has(resolved.protocol) ? resolved.href : null;
}
