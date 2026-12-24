import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createEmulator, defineEmulator } from 'emulate';

const SYNC_SCRIPT = fileURLToPath(new URL('../../src/scrap/sync.ts', import.meta.url));

/**
 * The first `serverErrors` requests get a 502, and the next `rateLimitErrors` an
 * exhausted rate limit that resets in `resetInSeconds`.
 */
const HEALTHY_GITHUB = {
  serverErrors: 0,
  rateLimitErrors: 0,
  resetInSeconds: 0,
  ownerType: 'User',
  rockets: 1,
};

/** The endpoints one sync run reads. */
const github = defineEmulator({
  name: 'github-sync-test',
  state: () => ({ ...HEALTHY_GITHUB }),
  setup({ app, state }) {
    app.get('/repos/owner/blog', () => {
      if (state.serverErrors > 0) {
        state.serverErrors -= 1;
        return Response.json({ message: 'Bad gateway' }, { status: 502 });
      }
      if (state.rateLimitErrors > 0) {
        state.rateLimitErrors -= 1;
        return Response.json({ message: 'API rate limit exceeded' }, {
          status: 403,
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + state.resetInSeconds),
          },
        });
      }
      return Response.json({ owner: { id: 1, login: 'owner', type: state.ownerType } });
    });
    app.get('/repos/owner/blog/issues', (c) => c.json([
      { number: 7, node_id: 'I_sync7', reactions: { rocket: state.rockets } },
    ]));
    app.post('/graphql', () => Response.json({
      data: {
        repository: {
          issue: {
            id: 'I_sync7',
            number: 7,
            title: 'Sync {test}',
            body: 'Body',
            state: 'OPEN',
            createdAt: '2026-01-01T00:00:00Z',
            author: { login: 'owner' },
            reactions: {
              nodes: [{ content: 'ROCKET', user: { databaseId: 1, login: 'owner' } }],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
            comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        },
      },
    }));
  },
});

async function dryRun(
  ownerId: string,
  overrides: Partial<typeof HEALTHY_GITHUB> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const emulator = await createEmulator({
    service: github,
    port: 0,
    seed: { ...HEALTHY_GITHUB, ...overrides },
  });
  try {
    return await new Promise((resolve) => {
      execFile(process.execPath, [SYNC_SCRIPT, '--dry-run'], {
        env: {
          PATH: process.env.PATH,
          GITHUB_API_URL: emulator.url,
          GITHUB_REPOSITORY: 'owner/blog',
          GITHUB_TOKEN: 'local-test-token',
          SCRAP_OWNER_ID: ownerId,
        },
      }, (error, stdout, stderr) => {
        resolve({ code: typeof error?.code === 'number' ? error.code : 0, stdout, stderr });
      });
    });
  } finally {
    await emulator.close();
  }
}

describe('pnpm scrap:sync --dry-run', { concurrency: true }, () => {
  it('plans both language pages for an approved issue', async () => {
    const { code, stdout, stderr } = await dryRun('1');
    assert.equal(code, 0, stderr);
    assert.match(stdout, /create content\/scraps\/I_sync7\.mdx/);
    assert.match(stdout, /create content\/en\/scraps\/I_sync7\.mdx/);
  });

  it('publishes nothing without an approval reaction', async () => {
    const { code, stdout, stderr } = await dryRun('1', { rockets: 0 });
    assert.equal(code, 0, stderr);
    assert.doesNotMatch(stdout, /I_sync7/);
  });

  it('retries a temporary server error', async () => {
    const { code, stdout, stderr } = await dryRun('1', { serverErrors: 1 });
    assert.equal(code, 0, stderr);
    assert.match(stdout, /1 published scrap/);
  });

  it('waits for a rate limit that resets soon and fails on a distant one', async () => {
    const [soon, distant] = await Promise.all([
      dryRun('1', { rateLimitErrors: 1 }),
      dryRun('1', { rateLimitErrors: 1, resetInSeconds: 3600 }),
    ]);
    assert.equal(soon.code, 0, soon.stderr);
    assert.equal(distant.code, 1);
    assert.match(distant.stderr, /API rate limit exceeded/);
  });

  it('stops when the approver is not the owner of a user repository', async () => {
    const { code, stdout, stderr } = await dryRun('2');
    assert.equal(code, 1);
    assert.match(stderr, /SCRAP_OWNER_ID does not match/);
    assert.equal(stdout, '');
  });

  it('accepts a configured administrator of an organization repository', async () => {
    const { code, stderr } = await dryRun('2', { ownerType: 'Organization' });
    assert.equal(code, 0, stderr);
  });
});
