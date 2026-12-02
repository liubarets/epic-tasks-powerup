const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/repeat.js');

const L = (id, name) => ({ id, name });
const lists = [L('s49', 'SPRINT 49'), L('t48', 'TO DO SP48'), L('t49', 'TO DO SP49'), L('ip', 'IN PROGRESS'), L('d', 'DONE'), L('b', 'BACKLOG')];

test('startSprint: the card\'s own TO DO SP column, else the newest sprint on the board', () => {
  assert.equal(R.startSprint(lists, 't48'), 48);
  assert.equal(R.startSprint(lists, 'b'), 49);
  assert.equal(R.startSprint(lists.concat([L('s50', 'SPRINT 50')]), 'ip'), 50);
  assert.equal(R.startSprint([L('x', 'TO DO'), L('y', 'DONE')], 'x'), null);
});

test('isDue: every n sprints after the start, once', () => {
  const sr = { n: 2, s: 49, l: 49 };
  assert.equal(R.isDue(sr, 49), false);   // the start itself has the card
  assert.equal(R.isDue(sr, 50), false);
  assert.equal(R.isDue(sr, 51), true);
  assert.equal(R.isDue({ n: 2, s: 49, l: 51 }, 51), false);  // made already
  assert.equal(R.isDue(sr, 53), true);
  assert.equal(R.isDue({ n: 3, s: 49, l: 49 }, 52), true);
  assert.equal(R.isDue({ n: 3, s: 49, l: 49 }, 51), false);
  assert.equal(R.isDue({ n: 1, s: 49, l: 49 }, 50), true);
  assert.equal(R.isDue({ n: 1, s: 49, l: 52 }, 50), false); // an older sprint after newer copies
  assert.equal(R.isDue({ n: 2, s: 49, l: 49 }, 52), true);   // sprint 51 was missed: the copy comes in 52
});

test('New Year: numbering starts again from 1 after week 52 or 53 (ISO weeks)', () => {
  const dec26 = new Date(Date.UTC(2026, 11, 2)), jan27 = new Date(Date.UTC(2027, 0, 10)), dec27 = new Date(Date.UTC(2027, 11, 2));
  // 2026 has 53 weeks
  assert.equal(R.dist(52, 53, dec26), 1);
  assert.equal(R.dist(53, 1, jan27), 1);
  assert.equal(R.dist(52, 1, jan27), 2);
  assert.equal(R.dist(1, 52, jan27), -2);           // last year's column is older
  assert.equal(R.isDue({ n: 1, s: 52, l: 53 }, 1, jan27), true);
  assert.equal(R.isDue({ n: 2, s: 50, l: 52 }, 1, jan27), true);
  assert.equal(R.isDue({ n: 4, s: 50, l: 50 }, 1, jan27), true);   // 51 52 53 1
  assert.equal(R.isDue({ n: 4, s: 50, l: 50 }, 53, dec26), false);
  assert.equal(R.isDue({ n: 1, s: 1, l: 1 }, 53, jan27), false);    // old column after the new year's copy
  assert.deepEqual(R.nextSprints({ n: 1, s: 51, l: 51 }, 4, null, dec26), [52, 53, 1, 2]);
  assert.deepEqual(R.nextSprints({ n: 2, s: 51, l: 51 }, 3, null, dec26), [53, 2, 4]);
  // 2027 has 52
  assert.equal(R.dist(52, 1, new Date(Date.UTC(2028, 0, 5))), 1);
  assert.deepEqual(R.nextSprints({ n: 1, s: 51, l: 51 }, 3, null, dec27), [52, 1, 2]);
  const L2 = (id, name) => ({ id, name });
  assert.deepEqual(R.newestTodo([L2('a', 'TO DO SP52'), L2('b', 'TO DO SP53'), L2('c', 'TO DO SP1')], jan27), { id: 'c', n: 1 });
});

test('nextSprints and labels', () => {
  const dec26 = new Date(Date.UTC(2026, 11, 2));
  assert.deepEqual(R.nextSprints({ n: 2, s: 49, l: 49 }, 3, null, dec26), [51, 53, 2]);
  assert.deepEqual(R.nextSprints({ n: 4, s: 45, l: 49 }, 2, null, dec26), [53, 4]);
  assert.deepEqual(R.nextSprints({ n: 1, s: 49, l: 49 }, 2), [50, 51]);
  assert.equal(R.label(1), 'Every week');
  assert.equal(R.label(3), 'Every 3 weeks');
  assert.equal(R.short(2), '2w');
});

test('newestTodo and inList', () => {
  assert.deepEqual(R.newestTodo(lists), { id: 't49', n: 49 });
  assert.equal(R.newestTodo([L('a', 'TO DO')]), null);
  const cards = [{ id: 'a', pluginData: [{ value: '{"rs":"abc123","pts":{}}' }] }, { id: 'b', pluginData: [] }, { id: 'c' }];
  assert.deepEqual(R.inList(cards, 'abc123').map((c) => c.id), ['a']);
  assert.deepEqual(R.inList(cards, 'zzz'), []);
});
