import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderMdx, renderMdxLink } from '../../src/content/mdx.ts';

describe('renderMdx', () => {
  it('escapes a keyword that is split over two text nodes', () => {
    const children = ['ex', 'port const x = 1'].map((value) => ({ type: 'text' as const, value }));
    assert.equal(
      renderMdx({ type: 'root', children: [{ type: 'paragraph', children }] }),
      '&#x65;xport const x = 1',
    );
  });

  it('fails instead of writing raw HTML as JSX', () => {
    assert.throws(
      () => renderMdx({ type: 'root', children: [{ type: 'html', value: '<b>x</b>' }] }),
      /would become MDX syntax/,
    );
  });
});

describe('renderMdxLink', () => {
  it('shows a plain-text title as written', () => {
    assert.equal(renderMdxLink('Use {x} in <b>', '/a'), '[Use \\{x} in \\<b>](/a)');
    assert.equal(renderMdxLink('~~old~~ R&amp;D', '/a'), '[\\~\\~old\\~\\~ R\\&amp;D](/a)');
    assert.equal(renderMdxLink('two\n lines', '/a'), '[two lines](/a)');
  });
});
