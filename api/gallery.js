/* 갤러리 (/gallery) — 첫 쪽 사진과 예식장 이름표를 HTML 에 바로 담아 보낸다
   (대표 2026-12-14 «갤러리 이벤트 다 페이지 분리해도 되지?» — 홈 가운데 갤러리를 제 페이지로)

   왜: 홈 갤러리는 페이지가 열린 뒤 main.js 가 DB 에서 불러와 그렸다. 스크립트를 안 돌리는
   검색 로봇·AI 는 빈 칸만 봤다. 여기서는 부를 때마다 DB 를 읽어 첫 쪽 16장과 예식장 이름 전부를
   HTML 에 넣고, 사진 자료 전부는 #glData 에 실어 main.js 가 그대로 이어받게 한다.

   vercel.json 의 rewrites 가 /gallery 를 여기로 돌린다. 틀은 gallery-shell.html —
   정적 파일이 있으면 rewrite 보다 먼저 나가서, gallery.html 이라는 이름으로는 여기까지 안 온다.

   ⚠ 사진·이름을 저장소에 넣지 않는다 (공개 저장소). 부를 때마다 DB 에서 받아 넣는다.
   ⚠ DB 를 못 읽으면 틀을 그대로 낸다 — main.js 가 예전처럼 브라우저에서 불러온다.
     틀 파일을 못 읽으면 정적 틀(/gallery-shell)로 보낸다.
   ⚠ 모양은 main.js 의 initGallery 와 똑같아야 한다 (처음 열었을 때: 「전체」 · 1쪽).
     시험 galleryssr 이 둘을 같은 자료로 그려 견준다. main.js 의 이름표·칸·쪽 단추를 고치면 여기도 고친다.
   ⚠ ?g=<예식장> (옛 블로그 링크) 은 여기서도 같은 검색으로 거른다

   예식장 페이지 /gallery/<예식장> 도 여기서 그린다 (대표 2026-12-16 «seo 상위노출 최적화 해줘»).
   신부님들이 「○○홀 본식스냅」 처럼 예식장 이름으로 찾는데, 갤러리는 주소가 하나라 검색엔진에는
   한 쪽으로만 보였다. 예식장마다 제 주소·제목·h1 을 준다. 사진은 갤러리 것 그대로 (DB 차례, 섞지 않음).
   /sitemap-gallery.xml 도 여기서 만든다 (사진 MIN_INDEX 장 이상인 예식장만) */
'use strict';
const fs = require('fs');
const path = require('path');

// config.js 와 같은 값 (공개용 키). 시험이 둘이 같은지 본다
const SUPABASE_URL = 'https://cthpxcgesorvtgjdgrtu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0aHB4Y2dlc29ydnRnamRncnR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5ODc3MDYsImV4cCI6MjA5OTU2MzcwNn0.nZmNgmpqoc2pe6swnER-SiH_1_PFibsXVuFCql1mQGA';

// 틀 파일 자리 (api/reviews.js 와 같은 까닭으로 두 군데를 본다)
const SHELLS = [path.join(process.cwd(), 'gallery-shell.html'), path.join(__dirname, '..', 'gallery-shell.html')];
// 틀에서 채우는 빈 칸 넷. 틀의 이 줄들을 고치면 여기도 고친다 (하나라도 못 찾으면 틀을 그대로 낸다)
const SLOTS = {
  tags: '<div class="gallery-tags" id="galleryTags"></div>',
  // 작가로 골랐을 때 위에 뜨는 줄 (2026-12-16 /gallery?a=<작가>). 안 골랐으면 그대로(숨김)
  who: '<p class="gallery-who" id="galleryWho" hidden></p>',
  grid: '<div class="gallery-grid2" id="galleryGrid"></div>',
  pager: '<div class="gallery-pager" id="galleryPager"></div>',
};
const PER = 16;
const ORIGIN = 'https://onthebride.com';

const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── 여기부터 main.js initGallery 와 같은 모양 ── */
const thumb = (url, w) =>
  url && url.includes('/object/public/')
    ? url.replace('/object/public/', '/render/image/public/') +
      `?width=${Math.round(w * 1.5)}&height=${Math.round(w * 1.5)}&resize=contain&quality=82`
    : url;
const TW = [300, 600, 900];
const srcset = (url) => TW.map((w) => `${thumb(url, w)} ${w}w`).join(', ');
const SIZES = '(max-width: 860px) 45vw, 285px';
const pos = (p) => {
  const x = Number(p.focus_x), y = Number(p.focus_y);
  if (p.focus_x == null || p.focus_y == null || !(x >= 0 && x <= 100 && y >= 0 && y <= 100)) return '';
  return x === 50 && y === 50 ? '' : ` style="object-position:${x}% ${y}%"`;
};
const altOf = (p) => (p.venue ? p.venue + ' 본식스냅' : '본식스냅');
// 예식장 페이지 주소 이름. 띄어쓰기·붙임표·밑줄만 다른 이름(「○○홀 가」 · 「○○홀-가」)은 한 주소로 모인다
const venueSlug = (v) => String(v || '').trim().toLowerCase().replace(/[\s_-]+/g, '-');
const venueHref = (v) => '/gallery/' + encodeURIComponent(venueSlug(v));

function venuesOf(photos) {
  const counts = {};
  photos.forEach((p) => { if (p.venue) counts[p.venue] = (counts[p.venue] || 0) + 1; });
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
}

function visibleOf(photos, searchTerm, staff) {
  if (staff) return photos.filter((p) => p.staff_name === staff);
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    return photos.filter((p) => (p.venue || '').toLowerCase().includes(t));
  }
  return photos;
}

function tagsHtml(venues, searchTerm, staff) {
  if (!venues.length) return '';
  const allActive = !searchTerm && !staff ? ' active' : '';
  return `<a class="gtag${allActive}" href="/gallery" data-v="전체">전체</a>` +
    `<span class="gtag gtag-search"><input id="gtagSearch" type="text" placeholder="예식장 검색" autocomplete="off" /></span>` +
    venues.map((v) => `<a class="gtag" href="${esc(venueHref(v))}" data-v="${esc(v)}">${esc(v)}</a>`).join('');
}

function gridHtml(list) {
  return list
    .slice(0, PER)
    .map((p, i) => `<button class="gthumb" data-i="${i}"><img src="${esc(thumb(p.image_url, 600))}" srcset="${esc(srcset(p.image_url))}" sizes="${SIZES}" alt="${esc(altOf(p))}"${pos(p)} loading="lazy" decoding="async" /></button>`)
    .join('');
}

function pagerHtml(total) {
  const page = 1;
  const pages = Math.ceil(total / PER);
  if (pages <= 1) return '';
  const WIN = 2;
  const btn = (i) => `<button class="gpg${i === page ? ' active' : ''}" data-p="${i}">${i}</button>`;
  let html = `<button class="gpg nav" data-p="${page - 1}"${page === 1 ? ' disabled' : ''}>‹</button>`;
  const from = Math.max(1, page - WIN);
  const to = Math.min(pages, page + WIN);
  if (from > 1) { html += btn(1); if (from > 2) html += '<span class="gpg-dots">…</span>'; }
  for (let i = from; i <= to; i++) html += btn(i);
  if (to < pages) { if (to < pages - 1) html += '<span class="gpg-dots">…</span>'; html += btn(pages); }
  html += `<button class="gpg nav" data-p="${page + 1}"${page === pages ? ' disabled' : ''}>›</button>`;
  return html;
}

// 작가로 골랐을 때 위에 뜨는 줄 (대표 2026-12-16 «그거 누르면 그 작가 사진만 골라서 보게 해줘»)
const whoHtml = (name, n) => (n
  ? `<b>${esc(name)} 작가</b> 사진 ${n}장 <a class="gwho-all" href="/gallery">전체 사진 보기</a>`
  : `<b>${esc(name)} 작가</b> 사진은 아직 없습니다 <a class="gwho-all" href="/gallery">전체 사진 보기</a>`);
/* ── 여기까지 main.js 와 같은 모양 ── */

// 받은 줄에서 화면에 쓰는 칸만 남긴다 (id 같은 것은 안 싣는다). 사진 주소는 https 만
function clean(rows) {
  return rows
    .filter((r) => r && typeof r === 'object' && /^https:\/\//i.test(String(r.image_url || '')))
    .map((r) => ({ image_url: r.image_url, venue: r.venue || null, staff_name: r.staff_name || null,
      focus_x: r.focus_x == null ? null : r.focus_x, focus_y: r.focus_y == null ? null : r.focus_y }));
}

function shuffle(rows, rnd = Math.random) {
  const a = rows.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// < 를 모두 \u003c 로 바꿔 싣는다 (api/reviews.js 와 같은 까닭)
const jsonData = (rows) => JSON.stringify(rows).replace(/</g, '\\u003c');

const once = (html, s) => { const i = html.indexOf(s); return i >= 0 && html.indexOf(s, i + 1) < 0; };

// 틀에 끼운다. 빈 칸 넷을 하나씩 정확히 한 번씩 못 찾으면 null
// opts.tags — 이름표 칸 자리에 대신 넣을 글 (예식장 페이지: 이름표 대신 「← 전체」, 칸이 없으니 main.js 도 이름표를 안 그린다)
// opts.staff — 그 작가 사진만 (/gallery?a=). 예식장 검색보다 먼저다 (main.js 와 같다)
function fill(shell, photos, searchTerm, opts = {}) {
  for (const s of Object.values(SLOTS)) if (!once(shell, s)) return null;
  const staff = String(opts.staff || '').trim();
  const term = staff ? '' : String(searchTerm || '').trim();
  const list = visibleOf(photos, term, staff);
  // ⚠ 바꿔 넣을 때 String.replace 의 둘째 값으로 글을 바로 주지 않는다 — 글 안의 $& $' 같은 것을
  //   「찾은 글자」로 바꿔 끼운다. 쪼개고 이어 붙인다
  const put = (html, slot, inner, after = '') => {
    const [a, b] = html.split(slot);
    return a + slot.slice(0, -'</div>'.length) + inner + '</div>' + after + b;
  };
  let out = opts.tags != null ? shell.split(SLOTS.tags).join(opts.tags) : put(shell, SLOTS.tags, tagsHtml(venuesOf(photos), term, staff));
  if (staff) out = out.split(SLOTS.who).join(`<p class="gallery-who" id="galleryWho">${whoHtml(staff, list.length)}</p>`);
  out = put(out, SLOTS.grid, photos.length ? gridHtml(list) : '');
  out = put(out, SLOTS.pager, pagerHtml(list.length),
    `\n      <script type="application/json" id="glData">${jsonData(photos)}</script>`);
  return out;
}

/* ── 예식장 페이지 ── */
const MIN_INDEX = 8; // 사진이 이보다 적은 예식장은 페이지는 열리되 검색에 안 올린다 (몇 장짜리 쪽은 얇다)

// 주소 이름별로 모은다. 사진 차례는 받은 그대로. 보이는 이름은 사진이 가장 많은 표기에서 붙임표를 띄어쓰기로
function venueGroups(photos) {
  const g = new Map();
  photos.forEach((p) => {
    const s = venueSlug(p.venue);
    if (!s) return;
    if (!g.has(s)) g.set(s, { slug: s, raws: {}, photos: [] });
    const x = g.get(s);
    x.raws[p.venue] = (x.raws[p.venue] || 0) + 1;
    x.photos.push(p);
  });
  for (const x of g.values()) {
    const top = Object.keys(x.raws).sort((a, b) => x.raws[b] - x.raws[a])[0];
    x.name = String(top).trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
    x.count = x.photos.length;
  }
  return g;
}

// 틀에서 바꾸는 줄들. 틀의 이 줄들을 고치면 여기도 고친다 (하나라도 못 찾으면 예식장 페이지를 안 만든다 → 검색으로 거른 갤러리)
const HEAD = {
  title: '<title>본식스냅 갤러리 · 예식장별 사진 | 온더브라이드 · ONTHEBRIDE</title>',
  desc: '<meta name="description" content="온더브라이드가 촬영한 본식스냅 사진을 예식장별로 모았습니다. 예식장 이름으로 골라 보시고, 사진을 누르면 크게 보실 수 있습니다." />',
  canonical: '<link rel="canonical" href="https://onthebride.com/gallery" />',
  robots: '<meta name="robots" content="index, follow, max-image-preview:large" />',
  ogTitle: '<meta property="og:title" content="본식스냅 갤러리 · 예식장별 사진 | 온더브라이드" />',
  ogDesc: '<meta property="og:description" content="온더브라이드가 담은 본식의 순간들. 예식장별로 골라 보실 수 있습니다." />',
  ogUrl: '<meta property="og:url" content="https://onthebride.com/gallery" />',
  ogImage: '<meta property="og:image" content="https://onthebride.com/assets/og/onthebride-20261012.jpg" />',
  ogW: '<meta property="og:image:width" content="1200" />',
  ogH: '<meta property="og:image:height" content="630" />',
  ogAlt: '<meta property="og:image:alt" content="스테인드글라스 창 아래의 신랑·신부 — 온더브라이드 본식스냅" />',
  section: '<section class="gallery section gallery-page">',
  h1: '<h1 class="section-title">본식스냅 갤러리</h1>',
  lead: '<p class="section-desc">온더브라이드가 담은 본식의 순간들. 예식장별로 골라 보실 수 있습니다.</p>',
  endSection: '</section>',
  endHead: '</head>',
};

// 같은 사진을 찍은 작가 — 사진 많은 순
function staffOf(photos) {
  const c = {};
  photos.forEach((p) => { if (p.staff_name) c[p.staff_name] = (c[p.staff_name] || 0) + 1; });
  return Object.keys(c).sort((a, b) => c[b] - c[a]);
}

// slug 의 예식장 페이지. 그런 예식장이 없거나 틀의 줄을 못 찾으면 null
function venuePage(shell, photos, slug) {
  const groups = venueGroups(photos);
  const v = groups.get(slug);
  if (!v) return null;
  for (const s of Object.values(HEAD)) if (!once(shell, s)) return null;
  const n = v.count;
  const name = esc(v.name);
  const url = ORIGIN + '/gallery/' + encodeURIComponent(v.slug);
  const staff = staffOf(v.photos);
  const index = n >= MIN_INDEX;
  const descText = `온더브라이드가 ${v.name}에서 촬영한 본식스냅 사진 ${n}장을 모았습니다. 사진을 누르면 크게 보실 수 있${staff.length ? '고, 어느 작가가 찍었는지도 함께 나옵니다' : '습니다'}.`;
  const desc = esc(descText);
  const others = [...groups.values()].filter((x) => x.slug !== v.slug && x.count >= MIN_INDEX).sort((a, b) => b.count - a.count);
  const ld = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: '온더브라이드', item: ORIGIN + '/' },
      { '@type': 'ListItem', position: 2, name: '본식스냅 갤러리', item: ORIGIN + '/gallery' },
      { '@type': 'ListItem', position: 3, name: v.name + ' 본식스냅', item: url }] },
    { '@context': 'https://schema.org', '@type': 'ImageGallery', name: v.name + ' 본식스냅', url,
      description: descText,
      publisher: { '@id': ORIGIN + '/#business' },
      image: v.photos.slice(0, PER).map((p) => ({ '@type': 'ImageObject', contentUrl: p.image_url, caption: v.name + ' 본식스냅' })) },
  ];
  const ldHtml = ld.map((x) => `  <script type="application/ld+json">${jsonData(x)}</script>\n`).join('');
  const back = '<p class="venue-back"><a href="/gallery">← 다른 예식장 사진도 보기</a></p>';
  // 다른 예식장 링크는 예약·가격 단추 아래에 — 폰에서 길어서 단추를 밀어내지 않게
  const more = others.length
    ? '  <div class="container venue-more">\n      <p class="venue-more-title">다른 예식장 사진</p>\n      <nav class="venue-links" aria-label="다른 예식장 사진">' +
      others.map((x) => `<a class="gtag" href="${esc('/gallery/' + encodeURIComponent(x.slug))}">${esc(x.name)}</a>`).join('') +
      '</nav>\n    </div>\n  '
    : '';
  let out = fill(shell, v.photos, '', { tags: back });
  if (out == null) return null;
  const swap = [
    [HEAD.title, `<title>${name} 본식스냅 · 사진 ${n}장 | 온더브라이드</title>`],
    [HEAD.desc, `<meta name="description" content="${desc}" />`],
    [HEAD.canonical, `<link rel="canonical" href="${esc(url)}" />`],
    [HEAD.robots, index ? HEAD.robots : '<meta name="robots" content="noindex, follow" />'],
    [HEAD.ogTitle, `<meta property="og:title" content="${name} 본식스냅 | 온더브라이드" />`],
    [HEAD.ogDesc, `<meta property="og:description" content="${desc}" />`],
    [HEAD.ogUrl, `<meta property="og:url" content="${esc(url)}" />`],
    [HEAD.ogImage, `<meta property="og:image" content="${esc(v.photos[0].image_url)}" />`],
    [HEAD.ogW, ''],
    [HEAD.ogH, ''],
    [HEAD.ogAlt, `<meta property="og:image:alt" content="${name} 본식스냅" />`],
    [HEAD.section, '<section class="gallery section gallery-page venue-page">'],
    [HEAD.h1, `<h1 class="section-title">${name} 본식스냅</h1>`],
    // ⚠ 작가 이름은 페이지 글자로 따로 적지 않는다 — 검색 결과에 이름이 걸린다 (대표 2026-12-13 «대표는 그냥 대표로»).
    //   사진을 누르면 확대보기에 지금처럼 나온다 (main.js)
    [HEAD.lead, `<p class="section-desc">온더브라이드가 ${name}에서 촬영한 본식스냅 사진 ${n}장입니다. 사진을 누르면 크게 보실 수 있습니다.</p>`],
    [HEAD.endSection, more + HEAD.endSection],
    [HEAD.endHead, ldHtml + HEAD.endHead],
  ];
  for (const [a, b] of swap) out = out.split(a).join(b);
  return out;
}

// /sitemap-gallery.xml — 검색에 올리는 예식장 페이지 (사진 많은 순)
function sitemapXml(photos) {
  const list = [...venueGroups(photos).values()].filter((x) => x.count >= MIN_INDEX).sort((a, b) => b.count - a.count);
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    list.map((x) => `  <url><loc>${esc(ORIGIN + '/gallery/' + encodeURIComponent(x.slug))}</loc><priority>0.6</priority></url>\n`).join('') +
    '</urlset>\n';
}

let shellCache = null;
function readShell() {
  if (shellCache != null) return shellCache;
  for (const f of SHELLS) {
    try { shellCache = fs.readFileSync(f, 'utf8'); return shellCache; } catch (_) { /* 다음 자리 */ }
  }
  throw new Error('틀 파일 없음');
}

async function loadRows() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gallery_public`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('rpc ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('not array');
  return j;
}

// ?g= 를 읽는다 (Vercel 은 req.query 를 주고, 아니면 주소에서)
function termOf(req) {
  const q = req && req.query && req.query.g;
  if (q != null) return String(Array.isArray(q) ? q[0] : q).slice(0, 60);
  try { return (new URL((req && req.url) || '/', 'https://onthebride.com').searchParams.get('g') || '').slice(0, 60); } catch (_) { return ''; }
}

// ?a=<작가> 를 읽는다 (후기 페이지·확대보기의 작가 이름 링크). termOf 와 같은 길
function staffParam(req) {
  const q = req && req.query && req.query.a;
  if (q != null) return String(Array.isArray(q) ? q[0] : q).trim().slice(0, 60);
  try { return (new URL((req && req.url) || '/', ORIGIN).searchParams.get('a') || '').trim().slice(0, 60); } catch (_) { return ''; }
}

// 예식장 페이지의 예식장 (vercel.json 이 /gallery/:venue 를 ?v= 로 넘긴다). 없으면 null
function venueOf(req) {
  let v = req && req.query && req.query.v;
  if (v != null) v = Array.isArray(v) ? v[0] : v;
  else {
    try {
      const u = new URL((req && req.url) || '/', ORIGIN);
      if (u.searchParams.has('v')) v = u.searchParams.get('v');
      else if (u.pathname.startsWith('/gallery/')) v = u.pathname.slice('/gallery/'.length);
    } catch (_) { /* 없음 */ }
  }
  if (v == null) return null;
  v = String(v);
  // 주소 글자(%EC…)가 풀리지 않고 올 때가 있다 — 예식장 이름에는 % 가 없다
  if (/%[0-9a-f]{2}/i.test(v)) { try { v = decodeURIComponent(v); } catch (_) { /* 그대로 */ } }
  return v.slice(0, 80);
}

const isSitemap = (req) => {
  const q = req && req.query && req.query.sitemap;
  if (q != null) return String(q) === '1';
  try { return new URL((req && req.url) || '/', ORIGIN).searchParams.get('sitemap') === '1'; } catch (_) { return false; }
};

const CACHE_OK = 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400';

async function handler(req, res) {
  const head = req && req.method === 'HEAD';

  // 지도 — DB 를 못 읽으면 503 (검색 로봇이 나중에 다시 온다. 빈 지도를 주면 다 빠진 줄 안다)
  if (isSitemap(req)) {
    let xml = null;
    try { xml = sitemapXml(clean(await loadRows())); } catch (_) { xml = null; }
    res.statusCode = xml ? 200 : 503;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', xml ? CACHE_OK : 'no-store');
    if (!xml) res.setHeader('Retry-After', '3600');
    return res.end(head ? undefined : (xml || ''));
  }

  // 예식장 페이지 — 주소 이름이 정해진 꼴이 아니면(띄어쓰기·대문자) 정해진 주소로 옮긴다
  const venue = venueOf(req);
  if (venue != null) {
    const slug = venueSlug(venue);
    if (!slug || venue !== slug) {
      res.statusCode = 308;
      res.setHeader('Location', slug ? '/gallery/' + encodeURIComponent(slug) : '/gallery');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.end();
    }
  }

  let shell;
  try { shell = readShell(); } catch (_) {
    res.statusCode = 302;
    res.setHeader('Location', '/gallery-shell');
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  let rows = null;
  try { rows = clean(await loadRows()); } catch (_) { rows = null; }

  let html = null;
  let status = 200;
  if (venue != null && rows) {
    html = venuePage(shell, rows, venueSlug(venue));
    if (html == null && !venueGroups(rows).has(venueSlug(venue))) {
      // 없는 예식장 (이름이 바뀌었거나 사진이 다 빠졌다) — 갤러리 전체를 보여주되 검색에는 「없는 쪽」 으로
      status = 404;
      html = fill(shell, shuffle(rows), '');
      if (html) html = html.split(HEAD.robots).join('<meta name="robots" content="noindex, follow" />');
    }
    // 틀의 줄을 못 찾았으면(틀을 고쳤는데 HEAD 를 안 고침) 그 예식장으로 거른 갤러리라도
    if (html == null) html = fill(shell, shuffle(rows), venue);
  } else if (rows) {
    html = fill(shell, shuffle(rows), termOf(req), { staff: staffParam(req) });
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // api/reviews.js 와 같다 — 담았으면 앞단이 1분 쓰고 헌 것을 주며 뒤에서 새로 만든다. 못 담았으면 남기지 않는다
  res.setHeader('Cache-Control', html && status === 200 ? CACHE_OK : 'no-store');
  res.end(head ? undefined : (html || shell));
}

module.exports = handler;
module.exports.fill = fill;
module.exports.clean = clean;
module.exports.shuffle = shuffle;
module.exports.termOf = termOf;
module.exports.venueOf = venueOf;
module.exports.staffParam = staffParam;
module.exports.venueSlug = venueSlug;
module.exports.venueGroups = venueGroups;
module.exports.venuePage = venuePage;
module.exports.sitemapXml = sitemapXml;
module.exports.MIN_INDEX = MIN_INDEX;
module.exports.HEAD = HEAD;
module.exports.SLOTS = SLOTS;
module.exports.SUPABASE_URL = SUPABASE_URL;
module.exports.SUPABASE_KEY = SUPABASE_KEY;
