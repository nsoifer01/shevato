// Marketing-site regression: the 8 root pages plus navigation and responsive
// behaviour. Assertions here are deliberately about structure and wiring, not
// wording, so ordinary copy edits do not turn the suite red.
import {
  newPage, closePage, goto, evaluate, evalAsync, clickSel, setViewport, setValue,
  sleep, cleanErrors, firstPartyFailures, waitForExpr, hoverSel, interceptNetwork,
  pressKey, typeInto, setOffline,
} from '../cdp.mjs';
import { readFileSync } from 'node:fs';

// Firebase Auth REST host. Failing it (via interceptNetwork) is how the auth
// form checks below exercise the "service unreachable" path without a network
// and without ever reaching the production project.
const IDENTITY_HOST = /identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com/i;

const PAGES = ['home', 'work', 'apps', 'about', 'contact', 'privacy', '404', 'moadon-alef'];
// Every app, from the canonical machine-readable list.
const APP_SLUGS = JSON.parse(readFileSync(new URL('../../../assets/apps-manifest.json', import.meta.url), 'utf8')).apps.map((a) => a.slug);

// Intended robots meta per page, read from the committed HTML. 404 is the one
// deliberate noindex; the apex shell (index.html) deliberately carries NO
// robots meta at all and is asserted separately below.
const INDEXABLE_ROBOTS = 'index, follow, max-image-preview:large';
const ROBOTS = {
  home: INDEXABLE_ROBOTS, work: INDEXABLE_ROBOTS, apps: INDEXABLE_ROBOTS,
  about: INDEXABLE_ROBOTS, contact: INDEXABLE_ROBOTS, privacy: INDEXABLE_ROBOTS,
  'moadon-alef': INDEXABLE_ROBOTS, '404': 'noindex, follow',
};

// moadon-alef is a standalone, separately-branded landing: it injects its own
// footer partial (footer-moadon-alef) and deliberately carries no site header
// or nav. 404 deliberately has no canonical, because it carries noindex and is
// not a real page. Both are design decisions, not omissions.
const NO_SITE_CHROME = new Set(['moadon-alef']);
const NO_CANONICAL = new Set(['404']);

export async function run({ base, cdpPort }) {
  const R = [];
  const t = (name, pass, detail = '') => R.push({ name, pass: !!pass, detail });

  const s = await newPage(cdpPort);
  await setViewport(s, 1280, 900);

  for (const p of PAGES) {
    await goto(s, `${base}/${p}.html`, { settle: 2600 });
    const d = await evaluate(s, `(()=>({
      title: document.title,
      h1count: document.querySelectorAll('h1').length,
      header: !!document.querySelector('#header'),
      footer: !!document.querySelector('#footer'),
      navLinks: document.querySelectorAll('#header nav a').length,
      canonical: !!document.querySelector('link[rel=canonical]'),
      desc: !!document.querySelector('meta[name=description]'),
      lang: document.documentElement.lang || null,
      robots: (document.querySelector('meta[name=robots]')||{}).content || null,
      imgsNoAlt: [...document.images].filter(i=>!i.hasAttribute('alt')).length,
      unnamedLinks: [...document.querySelectorAll('a')].filter(a=>
        !a.textContent.trim() && !a.getAttribute('aria-label')
        && !a.querySelector('img[alt]:not([alt=""])')).length
    }))()`);

    t(`${p}: no JS errors`, cleanErrors(s).length === 0, cleanErrors(s).slice(0, 2).join(' | '));
    // Network-level truth: cleanErrors() must ignore console noise from
    // blocked external hosts, so a LOCAL 404 (broken image, missing CSS)
    // is caught here instead, where the URL's origin is unambiguous.
    const fpf = firstPartyFailures(s, base);
    t(`${p}: no first-party network failures`, fpf.length === 0, fpf.slice(0, 2).join(' | '));
    t(`${p}: robots meta matches intent`, d.robots === ROBOTS[p], String(d.robots));
    t(`${p}: has a title`, !!d.title && d.title.length > 5, d.title);
    t(`${p}: exactly one h1`, d.h1count === 1, `found ${d.h1count}`);
    t(`${p}: footer partial injected`, d.footer);
    t(`${p}: meta description present`, d.desc);
    t(`${p}: html lang set`, !!d.lang, String(d.lang));
    t(`${p}: every image has alt`, d.imgsNoAlt === 0, `${d.imgsNoAlt} missing`);
    t(`${p}: no unnamed links`, d.unnamedLinks === 0, `${d.unnamedLinks} unnamed`);
    if (!NO_CANONICAL.has(p)) t(`${p}: canonical present`, d.canonical);
    if (!NO_SITE_CHROME.has(p)) {
      t(`${p}: header partial injected`, d.header);
      if (p !== '404') t(`${p}: nav links present`, d.navLinks >= 5, `${d.navLinks} links`);
    }
  }

  // --- rendered SEO directives, desktop vs mobile ---------------------------
  // What Google indexes is the RENDERED mobile page (mobile-first indexing),
  // after main.js has injected the chrome. The build-time gate
  // (scripts/seo-gate.mjs) reads dist/ bytes; this checks the same directives
  // survive JavaScript, and that the 390 px page carries the same robots,
  // canonical, heading and main content as the 1280 px one. The one built
  // show page CI provides (build-show-pages.js --only=tt0903747) stands in
  // for the generated pages.
  const rendered = [
    ...PAGES.filter((p) => p !== '404').map((p) => [`/${p}.html`, `/${p}`]),
    ...APP_SLUGS.map((a) => [`/apps/${a}/index.html`, `/apps/${a}/`]),
    ['/apps/rising-shows/shows/breaking-bad-tt0903747/index.html', '/apps/rising-shows/shows/breaking-bad-tt0903747/'],
  ];
  const snapshot = async (path) => {
    await goto(s, `${base}${path}`, { settle: 1500 });
    return evaluate(s, `(()=>{
      const main = document.querySelector('main') || document.body;
      return {
        robots: (document.querySelector('meta[name=robots]')||{}).content || null,
        canonical: (document.querySelector('link[rel=canonical]')||{}).href || null,
        h1: ((document.querySelector('h1')||{}).textContent || '').trim().replace(/\\s+/g, ' '),
        words: (main.textContent || '').split(/\\s+/).filter(Boolean).length,
        links: main.querySelectorAll('a[href]').length,
      };})()`);
  };
  for (const [path, clean] of rendered) {
    // The show page is generated (CI builds it with --only=tt0903747). Missing
    // locally, it is a precondition skip with the reason, which run.mjs turns
    // into a failure on CI, not four misleading failures against the 404 page.
    if (path.includes('/shows/') && (await fetch(`${base}${path}`)).status !== 200) {
      for (const what of ['rendered robots is indexable', 'rendered canonical is the clean URL', 'mobile and desktop carry the same robots, canonical and h1', 'mobile DOM keeps the main content']) {
        R.push({ name: `${clean}: ${what}`, pass: true, skipped: true, detail: 'show page not built: node apps/rising-shows/scripts/build-show-pages.js --only=tt0903747' });
      }
      continue;
    }
    await setViewport(s, 1280, 900);
    const desk = await snapshot(path);
    await setViewport(s, 390, 844, true);
    const mob = await snapshot(path);
    const name = clean;
    t(`${name}: rendered robots is indexable`, !!desk.robots && !/noindex|none/i.test(desk.robots), String(desk.robots));
    t(`${name}: rendered canonical is the clean URL`, desk.canonical === `https://shevato.com${clean}`, String(desk.canonical));
    t(`${name}: mobile and desktop carry the same robots, canonical and h1`,
      mob.robots === desk.robots && mob.canonical === desk.canonical && mob.h1 === desk.h1,
      JSON.stringify({ desk: [desk.robots, desk.canonical, desk.h1], mob: [mob.robots, mob.canonical, mob.h1] }));
    t(`${name}: mobile DOM keeps the main content (${mob.words} vs ${desk.words} words, ${mob.links} vs ${desk.links} links)`,
      desk.words > 50 && mob.words >= desk.words * 0.95 && mob.links >= desk.links * 0.95);
  }
  await setViewport(s, 1280, 900);

  // --- hero CTAs + app grid ------------------------------------------------
  await goto(s, `${base}/home.html`, { settle: 2600 });
  const home = await evaluate(s, `(()=>{
    const btns=[...document.querySelectorAll('.hero .cta-row .button')];
    return { ctaCount:btns.length,
      variants:[...new Set(btns.map(b=>b.className))],
      backgrounds:[...new Set(btns.map(b=>getComputedStyle(b).backgroundColor))],
      appLinksGone: !document.querySelector('.home-app-links') };})()`);
  t('home: three hero CTAs', home.ctaCount === 3, String(home.ctaCount));
  t('home: CTAs share one variant', home.variants.length === 1, home.variants.join(' / '));
  t('home: CTAs share one background', home.backgrounds.length === 1, home.backgrounds.join(' / '));
  // The per-app grid was removed 2026-08-12: /apps is the one route, via the
  // hero button, so the homepage carries no app inventory to drift.
  t('home: no per-app link grid', home.appLinksGone, 'stale .home-app-links present');

  // Every app must resolve from the hub's linked preview images, which are
  // the canonical browse surface now that home carries no per-app grid.
  await goto(s, `${base}/apps.html`, { settle: 2000 });
  const hub = await evaluate(s, `(()=>{
    const links=[...document.querySelectorAll('a.app-preview-link')];
    return { hrefs:links.map(a=>a.getAttribute('href')),
      names:links.map(a=>(a.getAttribute('aria-label')||'').replace(/^Open /,'')) };})()`);
  t('apps hub: every preview image is a link', hub.hrefs.length > 0 && hub.hrefs.every(h => /^apps\/[a-z0-9-]+\/$/.test(h)), hub.hrefs.join(', '));
  for (let i = 0; i < hub.hrefs.length; i++) {
    await goto(s, `${base}/${hub.hrefs[i]}`, { settle: 1500 });
    const ok = await evaluate(s, "document.title.length>0 && !!document.querySelector('h1,h2')");
    t(`apps hub: preview link ${hub.names[i]} resolves`, !!ok, hub.hrefs[i]);
  }

  // --- apps hub: search + category filters ---------------------------------
  // Selectors come straight from apps.html: #app-search, .app-filter-bar
  // button[data-filter], .highlights section[data-category]. Filtering sets
  // section.style.display, so visibility is asserted on that.
  const CARD_SEL = '.highlights section[data-category]';
  const visExpr = `[...document.querySelectorAll(${JSON.stringify(CARD_SEL)})]
    .filter(x=>x.style.display!=='none').length`;
  await goto(s, `${base}/apps.html`, { settle: 1800 });
  const allCards = await evaluate(s, visExpr);
  t('apps hub: all app cards visible initially', allCards >= 8, `${allCards} cards`);

  await setValue(s, '#app-search', 'mario kart');
  t('apps hub: search narrows to the matching card',
    await waitForExpr(s, `(${visExpr}) === 1`), `now ${await evaluate(s, visExpr)}`);

  await setValue(s, '#app-search', 'zzz-no-app-matches-this');
  t('apps hub: no-match query hides every card',
    await waitForExpr(s, `(${visExpr}) === 0`), `${await evaluate(s, visExpr)} still visible`);
  // With a zero-match query active, a user must see an empty-state message
  // and a screen reader must get an aria-live results announcement
  // (defect 20, fixed 2026-08-15: #app-search-empty + #app-filter-status).
  const emptyState = await evaluate(s, `(()=>{
    const live = [...document.querySelectorAll('[aria-live],[role=status]')]
      .some(el => (el.textContent||'').trim().length > 0);
    const msg = [...document.querySelectorAll('main *, section, p, div')]
      .some(el => el.children.length === 0 && el.offsetParent !== null
        && /no (apps|results|matches)/i.test(el.textContent||''));
    return { live, msg };
  })()`);
  t('apps hub: no-match empty state + SR results announcement',
    emptyState.live && emptyState.msg, `live=${emptyState.live}, msg=${emptyState.msg}`);

  await setValue(s, '#app-search', '');
  t('apps hub: clearing search restores all cards',
    await waitForExpr(s, `(${visExpr}) === ${allCards}`), `${await evaluate(s, visExpr)}/${allCards}`);

  const fitClicked = await clickSel(s, '.app-filter-bar button[data-filter="fitness"]');
  const fitState = await evaluate(s, `(()=>({
    pressed: document.querySelector('.app-filter-bar button[data-filter="fitness"]').getAttribute('aria-pressed'),
    allPressed: document.querySelector('.app-filter-bar button[data-filter="all"]').getAttribute('aria-pressed'),
    cats: [...document.querySelectorAll(${JSON.stringify(CARD_SEL)})]
      .filter(x=>x.style.display!=='none').map(x=>x.getAttribute('data-category')),
  }))()`);
  t('apps hub: category button toggles aria-pressed',
    fitClicked && fitState.pressed === 'true' && fitState.allPressed === 'false',
    `fitness=${fitState.pressed} all=${fitState.allPressed}`);
  t('apps hub: category filter shows only that category',
    fitState.cats.length > 0 && fitState.cats.every((c) => c === 'fitness'), fitState.cats.join(','));

  await clickSel(s, '.app-filter-bar button[data-filter="all"]');
  t('apps hub: All restores every card',
    await waitForExpr(s, `(${visExpr}) === ${allCards}`), `${await evaluate(s, visExpr)}/${allCards}`);

  await goto(s, `${base}/apps.html?q=gym`, { settle: 1800 });
  const deepLink = await evaluate(s, `(()=>({
    q: (document.getElementById('app-search')||{}).value,
    visible: ${visExpr} }))()`);
  t('apps hub: ?q= deep link pre-filters on load',
    deepLink.q === 'gym' && deepLink.visible === 1, JSON.stringify(deepLink));

  // --- header apps dropdown (desktop) ---------------------------------------
  // partials/header.html gives the toggle aria-haspopup/aria-expanded; main.js
  // opens on hover (mouseenter handler) and on keyboard focus (focusin).
  await goto(s, `${base}/home.html`, { settle: 2000 });
  const expandedBefore = await evaluate(s,
    `(document.querySelector('.nav-apps__toggle')||{getAttribute:()=>null}).getAttribute('aria-expanded')`);
  t('header dropdown: closed by default (aria-expanded=false)',
    expandedBefore === 'false', String(expandedBefore));
  const isOpenExpr = `(()=>{const w=document.querySelector('.nav-apps');
    return !!w && w.classList.contains('is-open')})()`;
  await hoverSel(s, '.nav-apps__toggle', { settle: 300 });
  let ddOpen = await waitForExpr(s, isOpenExpr, { timeout: 2500 });
  if (!ddOpen) {
    // Keyboard path (focusin opens the menu) - a real user path, used as the
    // fallback when headless hover proves flaky.
    await evaluate(s, `(()=>{document.querySelector('.nav-apps__toggle').focus(); return 1})()`);
    ddOpen = await waitForExpr(s, isOpenExpr, { timeout: 2500 });
  }
  const dd = await evaluate(s, `(()=>{
    const menu=document.getElementById('nav-apps-menu');
    const links=menu?[...menu.querySelectorAll('a')]:[];
    return { expanded: document.querySelector('.nav-apps__toggle').getAttribute('aria-expanded'),
      visible: links.filter(a=>a.getBoundingClientRect().height>0).length,
      total: links.length };})()`);
  t('header dropdown: opens and sets aria-expanded=true',
    ddOpen && dd.expanded === 'true', JSON.stringify(dd));
  t('header dropdown: shows the app links', dd.visible >= 9, `${dd.visible}/${dd.total} visible`);

  // --- nav by real click ---------------------------------------------------
  for (const label of ['work', 'apps', 'about', 'contact']) {
    await goto(s, `${base}/home.html`, { settle: 1800 });
    const clicked = await clickSel(s, `#header nav a[href*="${label}"]`);
    const pathNow = await evaluate(s, 'location.pathname');
    t(`nav: "${label}" navigates`, clicked && pathNow.includes(label), `-> ${pathNow}`);
  }

  // --- contact page --------------------------------------------------------
  // These two checks used to look for `document.querySelector('form')` and
  // call whatever they found "the contact form". contact.html has no form at
  // all; what they were actually inspecting is the SIGN-IN form that main.js
  // injects into every page. So they passed while protecting nothing, and
  // would have kept passing if the contact page went blank. Scope to the page
  // body, assert what the page really offers, and label the fields of the one
  // form that IS there.
  await goto(s, `${base}/contact.html`, { settle: 2200 });
  const cf = await evaluate(s, `(()=>{
    const main = document.querySelector('#main, main, #wrapper') || document.body;
    const pageForms = [...main.querySelectorAll('form')].filter(f => !f.closest('#auth-modal'));
    const contactLinks = [...main.querySelectorAll('a[href^="mailto:"], a[href^="tel:"]')]
      .map(a => a.getAttribute('href'));
    const authFields = [...document.querySelectorAll('#auth-modal input')].filter(x => x.type !== 'hidden');
    return {
      pageForms: pageForms.length,
      contactLinks,
      authFieldCount: authFields.length,
      authLabelled: authFields.every(x =>
        !!document.querySelector('label[for="' + x.id + '"]')
        || !!x.getAttribute('aria-label') || !!x.closest('label')),
    };})()`);
  t('contact: the page offers a way to make contact',
    cf.contactLinks.length > 0, cf.contactLinks.join(', '));
  t('contact: the page itself carries no form (contact is by mail and phone)',
    cf.pageForms === 0, `${cf.pageForms} page-level form(s)`);
  t('auth modal: every field is labelled',
    cf.authFieldCount > 0 && cf.authLabelled, `${cf.authFieldCount} fields`);

  // --- moadon-alef language switcher ----------------------------------------
  // Real markup: .lang-btn[data-lang] buttons; assets/js/language-switcher.js
  // sets documentElement.lang, body.dir, aria-pressed, and persists the choice
  // under localStorage 'moadon-alef-lang'.
  await setViewport(s, 1280, 900);
  await goto(s, `${base}/moadon-alef.html`, { settle: 2200 });
  const langReady = await waitForExpr(s, `typeof window.switchLanguage === 'function'`);
  // Hebrew is the default, as of 2026-09-04. The page targets an Israeli
  // audience and every fixed string on it (title, meta description, Open
  // Graph, the phone number) is Hebrew, but it declared lang="en" and rendered
  // English, so its strongest language signals contradicted each other and
  // Google had to guess which language the page was for. The default now lives
  // in three places that have to agree: <html lang="he" dir="rtl">, the
  // default-hide rule in moadon-alef-theme.css, and savedLanguage() in
  // language-switcher.js.
  const heDefault = await evaluate(s, `(()=>({
    active: (document.querySelector('.lang-btn.active')||{dataset:{}}).dataset.lang,
    rootLang: document.documentElement.lang,
    dir: document.body.dir || document.documentElement.dir || 'ltr',
    heVisible: [...document.querySelectorAll('p[lang="he"]')].some(p=>p.getBoundingClientRect().height>0),
    enHidden: [...document.querySelectorAll('p[lang="en"]')].every(p=>p.getBoundingClientRect().height===0),
  }))()`);
  t('moadon-alef: Hebrew is the default language',
    langReady && heDefault.active === 'he' && heDefault.rootLang === 'he'
      && heDefault.dir === 'rtl' && heDefault.heVisible && heDefault.enHidden,
    JSON.stringify(heDefault));

  // English is still one click away, and switching away from the default has
  // to unwind the RTL layout as well as the visible language.
  await clickSel(s, '.lang-btn[data-lang="en"]', { settle: 500 });
  const en = await evaluate(s, `(()=>({
    lang: document.documentElement.lang, dir: document.body.dir,
    enVisible: [...document.querySelectorAll('p[lang="en"]')].some(p=>p.getBoundingClientRect().height>0),
    heHidden: [...document.querySelectorAll('p[lang="he"]')].every(p=>p.getBoundingClientRect().height===0),
  }))()`);
  t('moadon-alef: English switch sets lang=en, dir=ltr and swaps the copy',
    en.lang === 'en' && en.dir !== 'rtl' && en.enVisible && en.heHidden, JSON.stringify(en));

  await clickSel(s, '.lang-btn[data-lang="he"]', { settle: 500 });
  const he = await evaluate(s, `(()=>({
    lang: document.documentElement.lang, dir: document.body.dir,
    pressed: document.querySelector('.lang-btn[data-lang="he"]').getAttribute('aria-pressed'),
    enPressed: document.querySelector('.lang-btn[data-lang="en"]').getAttribute('aria-pressed'),
    heVisible: [...document.querySelectorAll('p[lang="he"]')].some(p=>p.getBoundingClientRect().height>0),
    enVisible: [...document.querySelectorAll('p[lang="en"]')].some(p=>p.getBoundingClientRect().height>0),
    stored: localStorage.getItem('moadon-alef-lang'),
  }))()`);
  t('moadon-alef: Hebrew switch sets lang=he, dir=rtl, aria-pressed',
    he.lang === 'he' && he.dir === 'rtl' && he.pressed === 'true' && he.enPressed === 'false',
    JSON.stringify({ lang: he.lang, dir: he.dir, pressed: he.pressed }));
  t('moadon-alef: Hebrew content shown, English hidden', he.heVisible && !he.enVisible,
    `he=${he.heVisible} en=${he.enVisible}`);
  t('moadon-alef: language persists to localStorage', he.stored === 'he', String(he.stored));

  await goto(s, `${base}/moadon-alef.html`, { settle: 2200 });
  const persisted = await evaluate(s,
    `(()=>({ lang: document.documentElement.lang, dir: document.body.dir }))()`);
  t('moadon-alef: persisted language restores on reload',
    persisted.lang === 'he' && persisted.dir === 'rtl', JSON.stringify(persisted));

  await clickSel(s, '.lang-btn[data-lang="ru"]', { settle: 500 });
  const ru = await evaluate(s, `(()=>({ lang: document.documentElement.lang, dir: document.body.dir,
    ruVisible: [...document.querySelectorAll('p[lang="ru"]')].some(p=>p.getBoundingClientRect().height>0) }))()`);
  t('moadon-alef: Russian switch sets lang=ru and dir=ltr',
    ru.lang === 'ru' && ru.dir === 'ltr' && ru.ruVisible, JSON.stringify(ru));

  await setViewport(s, 390, 844, true);
  for (const lang of ['en', 'ru', 'he']) {
    await clickSel(s, `.lang-btn[data-lang="${lang}"]`, { settle: 500 });
    const over = await evaluate(s,
      'document.documentElement.scrollWidth - document.documentElement.clientWidth');
    t(`moadon-alef mobile: no horizontal overflow in ${lang}`, over <= 1, `${over}px`);
  }
  // Leave the page on its default so later runs and suites see a fresh state.
  await evaluate(s, `(()=>{ localStorage.removeItem('moadon-alef-lang'); return 1 })()`);
  await setViewport(s, 1280, 900);

  // --- apex shell (index.html) -----------------------------------------------
  // Fetched as text: the shell meta-refreshes to /home instantly, so a
  // navigation would assert against the wrong document. Structure only.
  // The target is the extensionless /home (never /home.html): /home.html
  // 301s to /home on production, so the .html form was a two-hop redirect.
  const apex = await evalAsync(s, `fetch('/index.html').then(r=>r.ok?r.text():'')`);
  t('apex shell: serves with content', typeof apex === 'string' && apex.length > 100,
    `len=${typeof apex === 'string' ? apex.length : typeof apex}`);
  t('apex shell: meta-refresh fallback to /home',
    /http-equiv="refresh"[^>]*url=\/home["'\s]/i.test(apex));
  t('apex shell: apex-redirect.js wiring present', /assets\/js\/apex-redirect\.js/.test(apex));
  t('apex shell: canonical points at /home',
    /rel="canonical" href="https:\/\/shevato\.com\/home"/.test(apex));
  // Deliberately NO robots meta here: a noindex on "/" de-indexed the whole
  // domain root in 2026-06 (the decision is documented inside index.html).
  t('apex shell: no robots meta (deliberate)', !/name="robots"/i.test(apex));

  // --- mobile menu ---------------------------------------------------------
  await setViewport(s, 390, 844, true);
  await goto(s, `${base}/home.html`, { settle: 2600 });
  const opened = await clickSel(s, 'a[href="#menu"]');
  await sleep(700);
  const menu = await evaluate(s, `(()=>{
    const m=document.querySelector('#menu'), c=document.querySelector('#menu .close');
    return { visible: !!m && getComputedStyle(m).visibility!=='hidden',
      links: m?m.querySelectorAll('a').length:0,
      closeNamed: !!c && !!(c.getAttribute('aria-label')||c.textContent.trim()) };})()`);
  t('mobile: menu opens', opened && menu.visible);
  t('mobile: menu has links', menu.links >= 5, String(menu.links));
  t('mobile: close control is named', menu.closeNamed);

  // --- responsive ----------------------------------------------------------
  for (const [w, h, label] of [[390, 844, 'mobile'], [768, 1024, 'tablet'], [1280, 900, 'desktop']]) {
    await setViewport(s, w, h, w < 500);
    for (const p of ['home', 'apps', 'work']) {
      await goto(s, `${base}/${p}.html`, { settle: 1600 });
      const over = await evaluate(s, 'document.documentElement.scrollWidth - document.documentElement.clientWidth');
      t(`${label} ${p}: no horizontal overflow`, over <= 1, `${over}px`);
    }
  }

  // --- moadon-alef footer follows the persisted language -------------------
  // The footer partial is injected by jQuery .load() AFTER DOMContentLoaded,
  // so language-switcher.js must re-apply the saved language once the partial
  // lands (defect D6, 2026-08-22: body Hebrew, footer English after reload).
  await setViewport(s, 1280, 900);
  await goto(s, `${base}/moadon-alef.html`, { settle: 1500 });
  await evaluate(s, `(()=>{ localStorage.setItem('moadon-alef-lang','he'); return 1 })()`);
  await goto(s, `${base}/moadon-alef.html`, { settle: 2200 });
  const footLang = await evaluate(s, `(()=>{
    const vis=(sel)=>[...document.querySelectorAll(sel)].filter(e=>e.getBoundingClientRect().height>0).length;
    return { lang: document.documentElement.lang, heVisible: vis('#footer [lang="he"]'), enVisible: vis('#footer [lang="en"]') };})()`);
  t('moadon-alef: injected footer is localised after a persisted-language reload',
    footLang.lang === 'he' && footLang.heVisible > 0 && footLang.enVisible === 0, JSON.stringify(footLang));
  await evaluate(s, `(()=>{ localStorage.removeItem('moadon-alef-lang'); return 1 })()`);

  // --- main.js does not poll forever on a page with no header partial -------
  // waitForHeader() rescheduled itself every 100 ms until [data-js=auth-container]
  // existed; moadon-alef has no header partial, so it was a permanent 10 Hz
  // timer (defect D8). Patching setTimeout AFTER load catches the poll's own
  // reschedules: ~12 in this window before the fix, none after.
  await goto(s, `${base}/moadon-alef.html`, { settle: 2500 });
  await evaluate(s, `(()=>{ window.__polls=0; const orig=window.setTimeout;
    window.setTimeout=function(fn, ms){ if (ms === 100) window.__polls++; return orig.apply(this, arguments); };
    return 1 })()`);
  await sleep(1300);
  const polls = await evaluate(s, 'window.__polls');
  t('moadon-alef: main.js stops polling for the absent header partial', polls < 4,
    `${polls} 100ms timers scheduled in 1.3s`);

  // --- auth modal: human error copy, busy state, reset on close --------------
  // Every identitytoolkit request is failed at the network layer, so the
  // SDK throws auth/network-request-failed. The modal must translate that
  // (and every other SDK code) into human copy, never print the raw
  // "Firebase: Error (auth/...)" string (defect D2), disable the submit
  // button while a request is in flight (U5), and come back clean on reopen
  // (D11: field errors and the selected tab used to survive Escape).
  await setViewport(s, 1280, 900);
  await interceptNetwork(s, (url) => (IDENTITY_HOST.test(url) ? 'fail' : null));
  await goto(s, `${base}/home.html`, { settle: 2400 });
  const signInUp = await waitForExpr(s, `(()=>{const b=document.getElementById('auth-signin-btn');
    return !!b && b.getBoundingClientRect().height>0})()`, { timeout: 12000 });
  const RAW_SDK = /firebase|auth\//i;
  const msgExpr = `(document.getElementById('auth-message')||{}).textContent||''`;
  if (!signInUp) {
    const reason = 'precondition missing: #auth-signin-btn never rendered (Firebase auth did not initialize in this environment)';
    for (const n of ['auth modal: sign-in network failure shows human copy, not the SDK string',
      'auth modal: submit button is disabled while a sign-in is in flight and re-enabled after',
      'auth modal: sign-up network failure shows human copy, not the SDK string',
      'auth modal: forgot-password network failure shows human copy and clears the previous banner',
      'auth modal: field errors and the selected tab reset on close',
      'two-step sign-in: the code field is hidden until Firebase asks for a code',
      'two-step sign-in: the password step reveals the code field, focused, with an info message',
      'two-step sign-in: Enter submits the typed code once; a wrong one is refused with the reason, the field cleared, the rest kept',
      'two-step sign-in: a pasted code with a leading zero signs in on the first submit, and a double click sends it once',
      'two-step sign-in: a code already in the field goes with the first submit'])
      R.push({ name: n, pass: true, skipped: true, detail: reason });
  } else {
    await clickSel(s, '#auth-signin-btn', { settle: 600 });
    await typeInto(s, '#signin-email', 'someone@example.com');
    await typeInto(s, '#signin-password', 'hunter22');
    await clickSel(s, '#auth-signin-form button[type="submit"]', { settle: 200 });
    await waitForExpr(s, `/./.test(${msgExpr}) && !/signing in/i.test(${msgExpr})`, { timeout: 8000 });
    const signInMsg = await evaluate(s, msgExpr);
    t('auth modal: sign-in network failure shows human copy, not the SDK string',
      signInMsg.length > 10 && !RAW_SDK.test(signInMsg), JSON.stringify(signInMsg));

    // Busy state: stub a slow sign-in so the in-flight window is observable.
    await evaluate(s, `(()=>{ window.__realSignIn = window.firebaseAuth.signIn;
      window.firebaseAuth.signIn = () => new Promise((res, rej) => setTimeout(() => rej(new Error('stubbed')), 1200)); return 1 })()`);
    await clickSel(s, '#auth-signin-form button[type="submit"]', { settle: 250 });
    const busy = await evaluate(s, `(()=>{ const b=document.querySelector('#auth-signin-form button[type="submit"]');
      return { disabled: b.disabled, busy: b.getAttribute('aria-busy') }; })()`);
    // WAIT FOR THE RE-ENABLE, do not sleep past it and hope. The stub rejects
    // at 1200ms and this used to sleep a flat 1500ms, which is 300ms of margin
    // for a timer, a rejection, a re-render and a repaint on a shared CI
    // runner. It failed shard 3 on 2026-09-09 with `after=true`, and took the
    // sign-up assertion down with it: the form was still busy, so the next
    // submit never fired and its message assertion read "".
    await waitForExpr(s, `document.querySelector('#auth-signin-form button[type="submit"]').disabled === false`,
      { timeout: 8000 });
    const idle = await evaluate(s, `document.querySelector('#auth-signin-form button[type="submit"]').disabled`);
    await evaluate(s, `(()=>{ window.firebaseAuth.signIn = window.__realSignIn; return 1 })()`);
    t('auth modal: submit button is disabled while a sign-in is in flight and re-enabled after',
      busy.disabled === true && idle === false, `inFlight=${JSON.stringify(busy)} after=${idle}`);

    // Forgot password with the previous error banner still up: banner must
    // clear, then the network failure must also read as human copy.
    await clickSel(s, '[data-js="forgot-password"]', { settle: 200 });
    await waitForExpr(s, `/./.test(${msgExpr}) && !/sending/i.test(${msgExpr})`, { timeout: 8000 });
    const forgotMsg = await evaluate(s, msgExpr);
    t('auth modal: forgot-password network failure shows human copy and clears the previous banner',
      forgotMsg.length > 10 && !RAW_SDK.test(forgotMsg) && !/stubbed/.test(forgotMsg), JSON.stringify(forgotMsg));

    // Sign Up tab, network failure.
    await clickSel(s, '.auth-tab[data-tab="signup"]', { settle: 300 });
    await typeInto(s, '#signup-email', 'someone@example.com');
    await typeInto(s, '#signup-password', 'hunter22');
    await clickSel(s, '#auth-signup-form button[type="submit"]', { settle: 200 });
    await waitForExpr(s, `/./.test(${msgExpr}) && !/creating/i.test(${msgExpr})`, { timeout: 8000 });
    const signUpMsg = await evaluate(s, msgExpr);
    t('auth modal: sign-up network failure shows human copy, not the SDK string',
      signUpMsg.length > 10 && !RAW_SDK.test(signUpMsg), JSON.stringify(signUpMsg));

    // Leave a field error on the Sign Up tab, Escape, reopen: clean slate.
    await setValue(s, '#signup-email', 'not-an-email');
    await clickSel(s, '#auth-signup-form button[type="submit"]', { settle: 300 });
    await pressKey(s, 'Escape', 'Escape', 27);
    await sleep(400);
    await clickSel(s, '#auth-signin-btn', { settle: 600 });
    const reopened = await evaluate(s, `(()=>({
      fieldErrors: document.querySelectorAll('.auth-form__error--visible').length,
      activeTab: (document.querySelector('.auth-tab--active')||{}).dataset?.tab,
      banner: ${msgExpr},
      signinVisible: getComputedStyle(document.getElementById('auth-signin-form')).display !== 'none' }))()`);
    t('auth modal: field errors and the selected tab reset on close',
      reopened.fieldErrors === 0 && reopened.activeTab === 'signin' && reopened.banner === '' && reopened.signinVisible,
      JSON.stringify(reopened));
    await pressKey(s, 'Escape', 'Escape', 27);

    // Two-step sign-in, the dialog's side (firebase-config.js is covered by
    // sync-system/tests/firebase-config-second-factor.test.mjs). MOCKED: a
    // stub stands in for window.firebaseAuth.signIn with the adapter's
    // contract (no code: SECOND_FACTOR_REQUIRED; 012345 right; else wrong),
    // so this proves the form, not Firebase. On PR #710 the code field showed
    // before it was asked for (a CSS reset won over display:none) and a code
    // typed into it was dropped: the first five checks fail there.
    await sleep(400);
    await evaluate(s, `(()=>{ window.__realSignIn = window.firebaseAuth.signIn; window.__mfaCalls = [];
      window.firebaseAuth.signIn = (email, pw, sf = {}) => { window.__mfaCalls.push(sf.code === undefined ? '-' : sf.code);
        return new Promise((res, rej) => setTimeout(() => {
          if (sf.code === undefined) return rej(Object.assign(new Error('Enter the 6-digit code from your authenticator app.'),
            { code: 'shevato/second-factor-required', factors: [{ uid: 'f1', name: 'Authenticator app' }] }));
          if (String(sf.code).replace(/\\s/g, '') === '012345') return res({ uid: 'stub' });
          rej(Object.assign(new Error('That code is not correct. Check the newest code in your authenticator app and try again.'),
            { code: 'auth/invalid-verification-code' }));
        }, 400)); }; return 1 })()`);
    const codeShown = `(()=>{ const c = document.getElementById('signin-code'); return !!c && c.getClientRects().length > 0; })()`;
    await clickSel(s, '#auth-signin-btn', { settle: 600 });
    t('two-step sign-in: the code field is hidden until Firebase asks for a code', (await evaluate(s, codeShown)) === false);
    await typeInto(s, '#signin-email', 'someone@example.com');
    await typeInto(s, '#signin-password', 'hunter22');
    await clickSel(s, '#auth-signin-form button[type="submit"]', { settle: 100 });
    await waitForExpr(s, codeShown, { timeout: 6000 });
    await sleep(300);
    const step = await evaluate(s, `({ focused: document.activeElement && document.activeElement.id, msg: ${msgExpr},
      kind: document.getElementById('auth-message').className })`);
    t('two-step sign-in: the password step reveals the code field, focused, with an info message',
      step.focused === 'signin-code' && /6-digit code/.test(step.msg) && /info/.test(step.kind), JSON.stringify(step));
    // A wrong code, submitted with Enter.
    await typeInto(s, '#signin-code', '999999');
    await pressKey(s, 'Enter', 'Enter', 13, 0, '\r');
    await waitForExpr(s, `/not correct/.test(${msgExpr})`, { timeout: 6000 });
    const wrong = await evaluate(s, `({ code: document.getElementById('signin-code').value, shown: ${codeShown},
      email: document.getElementById('signin-email').value, pw: document.getElementById('signin-password').value.length,
      kind: document.getElementById('auth-message').className, calls: window.__mfaCalls.slice() })`);
    t('two-step sign-in: Enter submits the typed code once; a wrong one is refused with the reason, the field cleared, the rest kept',
      JSON.stringify(wrong.calls) === '["-","999999"]' && wrong.code === '' && wrong.shown && wrong.email === 'someone@example.com'
        && wrong.pw === 8 && /error/.test(wrong.kind), JSON.stringify(wrong));
    // A pasted code with spaces and a leading zero, and a double click.
    await evaluate(s, `(()=>{ const c = document.getElementById('signin-code'); c.focus(); return 1 })()`);
    await s.send('Input.insertText', { text: ' 012 345' });
    await evaluate(s, `(()=>{ const b = document.querySelector('#auth-signin-form button[type="submit"]'); b.click(); b.click(); return 1 })()`);
    await waitForExpr(s, `!document.getElementById('auth-modal').classList.contains('auth-modal--visible')`, { timeout: 6000 });
    const pasted = await evaluate(s, `window.__mfaCalls.slice()`);
    t('two-step sign-in: a pasted code with a leading zero signs in on the first submit, and a double click sends it once',
      JSON.stringify(pasted) === '["-","999999"," 012 345"]', JSON.stringify(pasted));
    // A code that is already in the field when the form is sent (a password
    // manager filling it) is used, not dropped.
    await evaluate(s, `(()=>{ window.__mfaCalls.length = 0; return 1 })()`);
    await clickSel(s, '#auth-signin-btn', { settle: 600 });
    await typeInto(s, '#signin-email', 'someone@example.com');
    await typeInto(s, '#signin-password', 'hunter22');
    await evaluate(s, `(()=>{ document.getElementById('signin-code').value = '012345'; return 1 })()`);
    await clickSel(s, '#auth-signin-form button[type="submit"]', { settle: 100 });
    await waitForExpr(s, `!document.getElementById('auth-modal').classList.contains('auth-modal--visible')`, { timeout: 6000 });
    t('two-step sign-in: a code already in the field goes with the first submit',
      JSON.stringify(await evaluate(s, 'window.__mfaCalls.slice()')) === '["012345"]');
    await evaluate(s, `(()=>{ window.firebaseAuth.signIn = window.__realSignIn; return 1 })()`);
  }
  await interceptNetwork(s, () => null);

  // --- mobile menu: scroll lock ------------------------------------------
  // With the panel open the page behind it must not scroll (defect D4), and
  // closing must put the user back where they were.
  await setViewport(s, 390, 844, true);
  await goto(s, `${base}/home.html`, { settle: 2400 });
  await evaluate(s, `(()=>{ window.scrollTo(0, 300); return 1 })()`);
  await sleep(200);
  const yBefore = await evaluate(s, 'Math.round(window.scrollY)');
  await clickSel(s, 'a[href="#menu"]', { settle: 800 });
  await s.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 40, y: 400, deltaX: 0, deltaY: 600 });
  await sleep(500);
  // The lock is `position:fixed` + `top:-<scrollY>px` on <body>, so while the
  // panel is open the document itself is at scrollY 0 and the wheel moves
  // nothing; the remembered offset lives in body.style.top and is restored on
  // close (asserted next). Before the fix the wheel scrolled the page behind
  // the panel from 300 to 900.
  const lock = await evaluate(s, `(()=>({ y: Math.round(window.scrollY),
    open: document.body.classList.contains('is-menu-visible'),
    bodyOverflow: getComputedStyle(document.body).overflow,
    bodyPosition: getComputedStyle(document.body).position,
    rememberedTop: document.body.style.top }))()`);
  t('mobile: open menu locks page scroll',
    lock.open && lock.y === 0 && lock.bodyOverflow === 'hidden'
      && lock.bodyPosition === 'fixed' && lock.rememberedTop === `-${yBefore}px`,
    `before=${yBefore} ${JSON.stringify(lock)}`);
  await pressKey(s, 'Escape', 'Escape', 27);
  await sleep(800);
  const yAfter = await evaluate(s, `(()=>({ y: Math.round(window.scrollY), open: document.body.classList.contains('is-menu-visible') }))()`);
  t('mobile: closing the menu restores the scroll position', !yAfter.open && yAfter.y === yBefore,
    `before=${yBefore} ${JSON.stringify(yAfter)}`);

  // The open/close cycle above is the only thing in the suite that drives
  // handleMenuVisibility(), so it is the only place a bug inside it can
  // surface. `wasOpen = isVisible` survived the rename to `menuOpen` as an
  // assignment to a name declared nowhere; main.js is 'use strict', so every
  // single toggle threw "wasOpen is not defined" out of the MutationObserver
  // callback. It reached 4 external mobile users on 3 continents and was 100%
  // of GA4 `app_error` for the 2026-08-22..09-04 fortnight.
  //
  // The per-page "no JS errors" check near the top of this suite could never
  // have caught it: it runs immediately after goto(), and goto() CLEARS
  // s.errors, so it only ever sees load-time errors. An exception thrown by an
  // INTERACTION needs its own assertion after that interaction.
  const menuErrs = cleanErrors(s);
  t('mobile: menu open/close throws no JS error', menuErrs.length === 0,
    menuErrs.slice(0, 2).join(' | '));

  // --- shared sync banner (app pages) ---------------------------------------
  // assets/js/sync-status.js shows #sync-banner while offline. It must not
  // cover the header controls (defect D12: z-index 10100 over the fixed
  // header made logo, Menu and Sign In unclickable for the whole offline
  // period), must not claim "synced" to a signed-out user, must carry no em
  // dash, and must be dismissible.
  await setViewport(s, 390, 844, true);
  await goto(s, `${base}/apps/mario-kart/`, { settle: 2200 });
  await setOffline(s, true);
  const bannerUp = await waitForExpr(s, `(()=>{const b=document.getElementById('sync-banner'); return !!b && !b.hidden})()`, { timeout: 6000 });
  const banner = await evaluate(s, `(()=>{
    const b=document.getElementById('sync-banner'); const tog=document.querySelector('[data-js="menu-toggle"]');
    const logo=document.querySelector('#header .logo');
    const top=(el)=>{ if(!el) return 'missing'; const r=el.getBoundingClientRect();
      const e=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return e&&el.contains(e)?'self':(e?(e.id||e.className||e.tagName):'null'); };
    return { text: b.textContent, menuHit: top(tog), logoHit: top(logo), hasClose: !!b.querySelector('button') };})()`);
  t('sync banner: offline banner leaves the header Menu and logo clickable',
    bannerUp && banner.menuHit === 'self' && banner.logoHit === 'self', JSON.stringify(banner));
  t('sync banner: offline copy has no em dash', bannerUp && !/\u2014/.test(banner.text), JSON.stringify(banner.text));
  await setOffline(s, false);
  const recovered = await waitForExpr(s, `(()=>{const b=document.getElementById('sync-banner'); return !!b && !b.hidden && b.dataset.state!=='offline'})()`, { timeout: 6000 });
  const recov = await evaluate(s, `(()=>{ const b=document.getElementById('sync-banner');
    return { text: b.textContent, signedOut: !(window.firebaseAuth && window.firebaseAuth.getCurrentUser && window.firebaseAuth.getCurrentUser()) };})()`);
  t('sync banner: back-online copy never says "synced" to a signed-out user',
    recovered && recov.signedOut && !/synced/i.test(recov.text) && !/\u2014/.test(recov.text), JSON.stringify(recov));
  await setOffline(s, true);
  await waitForExpr(s, `(()=>{const b=document.getElementById('sync-banner'); return !!b && !b.hidden && b.dataset.state==='offline'})()`, { timeout: 6000 });
  const dismissed = await clickSel(s, '#sync-banner button', { settle: 300 });
  const hiddenNow = await evaluate(s, `document.getElementById('sync-banner').hidden`);
  t('sync banner: offline banner is dismissible', dismissed && hiddenNow === true, `clicked=${dismissed} hidden=${hiddenNow}`);
  await setOffline(s, false);
  await setViewport(s, 1280, 900);

  // --- every page boots with every third-party CDN stalled -----------------
  // A request that is accepted and never answered (a lossy network, a captive
  // portal, a firewall that drops Google or Cloudflare traffic) holds whatever
  // the browser was told to wait for. Deferred Firebase modules (the SDK comes
  // from www.gstatic.com), a parser-blocking Chart.js from cdnjs, and
  // render-blocking Google Fonts / Font Awesome stylesheets each kept pages
  // from ever reaching DOMContentLoaded; on CI on 2026-09-13 that was Gym
  // Tracker's js/app.js never running, reported as six unrelated failures.
  // Here every request to those hosts is paused and never continued for the
  // whole check, and each page must still reach DOMContentLoaded (Gym Tracker
  // must also finish init); `held` and the absent `window.firebaseAuth` prove
  // the stall really happened. Arena is not listed: its own js/app.js imports
  // firebase-config.js, and a multiplayer room has nothing to show without the
  // SDK. tests/static/third-party-boot-path.test.mjs pins the markup this needs.
  const CDN_HOSTS = /^https:\/\/(www\.gstatic\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
  const STALL_PAGES = [
    'home.html', 'work.html', 'apps.html', 'about.html', 'contact.html', 'privacy.html', '404.html',
    'moadon-alef.html',
    'apps/football-h2h/', 'apps/fpl-planner/', 'apps/gym-tracker/', 'apps/maptap-rivals/',
    'apps/mario-kart/', 'apps/rising-shows/', 'apps/rising-shows/kometa/', 'apps/trip-planner/',
  ];
  for (const p of STALL_PAGES) {
    const sp = await newPage(cdpPort);
    let held = 0;
    try {
      await setViewport(sp, 1280, 900);
      await sp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: "document.addEventListener('DOMContentLoaded', () => { window.__dclFired = true; });",
      });
      // 'hold' leaves each CDN request paused and never answered: a stall, not
      // a refusal (a refusal fails fast, and the page would simply move on).
      await interceptNetwork(sp, (url) => {
        if (!CDN_HOSTS.test(url)) return null;
        held += 1;
        return 'hold';
      });
      await sp.send('Page.navigate', { url: `${base}/${p}` });
      const readyExpr = p === 'apps/gym-tracker/'
        ? 'window.__dclFired === true && !!window.gymApp && !!window.gymApp.currentView'
        : 'window.__dclFired === true';
      // A poll can land while the navigation swaps execution contexts, which
      // rejects instead of answering false; that is a retry, not a verdict.
      let booted = false;
      const deadline = Date.now() + 12000;
      while (!booted && Date.now() < deadline) {
        try { booted = await waitForExpr(sp, readyExpr, { timeout: Math.max(500, deadline - Date.now()) }); } catch { await sleep(200); }
      }
      const state = await evaluate(sp, '({ readyState: document.readyState, sdk: !!window.firebaseAuth })').catch(() => null);
      t(`${p}: boots with every third-party CDN stalled`, booted && held > 0 && !!state && !state.sdk,
        `booted=${booted} held=${held} ${JSON.stringify(state)}`);
    } finally {
      await closePage(cdpPort, sp);
    }
  }

  await closePage(cdpPort, s);
  return R;
}
