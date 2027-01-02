(function () {
  'use strict';

  var CONFIG = window.SUGAR_LANE_CONFIG || {};
  var CONTENT = window.SUGAR_LANE_CONTENT || { photos: {}, blurbs: {}, social: {} };
  var STORE_KEY = 'sugarlane-order-v2';
  var STEPS = [['pickup', 'Pickup'], ['details', 'Your info'], ['pay', 'Pay']];

  var data = null;      // from the server: menu, slots, rules, locations, events...
  var state = loadState();
  var payments = null;  // Square Web Payments SDK
  var payWidgets = [];
  var busy = false;
  var openGroup = null; // product sheet currently open

  var app = document.getElementById('app');

  // ================= state =================

  function freshState() {
    return {
      view: 'shop', step: 'pickup', cart: [], slot: null, date: null, notes: '', quote: null, draftId: newId(),
      customer: { name: '', email: '', phone: '', contactBy: 'Text', location: '', address: '', heard: '', agree: false, updates: false },
      packs: {}, done: null
    };
  }

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.draftId) return s;
    } catch (e) { /* storage unavailable */ }
    return freshState();
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  // ================= server =================

  var INIT_CACHE = 'sugarlane-init-v1';

  function apiGet() {
    if (!CONFIG.API_URL) return window.SLMock.init();
    // Google's script server occasionally hangs or returns a one-off error page,
    // so give each try 12 seconds and retry up to 3 times.
    var load = function () {
      var ctrl = window.AbortController ? new AbortController() : null;
      var timer = ctrl && setTimeout(function () { ctrl.abort(); }, 12000);
      return fetch(CONFIG.API_URL + '?action=init&t=' + Date.now(), ctrl ? { signal: ctrl.signal } : {})
        .then(function (r) { return r.json(); })
        .then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
    };
    var retry = function (n) {
      return load().catch(function (e) {
        if (n <= 1) throw e;
        return new Promise(function (r) { setTimeout(r, 1000); }).then(function () { return retry(n - 1); });
      });
    };
    return retry(3).then(function (d) {
      if (d && d.ok) { try { localStorage.setItem(INIT_CACHE, JSON.stringify({ t: Date.now(), d: d })); } catch (e) { /* ignore */ } }
      return d;
    });
  }

  /** Last menu we saw (up to 1 day old), so the page can show instantly while the fresh copy loads. */
  function cachedInit() {
    try {
      var c = JSON.parse(localStorage.getItem(INIT_CACHE));
      if (c && c.d && Date.now() - c.t < 86400000) return c.d;
    } catch (e) { /* ignore */ }
    return null;
  }

  /**
   * First-time visitors: the menu that was saved with the page (menu.js, written by build_pages.py), so they can
   * start shopping while the live one loads. It has no pickup times or presales; those always come from the server.
   */
  function builtInMenu() {
    var m = window.SL_MENU, r = currentRoute().split('/')[0];
    if (!m || !m.menu || !m.menu.length || r === 'checkout' || r === 'seasonal') return null;
    var known = state.cart.every(function (c) { return m.menu.some(function (i) { return i.id === c.id; }); });
    return known ? m : null; // something else is in the cart (a presale box): wait for the live menu
  }

  function apiPost(body) {
    if (!CONFIG.API_URL) return window.SLMock.post(body);
    return fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids a CORS preflight Apps Script can't answer
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }

  // ================= helpers =================

  function $(sel, root) { return (root || document).querySelector(sel); }
  function money(cents) { return '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0); }
  function money2(cents) { return '$' + (cents / 100).toFixed(2); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function byId(id) {
    for (var i = 0; i < data.menu.length; i++) if (data.menu[i].id === id) return data.menu[i];
    return null;
  }
  function groupOf(category) { return String(category).split(/\s+[–-]\s+/)[0]; }
  function subOf(category) { var p = String(category).split(/\s+[–-]\s+/); return p[1] || ''; }
  function isDelivery(loc) { return /^delivery/i.test(String(loc || '')); }
  function plural(n, unit) { return unit === 'dozen' ? n + ' dozen' : n + ' ' + unit + (n === 1 ? '' : 's'); }
  /** The small (640px wide) copy of a photo, for thumbnails. build_pages.py makes one for every photo. */
  function sm(f) { return /\.webp$/.test(f) ? f.replace(/\.webp$/, '-sm.webp') : f; }
  /** Width and height of a gallery photo (sizes.js), so the browser saves its spot and only loads it when it's near the screen. */
  function dims(f) { var d = (window.SL_SIZES || {})[f]; return d ? ' width="' + d[0] + '" height="' + d[1] + '"' : ''; }
  /** Cart thumbnail: presale boxes use the matching Christmas menu photo, everything else its group photo. */
  function cartPhoto(it) {
    var soon = CONTENT.comingSoon;
    if (soon && /^seasonal-/.test(it.id)) {
      var hit = soon.items.filter(function (x) { return x.match && new RegExp(x.match, 'i').test(it.name); })[0];
      if (hit) return sm(hit.photo);
    }
    return photoFor(groupOf(it.category));
  }
  function photoFor(group) { var p = CONTENT.photos[group]; return Array.isArray(p) ? p[0] : p; }

  function cartLines() {
    return state.cart.map(function (c, idx) {
      var it = byId(c.id);
      if (!it) return null;
      var picks = (c.picks || []).map(function (p) {
        var ch = (it.choices || []).filter(function (x) { return x.id === p; })[0];
        return ch ? ch.label : '?';
      });
      return { c: c, idx: idx, it: it, label: it.picks ? it.name : it.category + ' – ' + it.name, picks: picks, cents: it.priceCents * c.qty };
    }).filter(Boolean);
  }
  function subtotal() { return cartLines().reduce(function (s, l) { return s + l.cents; }, 0); }
  function cartCount() { return state.cart.reduce(function (s, c) { return s + (c.picks ? 1 : c.qty); }, 0); }
  function apiCart() {
    return state.cart.map(function (c) { return c.picks ? { id: c.id, qty: c.qty, picks: c.picks } : { id: c.id, qty: c.qty }; });
  }
  function selectedDay() {
    if (!state.slot) return null;
    var date = state.slot.split(' ')[0];
    return availSlots().filter(function (d) { return d.date === date; })[0] || null;
  }

  // ----- seasonal presales -----
  function seasonFor(key) { return (data.seasonal || []).filter(function (s) { return s.key === key; })[0] || null; }
  /** The presale this cart is for, or null for regular treats. */
  function cartSeason() {
    for (var i = 0; i < state.cart.length; i++) {
      var it = byId(state.cart[i].id);
      if (it && it.presale) return seasonFor(it.presale);
    }
    return null;
  }
  /** "Tue, Nov 24 or Wed, Nov 25" */
  function seasonDays(s, sep) { return (s.pickupDates || [s.pickupDate]).map(seasonDate).join(sep || ' or '); }
  /** Pickup days on offer: the presale's own days for seasonal boxes, otherwise the usual calendar. */
  function availSlots() { var s = cartSeason(); return s ? s.slots : data.slots; }
  /** Seasonal boxes are picked up on their own day, so they can't share a cart with other treats. */
  function cartConflict(id) {
    var it = byId(id);
    return !!it && state.cart.some(function (c) { var o = byId(c.id); return o && (o.presale || '') !== (it.presale || ''); });
  }
  var CONFLICT_MSG = 'Seasonal boxes have their own pickup day, so please check out your cart first and order them separately.';
  function slotText() {
    var day = selectedDay();
    var t = day && day.times.filter(function (x) { return x.key === state.slot; })[0];
    return day && t ? day.label + ' at ' + t.label : '';
  }

  function lockScroll(on) { document.body.classList.toggle('locked', !!on); }

  // Phone browsers (iOS Chrome/Safari) draw toolbars over the page, so 100vh/inset:0 runs under them.
  // Track the part of the screen that's actually visible and size the overlays to it.
  function fitViewport() {
    var vv = window.visualViewport, root = document.documentElement.style;
    root.setProperty('--vv-h', (vv ? vv.height : window.innerHeight) + 'px');
    root.setProperty('--vv-top', (vv ? vv.offsetTop : 0) + 'px');
    // How far fixed-to-bottom bars would sit under a toolbar: compare the fixed-position box to what's visible.
    if (!fitViewport.probe) {
      fitViewport.probe = document.createElement('div');
      fitViewport.probe.style.cssText = 'position:fixed;top:0;bottom:0;width:0;visibility:hidden;pointer-events:none';
      document.body.appendChild(fitViewport.probe);
    }
    var visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    var gap = Math.max(0, Math.round(fitViewport.probe.getBoundingClientRect().height - visibleBottom));
    root.setProperty('--vv-gap', gap + 'px');
  }

  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 1800);
  }

  // ================= view switching =================

  var PAGES = ['home', 'seasonal', 'cookies', 'cake-pops', 'cakes', 'birthday-cakes', 'cupcakes', 'moore-okc', 'showers', 'vintage-cakes', 'wedding-cakes', 'weddings', 'graduation', 'corporate-gifts', 'book', 'order', 'events', 'about', 'privacy', 'terms'];

  var SEO = (function () { try { return JSON.parse(document.getElementById('seoPages').textContent); } catch (e) { return {}; } })();

  // Pages live at real addresses (/cookies/, /order/cookies/) so Google can find each one.
  // Old #/cookies links still work and are swapped for the real address.
  function hashRoute() { return location.hash.indexOf('#/') === 0 ? location.hash.slice(2).split('?')[0] : ''; }
  function currentRoute() {
    return hashRoute() || location.pathname.replace(/index\.html$/, '').replace(/^\/+|\/+$/g, '') || 'home';
  }
  function pathFor(r) { return r === 'home' || !r ? '/' : '/' + r.replace(/\/+$/, '') + '/'; }
  /** Each built page only carries its own section; the others are empty stubs (see build_pages.py). */
  function isStub(r) {
    var el = document.querySelector('#shop [data-page="' + String(r || 'home').split('/')[0] + '"]');
    return !!(el && el.hasAttribute('data-stub'));
  }
  function navigate(path, replace) {
    if (isStub(path.replace(/^\/+|\/+$/g, '') || 'home')) { location[replace ? 'replace' : 'assign'](path); return; }
    if (location.pathname !== path || location.hash || /[?&]for=/.test(location.search)) history[replace ? 'replaceState' : 'pushState'](null, '', path);
    route();
  }
  function forwardHash() {
    var h = hashRoute();
    if (h || location.hash === '#/') history.replaceState(null, '', pathFor(h || 'home'));
  }
  /** "Halloween" -> "Halloween Cookies"; a season already named for its treat stays as it is. */
  function treatsName(season) {
    return /\b(cookies?|rolls?|cakes?|cupcakes?|pies?|pops?|treats?)\b/i.test(season) ? season : season + (/christmas|holiday|xmas/i.test(season) ? ' Cinnamon Rolls & Treat Boxes' : ' Cookies');
  }
  function pageTitle(r) {
    var p = SEO[r] || SEO[r.split('/')[0]];
    if (!p) return 'Sugar Lane – Home Bakery in Norman, OK';
    var openS = data && (data.seasonal || []).filter(function (s) { return s.open; })[0];
    var season = (openS && openS.name) || (CONTENT.comingSoon ? CONTENT.comingSoon.name + ' Treats' : 'Seasonal');
    return p.title.replace('{treats}', treatsName(season));
  }

  function showView(view) {
    state.view = view;
    save();
    document.getElementById('shop').hidden = view !== 'shop';
    document.getElementById('checkout').hidden = view !== 'checkout';
    if (view === 'shop') { destroyPay(); setCheckoutBar(''); renderShop(); }
    else renderCheckout();
  }

  function showPage(page, full) {
    full = full || page;
    document.querySelectorAll('#shop [data-page]').forEach(function (el) { el.hidden = el.getAttribute('data-page') !== page; });
    // #/order/cakes still highlights Order Online.
    var links = document.querySelectorAll('#nav [data-nav]');
    var exact = [].some.call(links, function (a) { return a.getAttribute('data-nav') === full; });
    links.forEach(function (a) {
      var n = a.getAttribute('data-nav');
      a.classList.toggle('active', n === full || (!exact && full.indexOf(n + '/') === 0));
    });
  }

  // #/order/cookies scrolls to that section once the menu has rendered.
  function scrollToSection(id, tries) {
    var el = document.getElementById('menu-' + id);
    if (el) {
      setTimeout(function () { window.scrollTo({ top: el.getBoundingClientRect().top + window.pageYOffset - 84, behavior: 'instant' }); }, 60);
      return;
    }
    if ((tries || 0) < 40) setTimeout(function () { scrollToSection(id, (tries || 0) + 1); }, 150);
  }

  /** Google Analytics, if it loaded (ad blockers can stop it). */
  function track(name, params) {
    try { if (window.gtag) window.gtag('event', name, params || {}); } catch (e) { /* never break the site */ }
  }

  // #/order/cookies is reported as the page /order/cookies, so each page shows up separately.
  var lastTracked = null;
  function trackPage(r) {
    var path = '/' + (r === 'home' ? '' : r);
    if (path === lastTracked) return;
    // Links like sugarlaneok.com/ig add utm_... to the address; pass those on once so Google Analytics knows where the visit came from.
    var utm = lastTracked === null ? location.search.replace(/^\?/, '').split('&').filter(function (p) { return /^utm_/.test(p); }).join('&') : '';
    lastTracked = path;
    track('page_view', { page_location: location.origin + path + (utm ? '?' + utm : ''), page_path: path, page_title: document.title });
    if (utm) history.replaceState(null, '', location.pathname + location.hash);
  }

  /** Show whatever the address bar says: #/cookies, #/order, #/checkout ... */
  function route() {
    var r = currentRoute();
    document.title = pageTitle(r);
    trackPage(r || 'home');
    if (r === 'checkout') {
      if (!data) return;
      if (state.cart.length || state.step === 'done') { showView('checkout'); window.scrollTo(0, 0); }
      else navigate('/order/', true);
      return;
    }
    var parts = r.split('/'), full = r;
    r = parts[0];
    if (PAGES.indexOf(r) < 0) r = full = 'home';
    if (isStub(r)) { location.reload(); return; }
    showPage(r, full);
    if (r === 'book') initBooking();
    if (data) showView('shop'); else document.getElementById('shop').hidden = false;
    document.getElementById('checkout').hidden = true;
    window.scrollTo(0, 0);
    if (parts[1]) scrollToSection(parts[1]);
  }

  function goPage(page) {
    navigate(pathFor(page));
  }

  function startCheckout() {
    closeCart();
    if (!state.cart.length) return;
    state.step = 'pickup';
    save();
    navigate('/checkout/');
  }

  function backToShop(anchor) { goPage(anchor || 'order'); }

  window.addEventListener('hashchange', function () { forwardHash(); route(); });
  window.addEventListener('popstate', route);
  // Site links switch pages without a full reload.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="/"]');
    if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    var href = a.getAttribute('href'), hi = href.indexOf('#');
    if (href.indexOf('?') >= 0) return; // /book/?for=... loads normally so the choice comes through
    if (hi > 0) {  // /showers/#packages on the same page: just scroll there
      var target = document.getElementById(href.slice(hi + 1));
      if (target && pathFor(currentRoute()) === href.slice(0, hi)) { e.preventDefault(); target.scrollIntoView({ behavior: 'smooth' }); }
      return;
    }
    var r = href.replace(/^\/+|\/+$/g, '') || 'home';
    if (PAGES.indexOf(r.split('/')[0]) < 0 && r !== 'checkout') return;
    e.preventDefault();
    navigate(pathFor(r));
  });

  // ================= BOOKING PAGE (/book/) =================
  // Our own custom order form (order-form.js). ?for=... on the link says which page they came from and what to pre-tick.
  // The Tally form is the backup: it's shown if order-form.js can't load, and linked under the form.
  var PKG = function (name, guests, price) { return name + ' (about ' + guests + ' guests, from $' + price + ')'; };
  var BOOK_FROM = { // ?for= value -> hidden fields: from (page), package (pre-picks the shower package), item (pre-ticks "What would you like?")
    sweet: { from: 'showers' }, signature: { from: 'showers' }, showstopper: { from: 'showers' }, // packages are off the site for now (saved/shower-packages)
    shower: { from: 'showers' },
    wedding: { from: 'wedding-cakes', item: 'Wedding cake' },
    weddingcookies: { from: 'weddings', item: 'Decorated sugar cookies' },
    graduation: { from: 'graduation', item: 'Decorated sugar cookies' },
    business: { from: 'business', item: 'Decorated sugar cookies' },
    cookies: { from: 'cookies', item: 'Decorated sugar cookies' },
    cake: { from: 'cakes', item: 'Custom cake' },
    vintage: { from: 'vintage-cakes', item: 'Custom cake' },
    cakepops: { from: 'cake-pops', item: 'Cake pops' },
    cupcakes: { from: 'cupcakes', item: 'Cupcakes' }
  };
  var tallyScript = null, bookingOpen = null;
  function initBooking() {
    var el = $('#orderForm');
    if (!el) return;
    var want = (location.search.match(/[?&]for=([a-z]+)/) || [])[1] || '';
    if (CONFIG.ORDER_FORM !== 'on' && !/[?&]form=new\b/.test(location.search)) { tallyBooking(); return; } // 'test': only on /book/?form=new
    if (bookingOpen === want) return; // already showing; don't wipe what they typed
    bookingOpen = want;
    var open = function () {
      el.hidden = false;
      window.SLOrderForm.open(el, {
        url: CONFIG.API_URL, came: want, booked: data && data.bookedDays,
        onSent: function (added) {
          if (added && added.length) track('form_add_on', { items: added.join(', '), page_path: '/book/' });
          track('generate_lead', { link_text: 'Booking form: ' + (want || 'none'), page_path: '/book/' });
        }
      });
    };
    if (window.SLOrderForm) { open(); return; }
    var s = document.createElement('script');
    s.src = 'order-form.js?v=' + (((document.querySelector('script[src*="app.js?v="]') || {}).src || '').split('?v=')[1] || '1');
    s.onload = function () { try { open(); } catch (e) { console.error(e); el.innerHTML = ''; tallyBooking(); } };
    s.onerror = tallyBooking;
    document.body.appendChild(s);
  }
  function tallyBooking() {
    var fr = $('#tallyFrame');
    if (!fr) return;
    $('#orderForm').hidden = true;
    fr.parentNode.hidden = false;
    var id = ((CONFIG.CUSTOM_FORM_URL || '').match(/tally\.so\/r\/(\w+)/) || [])[1] || 'Npe75j';
    var want = (location.search.match(/[?&]for=([a-z]+)/) || [])[1], m = BOOK_FROM[want] || {};
    var src = 'https://tally.so/embed/' + id + '?alignLeft=1&hideTitle=1&transparentBackground=1&dynamicHeight=1' +
      ['from', 'package', 'item'].map(function (k) { return m[k] ? '&' + k + '=' + encodeURIComponent(m[k]) : ''; }).join('');
    if (fr.getAttribute('data-tally-src') === src) return;
    fr.removeAttribute('src'); // Tally's script only sets up frames that have no src yet
    fr.setAttribute('data-tally-src', src);
    if (window.Tally) { window.Tally.loadEmbeds(); return; }
    if (tallyScript) return;
    tallyScript = document.createElement('script'); // resizes the frame to fit the form
    tallyScript.src = 'https://tally.so/widgets/embed.js';
    tallyScript.onload = function () { if (window.Tally) window.Tally.loadEmbeds(); };
    document.body.appendChild(tallyScript);
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== 'https://tally.so' || typeof e.data !== 'string' || e.data.indexOf('Tally.FormSubmitted') < 0) return;
    var want = (location.search.match(/[?&]for=([a-z]+)/) || [])[1] || 'none';
    track('generate_lead', { link_text: 'Booking form: ' + want, page_path: '/book/' });
    var fr = $('#tallyFrame'); if (fr) fr.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Every "Request ..." button opens the booking page on this site, with the matching item pre-ticked.
  // Only the backup link under the form on /book/ goes to tally.so.
  var LINK_FOR = { cookies: 'cookies', 'cake-pops': 'cakepops', cakes: 'cake', 'birthday-cakes': 'cake', cupcakes: 'cupcakes' };
  function setCustomLinks() {
    document.querySelectorAll('.custom-link').forEach(function (a) {
      if (a.closest('.book-alt')) return;
      var pg = a.closest('[data-page]'), key = LINK_FOR[pg && pg.getAttribute('data-page')] || '';
      if (/cupcake/i.test(a.textContent)) key = 'cupcakes';
      a.href = '/book/' + (key ? '?for=' + key : '');
      a.removeAttribute('target'); a.removeAttribute('rel');
    });
  }

  // ================= SHOP =================

  function renderShop() {
    renderMenu();
    renderSeasonal();
    renderEvents();
    renderCartButton();
    setCustomLinks();
    renderShowcases();
    renderSocial();
  }

  // ----- showcase galleries + lightbox -----

  function renderShowcases() {
    var sc = CONTENT.showcase || {};
    Object.keys(sc).forEach(function (key) {
      var el = document.getElementById('showcase-' + key);
      if (!el || (el.childElementCount && !el.hasAttribute('data-static'))) return;
      el.removeAttribute('data-static'); // the copy build_pages.py wrote for search engines
      var g = sc[key];
      var hasMore = !!document.querySelector('.more-btn[data-gallery="' + key + '"]');
      var tile = function (p, i) {
        var cls = [hasMore && i >= g.featured ? 'extra' : '', g.lead && i === 0 ? 'lead' : '', p[2] || ''].join(' ').trim();
        var full = (g.lead && i === 0) || i < (g.big || 0) + (g.big2 || 0);
        return '<button class="' + cls + '" data-gallery="' + key + '" data-i="' + i + '" aria-label="' + esc(p[1]) + '">' +
          '<img src="images/' + esc(full ? p[0] : sm(p[0])) + '" alt="' + esc(p[1]) + '"' + dims(p[0]) + ' loading="lazy"></button>';
      };
      if (g.layout === 'grid') {
        el.classList.add('grid');
        var big = g.big || 0, big2 = g.big2 || 0; // big2 = a second large row under the first
        var bigRow = function (from, n) {
          return '<div class="big-row" style="grid-template-columns:repeat(' + n + ',1fr)">' +
            g.photos.slice(from, from + n).map(function (p, j) { return tile(p, j + from); }).join('') + '</div>';
        };
        el.innerHTML = (big ? bigRow(0, big) : '') + (big2 ? bigRow(big, big2) : '') +
          '<div class="small-grid">' + g.photos.slice(big + big2).map(function (p, j) { return tile(p, j + big + big2); }).join('') + '</div>';
      } else {
        // Photos fill left to right, row by row, so the first ones in the list are the first ones people see.
        var layout = function () {
          var w = Math.min(1088, window.innerWidth - 32);
          var cols = g.cols || window.innerWidth <= 600 ? 2 : Math.max(2, Math.min(3, Math.floor((w + 14) / 274)));
          if (el.getAttribute('data-cols') === String(cols)) return;
          el.setAttribute('data-cols', cols);
          var lead = g.lead ? tile(g.photos[0], 0) : '';
          var html = [];
          for (var c = 0; c < cols; c++) html.push('');
          g.photos.forEach(function (p, i) { if (!(g.lead && i === 0)) html[(g.lead ? i - 1 : i) % cols] += tile(p, i); });
          el.innerHTML = lead + '<div class="cols">' + html.map(function (h) { return '<div class="col">' + h + '</div>'; }).join('') + '</div>';
        };
        el.classList.add('masonry');
        layout();
        window.addEventListener('resize', layout);
      }
      el.onclick = function (e) {
        var b = e.target.closest('button');
        if (b) openLightbox(g.photos.map(function (p) { return { src: 'images/' + p[0], cap: p[1] }; }), Number(b.getAttribute('data-i')));
      };
      var more = document.querySelector('.more-btn[data-gallery="' + key + '"]');
      if (more) {
        more.hidden = g.photos.length <= g.featured;
        more.onclick = function () {
          var open = el.classList.toggle('expanded');
          more.textContent = open ? 'Show fewer' : more.getAttribute('data-label') || more.textContent;
          if (!open) el.scrollIntoView({ block: 'start' });
        };
        more.setAttribute('data-label', more.textContent);
      }
    });
  }

  var lb = { list: [], i: 0 };
  function openLightbox(list, i) {
    lb.list = list; lb.i = i || 0;
    showLightbox();
    document.getElementById('lightbox').hidden = false;
    lockScroll(true);
  }
  function showLightbox() {
    var it = lb.list[lb.i];
    document.getElementById('lbImg').src = it.src;
    document.getElementById('lbImg').alt = it.cap || '';
    document.getElementById('lbCap').textContent = it.cap || '';
    var multi = lb.list.length > 1;
    document.querySelector('.lb-prev').hidden = !multi;
    document.querySelector('.lb-next').hidden = !multi;
  }
  function closeLightbox() {
    document.getElementById('lightbox').hidden = true;
    var sheetOpen = !document.getElementById('productOverlay').hidden || !document.getElementById('cartOverlay').hidden;
    if (!sheetOpen) lockScroll(false);
  }
  function stepLightbox(d) { lb.i = (lb.i + d + lb.list.length) % lb.list.length; showLightbox(); }

  function itemPhotoList(it) {
    var map = CONTENT.itemPhotos || {};
    var list = map[it.category + '|' + it.name] || [];
    return list.map(function (f) { return { src: 'images/' + f, cap: it.name }; });
  }

  function categoryPhotoList(category) {
    var map = CONTENT.itemPhotos || {};
    return (map[category + '|*'] || []).map(function (f) { return { src: 'images/' + f, cap: category }; });
  }

  function groups() {
    var out = [];
    data.menu.forEach(function (it) {
      var g = groupOf(it.category);
      var grp = out.filter(function (x) { return x.name === g; })[0];
      if (!grp) out.push(grp = { name: g, items: [] });
      grp.items.push(it);
    });
    return out;
  }

  function priceLabel(items) {
    var prices = items.map(function (i) { return i.priceCents; });
    var min = Math.min.apply(null, prices);
    var same = prices.every(function (p) { return p === min; });
    var unit = items[0].unit === 'pack' ? '' : ' / ' + items[0].unit;
    return (same ? '' : 'From ') + money(min) + unit;
  }

  function photoHtml(group, cls) {
    var p = CONTENT.photos[group.name];
    if (Array.isArray(p) && p.length > 1) {
      return '<div class="' + cls + ' collage">' + p.slice(0, 3).map(function (src) { return '<img src="' + esc(sm(src)) + '" alt="" loading="lazy">'; }).join('') + '</div>';
    }
    if (p) return '<div class="' + cls + '"><img src="' + esc(sm(Array.isArray(p) ? p[0] : p)) + '" alt="' + esc(group.name) + '" loading="lazy"></div>';
    return '<div class="' + cls + '"><div class="placeholder"><img src="images/logo-sl.png" alt=""></div></div>';
  }

  function groupCount(group) {
    var ids = group.items.map(function (i) { return i.id; });
    return state.cart.reduce(function (s, c) { return ids.indexOf(c.id) >= 0 ? s + (c.picks ? 1 : c.qty) : s; }, 0);
  }

  function renderMenu() {
    if (!document.getElementById('menuGrid')) return;
    var r = data.rules;
    document.getElementById('menuLead').textContent = 'Order at least ' + r.standardDays + ' days ahead. Need it sooner? Send a custom request and we\u2019ll tell you if we can fit it in.' +
      ' Your card isn\'t charged until we confirm your order.' +
      (data.locations && data.locations.length === 1 ? ' Pickup is at ' + data.locations[0].replace(' – ', ', ') + '.' : '') +
      ' Need delivery? Just ask \u2013 a delivery fee may be added at Sugar Lane\u2019s discretion.';
    var grid = document.getElementById('menuGrid');
    var customHref = '/book/';
    var sections = (CONTENT.menuSections || [{ title: '', match: '.' }]).map(function (sec) { return { sec: sec, groups: [] }; });
    groups().forEach(function (g) {
      var hit = sections.filter(function (s) { return s.sec.match && new RegExp(s.sec.match, 'i').test(g.name); })[0] || sections[sections.length - 1];
      hit.groups.push(g);
    });
    grid.innerHTML = sections.filter(function (s) { return s.groups.length || s.sec.customs; }).map(function (s) {
      var cards = (s.sec.customs || []).map(function (c) { return customCard(c, customHref); }).concat(s.groups.map(productCard));
      return '<section class="menu-section"' + (s.sec.id ? ' id="menu-' + esc(s.sec.id) + '"' : '') + '>' + (s.sec.title ? '<h2>' + esc(s.sec.title) + '</h2>' : '') +
        (s.sec.lead ? '<p class="menu-section-lead">' + esc(s.sec.lead) + '</p>' : '') +
        (s.sec.cta ? '<p class="menu-section-cta"><span>' + esc(s.sec.cta.note) + '</span> <a class="btn btn-primary" href="' + esc(s.sec.cta.href) + '">' + esc(s.sec.cta.text) + '</a></p>' : '') +
        '<div class="menu-grid' + (s.sec.customs ? ' menu-grid-featured' : '') + '">' + cards.join('') + '</div></section>';
    }).join('');
    grid.onclick = function (e) {
      var b = e.target.closest('.product[data-group]');
      if (!b) return;
      // Seasonal boxes live on their own themed page.
      if (/presale$/i.test(b.getAttribute('data-group'))) return goPage('seasonal');
      openProduct(b.getAttribute('data-group'));
    };
  }

  // A card on the order page that opens the custom request form instead of the cart.
  function customCard(c, href) {
    return '<a class="product product-custom" href="' + esc(href + (c.bookFor ? '?for=' + c.bookFor : '')) + '">' +
      // Tall photos sit side by side so the whole cake / pop shows in a wide card.
      '<div class="product-photo' + (c.photo2 ? ' split' : '') + '"><img src="' + esc(c.photo) + '" alt="' + esc(c.name) + '" loading="lazy"' + (c.pos ? ' style="object-position:' + esc(c.pos) + '"' : '') + '>' +
      (c.photo2 ? '<img src="' + esc(c.photo2) + '" alt="" loading="lazy">' : '') +
      (c.tag ? '<span class="product-tag">' + esc(c.tag) + '</span>' : '') + '</div>' +
      '<div class="product-body"><h3>' + esc(c.name) + '</h3>' +
      '<div class="product-price">' + esc(c.price) + '</div>' +
      '<p class="product-blurb">' + esc(c.blurb) + '</p>' +
      '<span class="btn btn-primary product-cta">Request a quote</span></div></a>';
  }

  function productCard(g) {
      var n = groupCount(g);
      var isPack = g.items[0].picks;
      var unitWord = isPack ? (n === 1 ? 'pack' : 'packs') : g.items[0].presale ? (n === 1 ? 'box' : 'boxes') : 'dozen';
      return '<button class="product" data-group="' + esc(g.name) + '">' +
        photoHtml(g, 'product-photo').replace('</div>', (n ? '<span class="in-cart-badge">' + n + ' ' + unitWord + ' in cart</span>' : '') + '</div>') +
        '<div class="product-body"><h3>' + esc(g.name) + '</h3>' +
        '<div class="product-price">' + priceLabel(g.items) + '</div>' +
        '<p class="product-blurb">' + esc(CONTENT.blurbs[g.name] || '') + '</p>' +
        '<span class="btn btn-primary product-cta">' + (isPack ? 'Build a pack' : g.items[0].presale ? 'See the boxes' : 'Choose flavors') + '</span></div></button>';
  }

  // ----- seasonal presale page (#/seasonal) -----

  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** '2026-10-24' -> 'Sat, Oct 24' */
  function seasonDate(ymd) {
    var p = String(ymd || '').split('-').map(Number);
    if (p.length !== 3) return '';
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return WEEKDAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
  }

  /** The season's look comes from its name: "Halloween" gets the Halloween colors, and so on. */
  function seasonTheme(name) {
    var list = CONTENT.seasonThemes || [];
    for (var i = 0; i < list.length; i++) if (new RegExp(list[i].match, 'i').test(name)) return list[i];
    return CONTENT.seasonDefault;
  }

  /** "Walmart Neighborhood Market – Rock Creek Rd..., Norman" -> "Walmart Neighborhood Market (Norman)" */
  function shortSpot(loc) {
    var name = String(loc).split(/\s+[–-]\s+/)[0];
    var city = String(loc).split(',').pop().trim();
    return city && city !== loc ? name + ' (' + city + ')' : name;
  }

  // ----- presale countdown + spots left (CONTENT.presaleCountdown) -----
  var cdTimer = null;
  /** Midnight starting 'YYYY-MM-DD' in Oklahoma (Central) time, as a Date. December is CST (UTC-6). */
  function okMidnight(ymd) {
    var p = ymd.split('-').map(Number);
    var off = p[1] >= 3 && p[1] <= 10 ? 5 : 6; // close enough: CDT Mar–Oct, CST otherwise
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], off));
  }
  function countdownState() {
    var c = CONTENT.presaleCountdown;
    if (!c) return null;
    var now = Date.now(), start = okMidnight(c.start).getTime(), end = okMidnight(c.end).getTime() + 86400000 - 1000;
    var day = Math.max(0, Math.floor((now - start) / 86400000));
    return { c: c, now: now, start: start, end: end, closed: now > end,
      spots: Math.max(1, c.spots - Math.floor(day / (c.dropEveryDays || 2))) };
  }
  function countdownHtml() {
    var st = countdownState();
    if (!st || st.closed) return '';
    var unit = function (k, label) { return '<div><b data-cd="' + k + '">00</b><span>' + label + '</span></div>'; };
    return '<div class="cd" aria-live="off"><p class="cd-label">Presale closes ' + esc(seasonDate(st.c.end)) + '</p>' +
      '<div class="cd-clock">' + unit('d', 'days') + unit('h', 'hours') + unit('m', 'min') + unit('s', 'sec') + '</div>' +
      '<p class="cd-spots"><b>' + st.spots + '</b> ' + (st.spots === 1 ? 'spot' : 'spots') + ' left</p></div>';
  }
  function tickCountdown() {
    var st = countdownState(), els = document.querySelectorAll('[data-cd]');
    if (!els.length || !st) { clearInterval(cdTimer); cdTimer = null; return; }
    var left = Math.max(0, Math.floor((st.end - st.now) / 1000));
    var v = { d: Math.floor(left / 86400), h: Math.floor(left / 3600) % 24, m: Math.floor(left / 60) % 60, s: left % 60 };
    els.forEach(function (e) { e.textContent = String(v[e.getAttribute('data-cd')]).padStart(2, '0'); });
  }
  function startCountdown() {
    tickCountdown();
    if (!cdTimer && document.querySelector('[data-cd]')) cdTimer = setInterval(tickCountdown, 1000);
  }

  function renderSeasonal() {
    renderSeasonalInner();
    startCountdown();
  }
  function renderSeasonalInner() {
    var el = document.getElementById('seasonalPage');
    if (!el || !data) return;
    var seasons = (data.seasonal || []).filter(function (s) { return s.open; });
    var soon = CONTENT.comingSoon;
    if (!seasons.length && soon) { el.innerHTML = xsPage(soon, null); return; }
    if (!seasons.length) {
      var th0 = CONTENT.seasonDefault;
      el.innerHTML = '<section class="season" style="' + themeVars(th0, 0) + '"><div class="wrap"><div class="season-card">' +
        '<p class="season-kicker">Sugar Lane</p><h1 class="season-title season-title-sm">Seasonal treats</h1>' +
        '<p class="season-intro">There\u2019s no presale open right now. Follow us on Instagram to hear about the next one, ' +
        'or send us a custom request any time.</p>' +
        '<a class="btn btn-primary custom-link" href="/book/">Start a custom order</a>' +
        '</div></div></section>';
      return;
    }
    var spots = (data.locations || []).filter(function (l) { return !isDelivery(l); }).map(shortSpot);
    var inCart = cartSeason();
    var xsOpen = soon && seasons[0].name.toLowerCase() === soon.name.toLowerCase();
    el.innerHTML = xsOpen ? xsPage(soon, seasons[0], spots, inCart) : seasons.map(function (s, si) {
      var th = seasonTheme(s.name);
      var boxes = s.boxes.map(function (b, i) {
        var it = byId(b.id), q = qtyOf(b.id), soldOut = b.left === 0;
        var right = !s.open ? '' : soldOut ? '<span class="box-flag">Sold out</span>' : !it ? ''
          : q ? stepperHtml(it, q) : '<button class="box-add add" data-id="' + b.id + '">Add</button>';
        var few = s.open && b.left !== null && b.left > 0 && b.left <= 5 ? ' \u00b7 only ' + b.left + ' left' : '';
        return '<div class="season-box' + (soldOut || !s.open ? ' off' : '') + '" style="--box:' + th.colors[i % th.colors.length] + '">' +
          (th.thumbs ? '<img class="box-thumb" src="' + esc(sm(th.thumbs[i % th.thumbs.length])) + '" alt="">'
            : '<span class="box-emoji" aria-hidden="true">' + th.emoji[i % th.emoji.length] + '</span>') +
          '<div class="box-text"><b>' + esc(b.name) + '</b><span>' + esc(b.inside) + (b.inside ? ' \u00b7 ' : '') + money(b.priceCents) + few + '</span></div>' +
          right + '</div>';
      }).join('');
      var mine = inCart && inCart.key === s.key;
      var count = mine ? state.cart.reduce(function (t, c) { return t + c.qty; }, 0) : 0;
      return '<section class="season' + (th.cls ? ' ' + th.cls : '') + '" style="' + themeVars(th, si) + '"><div class="wrap"><div class="season-card">' +
        '<div class="season-orn" aria-hidden="true">' + th.ornament[0] + '<span>\u2726</span>' + th.ornament[1] + '</div>' +
        '<p class="season-kicker">Sugar Lane</p>' +
        '<h1 class="season-title" style="--len:' + longestWord(s.name) + '">' + esc(s.name) + '</h1>' +
        '<p class="season-sub">' + esc(th.subtitle) + '</p>' +
        '<p class="season-tag">' + esc(th.tagline) + '</p>' +
        (th.hero ? '<img class="season-hero" src="' + esc(th.hero[0]) + '" alt="' + esc(th.hero[1]) + '">' : '') +
        (s.open
          ? '<p class="season-intro">' + esc((th.intro || 'Add your boxes and check out right here. Every box is decorated by hand and picked up on {date}.').replace('{date}', seasonDays(s))) + '</p>' + countdownHtml()
          : '<p class="season-closed">Orders for this presale are closed. Thank you!</p>') +
        '<div class="season-boxes">' + boxes + '</div>' +
        (mine ? '<button class="btn btn-primary season-checkout">Check out \u00b7 ' + count + (count === 1 ? ' box' : ' boxes') + ' \u00b7 ' + money2(subtotal()) + '</button>' : '') +
        (th.gallery ? '<div class="season-gallery">' + th.gallery.map(function (p, i) {
          return '<button data-season-photo="' + i + '" aria-label="View photo: ' + esc(p[1]) + '"><img src="images/' + esc(sm(p[0])) + '" alt="' + esc(p[1]) + '" loading="lazy"></button>';
        }).join('') + '</div>' : '') +
        '<hr><div class="season-info">' +
        (s.close ? '<div><span>Orders close</span><b>' + esc(seasonDate(s.close)) + '</b></div>' : '') +
        '<div><span>Pickup</span><b>' + esc(seasonDays(s, ' & ')) + (s.time ? ' \u00b7 ' + esc(s.time.replace(/\s*-\s*/, ' \u2013 ')) : '') + '</b></div>' +
        (s.place ? '<div><span>Where</span><b>' + esc(s.place) + '</b></div>'
          : spots.length ? '<div><span>Where</span><b>' + esc(spots.join(' or ')) + '</b></div>' : '') +
        '</div><p class="season-note">Limited quantities. We hold your card and only charge it once we confirm your order.</p>' +
        '</div></div></section>';
    }).join('');
    el.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.classList.contains('season-checkout')) return startCheckout();
      if (b.hasAttribute('data-season-photo')) {
        var g = seasonTheme(seasons[0].name).gallery;
        return openLightbox(g.map(function (p) { return { src: 'images/' + p[0], cap: p[1] }; }), Number(b.getAttribute('data-season-photo')));
      }
      var id = b.getAttribute('data-id');
      if (!id) return;
      if (b.classList.contains('add')) changeQty(id, +1); else if (b.classList.contains('sub')) changeQty(id, -1);
      renderSeasonal();
    };
  }

  /** The Christmas-style presale page. s = the open season (with Add buttons), or null for "coming soon". */
  function xsPage(soon, s, spots, inCart) {
    var ig = 'https://www.instagram.com/sugarlane_ok/';
    var open = !!(s && s.open);
    var mine = open && inCart && inCart.key === s.key;
    var count = mine ? state.cart.reduce(function (t, c) { return t + c.qty; }, 0) : 0;
    var used = {};
    var buyHtml = function (item) {
      if (!open || !item.match) return '';
      var re = new RegExp(item.match, 'i');
      var boxes = s.boxes.filter(function (b) { return !used[b.id] && re.test(b.name); });
      if (!boxes.length) return '';
      return '<div class="xs-buys">' + boxes.map(function (b) {
        used[b.id] = 1;
        var it = byId(b.id), q = qtyOf(b.id), soldOut = b.left === 0;
        var right = soldOut ? '<span class="xs-flag">Sold out</span>' : !it ? '' : q ? stepperHtml(it, q)
          : '<button class="xs-add add" data-id="' + b.id + '">Add</button>';
        return '<div class="xs-buy' + (soldOut ? ' off' : '') + '"><div><b>' + esc(b.name) + '</b><span>' + esc(b.inside) +
          (b.inside ? ' · ' : '') + money(b.priceCents) + '</span></div>' + right + '</div>';
      }).join('') + '</div>';
    };
    var intro = open ? (soon.openIntro || soon.intro).replace('{date}', seasonDays(s)) : soon.intro;
    var steps = (open && soon.openSteps) || soon.steps || [];
    var where = s && (s.place || (spots && spots.length ? spots.join(' or ') : ''));
    return '<section class="xs-hero' + (open ? ' xs-hero-open' : '') + '"><img class="xs-hero-img" src="' + esc(soon.hero) + '" alt="Christmas cinnamon rolls, cookies, cake pops and Rice Krispie treats from Sugar Lane">' +
      '<div class="xs-hero-text">' +
      '<p class="xs-kicker">' + esc(soon.kicker) + '</p>' +
      '<h1 class="xs-title">' + esc(soon.name) + ' Presale</h1>' +
      '<p class="xs-soon">' + (open ? 'Now open' : 'Coming soon') + '</p>' +
      '<p class="xs-intro">' + esc(intro) + '</p>' + (open ? '' : countdownHtml()) +
      '<div class="xs-actions"><a class="xs-btn" href="/seasonal/#' + (open ? 'xsPick' : 'xsMenu') + '" data-jump="' + (open ? 'xsPick' : 'xsMenu') + '">' + (open ? 'Order now' : 'See the menu') + '</a>' +
      '<a class="xs-btn xs-btn-line" href="' + ig + '" target="_blank" rel="noopener">Follow on Instagram</a></div>' +
      '</div></section>' +
      (open ? '<section class="xs-pick" id="xsPick"><div class="wrap">' +
        '<p class="xs-kicker">Order now</p><h2 class="xs-h2">Pick your Christmas treats</h2><div class="xs-cards">' +
        (function () {
          // One card per menu item (rolls, treat box); each size is a line with its own price and button.
          var seen = {};
          var groups = soon.items.filter(function (x) { return x.match; }).map(function (x) {
            var re = new RegExp(x.match, 'i');
            return { item: x, boxes: s.boxes.filter(function (b) { if (seen[b.id] || !re.test(b.name)) return false; seen[b.id] = 1; return true; }) };
          }).filter(function (g) { return g.boxes.length; });
          s.boxes.forEach(function (b) { if (!seen[b.id]) groups.push({ item: { name: b.name, photo: '' }, boxes: [b] }); });
          return groups.map(function (g) {
            var lines = g.boxes.map(function (b) {
              var it = byId(b.id), q = qtyOf(b.id), soldOut = b.left === 0;
              var right = soldOut ? '<span class="xs-flag">Sold out</span>' : !it ? '' : q ? stepperHtml(it, q)
                : '<button class="xs-add add" data-id="' + b.id + '" aria-label="Add ' + esc(b.name) + ' to cart">Add</button>';
              var label = g.boxes.length > 1 ? b.inside : b.inside;
              return '<div class="xs-opt' + (soldOut ? ' off' : '') + '"><div class="xs-opt-text"><span>' + esc(label) + '</span><b>' + money(b.priceCents) + '</b></div>' + right + '</div>';
            }).join('');
            var photo = g.item.photo ? sm(g.item.photo) : cartPhoto(g.boxes[0]);
            return '<div class="xs-card"><img src="' + esc(photo || '') + '" alt="' + esc(g.item.name) + ' from Sugar Lane" loading="lazy">' +
              '<div class="xs-card-body"><h3>' + esc(g.item.name) + '</h3>' + (g.item.short ? '<p>' + esc(g.item.short) + '</p>' : '') + lines + '</div></div>';
          }).join('');
        })() +
        '</div>' +
        '<div class="xs-pick-cd">' + countdownHtml() + '</div>' +
        '<p class="xs-pick-note">Pickup ' + esc(seasonDays(s, ' & ')) + (s.time ? ', ' + esc(s.time.replace(/\s*-\s*/, ' – ')) : '') +
        ' · <a href="/seasonal/#xsMenu" data-jump="xsMenu">See what’s inside each one</a></p>' +
        '</div></section>' : '') +
      '<section class="xs-menu" id="xsMenu"><div class="wrap">' +
      '<p class="xs-kicker">On the Christmas menu</p><h2 class="xs-h2">' + (open ? 'What’s inside' : 'Made for the holidays') + '</h2>' +
      soon.items.map(function (b, i) {
        return '<article class="xs-row' + (i % 2 ? ' xs-flip' : '') + '"><img src="' + esc(b.photo) + '" alt="' + esc(b.name) + ' from Sugar Lane" loading="lazy">' +
          '<div class="xs-copy"><span class="xs-pill">' + (open ? 'Order now' : 'Coming soon') + '</span><h3>' + esc(b.name) + '</h3><p>' + esc(b.text) + '</p>' +
          (b.list && !(open && b.hideListWhenOpen) ? '<ul class="xs-list">' + b.list.map(function (l) {
            var k = l.indexOf(':');
            return '<li>' + (k > 0 ? '<b>' + esc(l.slice(0, k)) + '</b>' + esc(l.slice(k)) : esc(l)) + '</li>';
          }).join('') + '</ul>' : '') + buyHtml(b) + '</div></article>';
      }).join('') +
      '</div></section>' +
      '<section class="xs-how"><div class="wrap"><p class="xs-kicker">How the presale works</p><ol class="xs-steps">' +
      steps.map(function (st, i) {
        return '<li><span>' + (i + 1) + '</span><h3>' + esc(st[0]) + '</h3><p>' + esc(st[1]) + '</p></li>';
      }).join('') + '</ol>' +
      (s ? '<div class="xs-info">' +
        (s.close ? '<div><span>Orders close</span><b>' + esc(seasonDate(s.close)) + '</b></div>' : '') +
        '<div><span>Pickup</span><b>' + esc(seasonDays(s, ' & ')) + (s.time ? ' · ' + esc(s.time.replace(/\s*-\s*/, ' – ')) : '') + '</b></div>' +
        (where ? '<div><span>Where</span><b>' + esc(where) + '</b></div>' : '') +
        '</div><p class="xs-note">We hold your card and only charge it once we confirm your order.</p>' : '') +
      '<p class="xs-foot">Need something sooner? <a href="/book/">Send us a custom request</a>.</p>' +
      '</div></section>' +
      (mine ? '<div class="xs-cart"><button class="season-checkout">Check out · ' + count + (count === 1 ? ' item' : ' items') + ' · ' + money2(subtotal()) + '</button></div>' : '');
  }

  // The title is sized so its longest word fits on one line ("THANKSGIVING" gets smaller than "EASTER").
  function longestWord(name) {
    return Math.max(5, Math.max.apply(null, String(name).split(/\s+/).map(function (w) { return w.length; })));
  }

  function themeVars(th, i) {
    return '--s-accent:' + th.colors[0] + ';--s-bg:' + th.bg + ';--s-stripe:' + th.stripe;
  }

  function renderEvents() {
    var list = document.getElementById('eventList');
    if (!list) return;
    var events = data.events || [];
    if (!events.length) {
      list.innerHTML = '<p class="muted">No pop-ups on the calendar right now. Follow us on social media to hear about the next one!</p>';
      return;
    }
    list.innerHTML = events.map(function (ev) {
      var parts = ev.label.split(' ');
      return '<div class="event"><div class="event-date"><span>' + esc(parts[0]) + '</span><b>' + esc(parts[1]) + '</b></div>' +
        '<div><h3>' + esc(ev.name) + '</h3>' +
        '<p>' + esc([ev.weekday, ev.time].filter(Boolean).join(' · ')) + '</p>' +
        (ev.place ? '<p><b style="color:var(--ink)">' + esc(ev.place) + '</b>' + (ev.address ? '<br><a href="https://maps.google.com/?q=' + encodeURIComponent(ev.address) + '" target="_blank" rel="noopener">' + esc(ev.address) + '</a>' : '') + '</p>' : '') +
        '</div>' + (ev.flyer ? '<img src="' + esc(ev.flyer) + '" alt="' + esc(ev.name) + ' flyer" loading="lazy">' : '<span></span>') + '</div>';
    }).join('');
  }

  function renderSocial() {
    var s = CONTENT.social || {};
    var links = [['instagram', 'IG', 'Instagram'], ['facebook', 'f', 'Facebook'], ['tiktok', 'TT', 'TikTok']]
      .filter(function (x) { return s[x[0]]; })
      .map(function (x) { return '<a href="' + esc(s[x[0]]) + '" target="_blank" rel="noopener" aria-label="' + x[2] + '">' + x[1] + '</a>'; });
    document.getElementById('social').innerHTML = links.join('');
  }

  function renderCartButton() {
    var n = cartCount();
    var badge = document.getElementById('cartCount');
    badge.hidden = !n;
    badge.textContent = n;
    var bar = document.getElementById('floatbar');
    if (n && state.view === 'shop') {
      bar.hidden = false;
      bar.innerHTML = '<button class="btn btn-primary" id="floatCart"><span>View cart · ' + n + '</span><span>' + money2(subtotal()) + '</span></button>';
      $('#floatCart').onclick = openCart;
    } else bar.hidden = true;
  }

  function bumpCart() {
    var b = document.getElementById('cartBtn');
    b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
  }

  // ----- product sheet -----

  function openProduct(groupName) {
    openGroup = groupName;
    renderProduct();
    document.getElementById('productOverlay').hidden = false;
    lockScroll(true);
  }

  function closeProduct() {
    openGroup = null;
    document.getElementById('productOverlay').hidden = true;
    lockScroll(false);
    renderMenu();
    renderCartButton();
  }

  function renderProduct() {
    var g = groups().filter(function (x) { return x.name === openGroup; })[0];
    if (!g) return closeProduct();
    var sheet = document.getElementById('productSheet');
    var cats = [];
    g.items.forEach(function (it) { if (cats.indexOf(it.category) < 0) cats.push(it.category); });
    var html = photoHtml(g, 'sheet-photo').replace('</div>', '<button class="sheet-close" aria-label="Close">×</button></div>') +
      '<div class="sheet-body"><h3 id="productTitle">' + esc(g.name) + '</h3>' +
      '<p class="muted" style="margin:6px 0 0">' + esc(CONTENT.blurbs[g.name] || '') + '</p>';
    cats.forEach(function (cat) {
      var items = g.items.filter(function (i) { return i.category === cat; });
      var first = items[0];
      var strip = categoryPhotoList(cat);
      if (strip.length) {
        html += '<div class="sheet-strip" data-strip="' + esc(cat) + '">' + strip.map(function (p, i) {
          return '<button data-i="' + i + '" aria-label="Photo ' + (i + 1) + '"><img src="' + esc(p.src) + '" alt="" loading="lazy"></button>';
        }).join('') + '</div>';
      }
      if (first.picks) {
        items.forEach(function (it) { html += packHtml(it); });
        return;
      }
      html += '<div class="sheet-sub"><b>' + esc(subOf(cat) || 'Flavors') + '</b><span class="muted small">' + priceLabel(items) +
        (first.minQty > 1 ? ' · min ' + plural(first.minQty, first.unit) + ' per flavor' : '') + '</span></div>';
      items.forEach(function (it) { html += itemHtml(it); });
    });
    html += '</div><div class="sheet-foot"><div class="sum"><b>' + money2(subtotal()) + '</b> <span class="muted small">in cart</span></div>' +
      '<button class="btn btn-ghost" id="keepShopping">Keep shopping</button>' +
      '<button class="btn btn-primary" id="sheetCart"' + (state.cart.length ? '' : ' disabled') + '>View cart</button></div>';
    sheet.innerHTML = html;

    sheet.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-photos')) return openLightbox(itemPhotoList(byId(b.getAttribute('data-photos'))), 0);
      var strip = b.closest('[data-strip]');
      if (strip) return openLightbox(categoryPhotoList(strip.getAttribute('data-strip')), Number(b.getAttribute('data-i')));
      var id = b.getAttribute('data-id');
      if (b.classList.contains('sheet-close') || b.id === 'keepShopping') return closeProduct();
      if (b.id === 'sheetCart') { closeProduct(); return openCart(); }
      if (b.classList.contains('add')) changeQty(id, +1);
      else if (b.classList.contains('sub')) changeQty(id, -1);
      else if (b.classList.contains('add-pack')) addPack(id);
      else if (b.classList.contains('remove-line')) { state.cart.splice(Number(b.getAttribute('data-index')), 1); afterCartChange(); renderProduct(); }
    };
    sheet.onchange = function (e) {
      var s = e.target;
      if (s.matches('select[data-pack]')) {
        var pid = s.getAttribute('data-pack');
        state.packs[pid] = state.packs[pid] || [];
        state.packs[pid][Number(s.getAttribute('data-i'))] = s.value;
        save();
      }
    };
  }

  function qtyOf(id) {
    var c = state.cart.filter(function (x) { return x.id === id && !x.picks; })[0];
    return c ? c.qty : 0;
  }

  function stepperHtml(it, q) {
    return '<div class="stepper">' +
      '<button class="sub" data-id="' + it.id + '" aria-label="Remove one ' + esc(it.unit) + ' of ' + esc(it.name) + '"' + (q ? '' : ' disabled') + '>−</button>' +
      '<div class="qty">' + (q ? q + '<small>' + esc(it.unit) + '</small>' : '0') + '</div>' +
      '<button class="add" data-id="' + it.id + '" aria-label="Add one ' + esc(it.unit) + ' of ' + esc(it.name) + '">+</button></div>';
  }

  function itemHtml(it) {
    var q = qtyOf(it.id);
    var photos = itemPhotoList(it);
    var thumb = photos.length
      ? '<button class="item-thumb" data-photos="' + it.id + '" aria-label="See photos of ' + esc(it.name) + '"><img src="' + esc(photos[0].src) + '" alt="" loading="lazy">' +
        (photos.length > 1 ? '<span>' + photos.length + '</span>' : '') + '</button>'
      : '';
    return '<div class="item' + (q ? ' has-qty' : '') + '" id="row-' + it.id + '">' + thumb +
      '<div class="item-info"><div class="item-name">' + esc(it.name) + '</div>' +
      (it.description ? '<div class="item-desc">' + esc(it.description) + '</div>' : '') + '</div>' +
      stepperHtml(it, q) + '</div>';
  }

  function packHtml(it) {
    var picks = state.packs[it.id] || [];
    var html = '<div class="sheet-sub"><b>' + esc(it.name) + '</b><span class="product-price">' + money2(it.priceCents) + '</span></div>' +
      '<p class="muted small" style="margin:8px 0">' + esc(it.description) + '</p>';
    for (var i = 0; i < it.picks; i++) {
      html += '<div class="pick-row"><label for="pk-' + it.id + '-' + i + '">Dozen ' + (i + 1) + '</label>' +
        '<select id="pk-' + it.id + '-' + i + '" data-pack="' + it.id + '" data-i="' + i + '"><option value="">Choose a treat…</option>' +
        it.choices.map(function (ch) {
          return '<option value="' + ch.id + '"' + (picks[i] === ch.id ? ' selected' : '') + '>' + esc(ch.label) + '</option>';
        }).join('') + '</select></div>';
    }
    html += '<div id="packerr-' + it.id + '"></div>' +
      '<button class="btn btn-outline btn-block add-pack" data-id="' + it.id + '">Add ' + esc(it.name) + ' – ' + money2(it.priceCents) + '</button>';
    var inCart = state.cart.map(function (c, idx) { return { c: c, idx: idx }; }).filter(function (x) { return x.c.id === it.id; });
    if (inCart.length) {
      html += '<ul class="muted small" style="padding-left:18px;margin:12px 0 20px">' + inCart.map(function (x) {
        var labels = x.c.picks.map(function (p) {
          var ch = it.choices.filter(function (c) { return c.id === p; })[0];
          return ch ? ch.label : '?';
        });
        return '<li>In cart: ' + esc(labels.join(', ')) + ' <button class="link-btn remove-line" data-index="' + x.idx + '">remove</button></li>';
      }).join('') + '</ul>';
    }
    return html + '<div style="height:12px"></div>';
  }

  function setQty(id, q) {
    var c = state.cart.filter(function (x) { return x.id === id && !x.picks; })[0];
    if (c && q === 0) state.cart.splice(state.cart.indexOf(c), 1);
    else if (c) c.qty = q;
    else if (q) state.cart.push({ id: id, qty: q });
  }

  function changeQty(id, dir) {
    var it = byId(id);
    var q = qtyOf(id);
    if (dir > 0 && !q && cartConflict(id)) return toast(CONFLICT_MSG);
    var before = q;
    if (dir > 0) q = q === 0 ? it.minQty : Math.min(99, q + 1);
    else q = q <= it.minQty ? 0 : q - 1;
    setQty(id, q);
    afterCartChange();
    if (q > before) bumpCart();
    var row = document.getElementById('row-' + id);
    if (row) {
      var tmp = document.createElement('div');
      tmp.innerHTML = itemHtml(it);
      row.replaceWith(tmp.firstChild);
    }
    var foot = $('.sheet-foot .sum b');
    if (foot) foot.textContent = money2(subtotal());
    var vc = document.getElementById('sheetCart');
    if (vc) vc.disabled = !state.cart.length;
  }

  function addPack(id) {
    var it = byId(id);
    if (cartConflict(id)) return toast(CONFLICT_MSG);
    var picks = (state.packs[id] || []).slice(0, it.picks);
    var err = document.getElementById('packerr-' + id);
    if (picks.filter(Boolean).length !== it.picks) {
      err.innerHTML = '<div class="error">Please choose all ' + it.picks + ' treats first.</div>';
      return;
    }
    state.cart.push({ id: id, qty: 1, picks: picks });
    state.packs[id] = [];
    afterCartChange();
    bumpCart();
    toast(it.name + ' added to cart');
    renderProduct();
  }

  function afterCartChange() {
    state.quote = null;
    save();
    renderCartButton();
  }

  // ----- cart drawer -----

  function openCart() {
    renderCart();
    document.getElementById('cartOverlay').hidden = false;
    lockScroll(true);
  }

  function closeCart() {
    document.getElementById('cartOverlay').hidden = true;
    lockScroll(false);
    if (state.view === 'shop') { renderMenu(); renderCartButton(); }
  }

  function renderCart() {
    var lines = cartLines();
    var d = document.getElementById('cartDrawer');
    var html = '<div class="drawer-head"><h3>Your cart</h3><button id="closeCart" aria-label="Close cart">×</button></div><div class="drawer-body">';
    if (!lines.length) {
      html += '<div class="empty"><img src="images/logo-sl.png" alt="" style="width:90px;margin:0 auto 12px;opacity:.6">Your cart is empty.<br><br>' +
        '<button class="btn btn-primary" id="browse">Browse the menu</button></div>';
    } else {
      html += lines.map(function (l) {
        var photo = cartPhoto(l.it);
        return '<div class="cart-line">' + (photo ? '<img src="' + esc(photo) + '" alt="">' : '<div class="thumb"></div>') +
          '<div class="info"><div class="name">' + esc(l.it.picks ? l.it.name : l.it.name) + '</div>' +
          '<div class="sub">' + esc(l.it.picks ? l.picks.join(', ') : l.it.category) + '</div>' +
          (l.it.picks ? '<button class="link-btn remove-line" data-index="' + l.idx + '">Remove</button>' : '') + '</div>' +
          '<div class="right"><b>' + money2(l.cents) + '</b>' + (l.it.picks ? '' : stepperHtml(l.it, l.c.qty)) + '</div></div>';
      }).join('');
    }
    html += '</div>';
    if (lines.length) {
      html += '<div class="drawer-foot"><div class="total-row"><span>Subtotal</span><span>' + money2(subtotal()) + '</span></div>' +
        '<p class="muted small" style="margin:0 0 12px">Tax is added at checkout. You won\'t be charged until we confirm your order.</p>' +
        '<button class="btn btn-primary btn-block" id="checkoutBtn">Choose pickup time →</button></div>';
    }
    d.innerHTML = html;
    d.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'closeCart') return closeCart();
      if (b.id === 'browse') { closeCart(); return backToShop('order'); }
      if (b.id === 'checkoutBtn') return startCheckout();
      var id = b.getAttribute('data-id');
      if (b.classList.contains('add')) { changeQty(id, +1); renderCart(); }
      else if (b.classList.contains('sub')) { changeQty(id, -1); renderCart(); }
      else if (b.classList.contains('remove-line')) { state.cart.splice(Number(b.getAttribute('data-index')), 1); afterCartChange(); renderCart(); }
    };
  }

  // ================= CHECKOUT =================

  function goStep(step) {
    if (step !== 'pay') destroyPay();
    state.step = step;
    save();
    renderCheckout();
    window.scrollTo(0, 0);
  }

  function renderCheckout() {
    renderCartButton();
    document.getElementById('floatbar').hidden = true;
    renderSteps();
    if (state.step === 'done') return renderDone();
    if (!state.cart.length) return backToShop('order');
    if (state.step === 'pickup') renderPickup();
    else if (state.step === 'details') renderDetails();
    else if (state.step === 'pay') renderPay();
  }

  function renderSteps() {
    var nav = document.getElementById('steps');
    var idx = STEPS.map(function (s) { return s[0]; }).indexOf(state.step);
    nav.hidden = state.step === 'done';
    nav.innerHTML = '<button class="step done" data-step="shop">← Menu</button>' + STEPS.map(function (s, i) {
      var cls = i === idx ? 'active' : (i < idx ? 'done' : '');
      return '<button class="step ' + cls + '" data-step="' + s[0] + '"' + (i < idx ? '' : ' disabled') + '>' + (i + 1) + '. ' + s[1] + '</button>';
    }).join('');
    nav.onclick = function (e) {
      var b = e.target.closest('.step.done');
      if (!b) return;
      var s = b.getAttribute('data-step');
      if (s === 'shop') backToShop('order'); else goStep(s);
    };
  }

  function setCheckoutBar(html) {
    var bar = document.getElementById('checkoutBar');
    if (!html) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'checkoutBar';
      bar.className = 'checkout-bar';
      document.body.appendChild(bar);
    }
    bar.innerHTML = '<div class="checkout-bar-inner">' + html + '</div>';
  }

  // ----- pickup -----

  function renderPickup() {
    var cust = state.customer, season = cartSeason();
    if (state.slot && !data.partial && !findSlot(state.slot)) state.slot = null;
    // A presale with its own pickup place offers only that place; other orders offer the usual spots.
    var locs = season && season.place ? [season.place] : data.locations;
    if (locs.indexOf(cust.location) < 0) { cust.location = locs.length === 1 ? locs[0] : ''; save(); }
    var html = '<h2>When and where?</h2>';
    if (state.slotError) { html += '<div class="error">' + esc(state.slotError) + '</div>'; state.slotError = null; }

    html += '<div class="panel"><div class="field" style="margin-top:0"><span class="label">Pickup location</span><div class="choices">' +
      locs.map(function (loc) {
        var sel = cust.location === loc;
        var fee = isDelivery(loc) ? ' <span class="muted">(+' + money2(data.rules.deliveryFeeCents) + ')</span>' : '';
        return '<label class="choice' + (sel ? ' selected' : '') + '"><input type="radio" name="loc" value="' + esc(loc) + '"' + (sel ? ' checked' : '') + '><span>' + esc(loc) + fee + '</span></label>';
      }).join('') + '</div>' +
      (locs.length === 1 && !isDelivery(locs[0]) ? '<p class="loc-note">' + (season && season.place ? 'All ' + esc(season.name) + ' presale orders are picked up here.' : 'This is our only pickup spot.') + ' ' + directionsLink(locs[0]) + '</p>' : directionsLink(cust.location) ? '<p class="loc-note">' + directionsLink(cust.location) + '</p>' : '') +
      '</div>' +
      '<div class="field" id="addrField"' + (isDelivery(cust.location) ? '' : ' hidden') + '>' +
      '<label for="addr">Delivery address</label><input type="text" id="addr" autocomplete="street-address" value="' + esc(cust.address) + '"></div>' +
      (season && season.place ? '' : '<p class="muted small" style="margin:10px 0 0">Need delivery instead? Tell us in the notes on the next step &ndash; a delivery fee may be added at Sugar Lane&rsquo;s discretion.</p>') + '</div>';

    html += '<div class="panel"><div class="field" style="margin-top:0"><span class="label">Pickup day</span>';
    var slots = availSlots();
    if (season) html += '<p class="notice" style="margin:0 0 12px">' + esc(season.name) + ' presale boxes are picked up on ' + esc(seasonDays(season)) +
      (season.place ? ' at ' + esc(season.place) : '') + '.</p>';
    if (data.partial) {
      html += loadFailed ? '<p class="error">We couldn\'t load the pickup times. Please refresh the page to try again.</p>'
        : '<p class="muted">Loading pickup times\u2026</p>';
    } else if (!slots.length) {
      html += '<p class="muted">There are no open pickup times right now. Please check back soon or contact us.</p>';
    } else {
      html += '<div class="dates" id="dates">' + slots.map(function (d) {
        var p = d.label.split(', ');
        var sel = state.date === d.date;
        return '<button class="chip date-chip' + (sel ? ' selected' : '') + '" data-date="' + d.date + '">' +
          '<span class="dow">' + esc(p[0]) + '</span><span class="day">' + esc(p[1]) + '</span>' +
          (d.rush ? '<span class="rush">+' + data.rules.rushPct + '% rush</span>' : '') + '</button>';
      }).join('') + '</div>';
    }
    if (!season) html += '<p class="muted small" style="margin:10px 0 0">Need it sooner? <a href="/book/">Send a custom request</a>. If we can fit it in, we&rsquo;ll quote you a rush price first.</p>';
    html += '</div><div class="field" id="timesField"></div></div>';
    app.innerHTML = html;

    app.onchange = function (e) {
      if (e.target.name === 'loc') {
        cust.location = e.target.value;
        state.quote = null;
        save();
        app.querySelectorAll('.choice').forEach(function (c) { c.classList.toggle('selected', c.querySelector('input').checked); });
        $('#addrField').hidden = !isDelivery(cust.location);
        renderPickupBar();
      }
    };
    app.oninput = function (e) {
      if (e.target.id === 'addr') { cust.address = e.target.value; save(); renderPickupBar(); }
    };
    app.onclick = function (e) {
      var d = e.target.closest('.date-chip');
      if (d) {
        state.date = d.getAttribute('data-date');
        if (state.slot && state.slot.indexOf(state.date) !== 0) state.slot = null;
        save();
        app.querySelectorAll('.date-chip').forEach(function (c) { c.classList.toggle('selected', c === d); });
        renderTimes();
        renderPickupBar();
        return;
      }
      var t = e.target.closest('.time-chip');
      if (t) {
        state.slot = t.getAttribute('data-key');
        state.quote = null;
        save();
        app.querySelectorAll('.time-chip').forEach(function (c) { c.classList.toggle('selected', c === t); });
        renderPickupBar();
      }
    };
    if (!state.date && state.slot) state.date = state.slot.split(' ')[0];
    if (slots.length === 1 && state.date !== slots[0].date) {
      state.date = slots[0].date;
      app.querySelectorAll('.date-chip').forEach(function (c) { c.classList.add('selected'); });
    }
    renderTimes();
    renderPickupBar();
    var selDate = $('.date-chip.selected');
    if (selDate) selDate.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function findSlot(key) {
    var slots = availSlots();
    for (var i = 0; i < slots.length; i++) {
      for (var j = 0; j < slots[i].times.length; j++) if (slots[i].times[j].key === key) return slots[i];
    }
    return null;
  }

  function renderTimes() {
    var f = $('#timesField');
    var day = availSlots().filter(function (d) { return d.date === state.date; })[0];
    if (!day) { f.innerHTML = ''; return; }
    f.innerHTML = '<span class="label">Pickup time on ' + esc(day.label) + '</span>' +
      (day.rush ? '<p class="notice" style="margin:4px 0 10px">This date is less than ' + data.rules.standardDays + ' days away, so a ' + data.rules.rushPct + '% rush fee applies.</p>' : '') +
      '<div class="times">' + day.times.map(function (t) {
        return '<button class="chip time-chip' + (state.slot === t.key ? ' selected' : '') + '" data-key="' + t.key + '">' + esc(t.label) + '</button>';
      }).join('') + '</div>';
  }

  /** Directions link for a pickup place (her Walmart has a saved Apple Maps pin). */
  function mapsUrl(loc) {
    if (/walmart/i.test(loc)) return CONTENT.pickupMap || 'https://maps.apple/p/CvwBp5KZyTdTFZ';
    return 'https://maps.google.com/?q=' + encodeURIComponent(loc);
  }
  function directionsLink(loc) {
    return loc && !isDelivery(loc) ? '<a class="dir-link" href="' + esc(mapsUrl(loc)) + '" target="_blank" rel="noopener">Get directions ↗</a>' : '';
  }

  function pickupReady() {
    var c = state.customer;
    return state.slot && c.location && (!isDelivery(c.location) || c.address.trim().length >= 6);
  }

  function renderPickupBar() {
    setCheckoutBar('<div class="sum"><b>' + money2(subtotal()) + '</b><div>' + esc(slotText() || 'Choose a location, day and time') + '</div></div>' +
      '<button class="btn btn-primary" id="next"' + (pickupReady() ? '' : ' disabled') + '>Your info →</button>');
    $('#next').onclick = function () { goStep('details'); };
  }

  // ----- details -----

  function renderDetails() {
    var c = state.customer;
    var html = '<h2>Your info</h2><div class="panel">' +
      field('name', 'Full name', 'text', c.name, 'name') +
      field('email', 'Email', 'email', c.email, 'email', 'Your confirmation goes here.') +
      field('phone', 'Cell phone', 'tel', c.phone, 'tel') +
      '<div class="field"><span class="label">Best way to reach you</span><div class="seg">' +
      ['Text', 'Call', 'Email'].map(function (o) {
        return '<button class="chip seg-chip' + (c.contactBy === o ? ' selected' : '') + '" data-v="' + o + '">' + o + '</button>';
      }).join('') + '</div></div>' +
      '<label class="check optin"><input type="checkbox" id="updates"' + (c.updates ? ' checked' : '') + '> ' +
      '<span>Email me when seasonal presales open, plus occasional specials and deals. <span class="hint">Unsubscribe anytime.</span></span></label>' +
      '<div class="field"><label for="notes">Anything we should know? <span class="hint">(optional)</span></label>' +
      '<textarea id="notes" placeholder="Colors, theme, the occasion, allergies…">' + esc(state.notes) + '</textarea></div>' +
      '<div class="field" id="heardField"><span class="label">How did you hear about us? <span class="req">Required</span></span><div class="heard-chips">' +
      HEARD_OPTIONS.map(function (o) {
        return '<button class="chip heard-chip' + (c.heard === o ? ' selected' : '') + '" data-v="' + o + '">' + o + '</button>';
      }).join('') + '</div>' +
      '<input type="text" id="heardOther" placeholder="Where did you find us?" autocomplete="off" value="' + esc(c.heardOther || '') + '"' +
      (c.heard === 'Other' ? '' : ' hidden') + ' style="margin-top:8px"></div>' +
      '</div>';

    html += '<div class="panel policy"><b style="color:var(--ink)">Before you order</b>' +
      '<p>🕑 We review every order and will approve or decline it within ' + data.rules.reviewHours + ' hours. ' +
      'We place a hold on your card when you order and only charge it if your order is approved.</p>' +
      (data.cancellationPolicy ? '<p>↩︎ ' + esc(data.cancellationPolicy) + '</p>' : '') +
      (data.allergenNote ? '<p>⚠️ ' + esc(data.allergenNote) + '</p>' : '') +
      '<label class="check" id="agreeField" style="color:var(--ink);margin-top:10px"><input type="checkbox" id="agree"' + (c.agree ? ' checked' : '') + '> <span>I\'ve read and agree to these policies and the <a href="/terms/" target="_blank" rel="noopener">terms</a>. <span class="req">Required</span></span></label></div>';
    app.innerHTML = html;

    app.oninput = function (e) {
      var id = e.target.id;
      if (id === 'notes') state.notes = e.target.value;
      else if (id === 'heardOther') c.heardOther = e.target.value;
      else if (id === 'agree') c.agree = e.target.checked;
      else if (id === 'updates') c.updates = e.target.checked;
      else if (Object.prototype.hasOwnProperty.call(c, id)) c[id] = e.target.value;
      save();
      renderDetailsBar();
    };
    app.onchange = app.oninput;
    app.onclick = function (e) {
      var h = e.target.closest('.heard-chip');
      if (h) {
        c.heard = h.getAttribute('data-v');
        save();
        renderDetailsBar();
        app.querySelectorAll('.heard-chip').forEach(function (x) { x.classList.toggle('selected', x.getAttribute('data-v') === c.heard); });
        var other = $('#heardOther');
        other.hidden = c.heard !== 'Other';
        if (!other.hidden) other.focus();
        return;
      }
      var s = e.target.closest('.seg-chip');
      if (!s) return;
      c.contactBy = s.getAttribute('data-v');
      save();
      app.querySelectorAll('.seg-chip').forEach(function (x) { x.classList.toggle('selected', x === s); });
    };
    renderDetailsBar();
  }

  var HEARD_OPTIONS = ['Instagram', 'Facebook', 'Google', 'Friend or family', 'Pop-up event', 'Other'];

  // "Other" plus what they typed, e.g. "Other: church bulletin".
  function heardAnswer() {
    var c = state.customer;
    var other = String(c.heardOther || '').trim();
    return c.heard === 'Other' && other ? 'Other: ' + other : (c.heard || '');
  }

  function field(id, label, type, value, autocomplete, hint, optional) {
    return '<div class="field"><label for="' + id + '">' + esc(label) + (optional ? ' <span class="hint">(optional)</span>' : '') + '</label>' +
      '<input type="' + type + '" id="' + id + '" value="' + esc(value) + '" autocomplete="' + autocomplete + '"' +
      (type === 'tel' ? ' inputmode="tel"' : '') + '>' + (hint ? '<div class="hint muted" style="font-size:13px;margin-top:4px">' + esc(hint) + '</div>' : '') + '</div>';
  }

  function detailsOk() {
    var c = state.customer;
    return c.name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim()) &&
      c.phone.replace(/\D/g, '').length >= 10 && !!c.heard && (c.heard !== 'Other' || !!String(c.heardOther || '').trim()) && c.agree;
  }

  /** What's still missing on the Your info step, in page order. */
  function missingDetails() {
    var c = state.customer, out = [];
    if (c.name.trim().length < 2) out.push({ el: 'name', short: 'your name', msg: 'Please enter your full name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) out.push({ el: 'email', short: 'your email', msg: 'Please enter a valid email so we can send your confirmation.' });
    if (c.phone.replace(/\D/g, '').length < 10) out.push({ el: 'phone', short: 'your phone', msg: 'Please enter a 10-digit cell phone number.' });
    if (!c.heard) out.push({ el: 'heardField', short: 'how you heard about us', msg: 'Please pick one: how did you hear about us?' });
    else if (c.heard === 'Other' && !String(c.heardOther || '').trim()) out.push({ el: 'heardField', short: 'where you found us', msg: 'Please tell us where you found us.' });
    if (!c.agree) out.push({ el: 'agreeField', short: 'agree to the policies', msg: 'Please check the box to agree to the policies.' });
    return out;
  }

  // Red note under each missing field (only after they've tried to continue).
  function showMissing(list) {
    app.querySelectorAll('.missing-msg').forEach(function (m) { m.remove(); });
    app.querySelectorAll('.is-missing').forEach(function (m) { m.classList.remove('is-missing'); });
    list.forEach(function (m) {
      var el = document.getElementById(m.el);
      if (!el) return;
      var box = el.id === 'agreeField' ? el : (el.closest('.field') || el);
      box.classList.add('is-missing');
      var note = document.createElement('div');
      note.className = 'missing-msg';
      note.setAttribute('role', 'alert');
      note.textContent = m.msg;
      box.insertAdjacentElement(box.tagName === 'LABEL' ? 'afterend' : 'beforeend', note);
    });
  }

  function renderDetailsBar() {
    var missing = missingDetails(), ok = !missing.length;
    if (state.triedNext) showMissing(missing);
    var needs = missing.map(function (m) { return m.short; }).filter(function (v, i, arr) { return arr.indexOf(v) === i; });
    setCheckoutBar('<div class="sum"><b>' + money2(subtotal()) + '</b><div' + (ok ? '' : ' class="sum-need"') + '>' +
      (ok ? 'Next: review and pay' : 'Still needed: ' + esc(needs.join(', '))) + '</div></div>' +
      '<button class="btn btn-primary' + (ok ? '' : ' btn-soft') + '" id="next">Review →</button>');
    $('#next').onclick = function () {
      var list = missingDetails();
      if (!list.length) { state.triedNext = false; return goStep('pay'); }
      state.triedNext = true;
      showMissing(list);
      var first = document.getElementById(list[0].el);
      if (first) {
        (first.id === 'agreeField' ? first : (first.closest('.field') || first)).scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (first.tagName === 'INPUT') setTimeout(function () { first.focus({ preventScroll: true }); }, 350);
      }
    };
  }

  // ----- review & pay -----

  function renderPay() {
    setCheckoutBar('');
    app.innerHTML = '<h2>Review &amp; pay</h2><p class="loading">Calculating your total…</p>';
    if (state.quote && state.quote.forSlot === state.slot && state.quote.forLoc === state.customer.location) return renderPayForm();
    apiPost({ action: 'quote', cart: apiCart(), slot: state.slot, customer: { location: state.customer.location } })
      .then(function (res) {
        if (!res.ok) return quoteFailed(res);
        state.quote = { totals: res.totals, rush: res.rush, forSlot: state.slot, forLoc: state.customer.location };
        save();
        renderPayForm();
      })
      .catch(function () {
        app.innerHTML = '<h2>Review &amp; pay</h2><div class="error">We couldn\'t reach the bakery\'s system. Please check your connection and try again.</div>' +
          '<button class="btn btn-ghost" onclick="location.reload()">Try again</button>';
      });
  }

  function quoteFailed(res) {
    if (res.slotTaken) {
      state.slot = null; state.slotError = res.error;
      return refreshData().then(function () { goStep('pickup'); });
    }
    app.innerHTML = '<h2>Review &amp; pay</h2><div class="error">' + esc(res.error || 'Something went wrong.') + '</div>' +
      '<button class="btn btn-ghost" id="backMenu">← Back to menu</button>';
    $('#backMenu').onclick = function () { backToShop('order'); };
  }

  function renderPayForm() {
    var t = state.quote.totals;
    var c = state.customer;
    var html = '<h2>Review &amp; pay</h2><div class="panel">' +
      cartLines().map(function (l) {
        return '<div class="summary-line"><div>' + (l.it.picks ? '' : esc(plural(l.c.qty, l.it.unit)) + ' · ') + esc(l.label) +
          (l.picks.length ? '<div class="sub">' + esc(l.picks.join(', ')) + '</div>' : '') + '</div><div>' + money2(l.cents) + '</div></div>';
      }).join('') +
      '<div class="summary-line summary-total" style="font-size:15px;font-weight:600"><div>Subtotal</div><div>' + money2(t.subtotal) + '</div></div>' +
      (t.rush ? '<div class="summary-line"><div>Rush fee (' + data.rules.rushPct + '%)</div><div>' + money2(t.rush) + '</div></div>' : '') +
      (t.delivery ? '<div class="summary-line"><div>Delivery</div><div>' + money2(t.delivery) + '</div></div>' : '') +
      '<div class="summary-line"><div>Tax</div><div>' + money2(t.tax) + '</div></div>' +
      '<div class="summary-line summary-total"><div>Total</div><div>' + money2(t.total) + '</div></div>' +
      '<p class="muted" style="margin:12px 0 0;font-size:14px"><b style="color:var(--ink)">Pickup:</b> ' + esc(slotText()) + ' · ' + esc(c.location) + ' ' + directionsLink(c.location) +
      (c.address ? ' – ' + esc(c.address) : '') + '<br>' + esc(c.name) + ' · ' + esc(c.email) + ' · ' + esc(c.phone) + '</p></div>' +
      '<div class="notice">🔒 <b>You won\'t be charged yet.</b> We\'ll place a hold of ' + money2(t.total) + '. ' +
      'We\'ll approve or decline your order within ' + data.rules.reviewHours + ' hours. You\'re only charged if it\'s approved; otherwise the hold is released.</div>' +
      '<div id="payError"></div>' +
      '<div class="panel"><div class="pay-methods" id="payMethods"><p class="muted" style="margin:0">Loading payment options…</p></div></div>';
    app.innerHTML = html;
    setupPayments().catch(function (err) {
      console.error(err);
      showPayError('Payment options failed to load. Please refresh the page and try again.');
    });
  }

  function showPayError(msg) {
    var el = $('#payError');
    if (el) { el.innerHTML = msg ? '<div class="error">' + esc(msg) + '</div>' : ''; if (msg) el.scrollIntoView({ block: 'center' }); }
  }

  function destroyPay() {
    payWidgets.forEach(function (w) { try { w.destroy(); } catch (e) { /* ignore */ } });
    payWidgets = [];
  }

  function loadSquareSdk() {
    if (window.Square) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = CONFIG.SQUARE_ENV === 'production' ? 'https://web.squarecdn.com/v1/square.js' : 'https://sandbox.web.squarecdn.com/v1/square.js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('Square failed to load')); };
      document.head.appendChild(s);
    });
  }

  function setupPayments() {
    destroyPay();
    var box = $('#payMethods');
    var amount = (state.quote.totals.total / 100).toFixed(2);

    if (!CONFIG.SQUARE_APP_ID) {
      box.innerHTML = '<p class="muted" style="margin:0 0 8px">Test mode: no real payment is taken.</p>' +
        '<button class="btn btn-primary btn-block" id="mockPay">Place test order</button>';
      $('#mockPay').onclick = function () { submitOrder('mock-token', 'Test'); };
      return Promise.resolve();
    }

    return loadSquareSdk().then(function () {
      payments = payments || window.Square.payments(CONFIG.SQUARE_APP_ID, CONFIG.SQUARE_LOCATION_ID);
      box.innerHTML =
        '<div id="apple-pay-wrap" hidden><div class="apple-pay-button" id="apple-pay-button" role="button" aria-label="Pay with Apple Pay"></div></div>' +
        '<div id="google-pay-button" hidden></div>' +
        '<div id="cash-app-pay" hidden></div>' +
        '<div class="pay-divider" id="orCard" hidden>or pay with card</div>' +
        '<div id="card-container"></div>' +
        '<button class="btn btn-primary btn-block" id="cardPay" disabled>Place order · hold ' + money2(state.quote.totals.total) + '</button>';

      var request = function () {
        return payments.paymentRequest({
          countryCode: 'US', currencyCode: 'USD',
          total: { amount: amount, label: data.business.name + ' (hold – charged when approved)' }
        });
      };
      function walletShown() { $('#orCard').hidden = false; }

      var tasks = [];
      tasks.push(payments.card().then(function (card) {
        payWidgets.push(card);
        return card.attach('#card-container').then(function () {
          var btn = $('#cardPay');
          btn.disabled = false;
          btn.onclick = function () {
            if (busy) return;
            var names = state.customer.name.trim().split(/\s+/);
            tokenizeAndSubmit(function () {
              return card.tokenize({
                amount: amount, currencyCode: 'USD', intent: 'CHARGE', customerInitiated: true, sellerKeyedIn: false,
                billingContact: {
                  givenName: names[0], familyName: names.slice(1).join(' ') || undefined,
                  email: state.customer.email.trim(), phone: state.customer.phone
                }
              });
            }, 'Card');
          };
        });
      }));

      tasks.push(payments.applePay(request()).then(function (applePay) {
        $('#apple-pay-wrap').hidden = false; walletShown();
        $('#apple-pay-button').onclick = function () { tokenizeAndSubmit(function () { return applePay.tokenize(); }, 'Apple Pay'); };
      }).catch(function () { /* not available on this device */ }));

      // Google Pay on iPhones/iPads runs through a pop-up that often fails (especially in in-app browsers
      // like Messages or Instagram), so iOS shoppers get Apple Pay, Cash App Pay and card instead.
      var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (!isIOS) tasks.push(payments.googlePay(request()).then(function (googlePay) {
        payWidgets.push(googlePay);
        return googlePay.attach('#google-pay-button', { buttonSizeMode: 'fill', buttonType: 'long' }).then(function () {
          $('#google-pay-button').hidden = false; walletShown();
          $('#google-pay-button').onclick = function () { tokenizeAndSubmit(function () { return googlePay.tokenize(); }, 'Google Pay'); };
        });
      }).catch(function () { /* not available */ }));

      tasks.push(payments.cashAppPay(request(), { redirectURL: location.origin + '/checkout/', referenceId: state.draftId }).then(function (cashApp) {
        payWidgets.push(cashApp);
        cashApp.addEventListener('ontokenization', function (event) {
          var d = event.detail || {};
          if (d.error || !d.tokenResult || d.tokenResult.status !== 'OK') {
            showPayError('Cash App Pay didn\'t finish. Please try again or use another payment method.');
            return;
          }
          submitOrder(d.tokenResult.token, 'Cash App Pay');
        });
        return cashApp.attach('#cash-app-pay', { shape: 'semiround', width: 'full' }).then(function () {
          $('#cash-app-pay').hidden = false; walletShown();
        });
      }).catch(function () { /* not available */ }));

      return Promise.all(tasks);
    });
  }

  function tokenizeAndSubmit(tokenize, method) {
    if (busy) return;
    showPayError('');
    tokenize().then(function (result) {
      if (result.status === 'OK') return submitOrder(result.token, method);
      if (result.status === 'Cancel') return;
      var msg = (result.errors && result.errors[0] && result.errors[0].message) || 'Please check your payment details.';
      showPayError(msg);
    }).catch(function (e) {
      console.error(e);
      showPayError('Payment didn\'t go through. Please try again.');
    });
  }

  function submitOrder(token, method) {
    if (busy) return;
    busy = true;
    var btns = app.querySelectorAll('button');
    btns.forEach(function (b) { b.disabled = true; });
    var placing = document.createElement('p');
    placing.className = 'loading';
    placing.textContent = 'Placing your order…';
    $('#payMethods').appendChild(placing);

    apiPost({
      action: 'placeOrder', draftId: state.draftId, cart: apiCart(), slot: state.slot,
      customer: Object.assign({}, state.customer, { heard: heardAnswer() }), notes: state.notes, token: token,
      quotedTotal: state.quote.totals.total, paymentMethod: method
    }).then(function (res) {
      busy = false;
      if (res.ok) {
        var summary = { orderNo: res.orderNo, total: state.quote.totals.total, email: state.customer.email, when: slotText(), where: state.customer.location };
        track('purchase', { transaction_id: res.orderNo, value: summary.total / 100, currency: 'USD' });
        destroyPay();
        var keep = state.customer;
        state = freshState();
        state.customer.name = keep.name; state.customer.email = keep.email; state.customer.phone = keep.phone; state.customer.contactBy = keep.contactBy;
        state.view = 'checkout';
        state.step = 'done';
        state.done = summary;
        save();
        renderCheckout();
        window.scrollTo(0, 0);
        return;
      }
      placing.remove();
      btns.forEach(function (b) { b.disabled = false; });
      if (res.slotTaken) { state.slot = null; state.slotError = res.error; return refreshData().then(function () { goStep('pickup'); }); }
      if (res.totals) { state.quote = null; save(); showPayError(res.error); return setTimeout(renderPay, 2500); }
      showPayError(res.error || 'Something went wrong. You have not been charged.');
    }).catch(function () {
      busy = false;
      placing.remove();
      btns.forEach(function (b) { b.disabled = false; });
      showPayError('We couldn\'t reach the bakery\'s system. Check your email before trying again – if you got a confirmation, your order went through.');
    });
  }

  // ----- done -----

  function renderDone() {
    setCheckoutBar('');
    var d = state.done || {};
    app.innerHTML = '<div class="done"><img src="images/logo-badge.png" alt=""><h2>Order received!</h2>' +
      '<p>Order <b>' + esc(d.orderNo) + '</b>' + (d.when ? ' for <b>' + esc(d.when) + '</b>' : '') + '.</p>' +
      (d.where ? '<div class="done-where"><span>Pickup at</span><b>' + esc(d.where) + '</b>' + directionsLink(d.where) + '</div>' : '') +
      '<div class="notice" style="text-align:left">You have <b>not</b> been charged yet. ' +
      'We\'ll review your order within ' + data.rules.reviewHours + ' hours. We\'ll email <b>' + esc(d.email) +
      '</b> when it\'s approved (that\'s when your card is charged ' + money2(d.total || 0) + ') or if we can\'t make it (the hold is released). Both emails include your pickup time and place.</div>' +
      '<button class="btn btn-ghost" id="again">Back to the site</button></div>';
    $('#again').onclick = function () { state.step = 'pickup'; state.done = null; save(); backToShop('home'); };
  }

  // ================= boot =================

  function refreshData() {
    return apiGet().then(function (d) {
      if (!d.ok) throw new Error(d.error || 'Failed to load');
      data = d;
      state.cart = state.cart.filter(function (c) { return byId(c.id); });
      if (bookingOpen !== null && window.SLOrderForm) window.SLOrderForm.booked(d.bookedDays); // for the "that week is full" note
    });
  }

  function wireChrome() {
    document.getElementById('cartBtn').onclick = openCart;
    var toggle = document.getElementById('menuToggle');
    var nav = document.getElementById('nav');
    var scrim = document.getElementById('navScrim');
    function setMenu(open) {
      nav.classList.toggle('open', open);
      scrim.hidden = !open;
      document.body.classList.toggle('menu-open', open);
      toggle.setAttribute('aria-expanded', open);
      if (open) document.getElementById('navClose').focus();
    }
    toggle.onclick = function () { setMenu(!nav.classList.contains('open')); };
    document.getElementById('navClose').onclick = function () { setMenu(false); toggle.focus(); };
    scrim.onclick = function () { setMenu(false); };
    nav.onclick = function (e) {
      if (!e.target.closest('a')) return;
      setMenu(false);
    };
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); toggle.focus(); }
    });
    ['productOverlay', 'cartOverlay'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', function (e) {
        if (e.target.id !== id) return;
        if (id === 'productOverlay') closeProduct(); else closeCart();
      });
    });
    var lbEl = document.getElementById('lightbox');
    lbEl.onclick = function (e) {
      if (e.target.closest('.lb-prev')) return stepLightbox(-1);
      if (e.target.closest('.lb-next')) return stepLightbox(1);
      if (e.target.closest('.lb-close') || e.target === lbEl) closeLightbox();
    };
    document.addEventListener('keydown', function (e) {
      if (!lbEl.hidden) {
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') stepLightbox(-1);
        else if (e.key === 'ArrowRight') stepLightbox(1);
        return;
      }
      if (e.key !== 'Escape') return;
      if (!document.getElementById('productOverlay').hidden) closeProduct();
      else if (!document.getElementById('cartOverlay').hidden) closeCart();
    });
  }

  var loadFailed = false; // the live menu and pickup times didn't load

  /** Everything the shop pages show, to tell whether the live menu differs from the one on screen. */
  function shopKey(d) { return JSON.stringify([d.menu, d.events, d.seasonal, d.rules, d.locations]); }

  /** The live menu arrived: update the page in place, without jumping back to the top or interrupting typing. */
  function showFresh(shown) {
    if (state.view === 'checkout') {
      if (!state.cart.length && state.step !== 'done') navigate('/order/', true);
      else if (state.step === 'pickup') renderCheckout();
      return;
    }
    document.title = pageTitle(currentRoute());
    if (shopKey(data) !== shown) renderShop();
  }

  function boot() {
    // Count the visit right away; the menu can take a few seconds to load.
    forwardHash();
    var first = currentRoute();
    document.title = pageTitle(first);
    trackPage(first);
    wireChrome();
    fitViewport();
    window.addEventListener('resize', fitViewport);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', fitViewport);
      window.visualViewport.addEventListener('scroll', fitViewport);
    }
    // Photos don't depend on the menu, so show them right away.
    renderShowcases();
    // Taps on any "custom order" link or card count as a lead.
    document.addEventListener('click', function (e) {
      var l = e.target.closest && e.target.closest('.custom-link, .product-custom');
      if (l) track('generate_lead', { link_text: (l.textContent || '').trim().slice(0, 60), page_path: '/' + (currentRoute() || '') });
    });
    setCustomLinks();
    if (first.split('/')[0] === 'book') initBooking(); // the form doesn't need the menu
    var cached = CONFIG.API_URL && (cachedInit() || builtInMenu());
    if (cached) {
      // Show the remembered menu now; swap in the fresh one when it arrives (pickup slots must be current before checkout).
      data = cached;
      state.cart = state.cart.filter(function (c) { return byId(c.id); });
      route();
      var shown = shopKey(cached);
      refreshData().then(function () { showFresh(shown); }).catch(function () {
        loadFailed = true;
        if (data.partial && state.view === 'checkout') renderCheckout();
      });
      return;
    }
    var ready = CONFIG.API_URL ? Promise.resolve() : loadMock();
    ready.then(refreshData).then(function () {
      if (state.step === 'pay' && !state.quote) state.step = 'details';
      route();
    }).catch(function (err) {
      console.error(err);
      if (document.getElementById('menuGrid')) document.getElementById('menuGrid').innerHTML = '<div class="error">The menu couldn\'t load. Please refresh the page, or email sugarlaneok@gmail.com to order.</div>';
      if (document.getElementById('menuLead')) document.getElementById('menuLead').textContent = '';
    });
  }

  function loadMock() {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'dev-mock.js';
      s.onload = function () { window.SLMock.ready.then(resolve, reject); };
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  /** Slide-down bar on every page (except the presale page itself) linking to the presale. */
  // In-page jump links (the page has <base href="/">, so a bare "#id" link would go to the homepage).
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-jump]');
    var target = a && document.getElementById(a.getAttribute('data-jump'));
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  function presaleBanner() {
    var st = countdownState();
    if (!st || st.closed || /^\/seasonal/.test(location.pathname) || document.querySelector('.promo')) return;
    try { if (sessionStorage.getItem('promoHidden') === st.c.end) return; } catch (e) {}
    var spots = st.spots + (st.spots === 1 ? ' spot' : ' spots');
    var close = MONTHS[Number(st.c.end.split('-')[1]) - 1] + ' ' + Number(st.c.end.split('-')[2]);
    var msg = st.now < st.start
      ? 'Christmas presale opens ' + seasonDate(st.c.start).replace(/^\w+, /, '') + ' · only ' + spots + ' available'
      : 'Only ' + spots + ' left for the Christmas presale · order by ' + close;
    var bar = document.createElement('div');
    bar.className = 'promo';
    bar.innerHTML = '<a class="promo-link" href="/seasonal/"><span aria-hidden="true">🎄</span> ' + esc(msg) +
      ' <b>' + (st.now < st.start ? 'See the menu' : 'Reserve yours') + ' →</b></a>' +
      '<button class="promo-x" aria-label="Hide this message">×</button>';
    bar.querySelector('.promo-x').onclick = function () {
      bar.classList.remove('show');
      try { sessionStorage.setItem('promoHidden', st.c.end); } catch (e) {}
      setTimeout(function () { bar.remove(); }, 300);
    };
    var top = document.querySelector('.topbar') || document.body; // inside the sticky header so it never hides behind it
    top.insertBefore(bar, top.firstChild);
    void bar.offsetHeight; // lay it out closed first so the slide-down animates
    setTimeout(function () { bar.classList.add('show'); }, 120);
  }

  presaleBanner();
  boot();
})();
