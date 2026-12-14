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
   ⚠ ?g=<예식장> (블로그 글의 「이 예식장 사진 더 보기」) 은 여기서도 같은 검색으로 거른다 */
'use strict';
const fs = require('fs');
const path = require('path');

// config.js 와 같은 값 (공개용 키). 시험이 둘이 같은지 본다
const SUPABASE_URL = 'https://cthpxcgesorvtgjdgrtu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0aHB4Y2dlc29ydnRnamRncnR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5ODc3MDYsImV4cCI6MjA5OTU2MzcwNn0.nZmNgmpqoc2pe6swnER-SiH_1_PFibsXVuFCql1mQGA';

// 틀 파일 자리 (api/reviews.js 와 같은 까닭으로 두 군데를 본다)
const SHELLS = [path.join(process.cwd(), 'gallery-shell.html'), path.join(__dirname, '..', 'gallery-shell.html')];
// 틀에서 채우는 빈 칸 셋. 틀의 이 줄들을 고치면 여기도 고친다 (하나라도 못 찾으면 틀을 그대로 낸다)
const SLOTS = {
  tags: '<div class="gallery-tags" id="galleryTags"></div>',
  grid: '<div class="gallery-grid2" id="galleryGrid"></div>',
  pager: '<div class="gallery-pager" id="galleryPager"></div>',
};
const PER = 16;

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

function venuesOf(photos) {
  const counts = {};
  photos.forEach((p) => { if (p.venue) counts[p.venue] = (counts[p.venue] || 0) + 1; });
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
}

function visibleOf(photos, searchTerm) {
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    return photos.filter((p) => (p.venue || '').toLowerCase().includes(t));
  }
  return photos;
}

function tagsHtml(venues, searchTerm) {
  if (!venues.length) return '';
  const allActive = !searchTerm ? ' active' : '';
  return `<button class="gtag${allActive}" data-v="전체">전체</button>` +
    `<span class="gtag gtag-search"><input id="gtagSearch" type="text" placeholder="예식장 검색" autocomplete="off" /></span>` +
    venues.map((v) => `<button class="gtag" data-v="${esc(v)}">${esc(v)}</button>`).join('');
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

// 틀에 끼운다. 빈 칸 셋을 하나씩 정확히 한 번씩 못 찾으면 null
function fill(shell, photos, searchTerm) {
  for (const s of Object.values(SLOTS)) {
    const i = shell.indexOf(s);
    if (i < 0 || shell.indexOf(s, i + 1) >= 0) return null;
  }
  const term = String(searchTerm || '').trim();
  const list = visibleOf(photos, term);
  // ⚠ 바꿔 넣을 때 String.replace 의 둘째 값으로 글을 바로 주지 않는다 — 글 안의 $& $' 같은 것을
  //   「찾은 글자」로 바꿔 끼운다. 쪼개고 이어 붙인다
  const put = (html, slot, inner, after = '') => {
    const [a, b] = html.split(slot);
    return a + slot.slice(0, -'</div>'.length) + inner + '</div>' + after + b;
  };
  let out = put(shell, SLOTS.tags, tagsHtml(venuesOf(photos), term));
  out = put(out, SLOTS.grid, photos.length ? gridHtml(list) : '');
  out = put(out, SLOTS.pager, pagerHtml(list.length),
    `\n      <script type="application/json" id="glData">${jsonData(photos)}</script>`);
  return out;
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

async function handler(req, res) {
  let shell;
  try { shell = readShell(); } catch (_) {
    res.statusCode = 302;
    res.setHeader('Location', '/gallery-shell');
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  let html = null;
  try { html = fill(shell, shuffle(clean(await loadRows())), termOf(req)); } catch (_) { html = null; }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // api/reviews.js 와 같다 — 담았으면 앞단이 1분 쓰고 헌 것을 주며 뒤에서 새로 만든다. 못 담았으면 남기지 않는다
  res.setHeader('Cache-Control', html ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400' : 'no-store');
  res.end(req && req.method === 'HEAD' ? undefined : (html || shell));
}

module.exports = handler;
module.exports.fill = fill;
module.exports.clean = clean;
module.exports.shuffle = shuffle;
module.exports.termOf = termOf;
module.exports.SLOTS = SLOTS;
module.exports.SUPABASE_URL = SUPABASE_URL;
module.exports.SUPABASE_KEY = SUPABASE_KEY;
