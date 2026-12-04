// Pure logic, no Trello/DOM dependencies (unit-tested in test/core.test.js).
(function (root) {
  'use strict';

  var PRIORITIES = [
    { level: 1, emoji: '🔴', short: 'P1', title: 'Urgent' },
    { level: 2, emoji: '🟠', short: 'P2', title: 'Important' },
    { level: 3, emoji: '🟢', short: 'P3', title: 'Can wait' },
    { level: 4, emoji: '⚪', short: 'P4', title: 'Low priority' },
    // Next sprint: sorted to the very bottom, and "＋ Cards" / "＋ All cards" skip such items (its chip still adds one).
    // (⏭ was its emoji for a few minutes on 27.11: still read as NS, and replaced by ↪️ on the next change.)
    { level: 5, emoji: '↪️', short: 'NS', title: 'Next sprint', also: ['⏭'] },
  ];
  var NEXT_SPRINT = 5;
  // The priority emoji can stand anywhere in a name (people edit titles, e.g. "[5] 🟢 Video"),
  // so it is looked up and replaced where it is. The first one counts.
  // ⚪ and ↪ may come with or without the emoji variation selector (U+FE0F): both count, and it is replaced too.
  var PRIO_RE = /(🔴|🟠|🟢|⚪|↪|⏭)\ufe0f?/u;
  // @username: Trello usernames = letters, digits, underscore. Must follow start/space/bracket
  // so e-mails like a@b.com are not treated as mentions.
  var MENTION_RE = /(^|[\s(,;])@([A-Za-z0-9_]{2,})/g;

  function byLevel(level) {
    for (var i = 0; i < PRIORITIES.length; i++) if (PRIORITIES[i].level === level) return PRIORITIES[i];
    return null;
  }

  function parsePriority(name) {
    var m = PRIO_RE.exec(String(name || ''));
    if (!m) return 0;
    for (var i = 0; i < PRIORITIES.length; i++) {
      var p = PRIORITIES[i];
      if (p.emoji.replace(/\ufe0f/g, '') === m[1] || (p.also || []).indexOf(m[1]) !== -1) return p.level;
    }
    return 0;
  }

  // Removes the priority emoji wherever it is, keeping the text around it tidy.
  function stripPriority(name) {
    var s = String(name || '');
    var m = PRIO_RE.exec(s);
    if (!m) return s;
    var before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
    if (!before.trim()) return after.replace(/^\s+/, '');
    if (!after.trim()) return before.replace(/\s+$/, '');
    return before.replace(/\s+$/, '') + ' ' + after.replace(/^\s+/, '');
  }

  // Sets the priority: replaces the existing emoji in place, or puts a new one at the start.
  function withPriority(name, level) {
    var s = String(name || '');
    var p = byLevel(Number(level));
    var m = PRIO_RE.exec(s);
    if (m) return p ? s.slice(0, m.index) + p.emoji + s.slice(m.index + m[0].length) : stripPriority(s);
    return p ? p.emoji + ' ' + s : s;
  }

  function parseMentions(name) {
    var out = [];
    var re = new RegExp(MENTION_RE.source, 'g');
    var m;
    while ((m = re.exec(String(name || ''))) !== null) {
      var u = m[2].toLowerCase();
      if (out.indexOf(u) === -1) out.push(u);
    }
    return out;
  }

  function cleanTitle(name) {
    return stripPriority(name)
      .replace(new RegExp(MENTION_RE.source, 'g'), '$1')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;:])/g, '$1')
      .trim();
  }

  // Returns [{id, username, fullName, unknown}] — mentioned users first, then the
  // native checklist assignee (idMember) if it was not mentioned.
  function resolveAssignees(item, boardMembers) {
    var byUser = {}, byId = {};
    (boardMembers || []).forEach(function (m) {
      if (m.username) byUser[m.username.toLowerCase()] = m;
      byId[m.id] = m;
    });
    var out = [], seen = {};
    parseMentions(item.name).forEach(function (u) {
      var m = byUser[u];
      if (m) {
        if (!seen[m.id]) { seen[m.id] = 1; out.push({ id: m.id, username: m.username, fullName: m.fullName, unknown: false }); }
      } else {
        out.push({ id: null, username: u, fullName: u, unknown: true });
      }
    });
    if (item.idMember && !seen[item.idMember]) {
      var mm = byId[item.idMember];
      out.push({ id: item.idMember, username: mm ? mm.username : 'member', fullName: mm ? mm.fullName : '', unknown: !mm });
    }
    return out;
  }

  // Everyone who works on the item: mentioned/native assignees plus board members who took it
  // via "Assign to me" (they have a linked TO DO card but are not mentioned in the item text).
  function allAssignees(item, boardMembers, links) {
    var out = resolveAssignees(item, boardMembers);
    (boardMembers || []).forEach(function (m) {
      if (out.some(function (a) { return a.id === m.id; })) return;
      if (links && links[linkKey(item.id, m.id)]) {
        out.push({ id: m.id, username: m.username, fullName: m.fullName, unknown: false, taken: true });
      }
    });
    return out;
  }

  // Stable sort: P1, P2, P3, P4 (low), then items without priority, then NS (next sprint); ties keep current order.
  function prioRank(level) { return level === NEXT_SPRINT ? 99 : level || 50; }
  function sortByPriority(items) {
    return items
      .map(function (it, idx) { return { it: it, idx: idx, l: prioRank(parsePriority(it.name)) }; })
      .sort(function (a, b) { return a.l - b.l || a.idx - b.idx; })
      .map(function (x) { return x.it; });
  }

  // Positions that put items into the order `sorted` with as few moves as possible: the longest run that is
  // already in order stays where it is, every other item gets a position between its new neighbours.
  // Trello takes any positive number as a position, so the moves don't depend on each other.
  // Returns [{ id, pos }] for the items to move.
  function sortMoves(sorted) {
    var pos = sorted.map(function (it) { return Number(it.pos) || 0; });
    var n = pos.length, len = [], prev = [], best = -1;
    for (var i = 0; i < n; i++) {  // longest strictly increasing run of current positions (n is small)
      len[i] = 1; prev[i] = -1;
      for (var j = 0; j < i; j++) if (pos[j] < pos[i] && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
      if (best === -1 || len[i] > len[best]) best = i;
    }
    var keep = {};
    for (var k = best; k !== -1; k = prev[k]) keep[k] = true;
    var moves = [], last = 0, STEP = 16384;
    for (var a = 0; a < n; a++) {
      if (keep[a]) { last = pos[a]; continue; }
      var b = a;
      while (b < n && !keep[b]) b++;  // items a … b-1 go between `last` and the next kept item
      var hi = b < n ? pos[b] : last + STEP * (b - a + 1);
      for (var m = a; m < b; m++) moves.push({ id: sorted[m].id, pos: last + (hi - last) * (m - a + 1) / (b - a + 1) });
      last = moves[moves.length - 1].pos;
      a = b - 1;
    }
    return moves;
  }

  function sameOrder(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i].id !== b[i].id) return false;
    return true;
  }

  // Compact key to fit Trello's 4096-char pluginData limit.
  function linkKey(itemId, memberId) {
    return String(itemId).slice(-10) + ':' + String(memberId).slice(-8);
  }

  // Remove links of checklist items that no longer exist on the card.
  function pruneLinks(links, existingItemIds) {
    var alive = {};
    existingItemIds.forEach(function (id) { alive[String(id).slice(-10)] = 1; });
    var out = {};
    Object.keys(links || {}).forEach(function (k) {
      if (alive[k.split(':')[0]]) out[k] = links[k];
    });
    return out;
  }

  // Only a card that sits in a "Done" list counts as done. Archiving keeps the card's list,
  // so a card archived from Done is still done, while one archived from TO DO is not.
  function isCardDone(card, doneListIds) {
    if (!card) return false;
    return (doneListIds || []).indexOf(card.idList) !== -1;
  }

  // Archived without ever reaching a Done list = cancelled: treated as if there were no card.
  function isCardCancelled(card, doneListIds) {
    return !!(card && card.closed && !isCardDone(card, doneListIds));
  }

  // A linked TO DO card still counts for a person only while it exists, isn't cancelled and
  // the person is still a member of it. Otherwise the item is back to "＋ TO DO" for them.
  function isLinkAlive(card, memberId, doneListIds) {
    return !!card && !isCardCancelled(card, doneListIds) && (card.idMembers || []).indexOf(memberId) !== -1;
  }

  // When the item last got the given state ('complete' / 'incomplete'), from a card's
  // "updateCheckItemStateOnCard" actions (newest first, as Trello returns them). ISO date string or null.
  function lastState(actions, itemId, state) {
    var list = actions || [];
    for (var i = 0; i < list.length; i++) {
      var ci = list[i].data && list[i].data.checkItem;
      if (ci && ci.id === itemId && ci.state === state) return list[i].date;
    }
    return null;
  }

  // When the item was last ticked in the epic. ISO date string or null.
  function lastTicked(epicActions, itemId) { return lastState(epicActions, itemId, 'complete'); }

  // When the card last left a Done list for a list outside Done, from its "updateCard:idList"
  // actions (newest first). ISO date string or null.
  function lastLeftDone(cardActions, doneListIds) {
    var done = doneListIds || [];
    var list = cardActions || [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i].data || {};
      var from = d.listBefore && d.listBefore.id, to = d.listAfter && d.listAfter.id;
      if (done.indexOf(from) !== -1 && done.indexOf(to) === -1) return list[i].date;
    }
    return null;
  }

  // A ticked item is reopened when one of its cards left Done after the item was ticked.
  // If someone ticks the item again by hand after that, it stays ticked.
  function shouldReopen(tickedAt, leftDoneAt) {
    return !!leftDoneAt && (!tickedAt || leftDoneAt > tickedAt);
  }

  function todoCardName(itemName, checklistName) {
    var level = parsePriority(itemName);
    var title = cleanTitle(itemName);
    var name = checklistName ? title + ' — ' + checklistName : title;
    return level ? withPriority(name, level) : name;
  }

  // TO DO card description: "[Epic name](epic url) / Checklist name".
  function todoCardDesc(epic, checklistName) {
    var title = String(epic.name || '').replace(/([[\]\\])/g, '\\$1');
    return '[' + title + '](' + epic.url + ') / ' + checklistName;
  }

  function byPos(a, b) { return (a.pos || 0) - (b.pos || 0); }

  // ---- "One card per checklist × person" (checklist cards) ----
  // Power-Up data "groups" on the epic: { groupKey(checklist, person): { s: shortLink of their checklist card,
  //   i: { itemKey(epic item): last 8 characters of the id of the item in that card } } }.
  // Separate TO DO cards stay in "links"; an item × person is never in both (see todo.js).
  var KID_SUFFIX = 8;

  function itemKey(itemId) { return String(itemId).slice(-10); }

  function kidSuffix(kidItemId) { return String(kidItemId).slice(-KID_SUFFIX); }

  // The item in a checklist card (matched by the end of its id).
  function findKidItem(checklists, suffix) {
    if (!suffix) return null;
    for (var i = 0; i < (checklists || []).length; i++) {
      var items = checklists[i].checkItems || [];
      for (var j = 0; j < items.length; j++) {
        if (String(items[j].id).slice(-KID_SUFFIX) === suffix) return items[j];
      }
    }
    return null;
  }

  // Key of a checklist × person → their checklist card (Power-Up data "groups" on the epic).
  function groupKey(checklistId, memberId) { return String(checklistId).slice(-10) + ':' + String(memberId).slice(-8); }

  // Where an item × person sits in a checklist card: { shortLink, suffix } or null.
  function kidEntry(groups, checklistId, memberId, itemId) {
    var g = (groups || {})[groupKey(checklistId, memberId)];
    var suffix = g && g.i && g.i[itemKey(itemId)];
    return suffix ? { shortLink: g.s, suffix: suffix } : null;
  }

  // Drops groups of checklists that are gone and entries of items that are gone.
  function pruneGroups(groups, existingChecklistIds, existingItemIds) {
    var cls = {}, items = {};
    existingChecklistIds.forEach(function (id) { cls[String(id).slice(-10)] = 1; });
    existingItemIds.forEach(function (id) { items[itemKey(id)] = 1; });
    var out = {};
    Object.keys(groups || {}).forEach(function (k) {
      var g = groups[k];
      if (!g || !cls[k.split(':')[0]]) return;
      var i = {};
      Object.keys(g.i || {}).forEach(function (ik) { if (items[ik]) i[ik] = g.i[ik]; });
      out[k] = { s: g.s, i: i };
    });
    return out;
  }

  // Checklist card name: "Epic name / Checklist name".
  // Positions for new cards (or checklist items) that keep the epic's order next to what is already there.
  // existing: [{ pos, rank }] — rank = the place in the epic (checklist, then item), null for anything not from it.
  // ranks: the new ones, in the order they are made. Each goes right above the closest later one from the epic,
  // else right below the closest earlier one, else at the top or bottom (mode) like before.
  function placeAmong(existing, ranks, mode) {
    var row = (existing || []).filter(function (e) { return Number(e.pos) > 0; })
      .map(function (e) { return { pos: Number(e.pos), rank: e.rank == null ? null : e.rank }; })
      .sort(function (a, b) { return a.pos - b.pos; });
    return (ranks || []).map(function (r) {
      var at = -1, after = false, best = null;
      row.forEach(function (e, i) { if (e.rank != null && e.rank > r && (best === null || e.rank < best || (e.rank === best && i < at))) { best = e.rank; at = i; } });
      if (at === -1) {
        best = null;
        row.forEach(function (e, i) { if (e.rank != null && e.rank <= r && (best === null || e.rank > best || (e.rank === best && i > at))) { best = e.rank; at = i; } });
        after = at !== -1;
      }
      var pos;
      if (at === -1) {
        if (mode === 'bottom') pos = (row.length ? row[row.length - 1].pos : 0) + 65536;
        else pos = row.length ? row[0].pos / 2 : 65536;
        at = mode === 'bottom' ? row.length : 0;
      } else if (after) {
        pos = at + 1 < row.length ? (row[at].pos + row[at + 1].pos) / 2 : row[at].pos + 65536;
        at = at + 1;
      } else {
        pos = at > 0 ? (row[at - 1].pos + row[at].pos) / 2 : row[at].pos / 2;
      }
      row.splice(at, 0, { pos: pos, rank: r });
      return pos;
    });
  }

  function kidCardName(epicName, checklistName) {
    return String(epicName || '').trim() + ' / ' + String(checklistName || '').trim();
  }

  // An item as it appears in a checklist card: the priority emoji first, no @mentions.
  // stripPoints (optional) removes "[n]" / "(n)": in the card, points live in Teamload data.
  function kidItemName(itemName, stripPoints) {
    var level = parsePriority(itemName);
    var title = cleanTitle(itemName);
    if (stripPoints) title = stripPoints(title);
    return level ? withPriority(title, level) : title;
  }

  // Ticks between the epic and the checklist cards: the latest change wins.
  //   epicDone  — the item is ticked in the epic;
  //   allDone   — every assignee is done (their item in a checklist card is ticked, or their TO DO card is in Done);
  //   h         — when things last happened (ISO strings or null):
  //               epicTick / epicUntick: the item in the epic; kidTick / kidUntick: its items in checklist cards.
  // Returns 'tick-epic' | 'untick-epic' | 'tick-kids' | 'untick-kids' | null.
  // Our own copies (ticking the cards after a tick in the epic, or the other way round) are changes in the
  // same direction, so they never undo each other.
  function tickDecision(epicDone, allDone, h) {
    h = h || {};
    if (epicDone === allDone) return null;
    if (!epicDone) {
      // Everyone ticked it in their cards; the epic was unticked by hand after that → the cards follow the epic.
      if (h.epicUntick && (!h.kidTick || h.epicUntick > h.kidTick)) return 'untick-kids';
      return 'tick-epic';
    }
    // Someone unticked their item after the epic was ticked → the epic reopens.
    if (h.kidUntick && (!h.epicTick || h.kidUntick > h.epicTick)) return 'untick-epic';
    // The epic was ticked by hand → the open items in the cards are ticked too.
    return 'tick-kids';
  }

  // The priority of a checklist card follows the checklist's priority. Its name is "Checklist", "Checklist / Epic"
  // (epic name in titles) or, for cards made before, "Epic / Checklist". The emoji is set in the checklist's part:
  // the part that reads like the checklist (checklistName), else the last part that isn't the epic (epicName),
  // else the last part. An emoji in the epic's name and the rest of the name, which people may edit, stay as they are.
  function bareTitle(x) { return withPriority(String(x || ''), 0).trim(); }
  function kidPart(parts, checklistName, epicName) {
    var cl = checklistName != null ? bareTitle(checklistName) : null, ep = epicName != null ? bareTitle(epicName) : null, i;
    if (cl) for (i = 0; i < parts.length; i++) if (bareTitle(parts[i]) === cl) return i;
    if (ep && parts.length > 1) for (i = parts.length - 1; i >= 0; i--) if (bareTitle(parts[i]) !== ep) return i;
    return parts.length - 1;
  }
  function withKidCardPriority(cardName, level, checklistName, epicName) {
    var parts = String(cardName || '').split(' / ');
    var i = kidPart(parts, checklistName, epicName);
    parts[i] = withPriority(parts[i], level);
    return parts.join(' / ');
  }
  function kidCardPriority(cardName, checklistName, epicName) {
    var parts = String(cardName || '').split(' / ');
    return parsePriority(parts[kidPart(parts, checklistName, epicName)]);
  }

  // A separate TO DO card "🔴 Item — Checklist": the item's priority lives before the last " — ",
  // the checklist's after it. Only the emoji changes; the rest of the name stays as it is.
  // With "epic name in titles" the name ends with " / Epic": that part is set aside first (epicName), so an epic
  // name with " — " in it doesn't move the split.
  function splitTodoName(name, epicName) {
    var s = String(name || ''), suffix = '';
    var ep = epicName != null ? ' / ' + bareTitle(epicName) : null;
    if (ep && ep.length > 3 && s.length > ep.length && s.slice(-ep.length) === ep) { suffix = ep; s = s.slice(0, -ep.length); }
    var i = s.lastIndexOf(' — ');
    return i === -1 ? { head: s, tail: null, suffix: suffix } : { head: s.slice(0, i), tail: s.slice(i + 3), suffix: suffix };
  }
  function todoCardItemPriority(name, epicName) { return parsePriority(splitTodoName(name, epicName).head); }
  function withTodoCardItemPriority(name, level, epicName) {
    var p = splitTodoName(name, epicName);
    return withPriority(p.head, level) + (p.tail === null ? '' : ' — ' + p.tail) + p.suffix;
  }
  // null when the name has no checklist part.
  function todoCardChecklistPriority(name, epicName) {
    var p = splitTodoName(name, epicName);
    return p.tail === null ? null : parsePriority(p.tail);
  }
  function withTodoCardChecklistPriority(name, level, epicName) {
    var p = splitTodoName(name, epicName);
    return p.tail === null ? String(name || '') : p.head + ' — ' + withPriority(p.tail, level) + p.suffix;
  }

  // The first line of a card made from an epic: "[Epic](https://trello.com/c/…) / Checklist". Its checklist
  // priority follows the epic; the rest of the description is left alone. null when the line isn't ours.
  var DESC_RE = /^\[[^\n]*\]\(https:\/\/trello\.com\/c\/[^)]*\) \/ /;
  function descChecklistPriority(desc) {
    var first = String(desc || '').split('\n')[0];
    return DESC_RE.test(first) ? kidCardPriority(first) : null;
  }
  function withDescChecklistPriority(desc, level) {
    var lines = String(desc || '').split('\n');
    if (!DESC_RE.test(lines[0])) return String(desc || '');
    lines[0] = withKidCardPriority(lines[0], level);
    return lines.join('\n');
  }

  // ---- Sprints: "SPRINT 48" lists hold the epics, "TO DO SP48" columns hold that sprint's tasks ----
  var SPRINT_RE = /(?:sprint|спринт|спрінт)\s*#?\s*(\d{1,4})/i;
  var SPRINT_TODO_RE = /^\s*to\s*-?\s*do\s*sp\s*(\d{1,4})\s*$/i;
  // The sprint number in a list name ("SPRINT 48" → 48), or null. A "TO DO SP48" column is not a sprint list.
  function sprintNumber(name) {
    if (sprintTodoNumber(name) !== null) return null;
    var m = SPRINT_RE.exec(String(name || ''));
    return m ? Number(m[1]) : null;
  }
  // "TO DO SP48" (also "To do SP 48", "TODO SP48") → 48, else null.
  function sprintTodoNumber(name) {
    var m = SPRINT_TODO_RE.exec(String(name || ''));
    return m ? Number(m[1]) : null;
  }
  function sprintTodoName(n) { return 'TO DO SP' + n; }

  // ---- Epic labels on new cards ----
  // The epic chooses which of its labels its new TO DO cards get: Power-Up data "labelsOff" on the epic lists the
  // label ids switched off, so a label added to the epic later is on for new cards.
  function cardLabelIds(labels, off) {
    off = Array.isArray(off) ? off : [];
    return (labels || []).map(function (l) { return l.id; }).filter(function (id) { return off.indexOf(id) === -1; });
  }
  // Trello's label colours (its names: green, green_light, green_dark, …): [background, text].
  var LABEL_HEX = {
    green: ['#4bce97', '#172b4d'], yellow: ['#f5cd47', '#172b4d'], orange: ['#fea362', '#172b4d'], red: ['#f87168', '#172b4d'],
    purple: ['#9f8fef', '#172b4d'], blue: ['#579dff', '#172b4d'], sky: ['#6cc3e0', '#172b4d'], lime: ['#94c748', '#172b4d'],
    pink: ['#e774bb', '#172b4d'], black: ['#8590a2', '#172b4d'],
    green_light: ['#baf3db', '#164b35'], yellow_light: ['#f8e6a0', '#533f04'], orange_light: ['#fedec8', '#702e00'], red_light: ['#ffd5d2', '#5d1f1a'],
    purple_light: ['#dfd8fd', '#352c63'], blue_light: ['#cce0ff', '#09326c'], sky_light: ['#c6edfb', '#164555'], lime_light: ['#d3f1a7', '#37471f'],
    pink_light: ['#fdd0ec', '#50253f'], black_light: ['#dcdfe4', '#172b4d'],
    green_dark: ['#1f845a', '#fff'], yellow_dark: ['#946f00', '#fff'], orange_dark: ['#c25100', '#fff'], red_dark: ['#c9372c', '#fff'],
    purple_dark: ['#6e5dc6', '#fff'], blue_dark: ['#0c66e4', '#fff'], sky_dark: ['#227d9b', '#fff'], lime_dark: ['#5b7f24', '#fff'],
    pink_dark: ['#ae4787', '#fff'], black_dark: ['#626f86', '#fff'],
  };
  function labelColors(color) { return LABEL_HEX[color] || ['#dcdfe4', '#172b4d']; }
  // How a status reads on chips and buttons: a sprint's column "TO DO SP49" is just "TO DO"; other names as they are.
  function statusName(listName) { return SPRINT_TODO_RE.test(String(listName || '')) ? 'TO DO' : String(listName || ''); }
  // Sprint numbers oldest → newest. Numbering starts again from 1 in a new year: a gap of more than 2
  // between numbers on the board means the low ones are the new year's ([1, 51, 52] → [51, 52, 1]).
  function sprintOrder(nums) {
    var a = (nums || []).filter(function (n, i, all) { return n !== null && all.indexOf(n) === i; }).sort(function (x, y) { return x - y; });
    var gap = 0, at = -1;
    for (var i = 0; i + 1 < a.length; i++) if (a[i + 1] - a[i] > gap) { gap = a[i + 1] - a[i]; at = i; }
    return gap > 2 ? a.slice(at + 1).concat(a.slice(0, at + 1)) : a;
  }
  // The TO DO columns of a board, oldest → newest: the "TO DO SP<n>" ones, or else the TO DO list from settings.
  function todoColumns(lists, cfg) {
    var cols = (lists || []).map(function (l) { return { id: l.id, name: l.name, n: sprintTodoNumber(l.name) }; })
      .filter(function (c) { return c.n !== null; });
    if (!cols.length) {
      var l = (lists || []).filter(function (x) { return cfg && x.id === cfg.todoListId; })[0];
      return l ? [{ id: l.id, name: l.name, n: null }] : [];
    }
    var order = sprintOrder(cols.map(function (c) { return c.n; }));
    return cols.sort(function (a, b) { return order.indexOf(a.n) - order.indexOf(b.n); });
  }
  // Is this list a TO DO list (the one from settings, or any "TO DO SP<n>")?
  function isTodoList(lists, cfg, listId) {
    if (!listId) return false;
    if (cfg && listId === cfg.todoListId) return true;
    var l = (lists || []).filter(function (x) { return x.id === listId; })[0];
    return !!l && sprintTodoNumber(l.name) !== null;
  }
  // The column the story points panel counts: the newest sprint's, unless the person picked an older one
  // while this was still the newest. saved = { id, newest } (member's private data "spList").
  function panelColumn(lists, cfg, saved) {
    var cols = todoColumns(lists, cfg);
    var newest = cols[cols.length - 1] || null;
    var col = newest;
    if (saved && newest && saved.newest === newest.id) col = cols.filter(function (c) { return c.id === saved.id; })[0] || newest;
    return { cols: cols, col: col, newest: newest };
  }

  // ---- Status of an item (TO DO / IN PROGRESS / DONE) ----

  // The "in progress" list: the board's list between the TO DO list and the first Done list
  // (preferring one named like "progress" / "doing"); null when the board has none.
  function progressListId(lists, cfg) {
    // Found by the column's name only, never by its place on the board: moving columns around changes nothing.
    // "In progress" wins over other names ("Doing", "WIP", "В роботі", "В процесі") if several are there.
    // No such column: null (the status menus then offer only TO DO and DONE).
    var ls = lists || [], done = (cfg && cfg.doneListIds) || [], todo = cfg && cfg.todoListId;
    // TO DO columns and Done lists are never "in progress", whatever they are called.
    var ok = function (l) { return l.id !== todo && done.indexOf(l.id) === -1 && sprintTodoNumber(l.name) === null && !l.closed; };
    var tests = [/in\s*-?\s*progress/i, /progress|doing|\bwip\b|[ву]\s+робот|[ву]\s+процес|викону|в\s+работе|в\s+процессе/i];
    for (var i = 0; i < tests.length; i++) {
      var hit = ls.filter(function (l) { return ok(l) && tests[i].test(l.name || ''); })[0];
      if (hit) return hit.id;
    }
    return null;
  }

  // An item in a card with a checklist has its own status: DONE when ticked (or when the whole card is in a
  // Done list), IN PROGRESS when marked so (Teamload data "st" on the card), else TO DO.
  function itemStatus(cardListId, item, inProgress, doneListIds) {
    if ((doneListIds || []).indexOf(cardListId) !== -1 || (item && item.state === 'complete')) return 'done';
    return inProgress ? 'prog' : 'todo';
  }

  // What changes when one item of a card with a checklist gets a new status. Other items keep theirs
  // (in a card that sits in Done they all count as done, so they get ticked).
  //   o = { listId, items: [{ id, state, prog }], itemId, status: 'todo'|'prog'|'done', todoListId, progListId, doneListIds }
  // Returns { items: [{ id, state, prog }] (all items, after the change), moveTo: list id or null }.
  // The card moves: to IN PROGRESS when an item starts and the card is in TO DO or Done; to Done when every
  // item is done; back to TO DO when an item of a card in Done is reopened as TO DO.
  function statusPlan(o) {
    var done = o.doneListIds || [], inDone = done.indexOf(o.listId) !== -1;
    var items = (o.items || []).map(function (it) {
      if (it.id === o.itemId) return { id: it.id, state: o.status === 'done' ? 'complete' : 'incomplete', prog: o.status === 'prog' };
      return { id: it.id, state: inDone ? 'complete' : it.state, prog: inDone || it.state === 'complete' ? false : !!it.prog };
    });
    var moveTo = null;
    if (o.status === 'done') {
      if (items.length && items.every(function (it) { return it.state === 'complete'; }) && !inDone) moveTo = done[0] || null;
    } else if (o.status === 'prog') {
      if (inDone || o.listId === o.todoListId) moveTo = o.progListId || null;
    } else if (inDone) {
      moveTo = o.todoListId || null;
    }
    if (moveTo === o.listId) moveTo = null;
    return { items: items, moveTo: moveTo };
  }

  // A task card that was moved out of Done while all its checklist items are still ticked (moving a card to Done
  // ticks them all): it is back in a TO DO column or In progress, so some statuses need changing by hand.
  // Epics (in sprint lists) and other lists never count.
  //   o = { listId, lists, cfg, total, checked }  (total / checked: checklist items, e.g. a card's badges)
  function leftDoneTicked(o) {
    var cfg = o.cfg || {}, done = cfg.doneListIds || [];
    if (!o.total || o.checked < o.total || !done.length || done.indexOf(o.listId) !== -1) return false;
    return isTodoList(o.lists, cfg, o.listId) || o.listId === progressListId(o.lists, cfg);
  }

  var Core = {
    PRIORITIES: PRIORITIES,
    leftDoneTicked: leftDoneTicked,
    NEXT_SPRINT: NEXT_SPRINT,
    prioRank: prioRank,
    byLevel: byLevel,
    parsePriority: parsePriority,
    stripPriority: stripPriority,
    withPriority: withPriority,
    parseMentions: parseMentions,
    cleanTitle: cleanTitle,
    resolveAssignees: resolveAssignees,
    allAssignees: allAssignees,
    sortByPriority: sortByPriority,
    sameOrder: sameOrder,
    sortMoves: sortMoves,
    linkKey: linkKey,
    pruneLinks: pruneLinks,
    isCardDone: isCardDone,
    isCardCancelled: isCardCancelled,
    isLinkAlive: isLinkAlive,
    lastState: lastState,
    lastTicked: lastTicked,
    lastLeftDone: lastLeftDone,
    shouldReopen: shouldReopen,
    todoCardName: todoCardName,
    todoCardDesc: todoCardDesc,
    byPos: byPos,
    itemKey: itemKey,
    kidSuffix: kidSuffix,
    findKidItem: findKidItem,
    groupKey: groupKey,
    kidEntry: kidEntry,
    pruneGroups: pruneGroups,
    kidCardName: kidCardName,
    kidItemName: kidItemName,
    placeAmong: placeAmong,
    tickDecision: tickDecision,
    withKidCardPriority: withKidCardPriority,
    kidCardPriority: kidCardPriority,
    todoCardItemPriority: todoCardItemPriority,
    withTodoCardItemPriority: withTodoCardItemPriority,
    todoCardChecklistPriority: todoCardChecklistPriority,
    withTodoCardChecklistPriority: withTodoCardChecklistPriority,
    descChecklistPriority: descChecklistPriority,
    withDescChecklistPriority: withDescChecklistPriority,
    progressListId: progressListId,
    sprintNumber: sprintNumber,
    sprintTodoNumber: sprintTodoNumber,
    sprintTodoName: sprintTodoName,
    statusName: statusName,
    cardLabelIds: cardLabelIds,
    labelColors: labelColors,
    sprintOrder: sprintOrder,
    todoColumns: todoColumns,
    isTodoList: isTodoList,
    panelColumn: panelColumn,
    itemStatus: itemStatus,
    statusPlan: statusPlan,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.EpicCore = Core;
})(this);
