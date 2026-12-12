// REST helper: retries on Trello's rate limit (429) and on passing errors of reads. Run: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function load(responses) {
  const calls = [];
  const box = {
    EPIC_TASKS_CONFIG: { APP_KEY: 'key', APP_NAME: 'Teamload' },
    location: { origin: 'https://x', pathname: '/' },
    URL, Promise, setTimeout,
    fetch(url, init) {
      calls.push({ url, method: init.method });
      const r = responses.shift();
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve({ status: r.status, ok: r.status >= 200 && r.status < 300, statusText: '',
        headers: { get: (h) => (r.headers || {})[h] || null }, text: () => Promise.resolve(''), json: () => Promise.resolve(r.body) });
    },
  };
  box.window = box; box.self = box;
  vm.runInNewContext('(function(){' + fs.readFileSync(path.join(__dirname, '../js/auth.js'), 'utf8').replace(/\}\)\(this\);\s*$/, '})(window);') + '})()', box);
  const A = box.EpicAuth;
  const slept = [];
  A.sleep = (ms) => { slept.push(ms); return Promise.resolve(); };
  const t = { getRestApi: () => ({ getToken: () => Promise.resolve('tok') }) };
  return { A, t, calls, slept };
}

test('429 is retried after a pause, then succeeds', async () => {
  const { A, t, calls, slept } = load([{ status: 429 }, { status: 429, headers: { 'Retry-After': '2' } }, { status: 200, body: { id: 'c1' } }]);
  const r = await A.request(t, 'POST', '/cards', { name: 'x' });
  assert.deepEqual(r, { id: 'c1' });
  assert.equal(calls.length, 3);
  assert.deepEqual(slept, [1000, 2000]);
});

test('429 gives up after 3 retries', async () => {
  const { A, t, calls } = load([{ status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }]);
  await assert.rejects(A.request(t, 'GET', '/boards/b'), /Trello API 429/);
  assert.equal(calls.length, 4);
});

test('a read is retried after 503 and a network error; a write is not', async () => {
  let x = load([{ status: 503 }, new TypeError('Failed to fetch'), { status: 200, body: [1] }]);
  assert.deepEqual(await x.A.request(x.t, 'GET', '/lists/l/cards'), [1]);
  assert.equal(x.calls.length, 3);
  x = load([{ status: 503 }]);
  await assert.rejects(x.A.request(x.t, 'PUT', '/cards/c', { idList: 'l' }), /Trello API 503/);
  assert.equal(x.calls.length, 1);
  x = load([new TypeError('Failed to fetch')]);
  await assert.rejects(x.A.request(x.t, 'POST', '/cards'), /Failed to fetch/);
});

test('401 is not retried', async () => {
  const { A, t, calls } = load([{ status: 401 }]);
  await assert.rejects(A.request(t, 'GET', '/members/me'), /401/);
  assert.equal(calls.length, 1);
});
