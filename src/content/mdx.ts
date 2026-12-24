import type { Nodes, Parents, Root, RootContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

/**
 * Writes Markdown trees into the generated MDX pages.
 *
 * MDX runs `{...}` and `import` / `export` lines at build time and reads `<b>` as
 * JSX. The serializer escapes all of them, so text always shows as written, and
 * `renderMdx` reads its own output back to fail instead of writing code.
 *
 * This module is pure: no I/O, no clock, no environment reads.
 */

const mdxParser = unified().use(remarkParse).use(remarkGfm).use(remarkMdx);

const mdxSerializer = unified()
  .use(remarkGfm)
  .use(remarkMdx)
  .use(remarkStringify, {
    bullet: '-',
    unsafe: [
      // remark-mdx leaves these lines alone, but MDX would run them as ESM.
      { atBreak: true, character: 'i', after: 'mport\\b' },
      { atBreak: true, character: 'e', after: 'xport\\b' },
    ],
  });

export function renderMdx(tree: Root): string {
  // Not trim(): without a leading U+2028 or no-break space the text could start as ESM.
  const mdx = mdxSerializer.stringify(mergeAdjacentText(tree)).trimEnd();
  if (containsMdxSyntax(mdxParser.parse(mdx))) {
    throw new Error('Text would become MDX syntax in a generated page.');
  }
  return mdx;
}

/** The serializer escapes each text node alone and would miss a word split over two. */
function mergeAdjacentText<T extends Parents>(parent: T): T {
  const children = (parent.children as RootContent[]).reduce<RootContent[]>((merged, child) => {
    const previous = merged.at(-1);
    if (child.type === 'text' && previous?.type === 'text') {
      return [...merged.slice(0, -1), { type: 'text', value: previous.value + child.value }];
    }
    return [...merged, 'children' in child ? mergeAdjacentText(child) : child];
  }, []);
  return { ...parent, children };
}

function containsMdxSyntax(node: Nodes): boolean {
  return node.type.startsWith('mdx')
    || ('children' in node && node.children.some(containsMdxSyntax));
}

/** A link whose text is plain text, such as a page title. */
export function renderMdxLink(text: string, url: string): string {
  const value = text.replaceAll(/\s*\n\s*/g, ' ');
  return renderMdx({
    type: 'root',
    children: [{
      type: 'paragraph',
      children: [{ type: 'link', url, children: [{ type: 'text', value }] }],
    }],
  });
}
