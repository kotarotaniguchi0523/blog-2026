import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

import { githubMarkdownToMdx, type MarkdownSource } from '../../src/scrap/markdown.ts';

const ISSUE_URL = 'https://github.com/owner/blog/issues/7';
const convert = (markdown: string, source: Partial<MarkdownSource> = {}) =>
  githubMarkdownToMdx(markdown, {
    issueUrl: ISSUE_URL,
    headingOffset: 0,
    footnotePrefix: 'issue',
    ...source,
  });

/** Every node type in the page as an MDX compiler reads it; throws on invalid MDX. */
function mdxNodeTypes(mdx: string): string[] {
  const collect = (node: Nodes): string[] => [
    node.type,
    ...('children' in node ? (node.children as Nodes[]).flatMap(collect) : []),
  ];
  return collect(unified().use(remarkParse).use(remarkGfm).use(remarkMdx).parse(mdx));
}

describe('githubMarkdownToMdx', () => {
  it('never lets issue text become an expression, a tag, or an ESM line', () => {
    const sources = [
      'Run {process.env.GITHUB_TOKEN} now',
      '{process.exit(1)}',
      'import fs from "node:fs"',
      'export const leaked = process.env',
      'Text\n\nexport default () => null',
      '&#123;process.version}',
      '# {process.version}',
      '| a |\n| - |\n| {process.version} |',
      '<script>alert(1)</script>',
      '<details>\n<summary>More</summary>\n\nBody {x}\n\n</details>',
      'a <b onclick={x}>b</b> c',
      'Note[^1]\n\n[^1]: {process.version}',
      'x < y && y > {z}',
      'ex<!-- -->port const leaked = process.env',
      'im![port](data:x) fs from "node:fs"',
      'Text\nexport const leaked = process.env',
      '\u2028export const leaked = process.env',
    ];
    for (const source of sources) {
      const active = mdxNodeTypes(convert(source)).filter((type) => type.startsWith('mdx'));
      assert.deepEqual(active, [], source);
    }
  });

  it('keeps ordinary Markdown and code as written', () => {
    const markdown = [
      '## Heading',
      '',
      'Some **bold** text with `{code}` and [a link](https://example.com/a_b).',
      '',
      '- [x] done',
      '',
      '```ts',
      'const a: Map<string, number> = { b: 1 };',
      '```',
    ].join('\n');
    assert.equal(convert(markdown), markdown);
  });

  it('converts the HTML that GitHub inserts and drops comments', () => {
    assert.equal(
      convert('<img width="640" alt="Screenshot" src="https://github.com/user-attachments/assets/a?x=1&amp;y=2" />'),
      '![Screenshot](https://github.com/user-attachments/assets/a?x=1\\&y=2)',
    );
    assert.equal(convert('<!-- template hint -->\n\nText'), 'Text');
    assert.equal(convert('<!-- only a comment -->'), '');
    assert.equal(convert('Text\n\n<!-- unclosed\nnotes'), 'Text');
    assert.equal(convert('<img alt="a > b" src="https://example.com/a">'), '![a > b](https://example.com/a)');
  });

  it('breaks lines where GitHub does, without a trailing backslash', () => {
    assert.equal(convert('one\ntwo'), 'one\\\ntwo');
    assert.equal(convert('one<br>two'), 'one\\\ntwo');
    assert.equal(convert('one\r\ntwo'), 'one\\\ntwo');
    assert.equal(convert('one<br>\n\n<br>\n\ntwo\n\u3000'), 'one\n\ntwo');
  });

  it('resolves relative links like GitHub and drops protocols that could run code', () => {
    assert.equal(convert('[other](./8)'), '[other](https://github.com/owner/blog/issues/8)');
    assert.equal(convert('[x](javascript:alert)'), `[x](${ISSUE_URL})`);
    assert.equal(convert('![alt text](data:text/html,x)'), 'alt text');
    assert.equal(convert('![100%](50%.png)'), '100%');
    assert.equal(convert('[x][ref]\n\n[ref]: vbscript:x'), `[x](${ISSUE_URL})`);
  });

  it('keeps names that are unique in one body from clashing on the page', () => {
    assert.equal(
      convert('[a][1] ![b][2]\n\n[1]: https://example.com/a\n[1]: https://example.com/later\n[2]: https://example.com/b'),
      '[a](https://example.com/a) ![b](https://example.com/b)',
    );
    assert.equal(
      convert('Note[^1]\n\n[^1]: Text', { footnotePrefix: 'comment-id' }),
      'Note[^comment-id-1]\n\n[^comment-id-1]: Text',
    );
  });

  it('moves headings below those of the page', () => {
    assert.equal(convert('# One\n\n##### Five', { headingOffset: 3 }), '#### One\n\n###### Five');
  });

  it('rejects text that is too long to convert in time', () => {
    assert.throws(() => convert('a'.repeat(20_001)), RangeError);
  });

  it('keeps the fence language and drops the metadata after it', () => {
    assert.equal(convert('```ts title={x}\na\n```'), '```ts\na\n```');
  });
});
