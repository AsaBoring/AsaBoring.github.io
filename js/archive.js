/*
 * Archive page tag filter (vanilla JS, no jQuery).
 * Adapted from jekyll-TeXt-theme logic, rewritten with DOM APIs.
 */
(function () {
  'use strict';

  function queryString() {
    var queryObj = {};
    var queryStr = window.location.search.substring(1);
    if (!queryStr) return queryObj;
    var queryArr = queryStr.split('&');
    for (var i = 0; i < queryArr.length; i++) {
      var pair = queryArr[i].split('=');
      if (typeof queryObj[pair[0]] === 'undefined') {
        queryObj[pair[0]] = pair[1];
      } else if (typeof queryObj[pair[0]] === 'string') {
        queryObj[pair[0]] = [queryObj[pair[0]], pair[1]];
      } else {
        queryObj[pair[0]].push(pair[1]);
      }
    }
    return queryObj;
  }

  var baseUrl = window.location.href.split('?')[0];
  function setUrlQuery(query) {
    if (typeof query === 'string') window.history.replaceState(null, '', baseUrl + query);
    else window.history.replaceState(null, '', baseUrl);
  }

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  ready(function () {
    var tags = document.querySelector('.js-tags');
    if (!tags) return;
    var tagButtons = Array.prototype.slice.call(tags.querySelectorAll('.tag-button'));
    var showAll = tags.querySelector('.tag-button--all');
    var result = document.querySelector('.js-result');
    if (!result) return;
    var sections = Array.prototype.slice.call(result.querySelectorAll('section'));
    var sectionArticles = sections.map(function (s) {
      return Array.prototype.slice.call(s.querySelectorAll('.item'));
    });
    var lastFocus = null;
    var hasInit = false;

    function byTag(tag) {
      if (!tag) return showAll;
      var found = tagButtons.filter(function (b) { return b.getAttribute('data-encode') === tag; });
      return found.length ? found[0] : showAll;
    }

    function focusButton(target) {
      if (!target) return;
      target.classList.add('focus');
      if (lastFocus && lastFocus !== target) lastFocus.classList.remove('focus');
      lastFocus = target;
    }

    function tagSelect(tag, target) {
      for (var i = 0; i < sections.length; i++) {
        var articles = sectionArticles[i];
        var any = false;
        for (var j = 0; j < articles.length; j++) {
          var hit = false;
          if (tag === '' || tag === undefined) {
            hit = true;
          } else {
            var list = (articles[j].getAttribute('data-tags') || '').split(',');
            for (var k = 0; k < list.length; k++) {
              if (list[k] === tag) { hit = true; break; }
            }
          }
          if (hit) { articles[j].classList.remove('d-none'); any = true; }
          else articles[j].classList.add('d-none');
        }
        if (any) sections[i].classList.remove('d-none');
        else sections[i].classList.add('d-none');
      }

      if (!hasInit) { result.classList.remove('d-none'); hasInit = true; }

      if (target) {
        focusButton(target);
        var encoded = target.getAttribute('data-encode');
        if (encoded === '' || typeof encoded !== 'string') setUrlQuery();
        else setUrlQuery('?tag=' + encoded);
      } else {
        focusButton(byTag(tag));
      }
    }

    tags.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a') : null;
      if (!a) return;
      tagSelect(a.getAttribute('data-encode'), a);
    });

    tagSelect(queryString().tag);
  });
})();
