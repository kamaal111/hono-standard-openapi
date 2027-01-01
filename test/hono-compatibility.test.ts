import childProcess from 'node:child_process';

const commandTimeoutMs = 60_000;

describe('packed Hono consumers', () => {
  beforeAll(() => {
    childProcess.execFileSync('just', ['compile'], { timeout: commandTimeoutMs });
  });

  it.each(['4.11.2', '5.0.0', '5.0.7'])('passes the public API checks on Hono %s', hono => {
    const result = childProcess.spawnSync('sh', ['test/compatibility/run.sh', hono], {
      stdio: 'inherit',
      timeout: commandTimeoutMs,
    });

    expect(result.status).toBe(0);
  });
});
