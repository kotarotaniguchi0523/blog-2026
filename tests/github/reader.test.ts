import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createEmulator, defineEmulator, type Emulator } from 'emulate';
import { createGitHubReader } from '../../src/github/reader.ts';
import {
  buildScrapSnapshot,
  parseCommentCandidate,
  parsePublicationPolicy,
  parseReactionSource,
} from '../../src/scrap/publication.ts';
import { parseCommentSource, parseIssueSource } from '../../src/scrap/schema.ts';
import { createGraphqlEmulator } from './graphql-emulator.ts';
import { createReactionsEmulator, reaction } from './reactions-emulator.ts';

describe('GitHub reader options', () => {
  it('rejects empty or path-like owner and repo names before making a request', () => {
    const cases = [
      ['', 'blog'],
      ['owner', ''],
      ['.', 'blog'],
      ['..', 'blog'],
      ['owner/repo', 'blog'],
      ['owner', 'blog?x=1'],
      ['owner name', 'blog'],
    ] as const;
    for (const [owner, repo] of cases) {
      assert.throws(() => createGitHubReader({ owner, repo }), { name: 'TypeError' });
    }
    assert.throws(
      () => createGitHubReader({ owner: undefined as unknown as string, repo: 'blog' }),
      { name: 'TypeError' },
    );
  });
});

describe('GitHub reads against emulate built-in GitHub', () => {
  let github: Emulator;
  let reader: ReturnType<typeof createGitHubReader>;

  before(async () => {
    github = await createEmulator({
      service: 'github',
      port: 0,
      seed: {
        github: {
          users: [{ login: 'admin' }],
          repos: [{ owner: 'admin', name: 'blog', private: true }],
        },
      },
    });
    reader = createGitHubReader({
      owner: 'admin', repo: 'blog', token: 'test_token_admin', baseUrl: github.url,
    });
  });
  after(async () => { await github?.close(); });
  beforeEach(() => github.reset());

  // Mutations exist only in the test arrangement, never in the source reader.
  async function api(path: string, method = 'GET', body?: unknown) {
    const response = await fetch(`${github.url}${path}`, {
      method,
      headers: { authorization: 'token test_token_admin', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
    return response;
  }

  async function createIssue(title = 'Draft scrap') {
    const response = await api('/repos/admin/blog/issues', 'POST', { title, body: 'Source text' });
    return await response.json() as { number: number; node_id: string };
  }

  it('reads unlabelled issues and follows Link pagination past 100 items', async () => {
    const expected = [];
    for (let index = 0; index < 101; index++) expected.push(await createIssue(`Scrap ${index}`));
    const issues = await reader.listIssues();
    assert.equal(issues.length, 101);
    assert.deepEqual(new Set(issues.map((issue) => issue.node_id)), new Set(expected.map((issue) => issue.node_id)));
    assert.ok(issues.every((issue) => issue.labels.length === 0));
  });

  it('retains a closed issue, then observes reopen and body edits with stable node_id', async () => {
    const issue = await createIssue();
    await api(`/repos/admin/blog/issues/${issue.number}`, 'PATCH', { state: 'closed', body: 'Edited' });
    const closed = await reader.listIssues();
    assert.equal(closed[0]?.state, 'closed');
    assert.equal(closed[0]?.body, 'Edited');
    assert.equal(closed[0]?.node_id, issue.node_id);
    await api(`/repos/admin/blog/issues/${issue.number}`, 'PATCH', { state: 'open' });
    assert.equal((await reader.getIssue(issue.number)).state, 'open');
  });

  it('parses reader output through the Scrap boundary schemas', async () => {
    const created = await createIssue('Boundary scrap');
    const response = await api(`/repos/admin/blog/issues/${created.number}/comments`, 'POST', { body: 'Approved text' });
    const createdComment = await response.json() as { id: number; created_at: string };

    const rawIssue = await reader.getIssue(created.number);
    const issue = parseIssueSource(rawIssue);
    assert.equal(issue.node_id, created.node_id);
    assert.equal(issue.number, created.number);
    assert.equal(issue.state, 'open');
    assert.equal(issue.body, 'Source text');
    assert.equal(issue.user?.login, 'admin');
    assert.equal(issue.user?.id, rawIssue.user?.id);
    assert.equal(typeof issue.user?.id, 'number');
    assert.equal(issue.created_at, rawIssue.created_at);
    assert.match(issue.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);

    const [rawComment] = await reader.listComments(created.number);
    assert.ok(rawComment);
    const comment = parseCommentSource(rawComment);
    assert.equal(comment.id, createdComment.id);
    assert.equal(comment.body, 'Approved text');
    assert.equal(comment.user?.login, 'admin');
    assert.equal(comment.user?.id, rawComment.user?.id);
    assert.equal(typeof comment.user?.id, 'number');
    assert.equal(comment.created_at, createdComment.created_at);
    assert.match(comment.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
  });

  it('reads all comments across pages and observes edits and deletion', async () => {
    const issue = await createIssue();
    const expected: number[] = [];
    for (let index = 0; index < 101; index++) {
      const response = await api(`/repos/admin/blog/issues/${issue.number}/comments`, 'POST', { body: `Comment ${index}` });
      const comment = await response.json() as { id: number };
      expected.push(comment.id);
    }
    const comments = await reader.listComments(issue.number);
    assert.deepEqual(comments.map((comment) => comment.id), expected);
    const firstId = expected[0]!;
    await api(`/repos/admin/blog/issues/comments/${firstId}`, 'PATCH', { body: 'Corrected' });
    assert.equal((await reader.listComments(issue.number))[0]?.body, 'Corrected');
    await api(`/repos/admin/blog/issues/comments/${firstId}`, 'DELETE');
    assert.deepEqual((await reader.listComments(issue.number)).map((comment) => comment.id), expected.slice(1));
  });

  it('preserves a 404 error instead of returning an empty successful result', async () => {
    await assert.rejects(reader.getIssue(9999), { status: 404 });
  });

  it('records the built-in emulator limitation: no Reactions API in 0.15.0', async () => {
    const issue = await createIssue();
    await assert.rejects(reader.listIssueReactions(issue.number), { status: 404 });
  });
});

describe('GitHub reactions against a test-owned emulate custom API', () => {
  it('reads all actors/types across pages without deciding who may publish', async () => {
    const rows = Array.from({ length: 101 }, (_, index) => reaction(index + 1, `visitor-${index}`));
    rows.push(reaction(102, 'owner'), reaction(103, 'owner', 'eyes'));
    const github = await createReactionsEmulator({ issues: { '1': rows } });
    try {
      const reader = createGitHubReader({ owner: 'owner', repo: 'blog', token: 'local-test-token', baseUrl: github.url });
      const actual = await reader.listIssueReactions(1);
      assert.equal(actual.length, 103);
      assert.equal(actual[101]?.user?.login, 'owner');
      assert.equal(actual[102]?.content, 'eyes');
      assert.deepEqual(actual.map((item) => item.id), rows.map((item) => item.id));
    } finally { await github.close(); }
  });

  it('keeps issue/comment approval data separate and observes reaction removal', async () => {
    const github = await createReactionsEmulator({
      issues: { '1': [reaction(1, 'visitor')] },
      comments: { '42': [reaction(2, 'owner')] },
    });
    try {
      const reader = createGitHubReader({ owner: 'owner', repo: 'blog', token: 'local-test-token', baseUrl: github.url });
      assert.equal((await reader.listIssueReactions(1))[0]?.user?.login, 'visitor');
      assert.equal((await reader.listCommentReactions(42))[0]?.user?.login, 'owner');
      const snapshot = github.snapshot();
      snapshot.state.comments['42'] = [];
      await github.restore(snapshot);
      assert.deepEqual(await reader.listCommentReactions(42), []);
      assert.equal((await reader.listIssueReactions(1)).length, 1);
    } finally { await github.close(); }
  });

  it('rejects the entire paginated read on a later rate-limit failure', async () => {
    const github = await createReactionsEmulator({
      issues: { '1': Array.from({ length: 101 }, (_, index) => reaction(index + 1, 'owner')) },
      failPage: 2,
    });
    try {
      const reader = createGitHubReader({ owner: 'owner', repo: 'blog', token: 'local-test-token', baseUrl: github.url });
      await assert.rejects(reader.listIssueReactions(1), { status: 403 });
    } finally { await github.close(); }
  });
});

describe('GitHub GraphQL Scrap thread', () => {
  it('batches comments and reactions by page instead of one request per comment', async () => {
    const github = await createGraphqlEmulator();
    try {
      const reader = createGitHubReader({
        owner: 'owner',
        repo: 'blog',
        token: 'local-test-token',
        baseUrl: github.url,
      });
      const thread = await reader.getScrapThread(1);

      assert.equal(thread.issue.node_id, 'I_graphql_issue1');
      assert.equal(thread.issue.user?.login, 'owner');
      assert.deepEqual(
        thread.issueReactions.map((item) => item.content),
        ['rocket', 'heart', 'eyes'],
      );
      assert.deepEqual(thread.comments.map((item) => item.comment.id), [7_000_000_010, 7_000_000_020, 7_000_000_030]);
      assert.equal(github.snapshot().state.requests, 3);

      const policy = parsePublicationPolicy({ ownerId: 1 });
      const snapshot = buildScrapSnapshot({
        issue: parseIssueSource(thread.issue),
        issueReactions: thread.issueReactions.map(parseReactionSource),
        comments: thread.comments.map(({ comment, reactions }) => parseCommentCandidate({
          comment,
          reactions: reactions.map(parseReactionSource),
        })),
      }, policy);
      assert.ok(snapshot);
      assert.equal(snapshot.title, 'GraphQL scrap');
      assert.deepEqual(snapshot.comments.map((comment) => comment.id), [
        'IC_graphql_comment10',
        'IC_graphql_comment30',
      ]);
    } finally {
      await github.close();
    }
  });
});

it('excludes PRs from GitHub-shaped issue responses (custom contract fixture)', async () => {
  // Built-in emulate omits PRs from its list response, unlike GitHub's contract.
  const github = await createEmulator({
    service: defineEmulator({
      name: 'github-issue-pr-contract',
      state: () => ({}),
      setup({ app }) {
        const issue = { number: 1, node_id: 'issue-1' };
        const pr = { number: 2, node_id: 'pr-2', pull_request: { url: 'https://example.invalid/pr/2' } };
        app.get('/repos/owner/blog/issues', (c) => c.json([issue, pr]));
        app.get('/repos/owner/blog/issues/2', (c) => c.json(pr));
      },
    }),
    port: 0,
  });
  try {
    const reader = createGitHubReader({ owner: 'owner', repo: 'blog', baseUrl: github.url });
    assert.deepEqual((await reader.listIssues()).map((issue) => issue.node_id), ['issue-1']);
    await assert.rejects(reader.getIssue(2), /Pull requests are not Scrap sources/);
  } finally { await github.close(); }
});
