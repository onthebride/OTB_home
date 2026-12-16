/* 신부님 후기 (/reviews) — 후기를 페이지 HTML 에 바로 담아 보낸다 (대표 2026-12-13 «1, 2, 3, 가자» 의 ③)

   왜: 후기는 페이지가 열린 뒤 reviews.js 가 DB 에서 불러와 그렸다. 그래서 스크립트를 안 돌리는
   검색 로봇·AI(네이버·ChatGPT·퍼플렉시티 등)는 「불러오는 중입니다…」 한 줄만 봤다.
   이제 부를 때마다 여기서 DB 를 읽어 카드를 HTML 에 넣어 보낸다. 사람 눈에 보이는 화면은 그대로다.

   vercel.json 의 rewrites 가 /reviews 를 여기로 돌린다. 틀은 reviews-shell.html —
   정적 파일이 있으면 rewrite 보다 먼저 나가서, reviews.html 이라는 이름으로는 여기까지 안 온다.

   ⚠ 후기 글·이름을 저장소에 넣지 않는다 (공개 저장소). 부를 때마다 DB 에서 받아 넣는다.
   ⚠ DB 를 못 읽으면 틀을 그대로 낸다 — 예전처럼 reviews.js 가 브라우저에서 불러온다. 페이지는 안 죽는다.
     틀 파일을 못 읽으면 정적 틀(/reviews-shell)로 보낸다.
   ⚠ 카드 모양은 reviews.js 와 똑같아야 한다 — 스크립트가 같은 자료로 다시 그려도 화면이 안 바뀌게.
     시험 reviewsssr 이 둘을 같은 자료로 그려 견준다. reviews.js 의 카드를 고치면 여기도 고친다.
   ⚠ 차례는 여기서 한 번 섞는다 (대표 2026-08-30 «랜덤으로»). 브라우저는 받은 차례 그대로 쓴다 —
     다시 섞으면 처음 보인 카드가 한 번 바뀐다. 쪽을 넘겨도 다시 받지 않으니 같은 글이 두 번 나오지 않는다.
   ⚠ 한 쪽에 열 개만 보이고, 나머지는 숨긴 채로 같이 싣는다 — 로봇은 숨긴 것까지 다 읽는다 */
'use strict';
const fs = require('fs');
const path = require('path');

// config.js 와 같은 값 (공개용 키). 시험이 둘이 같은지 본다
const SUPABASE_URL = 'https://cthpxcgesorvtgjdgrtu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0aHB4Y2dlc29ydnRnamRncnR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5ODc3MDYsImV4cCI6MjA5OTU2MzcwNn0.nZmNgmpqoc2pe6swnER-SiH_1_PFibsXVuFCql1mQGA';

/* 틀 파일 자리. Vercel 은 vercel.json 의 includeFiles 로 함수 옆에 같이 싣고, 함수는 저장소 맨 위(process.cwd())에서 돈다.
   여기 PC 시험은 다른 폴더에서 돌리므로 이 파일 기준 자리도 본다 */
const SHELLS = [path.join(process.cwd(), 'reviews-shell.html'), path.join(__dirname, '..', 'reviews-shell.html')];
// 틀에서 갈아 끼우는 자리. 틀의 이 줄을 고치면 여기도 고친다 (못 찾으면 틀을 그대로 낸다)
const SLOT = '<div id="rvBody"><p class="rv-empty">불러오는 중입니다…</p></div>';
const PER = 10;

const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── 여기부터 reviews.js 와 같은 모양 (처음 열었을 때: 1쪽 · 예식장 안 고름 · 고르개 접힘) ── */
const brideLine = (r) => (r.who ? `<p class="rv-who">${esc(r.who)} 님</p>` : '');
// 작가 이름은 누르면 갤러리에서 그 작가 사진만 모아 본다 (대표 2026-12-16 «그거 누르면 그 작가 사진만 골라서 보게 해줘»).
// 「사진 보기 ›」 — 누르면 벌어질 일. ⚠ reviews.js 와 같은 모양 (시험 reviewsssr 이 견준다)
const staffLine = (r) => (r.staff ? `<p class="rv-who"><a class="rv-staff" href="/gallery?a=${esc(encodeURIComponent(r.staff))}">${esc(r.staff)} 작가 <span class="rv-staff-go">사진 보기 ›</span></a></p>` : '');
const metaLine = (r) => (r.venue ? `<p class="rv-meta">${esc(r.venue)}</p>` : '');

function surveyCard(r) {
  return `
  <article class="rv-card rv-survey">
    <p class="rv-body">${esc(r.body || '')}</p>
    <div class="rv-foot">${staffLine(r)}${metaLine(r)}</div>
  </article>`;
}

function linkCard(r) {
  return `
  <a class="rv-card rv-link" href="${esc(r.url)}" target="_blank" rel="noopener nofollow"
     data-rvopen="${esc(r.url)}" data-rvwho="${esc(r.who || '')}" data-rvvenue="${esc(r.venue || '')}">
    ${brideLine(r)}
    ${metaLine(r)}
    <span class="rv-go">후기 보러 가기 ›</span>
  </a>`;
}

function pager(key, total) {
  const pg = Math.ceil(total / PER);
  if (pg <= 1) return '';
  const now = 1;
  const nums = [];
  for (let i = 1; i <= pg; i++) {
    if (i === 1 || i === pg || Math.abs(i - now) <= 1) {
      nums.push(`<button type="button" class="rv-pg-n${i === now ? ' on' : ''}" data-rvp="${key}:${i}">${i}</button>`);
    } else if (nums[nums.length - 1] !== '<span class="rv-pg-d">…</span>') {
      nums.push('<span class="rv-pg-d">…</span>');
    }
  }
  return `<div class="rv-pg">
    <button type="button" class="rv-pg-a" data-rvp="${key}:${now - 1}"${now <= 1 ? ' disabled' : ''}>‹</button>
    ${nums.join('')}
    <button type="button" class="rv-pg-a" data-rvp="${key}:${now + 1}"${now >= pg ? ' disabled' : ''}>›</button>
  </div>`;
}

// 첫 쪽 열 개 + 쪽 단추. 그 뒤 글은 숨긴 채 붙인다 (reviews.js 가 다시 그리면 이 칸은 없어진다)
function listHtml(key, rows, card) {
  if (!rows.length) return '<p class="rv-empty rv-none">찾으시는 예식장의 후기가 아직 없습니다.</p>';
  const rest = rows.slice(PER);
  return `<div class="rv-grid">${rows.slice(0, PER).map(card).join('')}</div>
    ${pager(key, rows.length)}${rest.length ? `<div class="rv-rest" hidden>${rest.map(card).join('')}</div>` : ''}`;
}

function section(key, title, desc, rows, card, cls, tools = '', shown = rows) {
  if (!rows.length) return '';
  return `
  <section class="rv-sec ${cls}">
    <h3 class="rv-sec-t">${title} <span class="rv-sec-n">${shown.length}</span></h3>
    <p class="rv-sec-d">${desc}</p>
    ${tools}
    <div class="rv-list">${listHtml(key, shown, card)}</div>
  </section>`;
}

const placeOf = (r) => String(r.place || r.venue || '').trim();

function placeTags(rows) {
  const cnt = {};
  rows.forEach((r) => { const p = placeOf(r); if (p) cnt[p] = (cnt[p] || 0) + 1; });
  const names = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || a.localeCompare(b, 'ko'));
  if (names.length < 2) return '';
  const on = (p) => (p === '' ? ' active' : '');
  return `
    <div class="rv-tags">
      <button type="button" class="gtag${on('')}" data-rvplace="">전체</button>
      <span class="gtag gtag-search"><input class="rv-tags-q" type="text" enterkeyhint="search" placeholder="예식장 검색" autocomplete="off" aria-label="예식장 검색" /></span>
      ${names.map((p) => `<button type="button" class="gtag${on(p)}" data-rvplace="${esc(p)}">${esc(p)}</button>`).join('')}
    </div>
    <button type="button" class="rv-tags-more" hidden>예식장 더보기 ∨</button>`;
}

function renderBody(rows) {
  if (!rows.length) return '<p class="rv-empty">아직 올라온 후기가 없습니다.</p>';
  const links = rows.filter((r) => r.kind === 'link');
  const surveys = rows.filter((r) => r.kind === 'survey');
  return section('link', '일반 후기', '블로그와 웨딩카페에 직접 올려주신 글입니다. 누르시면 그 글로 이동합니다.',
    links, linkCard, 'rv-sec-link')
    + section('survey', '촬영 후 설문 후기', '촬영이 끝난 뒤 보내드린 설문에 남겨주신 글입니다. 받은 그대로 싣습니다.',
      surveys, surveyCard, 'rv-sec-survey', placeTags(surveys));
}
/* ── 여기까지 reviews.js 와 같은 모양 ── */

/* 들어온 자료를 거른다. 밖으로 거는 링크는 http(s) 만 — 다른 것(javascript: 같은)은 그 글을 뺀다.
   브라우저도 이 걸러진 자료를 그대로 받아 그리므로 둘이 어긋나지 않는다 */
function clean(rows) {
  return rows.filter((r) => r && typeof r === 'object'
    && (r.kind === 'survey' || (r.kind === 'link' && /^https?:\/\//i.test(String(r.url || '')))));
}

// 피셔–예이츠 (reviews.js 와 같은 까닭)
function shuffle(rows, rnd = Math.random) {
  const a = rows.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 페이지 안에 자료를 싣는다. < 를 모두 \u003c 로 바꾼다 — 글 안에 </script> 가 있어도 상자를 못 깬다 (JSON.parse 가 다시 < 로 읽는다)
const jsonData = (rows) => JSON.stringify(rows).replace(/</g, '\\u003c');

// 틀에 끼운다. 자리를 정확히 한 번 못 찾으면 null — 부르는 쪽이 틀을 그대로 낸다
function fill(shell, rows) {
  const i = shell.indexOf(SLOT);
  if (i < 0 || shell.indexOf(SLOT, i + 1) >= 0) return null;
  const html = `<div id="rvBody">${renderBody(rows)}</div>\n      <script type="application/json" id="rvData">${jsonData(rows)}</script>`;
  return shell.slice(0, i) + html + shell.slice(i + SLOT.length);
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
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reviews_public`, {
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

async function handler(req, res) {
  let shell;
  try { shell = readShell(); } catch (_) {
    res.statusCode = 302;
    res.setHeader('Location', '/reviews-shell');
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  let html = null;
  try { html = fill(shell, shuffle(clean(await loadRows()))); } catch (_) { html = null; }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  /* 담았으면 Vercel 앞단이 1분 쓰고, 그 뒤엔 헌 것을 먼저 주면서 뒤에서 새로 만든다 (빠르고, 다음 분은 새 차례).
     못 담았으면 남기지 않는다 — 다음 사람은 다시 DB 를 읽어 본다 */
  res.setHeader('Cache-Control', html ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400' : 'no-store');
  res.end(req && req.method === 'HEAD' ? undefined : (html || shell));
}

module.exports = handler;
module.exports.fill = fill;
module.exports.clean = clean;
module.exports.shuffle = shuffle;
module.exports.renderBody = renderBody;
module.exports.SLOT = SLOT;
module.exports.SUPABASE_URL = SUPABASE_URL;
module.exports.SUPABASE_KEY = SUPABASE_KEY;
