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
});

test('nextSprints and labels', () => {
  assert.deepEqual(R.nextSprints({ n: 2, s: 49, l: 49 }, 3), [51, 53, 55]);
  assert.deepEqual(R.nextSprints({ n: 4, s: 49, l: 53 }, 2), [57, 61]);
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
