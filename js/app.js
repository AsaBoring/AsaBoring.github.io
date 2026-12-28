/*
 * Asa Blog runtime (vanilla JS)
 * Replaces: jQuery 2.1.3 + Bootstrap JS + hux-blog.js + jquery.nav.js + jquery.tagcloud.js + inline jQuery snippets.
 * Loaded once in _includes/footer.html (before other inline scripts).
 */
(function () {
  'use strict';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }
  function loadScript(src, cb) {
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    if (cb) s.onload = cb;
    (document.head || document.body).appendChild(s);
  }

  /* ---------------------------------------------------------------
   * 1. Responsive tables / embeds (was hux-blog.js table wrap)
   * --------------------------------------------------------------- */
  function enhanceContent() {
    $$('table').forEach(function (table) {
      var p = table.parentNode;
      if (p && p.classList && p.classList.contains('table-responsive')) return;
      var wrap = document.createElement('div');
      wrap.className = 'table-responsive';
      p.insertBefore(wrap, table);
      wrap.appendChild(table);
      table.classList.add('table');
    });
    $$('iframe[src*="youtube.com"], iframe[src*="vimeo.com"]').forEach(function (f) {
      var p = f.parentNode;
      if (p && p.classList.contains('embed-responsive')) return;
      var wrap = document.createElement('div');
      wrap.className = 'embed-responsive embed-responsive-16by9';
      p.insertBefore(wrap, f);
      wrap.appendChild(f);
      f.classList.add('embed-responsive-item');
    });
    $$('.post-container img').forEach(function (img) {
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      img.setAttribute('decoding', 'async');
    });
  }

  /* ---------------------------------------------------------------
   * 2. Navbar show-on-scroll-up + catalog fixed positioning
   *    (was hux-blog.js; only active on desktop widths > 1170px)
   * --------------------------------------------------------------- */
  function initNavScroll() {
    var nav = $('.navbar-custom');
    if (!nav) return;
    var header = $('.intro-header');
    var headerHeight = nav.offsetHeight || 0;
    var container = header ? $('.container', header) : null;
    var bannerHeight = container ? container.offsetHeight : 0;
    var catalog = $('.side-catalog');
    var desktop = window.innerWidth > 1170;
    var prevTop = 0;
    var ticking = false;

    function update() {
      var top = window.pageYOffset || document.documentElement.scrollTop;
      if (desktop) {
        if (top < prevTop) {
          if (top > 0 && nav.classList.contains('is-fixed')) nav.classList.add('is-visible');
          else nav.classList.remove('is-visible', 'is-fixed');
        } else {
          nav.classList.remove('is-visible');
          if (top > headerHeight && !nav.classList.contains('is-fixed')) nav.classList.add('is-fixed');
        }
        prevTop = top;
        if (catalog) {
          if (top > bannerHeight + 41) catalog.classList.add('fixed');
          else catalog.classList.remove('fixed');
        }
      } else {
        prevTop = top;
      }
      ticking = false;
    }

    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    }, { passive: true });

    window.addEventListener('resize', function () {
      desktop = window.innerWidth > 1170;
      prevTop = window.pageYOffset || 0;
    }, { passive: true });
  }

  /* ---------------------------------------------------------------
   * 3. Side catalog (TOC) builder + fold toggle + smooth scroll + scrollspy
   *    (was footer inline jQuery + jquery.nav.js onePageNav)
   * --------------------------------------------------------------- */
  function buildCatalog(selector) {
    var container = $('div.post-container.active') || $('div.post-container');
    var body = $(selector || '.catalog-body');
    if (!container || !body) return;
    var headings = $$('h1, h2, h3, h4, h5, h6', container);
    body.innerHTML = '';
    headings.forEach(function (h) {
      if (!h.id) return;
      var li = document.createElement('li');
      li.className = h.tagName.toLowerCase() + '_nav';
      var a = document.createElement('a');
      a.href = '#' + h.id;
      a.setAttribute('data-target', h.id);
      a.textContent = h.textContent;
      li.appendChild(a);
      body.appendChild(li);
    });
  }
  window.generateCatalog = buildCatalog;

  function initCatalog() {
    var catalog = $('.side-catalog');
    if (!catalog) return;
    buildCatalog('.catalog-body');

    var toggle = $('.catalog-toggle', catalog);
    if (toggle) {
      toggle.addEventListener('click', function (e) {
        e.preventDefault();
        catalog.classList.toggle('fold');
      });
    }

    var body = $('.catalog-body', catalog);
    if (!body) return;

    body.addEventListener('click', function (e) {
      var a = e.target.closest ? e.target.closest('a') : null;
      if (!a) return;
      var target = document.getElementById(a.getAttribute('data-target'));
      if (!target) return;
      e.preventDefault();
      var y = target.getBoundingClientRect().top + (window.pageYOffset || 0) - 80;
      try { window.scrollTo({ top: y, behavior: 'smooth' }); }
      catch (err) { window.scrollTo(0, y); }
    });

    var links = $$('a[data-target]', body);
    var targets = links.map(function (a) { return document.getElementById(a.getAttribute('data-target')); });
    var items = links.map(function (a) { return a.parentNode; });
    var ticking = false;

    function spy() {
      var pos = (window.pageYOffset || 0) + 100;
      var current = -1;
      for (var i = 0; i < targets.length; i++) {
        if (targets[i]) {
          var top = targets[i].getBoundingClientRect().top + (window.pageYOffset || 0);
          if (top <= pos) current = i;
        }
      }
      for (var j = 0; j < items.length; j++) {
        if (j === current) items[j].classList.add('active');
        else items[j].classList.remove('active');
      }
      ticking = false;
    }

    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(spy);
    }, { passive: true });
    spy();
  }

  /* ---------------------------------------------------------------
   * 4. Search overlay + lazy loading of search library / search.json
   *    (was footer inline jQuery + simple-jekyll-search init on every page)
   * --------------------------------------------------------------- */
  var searchLoaded = false;

  function initSearch() {
    var pageEl = $('.search-page');
    var openBtn = $('.search-icon');
    var closeBtn = $('.search-icon-close');
    var input = $('#search-input');
    var body = document.body;
    if (!pageEl || !openBtn) return;
    var prevBodyClass = body.className || '';

    function loadSearch() {
      if (searchLoaded) return;
      searchLoaded = true;
      loadScript('/js/simple-jekyll-search.min.js', function () {
        if (typeof window.SimpleJekyllSearch !== 'function') return;
        window.SimpleJekyllSearch({
          searchInput: document.getElementById('search-input'),
          resultsContainer: document.getElementById('search-results'),
          json: '/search.json',
          searchResultTemplate: '<div class="post-preview item"><a href="{url}"><h2 class="post-title">{title}</h2><h3 class="post-subtitle">{subtitle}</h3><hr></a></div>',
          noResultsText: '未找到相关内容',
          limit: 50,
          fuzzy: false
        });
      });
    }

    openBtn.addEventListener('click', function (e) {
      e.preventDefault();
      pageEl.classList.toggle('search-active');
      if (pageEl.classList.contains('search-active')) {
        prevBodyClass = body.className || '';
        setTimeout(function () { body.classList.add('no-scroll'); }, 400);
        if (input) input.focus();
        loadSearch();
      } else {
        body.className = prevBodyClass;
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        pageEl.classList.remove('search-active');
        body.className = prevBodyClass;
      });
    }
  }

  /* ---------------------------------------------------------------
   * 5. AnchorJS (self-hosted js/anchor.min.js) on post pages only
   *    (was inline block in _layouts/post.html loading from cdnjs)
   * --------------------------------------------------------------- */
  function initAnchors() {
    if (!$('.post-container')) return;
    loadScript('/js/anchor.min.js', function () {
      if (!window.anchors) return;
      window.anchors.options = { visible: 'hover', placement: 'right' };
      window.anchors.add().remove('.intro-header h1').remove('.subheading').remove('.sidebar-container h5');
    });
  }

  /* ---------------------------------------------------------------
   * 6. Reading time estimate on post header (approx. 400 chars/min)
   * --------------------------------------------------------------- */
  function initReadingTime() {
    var meta = $('.post-heading .meta');
    var content = $('.post-container');
    if (!meta || !content) return;
    var clone = content.cloneNode(true);
    $$('pre, code, script', clone).forEach(function (el) { el.parentNode.removeChild(el); });
    var len = (clone.textContent || '').replace(/ /g, '').length;
    var minutes = Math.max(1, Math.round(len / 400));
    var span = document.createElement('span');
    span.textContent = ' · 约 ' + minutes + ' 分钟读完';
    meta.appendChild(span);
  }

  /* ---------------------------------------------------------------
   * 7. Clear restored focus ring after back/forward navigation
   *    Browsers restore focus to the clicked link on history back,
   *    which leaves an outline box around the title/card.
   * --------------------------------------------------------------- */
  function initFocusCleanup() {
    function blurRestored() {
      var ae = document.activeElement;
      if (!ae || ae === document.body) return;
      if (/^(A|BUTTON)$/.test(ae.tagName)) ae.blur();
    }
    window.addEventListener('pageshow', blurRestored);
    window.addEventListener('popstate', function () { setTimeout(blurRestored, 0); });
  }

  function init() {
    enhanceContent();
    initNavScroll();
    initCatalog();
    initSearch();
    initAnchors();
    initReadingTime();
    initFocusCleanup();
  }

  onReady(init);
})();
