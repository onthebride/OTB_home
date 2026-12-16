/* ===== 신부님 후기 모아보기 (/reviews) — 대표 요청 2026-08-27
   «후기 모아보기같은것도 홈페이지에 게시되면 좋겠어»
   «일반 후기와 설문후기로 분류해줘 / 일반 후기는 블로그나 이벤트 참여한거»
   «설문후기 » 촬영 후 설문 후기로 변경 / 신부이름대신 작가이름으로 변경»

   두 갈래를 **위아래로 갈라** 놓는다. 한 화면에서 둘 다 보인다:
     · 일반 후기        — 신부님이 블로그·카페에 올리신 글. **링크만** 건다
     · 촬영 후 설문 후기 — 우리 설문에 남겨주신 글. 본문을 그대로 싣는다

   ⚠ 이름은 갈래마다 다르다: 일반 후기는 **신부님(김○○)**, 설문 후기는 **작가**.
   신부님 이름은 **넣을 때 이미 가려서** 담긴 것만 나간다 — 원본은 표에 없다.
   이 화면은 feedback·bookings 를 아예 안 건드린다 — 실수로도 고객 정보가 샐 길이 없게. */
const sb = window.supabase && window.OTB_CONFIG
  ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
  : null;

const $ = (id) => document.getElementById(id);
const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 폰에서 머리말 메뉴 펼치기. 홈의 main.js 는 홈 전용이라 여기서 이 한 가지만 따로 둔다
(function navInit() {
  const toggle = document.querySelector('.nav-toggle');
  const menu = document.querySelector('.nav-menu');
  if (!toggle || !menu) return;
  toggle.addEventListener('click', () => menu.classList.toggle('open'));
  menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => menu.classList.remove('open')));
})();

/* 갈래마다 적는 이름이 다르다 (대표 지시 2026-08-27):
     · 일반 후기        = 신부님이 직접 쓰신 글 → 쓰신 분 (김○○ 님)
     · 촬영 후 설문 후기 = 작가에 대한 평      → 누구를 두고 한 말인지 (대표 작가)
   둘 다 없으면 그 줄을 아예 안 그린다 — 「미지정」 을 손님께 보일 필요가 없다 */
const brideLine = (r) => (r.who ? `<p class="rv-who">${esc(r.who)} 님</p>` : '');
// 작가 이름은 누르면 갤러리에서 그 작가 사진만 모아 본다 (대표 2026-12-16 «그거 누르면 그 작가 사진만 골라서 보게 해줘»).
// 「사진 보기 ›」 — 누르면 벌어질 일. ⚠ api/reviews.js 와 같은 모양 (시험 reviewsssr 이 견준다)
const staffLine = (r) => (r.staff ? `<p class="rv-who"><a class="rv-staff" href="/gallery?a=${esc(encodeURIComponent(r.staff))}">${esc(r.staff)} 작가 <span class="rv-staff-go">사진 보기 ›</span></a></p>` : '');
/* 예식장만 적는다. 날짜는 뺐다 (대표 «날짜 기니까 박스가 다른거랑 크기가 달라 /
   딱히 의미가 없으니») — 예식장 이름이 길면 날짜가 다음 줄로 넘어가 카드 키가 제각각이 됐다.
   자료(ym)는 그대로 받아둔다. 나중에 다시 넣자고 하면 한 줄이면 된다 */
const metaLine = (r) => (r.venue ? `<p class="rv-meta">${esc(r.venue)}</p>` : '');

// 설문 글 — 본문이 주인공이라 위에 놓고, 누구를 두고 한 말인지는 아래에
function surveyCard(r) {
  return `
  <article class="rv-card rv-survey">
    <p class="rv-body">${esc(r.body || '')}</p>
    <div class="rv-foot">${staffLine(r)}${metaLine(r)}</div>
  </article>`;
}

/* 밖에 올리신 글 — 본문을 옮겨오지 않는다. 남의 사이트 글이다.
   대표가 그린 대로 «이름 / 홀 이름 / 후기 링크» 석 줄만.
   어디에 올린 글인지(블로그·카페) 딱지는 뺐다 — 대표 말대로 손님에겐 구분이 안 된다 */
function linkCard(r) {
  // 주소는 href 에 그대로 둔다 — 새 탭으로 열기·주소 복사·검색엔진이 다 이걸 본다.
  // 창으로 띄우는 건 그 위에 얹는 것뿐이라, 스크립트가 죽어도 링크는 살아 있다
  return `
  <a class="rv-card rv-link" href="${esc(r.url)}" target="_blank" rel="noopener nofollow"
     data-rvopen="${esc(r.url)}" data-rvwho="${esc(r.who || '')}" data-rvvenue="${esc(r.venue || '')}">
    ${brideLine(r)}
    ${metaLine(r)}
    <span class="rv-go">후기 보러 가기 ›</span>
  </a>`;
}

/* ===== 후기 글을 이 자리에서 보여주는 창 (대표 «새창 말고 팝업형식으로 가능? 좀 무겁나?»)

   무겁지 않다 — 창은 **누를 때만** 남의 글을 불러온다. 안 누르면 아무것도 안 받는다.
   다만 남의 사이트를 끼워 넣는 것이라 **안 열릴 수 있다**:
     · 네이버 카페는 헤더로 아예 막는다 (x-frame-options: SAMEORIGIN)
     · 블로그는 지금은 열리지만 언제 막힐지 모른다
   그래서 ①못 열 곳은 아예 새 탭으로 보내고 ②열다 안 되면 안내와 함께 새 탭 단추를 준다.
   어느 쪽으로 넘어져도 후기는 볼 수 있다. */
const CANT_FRAME = /cafe\.naver|cafe\.daum|instagram/i;   // 끼워 넣기를 막는 곳
let rvTimer = null;

function modalInit() {
  const box = $('rvModal'), frame = $('rvFrame'), msg = $('rvModalMsg');
  if (!box || !frame) return;

  const close = () => {
    box.hidden = true;
    frame.removeAttribute('src');            // 소리·영상이 계속 도는 것을 막는다
    document.body.style.overflow = '';
    if (rvTimer) { clearTimeout(rvTimer); rvTimer = null; }
  };
  const fail = () => {
    frame.style.visibility = 'hidden';
    msg.hidden = false;
    msg.innerHTML = '이 글은 여기서 바로 보여드릴 수 없습니다.<br />오른쪽 위 <b>새 창으로 열기</b>를 눌러주세요.';
  };

  document.body.addEventListener('click', (e) => {
    const a = e.target.closest('[data-rvopen]');
    if (!a) return;
    const url = a.dataset.rvopen;
    if (CANT_FRAME.test(url)) return;         // 막힌 곳은 손대지 않는다 — 원래대로 새 탭
    e.preventDefault();

    $('rvModalT').textContent = [a.dataset.rvwho && a.dataset.rvwho + ' 님', a.dataset.rvvenue]
      .filter(Boolean).join(' · ');
    $('rvModalOpen').href = url;
    msg.hidden = false;
    msg.textContent = '불러오는 중입니다…';
    frame.style.visibility = 'hidden';
    frame.src = url;
    box.hidden = false;
    document.body.style.overflow = 'hidden';

    // 막히면 onload 가 안 오거나 빈 화면이 온다. 기다리다 안 되면 안내로 바꾼다
    if (rvTimer) clearTimeout(rvTimer);
    rvTimer = setTimeout(fail, 6000);
  });

  frame.addEventListener('load', () => {
    if (!frame.src) return;
    if (rvTimer) { clearTimeout(rvTimer); rvTimer = null; }
    msg.hidden = true;
    frame.style.visibility = 'visible';
  });
  frame.addEventListener('error', fail);

  $('rvModalX').addEventListener('click', close);
  $('rvModalBg').addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) close(); });
}
modalInit();

/* 한 자리에 열 개씩 (대표 «일반후기는 10개하고 페이지 네이션 / 설문후기도10개하고 페이지네이션»).
   자리마다 쪽을 따로 넘긴다 — 한쪽을 넘겼다고 다른 쪽이 같이 넘어가면 안 된다 */
const PER = 10;
const pages = { link: 1, survey: 1 };

function pager(key, total) {
  const pg = Math.ceil(total / PER);
  if (pg <= 1) return '';
  const now = pages[key];
  const nums = [];
  for (let i = 1; i <= pg; i++) {
    // 쪽이 많아지면 앞뒤 한 칸과 처음·끝만 — 폰에서 줄이 넘치면 못 누른다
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

// 카드 열 개 + 쪽 단추. 예식장을 고르면 이 부분만 다시 그린다
function listHtml(key, rows, card) {
  if (!rows.length) return '<p class="rv-empty rv-none">찾으시는 예식장의 후기가 아직 없습니다.</p>';
  const pg = Math.max(1, Math.ceil(rows.length / PER));
  // 쪽 번호가 범위를 벗어나면 바로잡는다 — 안 그러면 빈 자리가 나온다
  if (pages[key] > pg) pages[key] = pg;
  const from = (pages[key] - 1) * PER;
  return `<div class="rv-grid">${rows.slice(from, from + PER).map(card).join('')}</div>
    ${pager(key, rows.length)}`;
}

// tools = 제목 아래 고르개 (설문 후기만) · shown = 고른 것만 추린 글 (안 골랐으면 전부)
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

/* ===== 촬영 후 설문 후기 — 예식장별로 골라 보기 (대표 2026-10-17
   «우리 작가후기받은것도 예식장별로 골라볼 수 있게 해줘» → 「2번」 홈페이지 후기 페이지)

   홈 갤러리 고르개와 같은 모양이다: 「전체」 · 🔍 예식장 검색 · 예식장 이름(글 많은 순).
   이름은 서버가 준 place 를 쓴다 — 갤러리에 같은 예식장 이름표가 있으면 그 이름이라 홈 갤러리와 같다.
   손님이 손으로 적은 venue 를 그대로 쓰면 한 곳이 「아펠가모 공덕(공덕)」 · 「공덕 아펠가모 마리에홀」
   처럼 여러 개로 갈린다. place 가 없으면(서버가 옛 판이면) venue 로 버틴다.

   ⚠ 폰에서 이름이 열댓 개면 고르개가 후기보다 길어진다 — 두 줄만 보이고 「예식장 더보기 ∨」 로 편다.
     ∨ 는 「누르면 펴진다」, 편 뒤에는 「접기 ∧」 (누르면 일어날 일을 가리킨다)
   ⚠ 검색칸에 한 글자 칠 때마다 통째로 다시 그리면 칸이 새로 생겨 자판이 내려간다 — 목록만 바꾼다
   ⚠ 일반 후기는 그대로 다 보인다. 고르는 것은 설문 후기뿐이다 */
const sv = { place: '', q: '', open: false };
const placeOf = (r) => String(r.place || r.venue || '').trim();
// 띄어쓰기·기호·대소문자를 빼고 견준다 — 「dmc 타워」 로 쳐도 「DMC타워웨딩」 이 걸리게
const flat = (s) => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

function surveyShown(rows) {
  if (sv.q) {
    const k = flat(sv.q);
    return k ? rows.filter((r) => flat(placeOf(r)).includes(k) || flat(r.venue).includes(k)) : rows;
  }
  return sv.place ? rows.filter((r) => placeOf(r) === sv.place) : rows;
}

function placeTags(rows) {
  const cnt = {};
  rows.forEach((r) => { const p = placeOf(r); if (p) cnt[p] = (cnt[p] || 0) + 1; });
  const names = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || a.localeCompare(b, 'ko'));
  if (names.length < 2) return '';             // 한 곳뿐이면 고를 것이 없다
  const on = (p) => (!sv.q && sv.place === p ? ' active' : '');
  return `
    <div class="rv-tags${sv.open ? ' open' : ''}">
      <button type="button" class="gtag${on('')}" data-rvplace="">전체</button>
      <span class="gtag gtag-search"><input class="rv-tags-q" type="text" enterkeyhint="search" placeholder="예식장 검색" autocomplete="off" aria-label="예식장 검색" /></span>
      ${names.map((p) => `<button type="button" class="gtag${on(p)}" data-rvplace="${esc(p)}">${esc(p)}</button>`).join('')}
    </div>
    <button type="button" class="rv-tags-more" hidden>${sv.open ? '접기 ∧' : '예식장 더보기 ∨'}</button>`;
}

// 두 줄에 다 들어가면 「더보기」 를 숨긴다. 폰을 눕히면 줄 수가 바뀌니 그때도 다시 잰다
function measureTags() {
  const body = $('rvBody');
  const box = body && body.querySelector('.rv-tags');
  const more = body && body.querySelector('.rv-tags-more');
  if (!box || !more) return;
  more.hidden = !(sv.open || box.scrollHeight > box.clientHeight + 1);
}

function surveyCtl(body, surveys) {
  body.querySelectorAll('[data-rvplace]').forEach((b) => b.addEventListener('click', () => {
    sv.place = b.dataset.rvplace;
    sv.q = '';
    pages.survey = 1;
    renderReviews();
  }));
  const more = body.querySelector('.rv-tags-more');
  if (more) more.addEventListener('click', () => { sv.open = !sv.open; renderReviews(); });
  const qi = body.querySelector('.rv-tags-q');
  if (!qi) return;
  qi.value = sv.q;
  qi.addEventListener('input', () => {
    sv.q = qi.value.trim();
    sv.place = '';
    pages.survey = 1;
    const sec = body.querySelector('.rv-sec-survey');
    const shown = surveyShown(surveys);
    sec.querySelectorAll('[data-rvplace]').forEach((b) => b.classList.toggle('active', !sv.q && b.dataset.rvplace === ''));
    sec.querySelector('.rv-sec-n').textContent = shown.length;
    sec.querySelector('.rv-list').innerHTML = listHtml('survey', shown, surveyCard);
    pagerCtl(sec);
  });
}

/* 들어올 때마다 차례를 섞는다 (대표 2026-08-30 «나오는거 랜덤으로 나오게 해줄 수 있어?»).
   맨 위 열 개만 보고 나가시는 분이 많은데, 늘 같은 열 개만 보이면 나머지는 아무도 안 본다.

   ⚠ 쪽을 넘길 때마다 다시 섞으면 같은 후기가 두 번 나오거나 아예 안 나온다.
     **들어올 때 한 번만** 섞고 그 차례를 쭉 쓴다.
   ⚠ 2026-12-14 부터는 서버(api/reviews.js)가 페이지를 만들 때 한 번 섞어 자료째 싣는다.
     그때는 여기서 다시 섞지 않는다 — 섞으면 처음 보인 카드가 눈앞에서 한 번 바뀐다.
     이 함수는 서버가 자료를 못 실었을 때(DB 를 못 읽음) 브라우저가 직접 불러오는 길에서만 쓴다.
   ⚠ 견주는 함수에 난수를 주는 흔한 수법은 고르게 안 섞인다 — 앞쪽 것이 앞에 남는다.
     피셔–예이츠로 뒤에서부터 하나씩 뽑아 바꾼다 */
function shuffle(rows) {
  const a = rows.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

let rvAll = [];

function renderReviews() {
  const body = $('rvBody');
  const links = rvAll.filter((r) => r.kind === 'link');
  const surveys = rvAll.filter((r) => r.kind === 'survey');
  body.innerHTML =
    section('link', '일반 후기', '블로그와 웨딩카페에 직접 올려주신 글입니다. 누르시면 그 글로 이동합니다.',
      links, linkCard, 'rv-sec-link')
    + section('survey', '촬영 후 설문 후기', '촬영이 끝난 뒤 보내드린 설문에 남겨주신 글입니다. 받은 그대로 싣습니다.',
      surveys, surveyCard, 'rv-sec-survey', placeTags(surveys), surveyShown(surveys));

  pagerCtl(body);
  surveyCtl(body, surveys);
  measureTags();
}

function pagerCtl(root) {
  const body = $('rvBody');
  root.querySelectorAll('[data-rvp]').forEach((b) => b.addEventListener('click', () => {
    if (b.disabled) return;
    const [key, n] = b.dataset.rvp.split(':');
    pages[key] = Number(n);
    renderReviews();
    // 쪽을 넘기면 그 자리의 맨 위로 올려준다 — 안 그러면 아래쪽만 바뀌어 바뀐 줄 모른다
    const sec = body.querySelector('.rv-sec-' + key);
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

if (typeof window.addEventListener === 'function') {
  let rt = null;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(measureTags, 150); });
}

/* 서버가 페이지에 실어 보낸 후기 (2026-12-14, 대표 «1, 2, 3, 가자» 의 ③).
   검색 로봇·AI 가 후기를 읽게 서버가 카드를 HTML 에 이미 그려 보낸다. 여기서는 같은 자료로
   같은 모양을 다시 그려 단추(쪽 넘기기·예식장 고르기)를 살린다 — 눈에 보이는 것은 안 바뀐다.
   자료가 없거나 깨졌으면 null → 예전처럼 DB 에서 직접 불러온다 */
function embedded() {
  const el = document.getElementById('rvData');
  if (!el) return null;
  try {
    const d = JSON.parse(el.textContent);
    return Array.isArray(d) ? d : null;
  } catch (_) { return null; }
}

(async function load() {
  const body = $('rvBody');
  const pre = embedded();
  if (pre) {
    if (!pre.length) { body.innerHTML = '<p class="rv-empty">아직 올라온 후기가 없습니다.</p>'; return; }
    rvAll = pre;                 // 서버가 섞은 차례 그대로
    renderReviews();
    return;
  }
  if (!sb) { body.innerHTML = '<p class="rv-empty">후기를 불러오지 못했습니다.</p>'; return; }
  const { data, error } = await sb.rpc('reviews_public');
  if (error || !Array.isArray(data)) {
    body.innerHTML = '<p class="rv-empty">후기를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>';
    return;
  }
  if (!data.length) { body.innerHTML = '<p class="rv-empty">아직 올라온 후기가 없습니다.</p>'; return; }
  rvAll = shuffle(data);
  renderReviews();
})();
