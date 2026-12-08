import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IndexerState, createApiServer } from '../src/indexer.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('frontend smoke: indexer serves SPA assets and config', async () => {
  const state = new IndexerState({ chainId: 1 });
  const server = createApiServer(state, {
    publicDir: join(ROOT, 'public'),
    wrapperAddress: '0xde667d41e83b395a29c305260abd28b7cd42db6d',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    const html = await index.text();
    assert.match(html, /QDECAY/);
    assert.match(html, /app\.js/);
    assert.match(html, /data-tab="about"/);
    assert.match(html, /panel-about/);
    for (const asset of ['/app.js', '/styles.css', '/config.js', '/quantum.js', '/miner-worker.js']) {
      const res = await fetch(`${base}${asset}`);
      assert.equal(res.status, 200, asset);
      const body = await res.text();
      assert.ok(body.length > 100, asset);
      if (asset === '/app.js') {
        // Mine-page charts: decay cycle, dynamic difficulty, live tries, how-it-works.
        for (const marker of ['decayChartCard', 'difficultyChartCard', 'liveTriesCard', 'howItWorksCard', 'liveCanvas', 'renderAbout', '0xde667d41e83b395a29c305260abd28b7cd42db6d', '0xdAc3322Ad33dc5C6573005644A938041aa557dc2']) {
          assert.match(body, new RegExp(marker), marker);
        }
        assert.doesNotMatch(body, /cpuWarn|fan noise|风扇/);
      }
    }
    const config = await (await fetch(`${base}/api/config`)).json();
    assert.equal(config.tick, 'QDCY');
    assert.equal(config.wrapperAddress, '0xde667d41e83b395a29c305260abd28b7cd42db6d');
    assert.equal(config.genesisDeployed, false);
    assert.equal(config.bridgeOpen, false);
    const overview = await (await fetch(`${base}/api/overview`)).json();
    assert.deepEqual(overview.tokens, []);
  } finally {
    server.close();
  }
});
