/* global EpicCore, EpicAuth */
// Shared "TO DO cards" logic: loading the epic, link validity, creating cards.
// Used by the card-back section (section.js) and by the connector (client.js), which finishes its REST calls.
(function (root) {
  'use strict';
  var Core = root.EpicCore;

  function api(t, method, path, params) { return root.EpicAuth.request(t, method, path, params); }
  function P() { return root.EpicPoints; }

  // Teamload data on the epic ("links" and "groups" in card/shared): Trello keeps at most 4096 characters
  // for all of it, so a write that would not fit is refused with a clear message instead of failing half-way.
  var LIMIT = 4096;
  function fullError() {
    return new Error('This epic has no room left for Teamload data (Trello allows 4096 characters per card). ' +
      'Split the epic or remove finished checklists.');
  }
  // The epic marks its Teamload data with its own id ("epic"). A copy of an epic (Trello copies Power-Up data
  // with the card) sees another id there: it starts with no links instead of the original's cards.
  function claim(t, d) {
    if (d.mark === d.card.id) return Promise.resolve();
    var wipe = d.copied ? [t.set('card', 'shared', 'links', {}), t.set('card', 'shared', 'groups', {})] : [];
    return Promise.all(wipe.concat([t.set('card', 'shared', 'epic', d.card.id)])).then(function () { d.mark = d.card.id; d.copied = false; });
  }
  function readShared(t, d, key) {
    return d.copied ? Promise.resolve({}) : Promise.resolve(t.get('card', 'shared', key, {})).then(function (v) { return v || {}; });
  }

  // Switches one of the epic's labels on or off for its new cards.
  // The list of switched-off labels after a click on one (ids no longer on the epic are dropped).
  function labelsOffAfter(d, labelId) {
    var off = (d.labelsOff || []).slice(), i = off.indexOf(labelId);
    if (i === -1) off.push(labelId); else off.splice(i, 1);
    var onEpic = ((d.card && d.card.labels) || []).map(function (l) { return l.id; });
    return off.filter(function (id) { return onEpic.indexOf(id) !== -1; });
  }
  function saveLabelsOff(t, off) { return Promise.resolve(t.set('card', 'shared', 'labelsOff', off)); }
  function toggleCardLabel(t, d, labelId) {
    var off = (d.labelsOff || []).slice(), i = off.indexOf(labelId);
    if (i === -1) off.push(labelId); else off.splice(i, 1);
    // Ids of labels no longer on the epic are dropped.
    var onEpic = ((d.card && d.card.labels) || []).map(function (l) { return l.id; });
    off = off.filter(function (id) { return onEpic.indexOf(id) !== -1; });
    d.labelsOff = off;
    return Promise.resolve(t.set('card', 'shared', 'labelsOff', off));
  }

  // "Epic name in titles" (the checkbox in the "＋ Cards" menus): new cards of this epic end with " / Epic":
  // "Item — Checklist / Epic", and checklist cards "Checklist / Epic". Off (default): no epic name at all.
  // One choice per epic, for everyone.
  function setTitleEpic(t, d, on) {
    d.titleEpic = !!on;
    return Promise.resolve(t.set('card', 'shared', 'titleEpic', !!on));
  }
  function epicSuffix(d) {
    if (!d.titleEpic || !d.card || !d.card.name) return '';
    var epic = String(d.card.name).trim();
    var lead = Core.parsePriority(epic) ? epic.split(/\s+/)[0] : '';
    if (lead && epic.indexOf(lead) === 0) epic = epic.slice(lead.length).trim();
    return epic ? ' / ' + epic : '';
  }
  function newCardName(d, item, checklist) {
    return Core.todoCardName(item.name, checklist.name) + epicSuffix(d);
  }
  function newKidCardName(d, checklist) {
    return String(checklist.name || '').trim() + epicSuffix(d);
  }

  function setShared(t, key, value) {
    var keys = ['links', 'groups'];
    return Promise.all(keys.map(function (k) { return k === key ? value : t.get('card', 'shared', k, {}); })).then(function (vals) {
      var all = {};
      keys.forEach(function (k, i) { all[k] = vals[i]; });
      if (JSON.stringify(all).length > LIMIT - 100) throw fullError();
      return t.set('card', 'shared', key, value);
    }).catch(function (e) {
      if (e && /PluginData length/i.test(e.message || '')) throw fullError();
      throw e;
    });
  }

  // GET /batch for up to 10 routes per request; commas inside a route must be encoded.
  // Resolves with the responses in the same order (null for failed ones).
  function batch(t, routes) {
    var out = [];
    var chunks = [];
    for (var i = 0; i < routes.length; i += 10) chunks.push(i);
    return Promise.all(chunks.map(function (start) {
      var part = routes.slice(start, start + 10);
      return api(t, 'GET', '/batch', { urls: part.join(',') }).then(function (res) {
        part.forEach(function (r, j) { var x = res && res[j]; out[start + j] = (x && x['200']) || null; });
      });
    })).then(function () { return out; });
  }

  function q(params) {
    return '?' + Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  }

  // Linked TO DO cards, only the fields the Power-Up needs (≈10× less data than full cards).
  function fetchCards(t, shortLinks) {
    var routes = shortLinks.map(function (s) { return '/cards/' + s + q({ fields: 'name,idList,closed,idMembers,desc' }); });
    return batch(t, routes).then(function (res) {
      var out = {};
      shortLinks.forEach(function (s, i) { out[s] = res[i]; });
      return out;
    });
  }

  // List moves of several cards in one request: [[actions of card 1], [actions of card 2], …].
  function moveHistory(t, cardIds) {
    return batch(t, cardIds.map(function (id) {
      return '/cards/' + id + '/actions' + q({ filter: 'updateCard:idList', limit: 50, fields: 'date,data' });
    })).then(function (res) { return res.map(function (r) { return r || []; }); });
  }

  // People's checklist cards ("one card per checklist × person"), with their checklists and custom fields.
  function fetchKids(t, shortLinks) {
    var routes = shortLinks.map(function (s) {
      return '/cards/' + s + q({ fields: 'name,idList,closed,idMembers,shortLink,desc', checklists: 'all', checklist_fields: 'name,pos', customFieldItems: 'true' });
    });
    return batch(t, routes).then(function (res) {
      var out = {};
      shortLinks.forEach(function (s, i) {
        var c = res[i];
        if (c) {
          (c.checklists || []).sort(Core.byPos);
          (c.checklists || []).forEach(function (cl) { (cl.checkItems || []).sort(Core.byPos); });
        }
        out[s] = c;
      });
      return out;
    });
  }

  var recentLinks = {};  // linkKey -> shortLink of separate cards created from this page

  function unique(list) { return list.filter(function (v, i, a) { return v && a.indexOf(v) === i; }); }

  // Everything needed to render the section or add cards: the epic, its checklists,
  // board members and lists, settings, item → card links and the linked cards themselves.
  function load(t) {
    return Promise.all([
      t.card('id', 'name', 'url', 'shortLink', 'idList', 'labels'),
      t.board('id', 'members', 'customFields'),
      t.member('id', 'username', 'fullName'),
      t.lists('id', 'name'),
      t.get('board', 'shared', 'cfg', {}),
      t.get('card', 'shared', 'links', {}),
      t.get('card', 'shared', 'groups', {}),
      t.get('card', 'shared', 'epic'),
      t.get('card', 'shared', 'labelsOff'),
      t.get('card', 'shared', 'titleEpic'),
    ]).then(function (r) {
      var cfg = r[4] || {};
      // The TO DO list never counts as done, even if it was ticked under "Done lists" in older settings.
      cfg.doneListIds = (cfg.doneListIds || []).filter(function (id) { return id !== cfg.todoListId; });
      var d = { card: r[0], board: r[1], me: r[2], lists: r[3], cfg: cfg, links: r[5] || {}, groups: r[6] || {}, mark: r[7] || null,
        labelsOff: Array.isArray(r[8]) ? r[8] : [], titleEpic: r[9] === true };
      // A copy of another epic: its links and groups belong to the original.
      d.copied = !!d.mark && d.mark !== d.card.id;
      // The original's Teamload data as it was copied (who had which card): used once to tidy the copy.
      if (d.copied) { d.copiedFrom = d.mark; d.copiedShared = { links: d.links, groups: d.groups }; d.links = {}; d.groups = {}; }
      else if (!d.mark && (Object.keys(d.links).length || Object.keys(d.groups).length)) claim(t, d).catch(function () {});
      // Cards made from this page a moment ago: Trello's Power-Up data can lag right after a write.
      Object.keys(recentLinks).forEach(function (k) { if (!d.links[k]) d.links[k] = recentLinks[k]; });
      d.field = cfg.sp && cfg.sp.on && P() ? P().findField((r[1] || {}).customFields, cfg) : null;
      d.listName = {};
      d.lists.forEach(function (l) { d.listName[l.id] = l.name; });
      // The epic's sprint ("SPRINT 48" → 48): its tasks go to the column "TO DO SP48" (made when first needed).
      // An epic outside a sprint list uses the TO DO list from settings.
      d.sprint = Core.sprintNumber(d.listName[d.card.idList]);
      d.todo = resolveTodo(d);
      var shortLinks = unique(Object.keys(d.links).map(function (k) { return d.links[k]; }));
      var kidLinks = unique(Object.keys(d.groups).map(function (k) { return d.groups[k] && d.groups[k].s; }));
      // All requests at once: the links are already known from the Power-Up data.
      return Promise.all([
        api(t, 'GET', '/cards/' + d.card.id + '/checklists', {
          checkItems: 'all',
          checkItem_fields: 'name,state,pos,due,idMember',
          fields: 'name,pos',
        }),
        fetchCards(t, shortLinks),
        kidLinks.length ? fetchKids(t, kidLinks) : {},
      ]).then(function (res) {
        var checklists = res[0];
        checklists.sort(Core.byPos);
        checklists.forEach(function (cl) { cl.checkItems.sort(Core.byPos); });
        d.checklists = checklists;
        d.linked = res[1];
        // A copy of an epic (a new sprint): done items stay behind and "Next sprint" items start without it.
        if (d.copied) return cleanCopy(t, d).then(function () { return claim(t, d); }).catch(function () {}).then(function () { return res; });
        return res;
      }).then(function (res) {
        d.kids = res[2];
        d.alive = aliveLinks(d);
        // Which items of people's checklist cards are IN PROGRESS (Teamload data "st" on each card).
        var kl = Object.keys(d.kids || {}).filter(function (s) { return d.kids[s]; });
        return Promise.all(kl.map(function (s) {
          return Promise.resolve(t.get(d.kids[s].id, 'shared', 'st', {})).then(function (st) { d.kids[s].st = st || {}; }, function () { d.kids[s].st = {}; });
        })).then(function () { return d; });
      });
    });
  }


  // A copy of an epic — copied on its own or with the whole sprint column, which is how a new sprint starts —
  // is tidied once, the first time it is opened (then it is claimed, so never again):
  //   done items are not carried over (ticked in the original — Trello's copy unticks them all — or in the copy;
  //   deleted from the copy; a checklist left with nothing in it stays, empty);
  //   an item whose people all finished their cards in the original counts as done, even if it wasn't ticked;
  //   an item some of whose people finished: those people's @tags come off, the others stay, the item stays;
  //   someone who had a card for an item without being @tagged in it (and didn't finish) gets the @tag written in;
  //   items and checklists marked "Next sprint" (↪️ NS) lose the mark: this is that sprint.
  // The original epic is not touched. Requests that fail (someone else tidied it a moment ago) are ignored.
  function stripTags(name, users) {
    users.forEach(function (u) {
      var re = new RegExp('(^|[\\s(,;])@' + u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'g');
      name = name.replace(re, '$1');
    });
    return name.replace(/\(\s*[,;]?\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  }
  // Who finished their part of each item of the copy, judged in the original (its cards and people's checklist
  // cards): { copy item id: { done: [usernames], all: true when everyone on it finished } }.
  function doneInOriginal(t, d) {
    var orig = d.copiedFrom, doneLists = d.cfg.doneListIds || [];
    if (!orig) return Promise.resolve({});
    return Promise.all([
      api(t, 'GET', '/cards/' + orig + '/checklists', { checkItems: 'all', checkItem_fields: 'name,state,pos,idMember', fields: 'name,pos' }),
      api(t, 'GET', '/cards/' + orig + '/pluginData').catch(function () { return null; }),
    ]).then(function (r) {
      var ocl = (r[0] || []).slice().sort(Core.byPos), shared = d.copiedShared || { links: {}, groups: {} };
      ocl.forEach(function (cl) { (cl.checkItems || []).sort(Core.byPos); });
      (r[1] || []).forEach(function (row) {
        try { var v = JSON.parse((row && row.value) || '{}'); if (v.epic === orig) shared = { links: v.links || {}, groups: v.groups || {} }; } catch (e) { /* not ours */ }
      });
      // Pair the copy's checklists and items with the original's: same place and name (a copy keeps both).
      var pairs = [], usedCl = {};
      d.checklists.forEach(function (cl, ci) {
        var o = ocl[ci] && ocl[ci].name === cl.name && !usedCl[ci] ? ci : -1;
        if (o === -1) ocl.some(function (x, j) { if (!usedCl[j] && x.name === cl.name) { o = j; return true; } return false; });
        if (o === -1) return;
        usedCl[o] = 1;
        var oItems = ocl[o].checkItems || [], usedIt = {};
        cl.checkItems.forEach(function (it, ii) {
          var k = oItems[ii] && oItems[ii].name === it.name && !usedIt[ii] ? ii : -1;
          if (k === -1) oItems.some(function (x, j) { if (!usedIt[j] && x.name === it.name) { k = j; return true; } return false; });
          if (k === -1) return;
          usedIt[k] = 1;
          pairs.push({ copy: it, orig: oItems[k], origCl: ocl[o] });
        });
      });
      var cardLinks = [], kidLinks = [];
      pairs.forEach(function (p) {
        p.people = Core.allAssignees(p.orig, d.board.members, shared.links).filter(function (a) { return !a.unknown; });
        p.people.forEach(function (a) {
          var sl = shared.links[Core.linkKey(p.orig.id, a.id)];
          if (sl) cardLinks.push(sl);
          var e = Core.kidEntry(shared.groups, p.origCl.id, a.id, p.orig.id);
          if (e) kidLinks.push(e.shortLink);
        });
      });
      return Promise.all([fetchCards(t, unique(cardLinks)), kidLinks.length ? fetchKids(t, unique(kidLinks)) : {}]).then(function (res) {
        var out = {};
        pairs.forEach(function (p) {
          var done = p.people.filter(function (a) {
            var c = res[0][shared.links[Core.linkKey(p.orig.id, a.id)]];
            if (c && Core.isCardDone(c, doneLists) && (c.idMembers || []).indexOf(a.id) !== -1) return true;
            var e = Core.kidEntry(shared.groups, p.origCl.id, a.id, p.orig.id), k = e && res[1][e.shortLink];
            if (!k || !Core.isLinkAlive(k, a.id, doneLists)) return false;   // an archived (cancelled) checklist card doesn't count
            if (Core.isCardDone(k, doneLists)) return true;
            var ki = Core.findKidItem(k.checklists, e.suffix);
            return !!ki && ki.state === 'complete';
          });
          // Someone with a card for the item but no @tag in its text (the tag was erased by hand): the copy has no
          // card links, so unless they finished, their @tag is written in, or they'd vanish from the item.
          var add = p.people.filter(function (a) { return a.taken && done.indexOf(a) === -1; }).map(function (a) { return a.username; });
          // Trello's copy unticks every item: whether it was done comes from the original.
          out[p.copy.id] = { done: done.map(function (a) { return a.username; }), add: add,
            all: !!p.people.length && done.length === p.people.length, ticked: p.orig.state === 'complete' };
        });
        return out;
      });
    }).catch(function () { return {}; });
  }
  function cleanCopy(t, d) {
    var ns = Core.NEXT_SPRINT;
    return doneInOriginal(t, d).then(function (fin) {
      var jobs = [];
      d.checklists = d.checklists.filter(function (cl) {
        var gone = function (it) { return it.state === 'complete' || (fin[it.id] && (fin[it.id].all || fin[it.id].ticked)); };
        var keep = cl.checkItems.filter(function (it) { return !gone(it); });
        cl.checkItems.forEach(function (it) {
          if (gone(it)) jobs.push(['DELETE', '/cards/' + d.card.id + '/checkItem/' + it.id]);
        });
        cl.checkItems = keep;
        keep.forEach(function (it) {
          var name = it.name;
          if (fin[it.id] && fin[it.id].done.length) name = stripTags(name, fin[it.id].done);
          if (fin[it.id] && fin[it.id].add.length) name = name.replace(/\s+$/, '') + ' @' + fin[it.id].add.join(' @');
          if (Core.parsePriority(name) === ns) name = Core.stripPriority(name);
          if (name === it.name) return;
          it.name = name;
          jobs.push(['PUT', '/cards/' + d.card.id + '/checkItem/' + it.id, { name: name }]);
        });
        if (Core.parsePriority(cl.name) === ns) {
          cl.name = Core.stripPriority(cl.name);
          jobs.push(['PUT', '/checklists/' + cl.id, { name: cl.name }]);
        }
        return true;
      });
      // One request at a time: Trello loses or garbles changes to items of one card sent all at once
      // (seen live: a rename lost, a name left with "@:<member id>" in it).
      return jobs.reduce(function (p, j) {
        return p.then(function () { return api(t, j[0], j[1], j[2]).catch(function () {}); });
      }, Promise.resolve());
    });
  }

  // A link counts only while its card exists, isn't cancelled (archived outside Done) and the
  // person is still a member of the card. Otherwise the item is "＋ TO DO" for them again.
  function linkedCard(d, itemId, memberId) {
    var sl = d.links[Core.linkKey(itemId, memberId)];
    var c = sl ? d.linked[sl] || null : null;
    return Core.isLinkAlive(c, memberId, d.cfg.doneListIds) ? c : null;
  }

  // Where an item × person is:
  //   { kind: 'card', card }             a separate TO DO card (Power-Up data "links");
  //   { kind: 'kid', card, item }        an item in their checklist card (Power-Up data "groups");
  //   null                               nowhere yet (or the card is gone, cancelled, or they left it).
  function linkInfo(d, itemId, memberId) {
    var c = linkedCard(d, itemId, memberId);
    if (c) return { kind: 'card', card: c };
    var f = findItem(d, itemId);
    var e = f && Core.kidEntry(d.groups, f.checklist.id, memberId, itemId);
    var k = e && (d.kids || {})[e.shortLink];
    if (!k || !Core.isLinkAlive(k, memberId, d.cfg.doneListIds)) return null;
    var it = Core.findKidItem(k.checklists, e.suffix);
    return it ? { kind: 'kid', card: k, item: it } : null;
  }

  // Links that are still alive, separate cards and checklist cards alike. "Assign to me" takers are
  // derived from these, so someone who removed themselves from the card is no longer shown on the item.
  function aliveLinks(d) {
    var out = {};
    d.checklists.forEach(function (cl) {
      cl.checkItems.forEach(function (it) {
        (d.board.members || []).forEach(function (m) {
          var k = Core.linkKey(it.id, m.id);
          if (linkInfo(d, it.id, m.id)) out[k] = d.links[k] || 'checklist card';
        });
      });
    });
    return out;
  }

  // The person's checklist card for this checklist, if new items can still go there:
  // it exists, isn't archived or in a Done list, and the person is still on it.
  function groupCard(d, checklistId, memberId) {
    var g = d.groups[Core.groupKey(checklistId, memberId)];
    var c = g && (d.kids || {})[g.s];
    if (!c || c.closed || Core.isCardDone(c, d.cfg.doneListIds) || (c.idMembers || []).indexOf(memberId) === -1) return null;
    return c;
  }

  function findItem(d, itemId) {
    for (var i = 0; i < d.checklists.length; i++) {
      var cl = d.checklists[i];
      for (var j = 0; j < cl.checkItems.length; j++) {
        if (cl.checkItems[j].id === itemId) return { item: cl.checkItems[j], checklist: cl };
      }
    }
    return null;
  }

  // Open items × board-member assignees of one checklist that have no card yet (neither a separate
  // TO DO card nor an item in their checklist card).
  function pendingInChecklist(d, cl) {
    var out = [];
    var clNext = Core.parsePriority(cl.name) === Core.NEXT_SPRINT;
    cl.checkItems.forEach(function (it) {
      if (it.state === 'complete') return;
      // ↪️ NS (next sprint), on the item or on its checklist (unless the item has its own priority): not now.
      var own = Core.parsePriority(it.name);
      if (own === Core.NEXT_SPRINT || (!own && clNext)) return;
      Core.allAssignees(it, d.board.members, d.alive).forEach(function (a) {
        if (!a.unknown && !linkInfo(d, it.id, a.id)) out.push({ item: it, checklist: cl, memberId: a.id });
      });
    });
    return out;
  }

  // "＋ My cards": the open items of this checklist where the person is an assignee and that have no card yet.
  function myPending(d, cl, memberId) {
    return pendingInChecklist(d, cl).filter(function (j) { return j.memberId === memberId; });
  }

  function resolveTodo(d) {
    if (d.sprint === null) return d.cfg.todoListId || null;
    var col = (d.lists || []).filter(function (l) { return Core.sprintTodoNumber(l.name) === d.sprint; })[0];
    return col ? col.id : null;
  }
  function isTodo(d, listId) { return Core.isTodoList(d.lists, d.cfg, listId); }

  function todoListError(d) {
    return d.todo || d.sprint !== null ? null : new Error('Choose the TO DO list in settings (⚙) first.');
  }

  function boardLists(t, d) {
    return api(t, 'GET', '/boards/' + d.board.id + '/lists', { fields: 'name,pos,closed', filter: 'open' });
  }

  // The epic's TO DO column; for a sprint epic it is created when first needed: "TO DO SP48", to the right of
  // DONE (after the TO DO SP columns already there). If two people make it at once, the older one is kept.
  function ensureTodo(t, d) {
    if (d.todo) return Promise.resolve(d.todo);
    var err = todoListError(d);
    if (err) return Promise.reject(err);
    if (d.making) return d.making;
    var n = d.sprint, done = d.cfg.doneListIds || [];
    var mine = function (ls) {
      return (ls || []).filter(function (l) { return !l.closed && Core.sprintTodoNumber(l.name) === n; })
        .sort(function (a, b) { return a.id < b.id ? -1 : 1; })[0] || null;
    };
    d.making = boardLists(t, d).then(function (ls) {
      var have = mine(ls);
      if (have) return have;
      var anchors = ls.filter(function (l) { return done.indexOf(l.id) !== -1 || Core.sprintTodoNumber(l.name) !== null; })
        .map(function (l) { return Number(l.pos); });
      var at = anchors.length ? Math.max.apply(null, anchors) : null;
      var after = at === null ? [] : ls.map(function (l) { return Number(l.pos); }).filter(function (p) { return p > at; }).sort(function (a, b) { return a - b; });
      var pos = at === null ? 'bottom' : after.length ? (at + after[0]) / 2 : 'bottom';
      return api(t, 'POST', '/lists', { name: Core.sprintTodoName(n), idBoard: d.board.id, pos: pos }).then(function (made) {
        return boardLists(t, d).then(function (ls2) {
          var first = mine(ls2) || made;
          if (first.id !== made.id) api(t, 'PUT', '/lists/' + made.id + '/closed', { value: true }).catch(function () {});
          return first;
        }, function () { return made; });
      });
    }).then(function (l) {
      d.making = null;
      // A new sprint's TO DO column: the repeating cards due in this sprint go in with the first card.
      if (root.EpicRepeat) root.EpicRepeat.run(t, n, l.id).catch(function () {});
      d.todo = l.id;
      d.listName[l.id] = l.name;
      if (!d.lists.some(function (x) { return x.id === l.id; })) d.lists.push({ id: l.id, name: l.name });
      return l.id;
    }, function (e) { d.making = null; throw e; });
    return d.making;
  }

  function itemIds(d) {
    var ids = [];
    d.checklists.forEach(function (cl) { cl.checkItems.forEach(function (it) { ids.push(it.id); }); });
    return ids;
  }

  // The epic's Teamload data as Trello has it now (REST), not the copy this page got when it opened: in a tab
  // left open that copy can be hours or days old, and writing it back dropped the links others had saved since
  // (people's cards then showed as "＋ To do" again and got made twice). Null when it can't be read.
  function freshShared(t, d) {
    return api(t, 'GET', '/cards/' + d.card.id + '/pluginData').then(function (rows) {
      var mine = null;
      (rows || []).forEach(function (r) {
        var v;
        try { v = JSON.parse((r && r.value) || '{}'); } catch (e) { return; }
        if (v && v.epic === d.card.id) mine = v;
      });
      return mine;
    }, function () { return null; });
  }
  function readFresh(t, d, key) {
    if (d.copied) return Promise.resolve({});
    return freshShared(t, d).then(function (v) { return v ? (v[key] || {}) : readShared(t, d, key); });
  }
  // Writes of "links" and "groups" from this page go one after another: two at once would each start
  // from the same data and the second would drop what the first added.
  var writeQ = Promise.resolve();
  function queued(fn) {
    var p = writeQ.then(fn, fn);
    writeQ = p.catch(function () {});
    return p;
  }

  function saveLinks(t, d, newLinks) {
    if (!Object.keys(newLinks).length) return Promise.resolve();
    return queued(function () {
      return claim(t, d).then(function () { return readFresh(t, d, 'links'); }).then(function (links) {
        // Cards made from this page a moment ago, in case Trello's data doesn't have them yet.
        Object.keys(recentLinks).forEach(function (k) { if (!links[k]) links[k] = recentLinks[k]; });
        Object.keys(newLinks).forEach(function (k) { links[k] = newLinks[k]; });
        links = Core.pruneLinks(links, itemIds(d));
        d.links = links;
        return setShared(t, 'links', links);
      });
    });
  }

  // Records items added to a person's checklist card: groups[checklist × person] = { s: card, i: { item: suffix } }.
  // A new card for the same checklist × person replaces the old one (that one is done, archived or left).
  function saveGroup(t, d, gk, shortLink, entries) {
    return queued(function () {
      return claim(t, d).then(function () { return readFresh(t, d, 'groups'); }).then(function (groups) {
        var g = groups[gk];
        if (!g || g.s !== shortLink) g = { s: shortLink, i: {} };
        Object.keys(entries || {}).forEach(function (k) { g.i[k] = entries[k]; });
        groups[gk] = g;
        groups = Core.pruneGroups(groups, d.checklists.map(function (cl) { return cl.id; }), itemIds(d));
        d.groups = groups;
        return setShared(t, 'groups', groups);
      });
    });
  }

  // Links lost before the fix above: a person tagged on an item, with no link for it, whose own card is still
  // there — made from this epic (its description links here), for this checklist, with the item's text in its
  // name — gets that card back instead of "＋ To do" (and no second card). Found with Trello search, at most
  // once in 10 minutes per epic and for at most 8 items. Resolves with true when links were restored.
  var healedAt = {};
  function descChecklist(desc) {
    var m = String(desc || '').match(/\)\s*\/\s*([^\n]*)$/m);
    return m ? m[1].trim() : '';
  }
  function healLinks(t, d) {
    if (d.copied || !d.card.shortLink || !d.board || !d.board.id) return Promise.resolve(false);
    if (Date.now() - (healedAt[d.card.id] || 0) < 600000) return Promise.resolve(false);
    healedAt[d.card.id] = Date.now();
    var want = [];
    d.checklists.forEach(function (cl) {
      cl.checkItems.forEach(function (it) {
        var ms = Core.allAssignees(it, d.board.members, d.alive).filter(function (a) {
          return !a.unknown && !d.links[Core.linkKey(it.id, a.id)] && !linkInfo(d, it.id, a.id);
        });
        if (ms.length && Core.cleanTitle(it.name)) want.push({ item: it, checklist: cl, members: ms.map(function (a) { return a.id; }) });
      });
    });
    want = want.slice(0, 8);
    if (!want.length) return Promise.resolve(false);
    var used = {}, nl = {}, tag = '/c/' + d.card.shortLink;
    Object.keys(d.links).forEach(function (k) { used[d.links[k]] = 1; });
    var newest = function (a, b) { return a.id < b.id ? 1 : -1; };
    return Promise.all(want.map(function (w) {
      var title = Core.cleanTitle(w.item.name);
      var words = title.replace(/["]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
      return api(t, 'GET', '/search', {
        query: '"' + words + '"', idBoards: d.board.id, modelTypes: 'cards', partial: 'false', cards_limit: 50,
        card_fields: 'name,desc,idMembers,idList,closed,shortLink',
      }).then(function (res) {
        var cards = ((res && res.cards) || []).filter(function (c) {
          return String(c.desc || '').indexOf(tag) !== -1 && descChecklist(c.desc) === String(w.checklist.name || '').trim() &&
            Core.cleanTitle(c.name).indexOf(title) === 0;
        }).sort(newest);
        w.members.forEach(function (mid) {
          var c = cards.filter(function (x) {
            return !used[x.shortLink] && Core.isLinkAlive(x, mid, d.cfg.doneListIds);
          })[0];
          if (!c) return;
          used[c.shortLink] = 1;
          nl[Core.linkKey(w.item.id, mid)] = c.shortLink;
          d.linked = d.linked || {};
          d.linked[c.shortLink] = c;
        });
      }, function () {});
    })).then(function () {
      if (!Object.keys(nl).length) return false;
      return saveLinks(t, d, nl).then(function () { d.alive = aliveLinks(d); return true; });
    });
  }

  // The epic's labels a new card gets (all of them, or those chosen in the TASKS section), as Trello's idLabels.
  function newCardLabels(d) {
    var ids = Core.cardLabelIds((d.card && d.card.labels) || [], d.labelsOff);
    return ids.length ? ids.join(',') : undefined;
  }

  // Creates one TO DO card for (item, member); resolves with its shortLink.
  // Nothing is attached to the card (Trello then shows no Attachments section): the epic is linked from the description.
  function createTodoCard(t, d, item, checklist, memberId, pos) {
    return api(t, 'POST', '/cards', {
      idList: d.todo,
      name: newCardName(d, item, checklist),
      desc: Core.todoCardDesc(d.card, checklist.name),
      idMembers: memberId,
      due: item.due || undefined,
      idLabels: newCardLabels(d),
      pos: pos != null ? pos : (d.cfg.position === 'bottom' ? 'bottom' : 'top'),
    }).then(function (created) {
      // Known at once, so a next job on this page (or a refresh with lagging data) doesn't add it again.
      d.linked = d.linked || {};
      d.linked[created.shortLink] = { id: created.id, shortLink: created.shortLink, name: created.name || '', idList: d.todo,
        closed: false, idMembers: [memberId], desc: created.desc || '' };
      recentLinks[Core.linkKey(item.id, memberId)] = created.shortLink;
      return created.shortLink;
    });
  }

  // The place of an item or a checklist in the epic: checklists in order, items in order inside each.
  function epicRanks(d) {
    var items = {}, lists = {};
    d.checklists.forEach(function (cl, ci) {
      lists[Core.itemKey(cl.id)] = ci * 10000;
      cl.checkItems.forEach(function (it, ii) { items[Core.itemKey(it.id)] = ci * 10000 + ii + 1; });
    });
    return { items: items, lists: lists };
  }
  function itemRank(d, itemId) { var r = epicRanks(d).items[Core.itemKey(itemId)]; return r == null ? 0 : r; }
  function checklistRank(d, checklistId) { var r = epicRanks(d).lists[Core.itemKey(checklistId)]; return r == null ? 0 : r; }

  // Positions for new cards (ranks = their places in the epic) in the TO DO list: next to this epic's cards
  // already there, in the epic's order, even when the cards are created in parallel or one chip at a time.
  // Resolves with null if the list can't be read (then cards go one by one).
  function positionsFor(t, d, ranks) {
    return api(t, 'GET', '/lists/' + d.todo + '/cards', { fields: 'pos,shortLink' }).then(function (cards) {
      var er = epicRanks(d), bySl = {};
      var links = {};
      Object.keys(recentLinks).forEach(function (k) { links[k] = recentLinks[k]; });
      Object.keys(d.links || {}).forEach(function (k) { links[k] = d.links[k]; });
      Object.keys(links).forEach(function (k) {
        var r = er.items[String(k).split(':')[0]];
        if (r != null && (bySl[links[k]] == null || r < bySl[links[k]])) bySl[links[k]] = r;
      });
      Object.keys(d.groups || {}).forEach(function (gk) {
        var g = d.groups[gk], r = er.lists[String(gk).split(':')[0]];
        if (g && r != null && bySl[g.s] == null) bySl[g.s] = r;
      });
      Object.keys(recentKidCard).forEach(function (gk) {
        var r = er.lists[String(gk).split(':')[0]];
        if (r != null && bySl[recentKidCard[gk].shortLink] == null) bySl[recentKidCard[gk].shortLink] = r;
      });
      var existing = (cards || []).map(function (c) { return { pos: c.pos, rank: bySl[c.shortLink] == null ? null : bySl[c.shortLink] }; });
      return Core.placeAmong(existing, ranks, d.cfg.position === 'bottom' ? 'bottom' : 'top');
    }, function () { return null; });
  }

  function addToTodo(t, d, itemId, memberId) {
    var f = findItem(d, itemId);
    if (!f) return Promise.reject(new Error('Item not found. Refresh the block (⟳).'));
    return ensureTodo(t, d).then(function () {
      return positionsFor(t, d, [itemRank(d, itemId)]);
    }).then(function (pos) {
      return createTodoCard(t, d, f.item, f.checklist, memberId, pos ? pos[0] : null);
    }).then(function (shortLink) {
      var nl = {};
      nl[Core.linkKey(itemId, memberId)] = shortLink;
      return saveLinks(t, d, nl);
    });
  }

  // Creates cards for a list of jobs from pendingInChecklist(); resolves with the number created.
  // Up to 3 cards are created at a time; onProgress(done, total) is called after every card.
  function addMany(t, d, jobs, onProgress) {
    var err = todoListError(d);
    if (err) return Promise.reject(err);
    if (!jobs.length) return Promise.resolve(0);
    if (!d.todo) return ensureTodo(t, d).then(function () { return addMany(t, d, jobs, onProgress); });
    var unsaved = {};
    var saving = Promise.resolve();
    var n = 0;
    // Link saves run one after another, so parallel cards don't overwrite each other's links.
    function flush() {
      var nl = unsaved;
      unsaved = {};
      saving = saving.then(function () { return saveLinks(t, d, nl); });
      return saving;
    }
    // The epic's order: checklist, then item (the jobs of "All cards" come checklist by checklist anyway).
    var list0 = jobs.slice().sort(function (a, b) { return itemRank(d, a.item.id) - itemRank(d, b.item.id); });
    return positionsFor(t, d, list0.map(function (j) { return itemRank(d, j.item.id); })).then(function (pos) {
      var list = list0;
      var width = 3;
      if (!pos) {
        // No positions: one by one; with "top" placement in reverse to keep the checklist order.
        width = 1;
        if (d.cfg.position !== 'bottom') list.reverse();
      }
      var next = 0;
      var failed = null;
      function worker() {
        if (failed || next >= list.length) return Promise.resolve();
        var i = next++;
        var j = list[i];
        return createTodoCard(t, d, j.item, j.checklist, j.memberId, pos ? pos[i] : null).then(function (shortLink) {
          unsaved[Core.linkKey(j.item.id, j.memberId)] = shortLink;
          n++;
          if (onProgress) onProgress(n, list.length);
          // Save links in small batches, so nothing is lost if the board is closed half-way.
          if (n % 5 === 0) flush();
          return worker();
        }, function (e) { failed = failed || e; });
      }
      var workers = [];
      for (var w = 0; w < Math.min(width, list.length); w++) workers.push(worker());
      return Promise.all(workers).then(function () {
        return flush().then(function () {
          if (failed) throw failed;
          return n;
        });
      });
    });
  }

  // ---- "One card per checklist × person" (checklist cards) ----

  // Creates the person's checklist card for this checklist: "Epic / Checklist" in the TO DO list, the person
  // as its member, the epic in its description. It is recorded and marked at once, so a second click adds to it.
  function createKidCard(t, d, cl, memberId, pos) {
    return api(t, 'POST', '/cards', {
      idList: d.todo,
      name: newKidCardName(d, cl),
      desc: Core.todoCardDesc(d.card, cl.name),
      idMembers: memberId,
      idLabels: newCardLabels(d),
      pos: pos != null ? pos : (d.cfg.position === 'bottom' ? 'bottom' : 'top'),
    }).then(function (created) {
      var c = { id: created.id, shortLink: created.shortLink, name: created.name, desc: created.desc || '', idList: d.todo,
        closed: false, idMembers: [memberId], checklists: [], customFieldItems: [] };
      d.kids = d.kids || {};
      d.kids[c.shortLink] = c;
      recentKidCard[Core.groupKey(cl.id, memberId)] = c;
      return Promise.all([
        // The card knows its epic: its TASKS section is not shown and it is estimated item by item.
        Promise.resolve(t.set(c.id, 'shared', 'kid', d.card.id)).catch(function () {}),
        saveGroup(t, d, Core.groupKey(cl.id, memberId), c.shortLink, {}),
      ]).then(function () { return c; });
    });
  }

  // The checklist in a person's card that takes the epic's items: the one named like the epic's checklist,
  // else the first one, else a new one.
  function bareName(n) { return Core.withPriority(n, 0).trim(); }

  function kidChecklist(t, card, cl) {
    var list = (card.checklists || []).filter(function (x) { return x.name === cl.name; })[0] || (card.checklists || [])[0];
    // Read its items afresh: the card as this page loaded it may be a moment old (another tab or run just added
    // items), and both the "already there" check and the epic's order need what is really there now.
    if (list) {
      return api(t, 'GET', '/checklists/' + list.id + '/checkItems', { fields: 'name,state,pos,due' }).then(function (items) {
        if (Array.isArray(items)) list.checkItems = items;
        return list;
      }, function () { return list; });
    }
    return api(t, 'POST', '/cards/' + card.id + '/checklists', { name: cl.name }).then(function (x) {
      x.checkItems = [];
      card.checklists = (card.checklists || []).concat([x]);
      return x;
    });
  }

  // Sets a card's "Story points" field from its items, when it is estimated item by item.
  function updateCardField(t, d, card) {
    if (!d.field || !P()) return Promise.resolve();
    return Promise.resolve(t.get(card.id, 'shared', 'pts', {})).then(function (pts) {
      var v = P().checklistField(card, pts || {});
      if (v === undefined || v === P().fieldValue(card, d.field.id)) return null;
      return P().setValue(t, card.id, d.field.id, v).then(function () {
        card.customFieldItems = (card.customFieldItems || []).filter(function (x) { return x.idCustomField !== d.field.id; });
        if (v != null) card.customFieldItems.push({ idCustomField: d.field.id, value: { number: String(v) } });
      });
    }).catch(function () { /* the board's connector tries again when the card changes */ });
  }

  // Adds items to the person's checklist card for this checklist, creating the card if they have none
  // (or theirs is done, archived or left). job = { checklist, memberId, items }. Resolves with the card.
  // Items go one by one, so they keep the epic's order; what was added is recorded even if a later step fails.
  // ---- Status of an item × person, changed from the epic ----

  // The "in progress" list (see Core.progressListId).
  function progressListId(d) { return Core.progressListId(d.lists, d.cfg); }

  function stKey(itemId) { return String(itemId).slice(-8); }

  // 'todo' | 'prog' | 'done' | 'other' for an item × person that has a card. A separate card: where the card is.
  // An item in a checklist card has its own status (Core.itemStatus): the card being in progress doesn't make
  // all its items in progress, and a card in Done makes them all done.
  function statusOf(d, info) {
    if (!info) return null;
    var c = info.card, done = d.cfg.doneListIds || [];
    if (info.kind === 'kid') return Core.itemStatus(c.idList, info.item, !!(c.st || {})[stKey(info.item.id)], done);
    if (done.indexOf(c.idList) !== -1) return 'done';
    if (isTodo(d, c.idList)) return 'todo';
    if (c.idList === progressListId(d)) return 'prog';
    return 'other';
  }

  function moveCard(t, d, c, listId) {
    if (!listId || c.idList === listId) return Promise.resolve();
    return api(t, 'PUT', '/cards/' + c.id, { idList: listId, pos: 'top' }).then(function () { c.idList = listId; });
  }

  function kidItems(c) {
    var all = [];
    (c.checklists || []).forEach(function (cl) { all = all.concat(cl.checkItems || []); });
    return all;
  }

  function saveSt(t, c, st) {
    var a = Object.keys(c.st || {}).sort().join(), b = Object.keys(st).sort().join();
    c.st = st;
    if (a === b) return Promise.resolve();
    return Promise.resolve(t.set(c.id, 'shared', 'st', st)).catch(function () {});
  }

  // Anyone on the board can change the status from the epic:
  // - a separate card moves to TO DO / the in-progress list / the first Done list;
  // - an item in a person's checklist card gets its own status, the other items keep theirs (Core.statusPlan):
  //   IN PROGRESS moves the card out of TO DO, DONE ticks the item and the card goes to Done when all are done.
  function setStatus(t, d, itemId, memberId, status) {
    var info = linkInfo(d, itemId, memberId);
    if (!info) return Promise.resolve();
    var done = d.cfg.doneListIds || [], prog = progressListId(d), c = info.card;
    // "TO DO" is the TO DO column the card is in, else the epic's one (made if needed).
    var todo = isTodo(d, c.idList) ? Promise.resolve(c.idList)
      : status === 'todo' ? ensureTodo(t, d) : Promise.resolve(d.todo);
    return todo.then(function (todoId) { return setStatusIn(t, d, info, status, todoId, prog, done); });
  }

  function setStatusIn(t, d, info, status, todoId, prog, done) {
    var c = info.card;
    if (info.kind === 'card') return moveCard(t, d, c, { todo: todoId, prog: prog, done: done[0] }[status]);
    var all = kidItems(c), st = c.st || {};
    var plan = Core.statusPlan({
      listId: c.idList, itemId: info.item.id, status: status, todoListId: todoId, progListId: prog, doneListIds: done,
      items: all.map(function (x) { return { id: x.id, state: x.state, prog: !!st[stKey(x.id)] }; }),
    });
    var reqs = [], next = {};
    plan.items.forEach(function (p) {
      var x = all.filter(function (y) { return y.id === p.id; })[0];
      if (x && x.state !== p.state) {
        reqs.push(api(t, 'PUT', '/cards/' + c.id + '/checkItem/' + x.id, { state: p.state }).then(function () { x.state = p.state; }));
      }
      if (p.prog) next[stKey(p.id)] = 1;
    });
    return Promise.all(reqs).then(function () {
      return saveSt(t, c, next);
    }).then(function () {
      return moveCard(t, d, c, plan.moveTo);
    }).then(function () {
      return updateCardField(t, d, c);
    });
  }

  var recentKid = {};  // groupKey -> { s: card shortLink, i: { itemKey: 1 } } — items added from this page

  // One add into a person's checklist card at a time, whichever page state (d) asks: the epic's section can
  // run two at once (a click on the first, cached render and the catch-up after the fresh load), and two
  // parallel runs both saw the items as missing and added them twice.
  var kidLocks = {};
  var recentKidCard = {};  // groupKey -> the checklist card created from this page
  function addToKid(t, d, job, pos) {
    var gk = Core.groupKey(job.checklist.id, job.memberId);
    var run = (kidLocks[gk] || Promise.resolve()).catch(function () {}).then(function () { return addToKidNow(t, d, job, pos); });
    kidLocks[gk] = run;
    return run;
  }
  function addToKidNow(t, d, job, pos) {
    var cl = job.checklist, gk = Core.groupKey(cl.id, job.memberId);
    var card = groupCard(d, cl.id, job.memberId);
    if (!card && recentKidCard[gk]) {
      // Made a moment ago by a run that worked on another copy of the epic's data: use it, don't make another.
      card = recentKidCard[gk];
      d.kids = d.kids || {};
      d.kids[card.shortLink] = d.kids[card.shortLink] || card;
      d.groups[gk] = d.groups[gk] || { s: card.shortLink, i: {} };
    }
    var entries = {}, points = {}, failed = null, taken = {}, linkedHere = {}, er = epicRanks(d);
    var make = function () {
      return ensureTodo(t, d).then(function () {
        return pos != null ? [pos] : positionsFor(t, d, [checklistRank(d, cl.id)]);
      }).then(function (ps) { return createKidCard(t, d, cl, job.memberId, ps ? ps[0] : null); });
    };
    return (card ? Promise.resolve(card) : make()).then(function (c) {
      card = c;
      // Someone else (or another tab) may have just added some of these items: skip what is already recorded.
      return Promise.resolve(t.get('card', 'shared', 'groups', {})).then(function (groups) {
        var g = (groups || {})[gk];
        var have = g && g.s === card.shortLink ? g.i || {} : {};
        Object.keys(have).forEach(function (k) { taken[have[k]] = 1; linkedHere[k] = have[k]; });
        // Trello's Power-Up data and REST reads can lag right after a write: items this page added a moment
        // ago are remembered here too, so a refresh right after creating the card doesn't add them twice.
        var r = recentKid[gk] && recentKid[gk].s === card.shortLink ? recentKid[gk].i : {};
        job = { checklist: cl, memberId: job.memberId, onItem: job.onItem, items: job.items.filter(function (it) { var k = Core.itemKey(it.id); return !have[k] && !r[k]; }) };
        return kidChecklist(t, card, cl);
      });
    }).then(function (list) {
      var strip = P() ? P().strip : null;
      return job.items.reduce(function (p, it) {
        return p.then(function () {
          if (failed) return null;
          var nm = Core.kidItemName(it.name, strip);
          // The same open item is already in the card (added by another tab or a lagging read): link it, don't add.
          // Compared without the priority emoji: the epic's data on one page may be older than on another.
          var same = (list.checkItems || []).filter(function (x) { return bareName(x.name) === bareName(nm) && x.state !== 'complete' && !taken[Core.kidSuffix(x.id)]; })[0];
          if (same) { entries[Core.itemKey(it.id)] = Core.kidSuffix(same.id); taken[Core.kidSuffix(same.id)] = 1; if (job.onItem) job.onItem(); return null; }
          // In the epic's order among the items already in the card (an item added later still lands in its place).
          var known = {};
          Object.keys(linkedHere).forEach(function (k) { known[linkedHere[k]] = er.items[k]; });
          Object.keys(entries).forEach(function (k) { known[entries[k]] = er.items[k]; });
          var ip = Core.placeAmong((list.checkItems || []).map(function (x) {
            var r = known[Core.kidSuffix(x.id)];
            return { pos: x.pos, rank: r == null ? null : r };
          }), [er.items[Core.itemKey(it.id)] || 0], 'bottom')[0];
          return api(t, 'POST', '/checklists/' + list.id + '/checkItems', {
            name: nm, pos: ip, due: it.due || undefined,
          }).then(function (ci) {
            var rk = recentKid[gk] && recentKid[gk].s === card.shortLink ? recentKid[gk] : (recentKid[gk] = { s: card.shortLink, i: {} });
            rk.i[Core.itemKey(it.id)] = 1;
            list.checkItems.push({ id: ci.id, name: ci.name, state: 'incomplete', pos: ci.pos, due: ci.due || null });
            entries[Core.itemKey(it.id)] = Core.kidSuffix(ci.id);
            taken[Core.kidSuffix(ci.id)] = 1;
            // "[3]" in the epic item: the person's item starts with these points.
            var v = P() ? P().parse(it.name) : null;
            if (v != null) points[P().itemKey(ci.id)] = v;
            if (job.onItem) job.onItem();
          }, function (e) { failed = e; });
        });
      }, Promise.resolve());
    }).then(function () {
      return saveGroup(t, d, gk, card.shortLink, entries);
    }).then(function () {
      if (!Object.keys(points).length) return null;
      return Promise.resolve(t.get(card.id, 'shared', 'pts', {})).then(function (pts) {
        Object.keys(points).forEach(function (k) { pts[k] = points[k]; });
        return t.set(card.id, 'shared', 'pts', pts);
      }).catch(function () {});
    }).then(function () {
      return updateCardField(t, d, card);
    }).then(function () {
      if (failed) throw failed;
      return card;
    });
  }

  // "＋ Cards": the people with open items in this checklist that have no card yet, with how many each has.
  // Only people tagged in those items (board members) are listed; me first, then by name.
  function pendingPeople(d, cl) {
    var by = {}, order = [];
    pendingInChecklist(d, cl).forEach(function (j) {
      if (!by[j.memberId]) { by[j.memberId] = 0; order.push(j.memberId); }
      by[j.memberId]++;
    });
    var meId = d.me && d.me.id;
    var people = order.map(function (id) {
      var m = (d.board.members || []).filter(function (x) { return x.id === id; })[0] || { id: id };
      return { member: m, count: by[id] };
    });
    var name = function (p) { return (p.member.fullName || p.member.username || '').toLowerCase(); };
    people.sort(function (a, b) {
      if (a.member.id === meId) return -1;
      if (b.member.id === meId) return 1;
      return name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0;
    });
    return people;
  }

  function memberList(d, cl, memberIds) {
    return memberIds === '*' ? pendingPeople(d, cl).map(function (p) { return p.member.id; }) : [].concat(memberIds);
  }

  // "＋ Cards → ☰ Checklist": one card "Epic / Checklist" per person with their items (added to their card if it exists).
  // memberIds: an id, a list of ids, or '*' for everyone with pending items.
  // onProgress(done, total) is called after every item.
  function addChecklistCards(t, d, checklistId, memberIds, onProgress) {
    var err = todoListError(d);
    if (err) return Promise.reject(err);
    var cl = d.checklists.filter(function (x) { return x.id === checklistId; })[0];
    if (!cl) return Promise.resolve(null);
    var mids = memberList(d, cl, memberIds);
    var total = 0, n = 0;
    mids.forEach(function (mid) { total += myPending(d, cl, mid).length; });
    var tell = function () { if (onProgress) onProgress(Math.min(n, total), total); };
    tell();
    // One person after another: each step rewrites the epic's "groups".
    return mids.reduce(function (p, mid) {
      return p.then(function () {
        var items = myPending(d, cl, mid).map(function (j) { return j.item; });
        if (!items.length) return null;
        var start = n;
        return addToKid(t, d, { checklist: cl, memberId: mid, items: items, onItem: function () { n++; tell(); } })
          .then(function () { n = start + items.length; tell(); });
      });
    }, Promise.resolve());
  }

  // "＋ Cards → ▤ Each": a separate TO DO card per item for the chosen people.
  function addSeparateCards(t, d, checklistId, memberIds, onProgress) {
    var cl = d.checklists.filter(function (x) { return x.id === checklistId; })[0];
    if (!cl) return addMany(t, d, [], null);
    var ids = memberList(d, cl, memberIds);
    var jobs = pendingInChecklist(d, cl).filter(function (j) { return ids.indexOf(j.memberId) !== -1; });
    if (onProgress) onProgress(0, jobs.length);
    return addMany(t, d, jobs, onProgress);
  }

  // ---- Keeping the epic and the cards in step (runs when someone opens the epic) ----

  // A new item for a person who has a checklist card for its checklist goes into that card.
  function appendNewItems(t, d) {
    var jobs = [];
    d.checklists.forEach(function (cl) {
      var by = {};
      pendingInChecklist(d, cl).forEach(function (j) {
        if (!groupCard(d, cl.id, j.memberId)) return;
        (by[j.memberId] = by[j.memberId] || { checklist: cl, memberId: j.memberId, items: [] }).items.push(j.item);
      });
      Object.keys(by).forEach(function (m) { jobs.push(by[m]); });
    });
    // One person after another: each step rewrites the epic's "groups".
    return jobs.reduce(function (p, job) { return p.then(function () { return addToKid(t, d, job); }); }, Promise.resolve())
      .then(function () { if (jobs.length) d.alive = aliveLinks(d); return jobs.length; });
  }

  // The people's checklist cards "Epic / Checklist" of one checklist (not archived, not done).
  function kidCardsOf(d, cl) {
    var pre = String(cl.id).slice(-10) + ':', done = d.cfg.doneListIds || [], out = [];
    Object.keys(d.groups || {}).forEach(function (k) {
      if (k.indexOf(pre) !== 0) return;
      var c = (d.kids || {})[d.groups[k].s];
      if (c && !c.closed && !Core.isCardDone(c, done) && out.indexOf(c) === -1) out.push(c);
    });
    return out;
  }

  // The checklist in a person's card that holds the epic checklist's items: the one named the same
  // (priority emoji aside), else the first one.
  function kidListFor(c, cl) {
    var bare = function (n) { return Core.withPriority(n, 0).trim(); };
    var lists = c.checklists || [];
    return lists.filter(function (x) { return bare(x.name) === bare(cl.name); })[0] || lists[0] || null;
  }

  function addOp(ops, path, params) {
    if (Object.keys(params).length) ops.push({ method: 'PUT', path: path, params: params });
  }

  // The priority in the epic is the one that counts: the cards made from it follow it, also when it was
  // set, changed or removed after the cards were made. Only the emoji changes — names edited in the cards
  // keep the rest. Cards in a Done list or archived are left alone. The copies in memory change at once.
  // A checklist's priority → people's checklist cards (name "Epic / 🔴 Checklist", the checklist inside,
  // the first line of the description) and the separate cards of its items ("Item — 🔴 Checklist", description).
  // Returns the requests: [{ method, path, params }].
  function checklistPriorityOps(d, cl, level) {
    var ops = [], done = d.cfg.doneListIds || [], seen = {};
    kidCardsOf(d, cl).forEach(function (c) {
      var params = {}, dp = Core.descChecklistPriority(c.desc);
      if (Core.kidCardPriority(c.name, cl.name, d.card.name) !== level) params.name = c.name = Core.withKidCardPriority(c.name, level, cl.name, d.card.name);
      if (dp !== null && dp !== level) params.desc = c.desc = Core.withDescChecklistPriority(c.desc, level);
      addOp(ops, '/cards/' + c.id, params);
      var kl = kidListFor(c, cl);
      if (kl && Core.parsePriority(kl.name) !== level) {
        kl.name = Core.withPriority(kl.name, level);
        addOp(ops, '/checklists/' + kl.id, { name: kl.name });
      }
    });
    cl.checkItems.forEach(function (it) {
      (d.board.members || []).forEach(function (m) {
        var info = linkInfo(d, it.id, m.id);
        if (!info || info.kind !== 'card' || seen[info.card.id] || Core.isCardDone(info.card, done)) return;
        var c = info.card, params = {}, np = Core.todoCardChecklistPriority(c.name, d.card.name), dp = Core.descChecklistPriority(c.desc);
        seen[c.id] = 1;
        if (np !== null && np !== level) params.name = c.name = Core.withTodoCardChecklistPriority(c.name, level, d.card.name);
        if (dp !== null && dp !== level) params.desc = c.desc = Core.withDescChecklistPriority(c.desc, level);
        addOp(ops, '/cards/' + c.id, params);
      });
    });
    return ops;
  }

  // An item's priority → the item in people's checklist cards and its separate TO DO cards ("🔴 Item — Checklist").
  function itemPriorityOps(d, it, level) {
    var ops = [], done = d.cfg.doneListIds || [], seen = {};
    (d.board.members || []).forEach(function (m) {
      var info = linkInfo(d, it.id, m.id);
      if (!info) return;
      if (info.kind === 'card') {
        var c = info.card;
        if (seen[c.id] || Core.isCardDone(c, done) || Core.todoCardItemPriority(c.name, d.card.name) === level) return;
        seen[c.id] = 1;
        c.name = Core.withTodoCardItemPriority(c.name, level, d.card.name);
        addOp(ops, '/cards/' + c.id, { name: c.name });
        return;
      }
      if (info.card.closed || Core.isCardDone(info.card, done) || Core.parsePriority(info.item.name) === level) return;
      info.item.name = Core.withPriority(info.item.name, level);
      addOp(ops, '/cards/' + info.card.id + '/checkItem/' + info.item.id, { name: info.item.name });
    });
    return ops;
  }

  // Deleting an item of the epic takes the tasks made from it along: a separate TO DO card is archived (Trello can
  // bring it back), an item in someone's checklist card is deleted. Cards already in Done stay, as finished work.
  function deleteItemOps(d, it) {
    var ops = [], done = d.cfg.doneListIds || [], seen = {}, out = { ops: ops, cards: 0, kidItems: 0, keptDone: 0 };
    (d.board.members || []).forEach(function (m) {
      var info = linkInfo(d, it.id, m.id);
      if (!info || seen[info.card.id + ':' + (info.item ? info.item.id : '')]) return;
      seen[info.card.id + ':' + (info.item ? info.item.id : '')] = 1;
      if (info.card.closed) return;
      if (Core.isCardDone(info.card, done)) { out.keptDone++; return; }
      if (info.kind === 'card') { ops.push({ method: 'PUT', path: '/cards/' + info.card.id, params: { closed: true } }); out.cards++; }
      else { ops.push({ method: 'DELETE', path: '/cards/' + info.card.id + '/checkItem/' + info.item.id }); out.kidItems++; }
    });
    return out;
  }

  // On every opening of the epic: priorities (see above) and due dates go from the epic into the cards.
  function syncKidItems(t, d) {
    var ops = [];
    d.checklists.forEach(function (cl) {
      ops = ops.concat(checklistPriorityOps(d, cl, Core.parsePriority(cl.name)));
      cl.checkItems.forEach(function (it) {
        ops = ops.concat(itemPriorityOps(d, it, Core.parsePriority(it.name)));
        if (!it.due) return;
        (d.board.members || []).forEach(function (m) {
          var info = linkInfo(d, it.id, m.id);
          if (!info || info.kind !== 'kid' || info.item.due === it.due) return;
          info.item.due = it.due;
          addOp(ops, '/cards/' + info.card.id + '/checkItem/' + info.item.id, { due: it.due });
        });
      });
    });
    // One request per card / checklist / item: a later change of the same name already includes the earlier one.
    var merged = {}, order = [];
    ops.forEach(function (o) {
      if (!merged[o.path]) { merged[o.path] = {}; order.push(o.path); }
      Object.keys(o.params).forEach(function (k) { merged[o.path][k] = o.params[k]; });
    });
    return Promise.all(order.map(function (path) { return api(t, 'PUT', path, merged[path]); }));
  }

  // A checklist card moved to a Done list: all its items are done (ticked, and no longer in progress).
  // Resolves with the cards that changed.
  function tickDoneKids(t, d) {
    if (d.cfg.autoComplete === false) return Promise.resolve([]);
    var done = d.cfg.doneListIds || [], jobs = [], touched = [];
    Object.keys(d.kids || {}).forEach(function (s) {
      var c = d.kids[s];
      if (!c || c.closed || done.indexOf(c.idList) === -1) return;
      kidItems(c).forEach(function (x) {
        if (x.state === 'complete') return;
        x.state = 'complete';
        if (touched.indexOf(c) === -1) touched.push(c);
        jobs.push(api(t, 'PUT', '/cards/' + c.id + '/checkItem/' + x.id, { state: 'complete' }));
      });
      if (Object.keys(c.st || {}).length) jobs.push(saveSt(t, c, {}));
    });
    return Promise.all(jobs).then(function () { return touched; });
  }

  function latest(dates) { return dates.filter(Boolean).sort().pop() || null; }

  // Ticks between the epic and the cards. For items with a checklist card: the latest change wins
  // (see Core.tickDecision). For items with separate cards only: as before — an item whose cards are
  // all in Done is ticked; a ticked item reopens when one of its cards left Done after the item was ticked.
  // Resolves with the checklist cards whose items were ticked or unticked here.
  function syncStates(t, d) {
    if (d.cfg.autoComplete === false) return Promise.resolve([]);
    var done = d.cfg.doneListIds;
    var jobs = [], touched = {};
    var plain = [];   // ticked items with separate cards outside Done: [{ item, cards }]
    var mixed = [];   // items with a checklist card whose state differs: [{ item, kids, cards, allDone }]
    function setEpic(it, state) {
      it.state = state;
      jobs.push(api(t, 'PUT', '/cards/' + d.card.id + '/checkItem/' + it.id, { state: state }));
    }
    function setKid(info, state) {
      if (info.item.state === state) return;
      info.item.state = state;
      touched[info.card.shortLink] = info.card;
      jobs.push(api(t, 'PUT', '/cards/' + info.card.id + '/checkItem/' + info.item.id, { state: state }));
    }
    d.checklists.forEach(function (cl) {
      cl.checkItems.forEach(function (it) {
        var infos = Core.allAssignees(it, d.board.members, d.alive)
          .filter(function (a) { return !a.unknown; })
          .map(function (a) { return linkInfo(d, it.id, a.id); });
        var kids = infos.filter(function (i) { return i && i.kind === 'kid'; });
        if (!kids.length) {
          var cards = infos.map(function (i) { return i ? i.card : null; });
          if (it.state !== 'complete') {
            if (cards.length && cards.every(function (c) { return Core.isCardDone(c, done); })) setEpic(it, 'complete');
            return;
          }
          var open = cards.filter(function (c) { return c && !Core.isCardDone(c, done); });
          if (open.length) plain.push({ item: it, cards: open });
          return;
        }
        var allDone = infos.every(function (i) {
          return i && (i.kind === 'kid' ? i.item.state === 'complete' : Core.isCardDone(i.card, done));
        });
        if ((it.state === 'complete') === allDone) return;
        mixed.push({ item: it, kids: kids, allDone: allDone, cards: infos.filter(function (i) {
          return i && i.kind === 'card' && !Core.isCardDone(i.card, done);
        }).map(function (i) { return i.card; }) });
      });
    });
    if (!plain.length && !mixed.length) return Promise.all(jobs).then(function () { return []; });

    // The epic's ticks: one request. With checklist cards involved, the whole recent history is needed.
    var epicActs = null;
    function epicHistory(since) {
      if (!epicActs) {
        var p = { filter: 'updateCheckItemStateOnCard', limit: 1000, fields: 'date,data' };
        if (since && !mixed.length) p.since = since;
        epicActs = api(t, 'GET', '/cards/' + d.card.id + '/actions', p);
      }
      return epicActs;
    }

    // Separate cards: when did they last leave Done? One batched request for all of them.
    var sepCards = [];
    plain.concat(mixed).forEach(function (x) { x.cards.forEach(function (c) { if (sepCards.indexOf(c) === -1) sepCards.push(c); }); });
    var leftAt = {};
    var kidCards = [];
    mixed.forEach(function (x) { x.kids.forEach(function (k) { if (kidCards.indexOf(k.card) === -1) kidCards.push(k.card); }); });
    var kidActs = {};

    return Promise.all([
      sepCards.length ? moveHistory(t, sepCards.map(function (c) { return c.id; })) : [],
      kidCards.length ? batch(t, kidCards.map(function (c) {
        return '/cards/' + c.id + '/actions' + q({ filter: 'updateCheckItemStateOnCard', limit: 200, fields: 'date,data' });
      })) : [],
    ]).then(function (r) {
      sepCards.forEach(function (c, i) { leftAt[c.id] = Core.lastLeftDone(r[0][i], done); });
      kidCards.forEach(function (c, i) { kidActs[c.id] = r[1][i] || []; });
      // Plain items: reopen only if one of their cards left Done after the item was ticked.
      var moved = plain.filter(function (x) { return x.cards.some(function (c) { return leftAt[c.id]; }); });
      if (!moved.length && !mixed.length) return null;  // nothing to reopen, no need for the epic's history
      var since = moved.map(function (x) {
        return x.cards.map(function (c) { return leftAt[c.id]; }).filter(Boolean).sort()[0];
      }).sort()[0];
      return epicHistory(since).then(function (ticks) {
        moved.forEach(function (x) {
          var tickedAt = Core.lastTicked(ticks, x.item.id);
          if (x.cards.some(function (c) { return Core.shouldReopen(tickedAt, leftAt[c.id]); })) setEpic(x.item, 'incomplete');
        });
        mixed.forEach(function (x) {
          var h = {
            epicTick: Core.lastState(ticks, x.item.id, 'complete'),
            epicUntick: Core.lastState(ticks, x.item.id, 'incomplete'),
            kidTick: latest(x.kids.map(function (k) { return Core.lastState(kidActs[k.card.id], k.item.id, 'complete'); })),
            kidUntick: latest(x.kids.map(function (k) { return Core.lastState(kidActs[k.card.id], k.item.id, 'incomplete'); })),
          };
          var epicDone = x.item.state === 'complete';
          var dec = Core.tickDecision(epicDone, x.allDone, h);
          // A separate card that left Done after the tick reopens the item too.
          if (epicDone && !x.allDone && x.cards.some(function (c) { return Core.shouldReopen(h.epicTick, leftAt[c.id]); })) dec = 'untick-epic';
          if (dec === 'tick-epic') setEpic(x.item, 'complete');
          else if (dec === 'untick-epic') setEpic(x.item, 'incomplete');
          else if (dec === 'tick-kids') x.kids.forEach(function (k) { setKid(k, 'complete'); });
          else if (dec === 'untick-kids') x.kids.forEach(function (k) { setKid(k, 'incomplete'); });
        });
      });
    }).then(function () {
      return Promise.all(jobs);
    }).then(function () {
      return Object.keys(touched).map(function (k) { return touched[k]; });
    });
  }

  // Everything that keeps the epic and the cards in step, in order: new items into people's cards,
  // priorities and dates into the cards, cards in Done tick their items, ticks both ways, and the points of cards whose items changed.
  function sync(t, d) {
    var ticked = [];
    return healLinks(t, d).catch(function () { return false; }).then(function () {
      return appendNewItems(t, d);
    }).then(function () {
      return syncKidItems(t, d);
    }).then(function () {
      return tickDoneKids(t, d);
    }).then(function (cards) {
      ticked = cards || [];
      return syncStates(t, d);
    }).then(function (changed) {
      var all = ticked.concat((changed || []).filter(function (c) { return ticked.indexOf(c) === -1; }));
      return Promise.all(all.map(function (c) { return updateCardField(t, d, c); }));
    });
  }

  root.EpicTodo = {
    toggleCardLabel: toggleCardLabel,
    labelsOffAfter: labelsOffAfter,
    saveLabelsOff: saveLabelsOff,
    setTitleEpic: setTitleEpic,
    newCardName: newCardName,
    newKidCardName: newKidCardName,
    api: api,
    batch: batch,
    moveHistory: moveHistory,
    load: load,
    linkedCard: linkedCard,
    linkInfo: linkInfo,
    groupCard: groupCard,
    findItem: findItem,
    pendingInChecklist: pendingInChecklist,
    progressListId: progressListId,
    statusOf: statusOf,
    setStatus: setStatus,
    myPending: myPending,
    updateCardField: updateCardField,
    sync: sync,
    todoListError: todoListError,
    isTodo: isTodo,
    ensureTodo: ensureTodo,
    addToTodo: addToTodo,
    addMany: addMany,
    pendingPeople: pendingPeople,
    syncKidItems: syncKidItems,
    healLinks: healLinks,
    kidCardsOf: kidCardsOf,
    checklistPriorityOps: checklistPriorityOps,
    itemPriorityOps: itemPriorityOps,
    deleteItemOps: deleteItemOps,
    addChecklistCards: addChecklistCards,
    addSeparateCards: addSeparateCards,
  };
})(this);
