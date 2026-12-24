import type { Code, Image, Nodes, Paragraph, PhrasingContent, Root, RootContent, Text } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { bundledLanguages } from 'shiki/langs';
import { unified } from 'unified';

/**
 * Turns GitHub Markdown from an issue or a comment into inert MDX.
 *
 * The generated pages are MDX, where `{...}` and `import` / `export` run at build
 * time and `<br>` or `<!-- -->` is a syntax error. Approved text can be edited later
 * without a new approval, also by its author, so it must never reach the page as MDX
 * syntax: braces, tags, and ESM lines are escaped and shown as written.
 *
 * This module is pure: no I/O, no clock, no environment reads.
 */

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const IMAGE_PROTOCOLS = new Set(['http:', 'https:']);

const HTML_COMMENT = /<!--[\s\S]*?-->/g;
// The only tags with a Markdown equivalent: GitHub inserts <img> for pasted images.
const CONVERTIBLE_TAG = /(<br\s*\/?>|<img\s[^>]*>)/i;

const parser = unified().use(remarkParse).use(remarkGfm);

const serializer = unified()
  .use(remarkGfm)
  .use(remarkMdx)
  .use(remarkStringify, {
    bullet: '-',
    unsafe: [
      // An MDX document runs a block that starts with one of these words as ESM.
      { atBreak: true, character: 'i', after: 'mport\\b' },
      { atBreak: true, character: 'e', after: 'xport\\b' },
    ],
  });

/** `baseUrl` is the GitHub page the text was written on; relative links resolve against it. */
export function githubMarkdownToMdx(markdown: string, baseUrl: string): string {
  const tree = parser.parse(markdown);
  const safe: Root = {
    ...tree,
    children: tree.children.flatMap((node) => toInertBlock(node, baseUrl)),
  };
  return serializer.stringify(safe).trim();
}

function toInertBlock(node: RootContent, baseUrl: string): RootContent[] {
  if (node.type === 'image') return [toInertImage(node, baseUrl)];
  if (node.type === 'code') return [toInertCode(node)];
  if (node.type !== 'html') return [toInert(node, baseUrl)];
  const children = htmlToPhrasing(node.value.trim(), baseUrl);
  if (children.length === 0) return [];
  return [{ type: 'paragraph', children } satisfies Paragraph];
}

function toInert<T extends Nodes>(node: T, baseUrl: string): T {
  // A link that could run code leads to the GitHub page instead.
  const linked = 'url' in node
    ? { ...node, url: resolveUrl(node.url, baseUrl, LINK_PROTOCOLS) ?? baseUrl }
    : node;
  if (!('children' in linked)) return linked;

  const isPhrasingParent = PHRASING_PARENTS.has(linked.type);
  const children = (linked.children as RootContent[]).flatMap((child): RootContent[] =>
    child.type === 'html' && isPhrasingParent
      ? htmlToPhrasing(child.value, baseUrl)
      : toInertBlock(child, baseUrl));
  return { ...linked, children } as T;
}

const PHRASING_PARENTS: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'emphasis',
  'strong',
  'delete',
  'link',
  'linkReference',
  'tableCell',
]);

/** GitHub ignores an unknown language and the fence's metadata; the site build would fail. */
function toInertCode(code: Code): Code {
  const lang = code.lang?.toLowerCase();
  return { ...code, lang: lang !== undefined && lang in bundledLanguages ? lang : null, meta: null };
}

function toInertImage(image: Image, baseUrl: string): Image | Text {
  const url = resolveUrl(image.url, baseUrl, IMAGE_PROTOCOLS);
  return url === null ? { type: 'text', value: image.alt ?? '' } : { ...image, url };
}

function htmlToPhrasing(html: string, baseUrl: string): PhrasingContent[] {
  return html
    .replaceAll(HTML_COMMENT, '')
    .split(CONVERTIBLE_TAG)
    .filter((part) => part !== '')
    .map((part): PhrasingContent => {
      if (/^<br/i.test(part)) return { type: 'break' };
      const src = /^<img\s/i.test(part) ? attribute(part, 'src') : null;
      if (src !== null) {
        return toInertImage({ type: 'image', url: src, alt: attribute(part, 'alt') ?? '' }, baseUrl);
      }
      return { type: 'text', value: part };
    });
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? null : value.replaceAll('&amp;', '&');
}

/** Returns an absolute URL, or null when it is invalid or its protocol could run code. */
function resolveUrl(url: string, baseUrl: string, protocols: ReadonlySet<string>): string | null {
  if (!URL.canParse(url, baseUrl)) return null;
  const resolved = new URL(url, baseUrl);
  return protocols.has(resolved.protocol) ? resolved.href : null;
}
