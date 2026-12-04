/* global window, document */
// Redraws a part of the page from new HTML without replacing what didn't change: same elements stay,
// only changed attributes, texts and children are touched. So a redraw doesn't flicker, images don't
// reload, the mouse keeps its hover and a focused button keeps its focus.
// EpicMorph.morph(container, html)
(function (root) {
  'use strict';

  // Children with the same key are matched even when others were added or removed before them.
  function keyOf(n) {
    if (n.nodeType !== 1) return null;
    return n.getAttribute('data-key') || (n.tagName === 'SECTION' && n.getAttribute('data-cl')) ||
      (n.tagName === 'LI' && n.getAttribute('data-item')) || null;
  }

  function sameKind(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && keyOf(a) === keyOf(b)));
  }

  function attrs(from, to) {
    var i, a;
    for (i = from.attributes.length - 1; i >= 0; i--) {
      a = from.attributes[i];
      if (!to.hasAttribute(a.name)) from.removeAttribute(a.name);
    }
    for (i = 0; i < to.attributes.length; i++) {
      a = to.attributes[i];
      if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
    }
    if (from.tagName === 'INPUT') {
      if (from.checked !== to.checked) from.checked = to.checked;
      if (from.value !== to.value && from !== document.activeElement) from.value = to.value;
    }
  }

  function node(from, to) {
    if (from.nodeType === 3 || from.nodeType === 8) {
      if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
      return;
    }
    attrs(from, to);
    children(from, to);
  }

  function children(from, to) {
    var olds = [].slice.call(from.childNodes), news = [].slice.call(to.childNodes);
    var byKey = {};
    olds.forEach(function (n) { var k = keyOf(n); if (k) byKey[k] = n; });
    var used = [];
    var cursor = from.firstChild;
    news.forEach(function (nn) {
      var k = keyOf(nn), match = null;
      if (k && byKey[k] && used.indexOf(byKey[k]) === -1) match = byKey[k];
      else if (cursor && !keyOf(cursor) && used.indexOf(cursor) === -1 && sameKind(cursor, nn)) match = cursor;
      if (match) {
        used.push(match);
        if (match !== cursor) from.insertBefore(match, cursor);
        else cursor = cursor.nextSibling;
        node(match, nn);
      } else {
        from.insertBefore(nn.cloneNode(true), cursor);
      }
    });
    // What is left over was removed.
    olds.forEach(function (n) { if (used.indexOf(n) === -1 && n.parentNode === from) from.removeChild(n); });
  }

  function morph(container, html) {
    var tpl = document.createElement('div');
    tpl.innerHTML = html;
    children(container, tpl);
  }

  root.EpicMorph = { morph: morph };
})(typeof window !== 'undefined' ? window : this);
