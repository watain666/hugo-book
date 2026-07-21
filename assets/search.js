'use strict';

{{ $searchDataFile := printf "%s.search-data.json" .Language.Lang }}
{{ $searchData := resources.Get "search-data.json" | resources.ExecuteAsTemplate $searchDataFile . | resources.Minify | resources.Fingerprint }}
{{ $searchConfig := i18n "bookSearchConfig" | default "{}" }}

(function () {
  const searchDataURL = '{{ $searchData.RelPermalink }}';
  const indexConfig = Object.assign({{ $searchConfig }}, {
    includeScore: true,
    includeMatches: true,
    useExtendedSearch: true,
    fieldNormWeight: 1.5,
    threshold: 0.2,
    ignoreLocation: true,
    keys: [
      {
        name: 'title',
        weight: 0.7
      },
      {
        name: 'content',
        weight: 0.3
      }
    ]
  });

  const input = document.querySelector('#book-search-input');
  const results = document.querySelector('#book-search-results');

  if (!input) {
    return
  }

  input.addEventListener('focus', init);
  input.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  input.addEventListener('compositionend', () => {
    isComposing = false;
    requestSearch();
  });
  input.addEventListener('input', (event) => {
    if (!isComposing && !event.isComposing) {
      requestSearch();
    }
  });

  document.addEventListener('keypress', focusSearchFieldOnKeyPress);

  let isComposing = false;
  let searchFrame;

  function requestSearch() {
    cancelAnimationFrame(searchFrame);
    searchFrame = requestAnimationFrame(search);
  }

  /**
   * @param {Event} event
   */
  function focusSearchFieldOnKeyPress(event) {
    if (event.target.value !== undefined) {
      return;
    }

    if (input === document.activeElement) {
      return;
    }

    const characterPressed = String.fromCharCode(event.charCode);
    if (!isHotkey(characterPressed)) {
      return;
    }

    input.focus();
    event.preventDefault();
  }

  /**
   * @param {String} character
   * @returns {Boolean} 
   */
  function isHotkey(character) {
    const dataHotkeys = input.getAttribute('data-hotkeys') || '';
    return dataHotkeys.indexOf(character) >= 0;
  }

  function init() {
    input.removeEventListener('focus', init); // init once
    input.required = true;

    fetch(searchDataURL)
      .then(pages => pages.json())
      .then(pages => {
        window.bookSearchIndex = new Fuse(pages, indexConfig);
      })
      .then(() => input.required = false)
      .then(search);
  }

  function search() {
    if (!window.bookSearchIndex) {
      return;
    }

    while (results.firstChild) {
      results.removeChild(results.firstChild);
    }

    if (!input.value) {
      return;
    }

    const searchHits = window.bookSearchIndex.search(input.value).slice(0,10);
    searchHits.forEach(function (page) {
      const li = element('<li><a href><span class="book-search-title"></span><small></small><span class="book-search-excerpt"></span></a></li>');
      const a = li.querySelector('a');
      const title = li.querySelector('.book-search-title');
      const small = li.querySelector('small');
      const excerpt = li.querySelector('.book-search-excerpt');

      a.href = withHighlight(page.item.href, page.item.content, input.value);
      title.textContent = page.item.title;
      small.textContent = page.item.section;

      const snippet = buildSnippet(page, input.value);
      if (snippet) {
        excerpt.innerHTML = snippet;
      } else {
        excerpt.remove();
      }

      results.appendChild(li);
    });
  }

  const SNIPPET_CONTEXT = 30;
  const HIGHLIGHT_EXTRA = 12;

  /**
   * Append a `?hl=` query param carrying the matched passage so the target page
   * can scroll to and highlight it on load. Anchors on the first verbatim
   * occurrence of the query, extended by a few chars (stopping at a line break)
   * for a more unique match. Falls back to the plain href when the query is not
   * present verbatim.
   * @param {String} href
   * @param {String} content
   * @param {String} query
   * @returns {String}
   */
  function withHighlight(href, content, query) {
    content = content || '';
    const q = (query || '').trim();
    if (!content || !q) {
      return href;
    }

    const first = content.toLowerCase().indexOf(q.toLowerCase());
    if (first < 0) {
      return href;
    }

    let end = first + q.length;
    let extra = 0;
    while (end < content.length && extra < HIGHLIGHT_EXTRA && content[end] !== '\n') {
      end++;
      extra++;
    }

    const phrase = content.slice(first, end).replace(/\s+/g, ' ').trim();
    if (!phrase) {
      return href;
    }

    const sep = href.indexOf('?') >= 0 ? '&' : '?';
    return href + sep + 'hl=' + encodeURIComponent(phrase);
  }

  /**
   * Build a highlighted content excerpt for a search result.
   * Prefers the literal query string (so "當成" highlights 當成, not a fuzzy 當);
   * falls back to Fuse's fuzzy match indices when the query is not present verbatim.
   * @param {Object} page Fuse result ({ item, matches })
   * @param {String} query Raw search input
   * @returns {String} HTML string with <mark> around matched ranges, or ''
   */
  function buildSnippet(page, query) {
    const content = page.item.content || '';
    if (!content) {
      return '';
    }

    const q = (query || '').trim();
    if (q) {
      const lcContent = content.toLowerCase();
      const lcQuery = q.toLowerCase();
      const first = lcContent.indexOf(lcQuery);
      if (first >= 0) {
        return literalSnippet(content, lcContent, lcQuery, first);
      }
    }

    const match = (page.matches || []).find(function (m) { return m.key === 'content'; });
    if (!match || !match.indices || !match.indices.length) {
      return '';
    }

    const indices = match.indices.slice().sort(function (a, b) { return a[0] - b[0]; });
    const first = indices[0];
    const start = Math.max(0, first[0] - SNIPPET_CONTEXT);
    const end = Math.min(content.length, first[1] + 1 + SNIPPET_CONTEXT);

    let html = '';
    let cursor = start;
    indices.forEach(function (range) {
      const s = range[0], e = range[1];
      if (e < start || s >= end) {
        return;
      }
      const rs = Math.max(s, start), re = Math.min(e, end - 1);
      if (rs > cursor) {
        html += escapeHtml(content.slice(cursor, rs));
      }
      html += '<mark>' + escapeHtml(content.slice(rs, re + 1)) + '</mark>';
      cursor = re + 1;
    });
    if (cursor < end) {
      html += escapeHtml(content.slice(cursor, end));
    }

    return (start > 0 ? '…' : '') + html + (end < content.length ? '…' : '');
  }

  /**
   * Build an excerpt anchored on the literal query, highlighting every
   * verbatim occurrence of the query within the excerpt window.
   * @returns {String}
   */
  function literalSnippet(content, lcContent, lcQuery, first) {
    const qlen = lcQuery.length;
    const start = Math.max(0, first - SNIPPET_CONTEXT);
    const end = Math.min(content.length, first + qlen + SNIPPET_CONTEXT);

    let html = '';
    let cursor = start;
    let i = first;
    while (i >= 0 && i < end) {
      if (i < start) {
        i = lcContent.indexOf(lcQuery, i + qlen);
        continue;
      }
      if (i > cursor) {
        html += escapeHtml(content.slice(cursor, i));
      }
      const e = Math.min(i + qlen, end);
      html += '<mark>' + escapeHtml(content.slice(i, e)) + '</mark>';
      cursor = e;
      i = lcContent.indexOf(lcQuery, i + qlen);
    }
    if (cursor < end) {
      html += escapeHtml(content.slice(cursor, end));
    }

    return (start > 0 ? '…' : '') + html + (end < content.length ? '…' : '');
  }

  /**
   * @param {String} str
   * @returns {String}
   */
  function escapeHtml(str) {
    return str
      .replace(/\s+/g, ' ')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * @param {String} content
   * @returns {Node}
   */
  function element(content) {
    const div = document.createElement('div');
    div.innerHTML = content;
    return div.firstChild;
  }
})();
