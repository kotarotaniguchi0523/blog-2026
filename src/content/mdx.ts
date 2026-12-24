import type { Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

/**
 * Writes Markdown trees into the generated MDX pages.
 *
 * MDX runs `{...}` and `import` / `export` lines at build time and reads `<b>` as
 * JSX. The serializer escapes all of them, so text always shows as written.
 *
 * This module is pure: no I/O, no clock, no environment reads.
 */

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
  return mdxSerializer.stringify(tree).trim();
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
