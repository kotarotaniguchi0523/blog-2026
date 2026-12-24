import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { renderMdxLink } from '../../src/content/mdx.ts';

describe('renderMdxLink', () => {
  it('shows a plain-text title as written', () => {
    assert.equal(renderMdxLink('Use {x} in <b>', '/a'), '[Use \\{x} in \\<b>](/a)');
    assert.equal(renderMdxLink('~~old~~ R&amp;D', '/a'), '[\\~\\~old\\~\\~ R\\&amp;D](/a)');
    assert.equal(renderMdxLink('two\n lines', '/a'), '[two lines](/a)');
  });
});
