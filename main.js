// Hero — 새로고침마다 랜덤 배경 사진
const heroBg = document.querySelector('.hero-bg');
if (heroBg) {
  const heroImgs = Array.from({ length: 12 }, (_, i) => 'assets/hero/hero' + (i + 1) + '.jpg');
  heroBg.style.backgroundImage = `url("${heroImgs[Math.floor(Math.random() * heroImgs.length)]}")`;
}

// About story — 마침표(.) 뒤 줄바꿈으로 문장마다 줄을 나눔
document.querySelectorAll('.story p').forEach((p) => {
  p.innerHTML = p.innerHTML.replace(/\.\s+/g, '.<br>');
});

/* 화면을 덮는 창을 띄우는 동안 뒤가 안 움직이게.
   ⚠ 셈은 config.js 한 곳에 있다 — 같은 확대창이 네 군데에 복사돼 있어서,
     여기에도 두면 한쪽만 고쳐진다 (대표 2026-09-06 «작가 설문에서 ... 뒷배경 스크롤»).
   ⚠ config.js 는 모든 화면이 함께 읽고 no-cache 라 고치면 바로 퍼진다 */
const lockScroll = () => window.otbLockScroll();
const unlockScroll = () => window.otbUnlockScroll();


/* 이야기 「계속 보기」 (대표 2026-09-04
     «전문 이야기도 짧지 않을글 입니다까지 하고 접자 계속보기 누르면 다 보이는걸로»)
   ⚠ main.js 는 /booking 과 같이 쓴다. 거기엔 이 단추가 없으므로 반드시 확인하고 건다.
   ⚠ 화살표는 «누르면 벌어질 일»을 가리킨다 — 접혀 있으면 ∨, 펴져 있으면 ∧.
   ⚠ 한 번 펴면 다시 접을 수 있어야 한다. 다 읽고 아래로 못 내려가면 갇힌 느낌이다.
     접을 때는 이야기 첫머리로 데려다 놓는다 — 안 그러면 갑자기 저 아래에 서 있게 된다 */
const storyToggle = document.getElementById('storyToggle');
const storyMore = document.getElementById('storyMore');
if (storyToggle && storyMore) {
  storyToggle.addEventListener('click', () => {
    const open = storyMore.classList.toggle('open');
    storyToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    storyToggle.innerHTML = open ? '접기 <i>∧</i>' : '계속 보기 <i>∨</i>';
    if (!open) storyToggle.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// Header background on scroll
/* ⚠⚠ 윗줄은 **시험이 잘라오는 표지**다 (storyfold.test.mjs 가 여기까지 잘라 돌린다).
     글자를 바꾸면 자를 데를 못 찾아 main.js 를 통째로 돌리다 터진다 — 한 번 그랬다.
   ⚠ 기본 머리말은 홈의 **어두운 히어로 위에** 얹히라고 흰 글씨·흰 로고다.
     히어로가 없는 화면(예약 폼)에서는 흰 바탕에 흰 글씨가 되어 **아무것도 안 보인다**
     (대표 2026-09-16 «예약하기 누르니까 헤더가 안보임»).
     그런 화면은 <header ... data-solid> 를 달아 **늘 진하게** 둔다.
   ⚠ HTML 에 class="scrolled" 만 적어두면 소용없다 — 여기서 맨 위(scrollY 0)일 때 도로 뗀다.
     그래서 표시를 보고 끄지 않는다 */
const header = document.querySelector('.site-header');
const solidHeader = !!(header && header.hasAttribute('data-solid'));
const toTop = document.getElementById('toTop');
const onScroll = () => {
  header.classList.toggle('scrolled', solidHeader || window.scrollY > 40);
  if (toTop) toTop.classList.toggle('show', window.scrollY > 500);
};
window.addEventListener('scroll', onScroll);
onScroll();
if (toTop) {
  toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

// 로고 클릭 → 부드럽게 맨 위로
/* ⚠ 홈(로고가 #top)에서만 붙잡는다. main.js 는 /booking · /price 도 같이 쓰는데, 거기 로고는 href="/"
     — 홈으로 가라는 것이다(bookpage 시험 「로고를 누르면 홈으로」). 전에는 어디서나 붙잡아서
     예약 페이지 로고를 눌러도 그 자리 맨 위로만 올라갔다 (2026-12-12 가격 페이지를 나누며 고침) */
const brandLink = document.querySelector('.brand');
if (brandLink && (brandLink.getAttribute('href') || '').charAt(0) === '#') brandLink.addEventListener('click', (e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

// Mobile menu toggle
const toggle = document.querySelector('.nav-toggle');
const menu = document.querySelector('.nav-menu');
toggle.addEventListener('click', () => menu.classList.toggle('open'));
menu.querySelectorAll('a').forEach((a) =>
  a.addEventListener('click', () => menu.classList.remove('open'))
);

// 앵커 진입 보정 (#contact 등 — 가격·갤러리·이벤트는 2026-12 에 제 페이지로 갔다)
// 위쪽 갤러리(비동기 DB 렌더)·인스타 임베드가 뒤늦게 커지면서 목표 섹션이
// 아래로 밀려, 직접 링크로 들어오면 "그 위 섹션"이 보이는 문제를 보정한다.
// 콘텐츠가 자리잡을 때까지 여러 번 다시 정렬하되, 사용자가 스크롤을 시작하면 멈춘다.
const hashRealign = (() => {
  const id = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  let stopped = !id;
  if (!stopped) {
    const evs = ['wheel', 'touchmove', 'keydown', 'mousedown'];
    const stop = () => { stopped = true; };
    evs.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    setTimeout(() => evs.forEach((e) => window.removeEventListener(e, stop)), 2500);
  }
  return () => {
    if (stopped) return;
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'instant', block: 'start' });
  };
})();
window.addEventListener('load', () => { hashRealign(); [250, 600, 1200].forEach((t) => setTimeout(hashRealign, t)); });

// Rules modal (규정 전문)
// 규정 원문은 /rules 페이지 한 곳에만 존재한다. 모달은 열릴 때 그 페이지에서
// .rules-content 를 그대로 가져와 붙인다 — 두 곳에 같은 약관을 복사해두고
// 한쪽만 고치는 사고를 막기 위함.
const rulesModal = document.getElementById('rulesModal');
if (rulesModal) {
  const openBtn = document.getElementById('rulesOpen');
  const closeBtn = document.getElementById('rulesClose');
  const backdrop = document.getElementById('rulesBackdrop');
  const content = document.getElementById('rulesContent');
  let loaded = false;

  const loadRules = async () => {
    if (loaded || !content) return;
    try {
      const res = await fetch('/rules', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const src = doc.getElementById('rulesSource');
      if (!src) throw new Error('no rulesSource');
      content.innerHTML = src.innerHTML;
      loaded = true;
    } catch (err) {
      content.innerHTML =
        '<p class="rules-loading">규정을 불러오지 못했습니다.<br />' +
        '<a href="/rules" target="_blank" rel="noopener" class="rules-openpage">규정 전문 페이지에서 보기 ↗</a></p>';
    }
  };

  const open = () => {
    rulesModal.hidden = false;
    lockScroll();
    loadRules();
  };
  const close = () => {
    rulesModal.hidden = true;
    unlockScroll();
  };
  if (openBtn) openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !rulesModal.hidden) close();
  });
}

// Booking — live price total
const bookingForm = document.querySelector('.booking-form');

// 예약신청 시작하기 → 폼 펼치기
const bookingStart = document.getElementById('bookingStart');
if (bookingStart && bookingForm) {
  bookingStart.addEventListener('click', () => {
    bookingForm.hidden = false;
    bookingStart.hidden = true;
    bookingForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/* 고른 날짜·시간이 되는지 바로 (대표 2026-12-29 «그 예약가능여부를 홈페이지에서 바로 알 수 있게하자»)
   셈은 DB (public.open_check) — /dates 와 같은 답이다. 못 읽으면 아무 말도 안 한다.
   ⚠ 「문의」 여도 신청은 막지 않는다. 카카오톡에서 된다는 답을 받고 오신 분일 수 있다 */
let bkOpenKey = '';
async function bkOpenCheck() {
  const el = document.getElementById('bkOpen');
  if (!el) return;
  const d = val('f_wedding_date'), t = val('f_wedding_time'), key = d && t ? d + ' ' + t : '';
  if (key === bkOpenKey) return;
  bkOpenKey = key;
  el.hidden = true;
  if (!key || !sb) return;
  const { data, error } = await sb.rpc('open_check', { p_date: d, p_time: t });
  if (key !== bkOpenKey || error || !data) return;   // 그 사이 다른 날을 고르셨다
  const ok = data.state === 'open';
  el.classList.toggle('ok', ok);
  el.innerHTML = ok ? '예약 가능한 날짜입니다.'
    : '일정을 먼저 확인해야 하는 날짜입니다. 아직 답변을 못 받으셨다면 <a href="https://pf.kakao.com/_SeRsK/chat" target="_blank" rel="noopener">카카오톡</a>으로 문의해 주세요.';
  el.hidden = false;
}

// Pretty date picker (flatpickr)
let fpDate = null;
if (bookingForm && window.flatpickr) {
  fpDate = flatpickr('#f_wedding_date', {
    locale: 'ko',
    dateFormat: 'Y-m-d',
    altInput: true,
    altFormat: 'Y년 m월 d일',
    minDate: 'today',
    disableMobile: true,
    /* ⚠ flatpickr 는 값을 **코드로** 넣는다 — 그러면 change 이벤트가 안 난다.
       예식날짜가 바뀌면 지정 목록(그날 되는 분)이 달라지므로 여기서 직접 알려준다
       (대표 2026-09-16 «그날 안 되는 작가는 빼야지») */
    onChange: () => { if (typeof pkOnDate === 'function') pkOnDate(); bkOpenCheck(); },
  });
}

// Phone inputs — auto hyphen
const formatPhone = (raw) => {
  const d = raw.replace(/\D/g, '').slice(0, 11);
  if (d.startsWith('02')) {
    if (d.length < 3) return d;
    if (d.length < 6) return d.slice(0, 2) + '-' + d.slice(2);
    if (d.length < 10) return d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5);
    return d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6, 10);
  }
  if (d.length < 4) return d;
  if (d.length < 8) return d.slice(0, 3) + '-' + d.slice(3);
  if (d.length < 11) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7, 11);
};
document.querySelectorAll('input.phone').forEach((el) => {
  el.addEventListener('input', () => {
    const pos = el.selectionStart === el.value.length;
    el.value = formatPhone(el.value);
    if (pos) el.setSelectionRange(el.value.length, el.value.length);
  });
});

// 계약자와 동일 — auto-fill 신랑/신부 from contractor
const sameAsResets = [];
const setupSameAs = (cbId, nameId, phoneId) => {
  const cb = document.getElementById(cbId);
  if (!cb) return;
  const nameEl = document.getElementById(nameId);
  const phoneEl = document.getElementById(phoneId);
  const apply = (locked) => {
    nameEl.readOnly = phoneEl.readOnly = locked;
    nameEl.classList.toggle('readonly', locked);
    phoneEl.classList.toggle('readonly', locked);
  };
  const sync = () => {
    if (!cb.checked) return;
    nameEl.value = document.getElementById('f_contractor_name').value;
    phoneEl.value = document.getElementById('f_contractor_phone').value;
  };
  cb.addEventListener('change', () => { apply(cb.checked); sync(); });
  document.getElementById('f_contractor_name').addEventListener('input', sync);
  document.getElementById('f_contractor_phone').addEventListener('input', sync);
  apply(cb.checked); // 초기/복원 상태 동기화
  sameAsResets.push(() => { cb.checked = false; apply(false); });
};
setupSameAs('f_groom_same', 'f_groom_name', 'f_groom_phone');
setupSameAs('f_bride_same', 'f_bride_name', 'f_bride_phone');
// 폼 리셋 시 신랑/신부 잠금 해제
const resetSameAs = () => sameAsResets.forEach((fn) => fn());

// Time — custom picker: 오전/오후 클릭 + 시/분 스크롤 선택
let tpReset = () => {};
let tpSet = () => {};   // 주소에 적혀 온 시간 넣기 (/dates 의 「예약 신청하기」)
const tpDisplay = document.getElementById('tpDisplay');
if (tpDisplay) {
  const tpInput = document.getElementById('f_wedding_time');
  const tpPanel = document.getElementById('tpPanel');
  const tpHours = document.getElementById('tpHours');
  const tpMins = document.getElementById('tpMins');
  const tpConfirm = document.getElementById('tpConfirm');
  const ampmBtns = Array.from(tpPanel.querySelectorAll('.tp-ampm-btn'));
  const state = { ampm: null, hour: null, min: null };
  /* 예식 시간은 오전 9시 ~ 오후 8시(정각)만 (대표 2026-10-31 «시간등록을 아예 제한을 하자 오전 9시부터 저녁 8시까지로»).
     오전을 고르면 9·10·11시만, 오후를 고르면 12·1~8시만 남긴다. 오후 8시는 00분만.
     시는 오전·오후 둘 중 한쪽에서만 되므로, 시를 먼저 누르면 오전·오후를 저절로 맞춘다 */
  const T_FROM = 9 * 60, T_TO = 20 * 60;
  const minsAt = (ampm, h, m) => ((h % 12) + (ampm === 'PM' ? 12 : 0)) * 60 + Number(m || 0);
  const okAt = (ampm, h, m) => { const t = minsAt(ampm, h, m); return t >= T_FROM && t <= T_TO; };

  for (const h of [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    const o = document.createElement('div');
    o.className = 'tp-opt';
    o.dataset.hour = h;
    o.textContent = h + '시';
    tpHours.appendChild(o);
  }
  for (let m = 0; m < 60; m += 5) {
    const mm = String(m).padStart(2, '0');
    const o = document.createElement('div');
    o.className = 'tp-opt';
    o.dataset.min = mm;
    o.textContent = mm + '분';
    tpMins.appendChild(o);
  }

  const updateDisplay = () => {
    if (state.ampm && state.hour != null && state.min != null) {
      tpDisplay.textContent = (state.ampm === 'AM' ? '오전' : '오후') + ' ' + state.hour + ':' + state.min;
      tpDisplay.classList.add('has-value');
      let h24 = state.hour % 12;
      if (state.ampm === 'PM') h24 += 12;
      tpInput.value = String(h24).padStart(2, '0') + ':' + state.min;
    } else if (tpInput.value) {
      // 고른 시·분이 범위 밖이 되어 지워졌다 — 옛 값을 남기지 않는다
      tpInput.value = '';
      tpDisplay.textContent = '시간을 선택하세요';
      tpDisplay.classList.remove('has-value');
    }
    // 고를 수 없는 시·분은 감춘다
    tpHours.querySelectorAll('.tp-opt').forEach((o) =>
      o.classList.toggle('off', !!state.ampm && !okAt(state.ampm, Number(o.dataset.hour), 0)));
    tpMins.querySelectorAll('.tp-opt').forEach((o) =>
      o.classList.toggle('off', !!state.ampm && state.hour != null && !okAt(state.ampm, state.hour, o.dataset.min)));
    bkOpenCheck();
  };
  const setAmpm = (v) => {
    state.ampm = v;
    ampmBtns.forEach((x) => x.classList.toggle('active', x.dataset.ampm === v));
  };
  const unpick = (col, key) => {
    state[key] = null;
    col.querySelectorAll('.tp-opt.active').forEach((x) => x.classList.remove('active'));
  };

  ampmBtns.forEach((btn) =>
    btn.addEventListener('click', () => {
      setAmpm(btn.dataset.ampm);
      if (state.hour != null && !okAt(state.ampm, state.hour, 0)) unpick(tpHours, 'hour');
      if (state.hour != null && state.min != null && !okAt(state.ampm, state.hour, state.min)) unpick(tpMins, 'min');
      updateDisplay();
    })
  );
  tpHours.addEventListener('click', (e) => {
    const o = e.target.closest('.tp-opt');
    if (!o || o.classList.contains('off')) return;
    state.hour = Number(o.dataset.hour);
    if (!state.ampm) setAmpm(okAt('AM', state.hour, 0) ? 'AM' : 'PM');
    tpHours.querySelectorAll('.tp-opt').forEach((x) => x.classList.toggle('active', x === o));
    if (state.min != null && !okAt(state.ampm, state.hour, state.min)) unpick(tpMins, 'min');
    updateDisplay();
  });
  tpMins.addEventListener('click', (e) => {
    const o = e.target.closest('.tp-opt');
    if (!o || o.classList.contains('off')) return;
    state.min = o.dataset.min;
    tpMins.querySelectorAll('.tp-opt').forEach((x) => x.classList.toggle('active', x === o));
    updateDisplay();
  });

  const closePanel = () => (tpPanel.hidden = true);
  tpDisplay.addEventListener('click', () => (tpPanel.hidden = !tpPanel.hidden));
  tpConfirm.addEventListener('click', closePanel);
  document.addEventListener('click', (e) => {
    if (!document.getElementById('timepicker').contains(e.target)) closePanel();
  });

  tpReset = () => {
    state.ampm = state.hour = state.min = null;
    tpInput.value = '';
    tpDisplay.textContent = '시간을 선택하세요';
    tpDisplay.classList.remove('has-value');
    ampmBtns.forEach((x) => x.classList.remove('active'));
    tpPanel.querySelectorAll('.tp-opt.active').forEach((x) => x.classList.remove('active'));
    tpPanel.querySelectorAll('.tp-opt.off').forEach((x) => x.classList.remove('off'));
    bkOpenCheck();
  };
  tpSet = (hhmm) => {
    const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
    if (!m) return;
    const h = Number(m[1]), ampm = h < 12 ? 'AM' : 'PM';
    if (!okAt(ampm, h % 12 || 12, m[2])) return;
    setAmpm(ampm);
    state.hour = h % 12 || 12;
    state.min = m[2];
    tpHours.querySelectorAll('.tp-opt').forEach((x) => x.classList.toggle('active', Number(x.dataset.hour) === state.hour));
    tpMins.querySelectorAll('.tp-opt').forEach((x) => x.classList.toggle('active', x.dataset.min === state.min));
    updateDisplay();
  };
}

// 앨범 추가: 체크박스가 아닌 수량 스테퍼 — 단가 × 수량으로 합산
const albumQty = () => { const el = document.getElementById('f_album_qty'); return el ? Math.max(0, parseInt(el.value, 10) || 0) : 0; };
const albumUnit = () => { const el = document.getElementById('f_option_album'); return el ? (Number(el.dataset.price) || 0) : 0; };
const albumName = () => { const el = document.getElementById('f_option_album'); const li = el && el.closest('li'); const n = li && li.querySelector('.opt-name'); return (n && n.textContent.trim()) || '앨범 추가'; };

/* ===== 작가 우선순위 · 작가 지정 (대표 2026-09-17 «예약 폼 넣자») =====

   우선순위 — 무료. 세 분까지 차례대로. **약속이 아니다**
     («가능한 맞춰드립니다 다만 당일 작가님 지정이 있거나 스케줄 상 어려울 수 있어요»).
   지정 — 한 분. 그 작가님 금액이 합계에 붙는다. 안 정하신 분은 기본 5만원.

   ⚠ 둘은 같이 못 고른다. 하나를 켜면 다른 하나가 꺼지고 골라둔 것도 지운다.
     남겨두면 다시 켰을 때 «내가 언제 이걸 골랐지» 가 된다. 서버 표에도 같은 제약이 있다.
   ⚠ **지정은 예식날짜를 먼저 받아야 한다** — 그날 안 되는 분을 보여주면 안 된다
     (대표 2026-09-16 «빼야지»). 날짜가 바뀌면 목록을 다시 받는다.
   ⚠ 값은 **서버가 다시 셈한다**(submit_booking_v2). 여기 숫자는 신부님께 보여드리는 것이고,
     접수될 때는 그 작가의 지금 금액으로 다시 붙는다. 그래야 꾸며 보낸 값이 안 먹는다.
   ⚠ 이 자리는 **머리 위에서 미리 그릴 수 없다** — 작가 목록이 서버에서 온다.
     그래서 calcTotal 이 부르는 pkFeeManwon 만 앞에 두고(함수 선언은 끌어올려진다),
     상태는 여기서 먼저 만든다. 안 그러면 첫 합계 셈에서 TDZ 로 터진다 */
let pkStaff = [];      // 손님이 보는 작가 목록 (public.pick_staff_list 가 준다)
let pkWish = [];       // 우선순위로 고른 작가 id (차례가 곧 1·2·3순위)
let pkPin = null;      // 지정한 작가 id (한 명)
let pkFor = null;      // 어느 날짜로 받아둔 목록인가 (날짜가 바뀌면 다시 받는다)
let pkBusy = false;
const PK_SLOTS = 3;

const pkOne = (id) => pkStaff.find((x) => x.id === id) || null;
// 합계에 더할 지정비 (만원). 고른 분이 없으면 0
function pkFeeManwon() {
  if (!pkPin || !checked('f_pick_pin')) return 0;
  const s = pkOne(pkPin);
  return s ? Math.round((Number(s.fee) || 0) / 10000) : 0;
}
const pkWon = (n) => Number(n || 0).toLocaleString('ko-KR') + '원';

function pkRecalc() {
  const t = document.getElementById('bkTotal');
  if (t) t.textContent = calcTotal().toLocaleString('ko-KR') + '만원';
}

function pkMsg(txt) {
  const el = document.getElementById('pkMsg');
  if (!el) return;
  el.hidden = !txt;
  el.innerHTML = txt || '';
}

async function pkLoad() {
  const pinOn = checked('f_pick_pin');
  const day = val('f_wedding_date') || null;
  /* 지정은 그날 되는 분만 보여야 하므로 날짜가 있어야 한다.
     우선순위는 셋 중 하나라 날짜 없이도 고르실 수 있다 */
  const key = pinOn ? (day || '') : '-';
  if (pkFor === key && pkStaff.length) { pkRender(); return; }
  if (pinOn && !day) { pkStaff = []; pkFor = key; pkRender(); return; }
  if (typeof sb === 'undefined' || !sb) { pkMsg('작가 목록을 불러오지 못했어요.'); return; }
  pkBusy = true; pkRender();
  const { data, error } = await sb.rpc('pick_staff_list', { p_wedding_date: pinOn ? day : null });
  pkBusy = false;
  if (error || !Array.isArray(data)) { pkStaff = []; pkMsg('작가 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'); pkRender(); return; }
  pkStaff = data;
  pkFor = key;
  // 목록이 바뀌면 이제 못 고르는 분은 떨어뜨린다 (그날이 찼을 수 있다)
  pkWish = pkWish.filter((id) => pkOne(id));
  if (pkPin && !(pkOne(pkPin) || {}).can_pin) pkPin = null;
  pkRender();
  pkRecalc();
}

// 예식날짜가 바뀌면 (flatpickr 가 부른다)
function pkOnDate() { pkFor = null; if (checked('f_pick_pin')) pkLoad(); }

function pkRender() {
  const box = document.getElementById('pkBox');
  if (!box) return;
  const wishOn = checked('f_pick_wish');
  const pinOn = checked('f_pick_pin');
  box.hidden = !(wishOn || pinOn);
  /* 목록은 **누른 줄 바로 아래**에 펴진다 (대표 2026-09-17
     «작가 우선순위 체크 하면 그 바로 아래 작가 목록이 떴음 하는데 작가지정 아래에 펼쳐지네»).
     상자는 하나뿐이라 자리를 옮겨 준다 — 둘로 만들면 그리는 코드도 둘이 된다.
     ⚠ 둘은 같이 못 켠다(위 손잡이가 서로 끈다). 그래서 갈 곳도 언제나 하나다 */
  if (!box.hidden) {
    const anchor = document.getElementById(pinOn ? 'pkNotePin' : 'pkNoteWish');
    if (anchor && anchor.nextElementSibling !== box) {
      anchor.parentNode.insertBefore(box, anchor.nextSibling);
    }
  }
  const slots = document.getElementById('pkSlots');
  const list = document.getElementById('pkList');
  const foot = document.getElementById('pkFoot');
  if (!box.hidden) pkMsg('');
  if (box.hidden || !slots || !list) return;

  // 「+5만원부터」 — 제일 싼 분 기준
  const from = document.getElementById('pkFrom');
  if (from && pkStaff.length) {
    const low = Math.min.apply(null, pkStaff.filter((s) => s.can_pin).map((s) => Number(s.fee) || 0));
    if (Number.isFinite(low) && low > 0) from.textContent = '+' + pkWon(low) + '부터';
  }

  if (pinOn && !val('f_wedding_date')) {
    slots.innerHTML = ''; list.innerHTML = '';
    if (foot) foot.textContent = '';
    pkMsg('먼저 <b>예식날짜</b>를 골라주세요. 그날 촬영이 가능한 작가님만 보여드립니다.');
    return;
  }
  if (pkBusy) { slots.innerHTML = ''; list.innerHTML = '<p class="pk-empty">불러오는 중…</p>'; return; }

  // 우선순위 세 자리 (지정은 한 분이라 자리가 없다)
  slots.hidden = !wishOn;
  slots.innerHTML = !wishOn ? '' : Array.from({ length: PK_SLOTS }, (_, i) => {
    const s = pkOne(pkWish[i]);
    return '<div class="pk-slot' + (s ? ' on' : '') + '"><i>' + (i + 1) + '순위</i>'
      + (s ? '<b>' + _esc(s.name) + '</b><button type="button" class="pk-x" data-pkdrop="' + _esc(s.id) + '">빼기</button>'
           : '<span class="dim">아직</span>') + '</div>';
  }).join('');

  /* ⚠ 우선순위와 지정은 고를 수 있는 분이 다르다.
     대표님은 지정으로만 고르실 수 있다 (대표 2026-09-17 «우선순위에사 나는 빼자»).
     ⚠ can_wish 가 없는 옛 자료여도 안 사라지게 !== false 로 본다 */
  let pool = pinOn ? pkStaff.filter((s) => s.can_pin) : pkStaff.filter((s) => s.can_wish !== false);
  /* 지정을 누르면 **그 분만 남긴다** (대표 2026-09-17 «지정 누르면 그 작가만 남고
     목록은 없어지는걸로 / 지금은 다 표시돠고 스크롤만 쓸데없이 길어짐»).
     ⚠ 되돌릴 길은 그대로다 — 그 분의 「지정함 — 빼기」를 누르면 목록이 다시 펴진다.
       아래 pkFoot 에 그렇게 적어 둔다 (올리기 전 점검 ③ — 누르면 어떻게 되는지 보인다).
     ⚠ 우선순위는 셋까지 고르는 것이라 안 줄인다 */
  if (pinOn && pkPin && pool.some((s) => s.id === pkPin)) pool = pool.filter((s) => s.id === pkPin);
  list.innerHTML = !pool.length
    ? '<p class="pk-empty">' + (pinOn ? '그날 지정하실 수 있는 작가님이 없어요. 우선순위로 골라주시면 최대한 맞춰드릴게요.' : '작가 목록을 불러오지 못했어요.') + '</p>'
    : pool.map((s) => {
      const at = pkWish.indexOf(s.id);
      const isPin = pkPin === s.id;
      /* ⚠ 「추천 1·2·3위」 딱지는 뺐다 (대표 2026-09-17 «추천은 빼자 / 그냥 랜덤으로 하자»).
         차례는 서버가 섞어서 준다 — **누구를 먼저 보여주느냐가 곧 미는 것**이라
         순서를 안 정하는 편이 공정하다. 점수와 건수는 그대로 보여드린다 */
      /* ⚠ 점수만 적는다. 촬영 후 설문의 「한마디」는 신부님이 우리에게 주신 글이라 안 낸다 */
      const score = s.score == null
        ? '<span class="pk-none">아직 받은 후기가 없어요</span>'
        : '<span class="pk-score">후기 ' + s.score + '점 <span class="thin">(' + s.n + '건)</span></span>';
      /* 우리와 찍은 횟수 (대표 2026-09-17 «촬영횟수 붙여줘»).
         후기는 8월에야 모으기 시작해 오래 찍으신 분도 「후기 없어요」로만 보였다.
         ⚠ 작가님이 제 캘린더에서 보시는 숫자와 같은 셈이다 (pick_eligible 과 맞춰뒀다).
         ⚠ 0 이면 아예 안 적는다 — 「촬영 0회」는 없느니만 못하다 */
      const took = Number(s.took) || 0;
      const tookTag = took > 0
        ? '<span class="pk-took">촬영 ' + took.toLocaleString('ko-KR') + '회</span>' : '';
      const shots = (s.shots || []).length
        ? '<div class="pk-shots">' + s.shots.map((u) =>
          '<img loading="lazy" src="' + _esc(u) + '" alt="' + _esc(s.name) + ' 작가 사진" />').join('') + '</div>'
        : '<p class="pk-noshot">아직 올라간 사진이 없어요</p>';
      /* ⚠ 지정은 **금액을 단추에 적는다** — 누르기 전에 합계가 얼마나 오르는지 보여야 한다 */
      const btn = pinOn
        ? '<button type="button" class="pk-take' + (isPin ? ' off' : '') + '" data-pkpin="' + _esc(s.id) + '">'
          + (isPin ? '지정함 — 빼기' : '지정하기 <b>+' + pkWon(s.fee) + '</b>') + '</button>'
        : '<button type="button" class="pk-take' + (at >= 0 ? ' off' : '') + '" data-pktake="' + _esc(s.id) + '">'
          + (at >= 0 ? (at + 1) + '순위 — 빼기' : pkWish.length >= PK_SLOTS ? '자리 다 참' : '고르기') + '</button>';
      return '<div class="pk-item' + ((pinOn ? isPin : at >= 0) ? ' chosen' : '') + '">'
        /* 대표님 이름 옆에 「(대표)」 (대표 2026-09-18 «작가 지정에만 내이름 옆에 (대표) 라고 적어줘»).
           ⚠ 우선순위 목록에는 대표님이 안 나오니 이 표시는 지정에서만 보인다 */
        + '<div class="pk-head"><span class="pk-name">' + _esc(s.name)
        + (s.is_rep ? '<em class="pk-rep">(대표)</em>' : '') + '</span>'
        + tookTag + score + btn + '</div>'
        + shots + '</div>';
    }).join('');

  if (foot) {
    const pinS = pkPin && pkOne(pkPin);
    foot.textContent = pinOn
      ? (pinS ? pinS.name + ' 작가님으로 지정하셨어요. 그 작가님이 촬영합니다. 다른 분을 보시려면 「지정함 — 빼기」를 눌러주세요.' : '한 분을 골라주세요.')
      : pkWish.length === 0 ? '세 분까지 고르실 수 있어요.'
        : pkWish.length < PK_SLOTS ? pkWish.length + '분 고르셨어요. ' + (PK_SLOTS - pkWish.length) + '자리 남았습니다.'
          : '세 분 다 고르셨어요. 가능한 맞춰드릴게요.';
  }

  box.querySelectorAll('[data-pktake]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.pktake;
    const at = pkWish.indexOf(id);
    if (at >= 0) pkWish.splice(at, 1);
    else if (pkWish.length < PK_SLOTS) pkWish.push(id);
    pkRender();
  }));
  box.querySelectorAll('[data-pkdrop]').forEach((b) => b.addEventListener('click', () => {
    const at = pkWish.indexOf(b.dataset.pkdrop);
    if (at >= 0) pkWish.splice(at, 1);
    pkRender();
  }));
  box.querySelectorAll('[data-pkpin]').forEach((b) => b.addEventListener('click', () => {
    // 지정은 한 분. 다른 분을 누르면 갈아탄다 (앞의 분을 먼저 빼게 하지 않는다)
    pkPin = pkPin === b.dataset.pkpin ? null : b.dataset.pkpin;
    pkRender();
    pkRecalc();
  }));
}

const calcTotal = () => {
  let sum = 0;
  bookingForm
    .querySelectorAll('input[data-price]:checked')
    .forEach((el) => { if (el.id !== 'f_option_album') sum += Number(el.dataset.price) || 0; });
  sum += albumUnit() * albumQty(); // 앨범 추가: 체크박스는 위에서 제외, 단가 × 수량으로 합산
  // 2인 촬영이면 출장비는 1인당 적용 → +5 (출장비 10만원)
  const tv = bookingForm.querySelector('#f_travel');
  const two = (bookingForm.querySelector('input[name="photographer"]:checked') || {}).value === '2인 촬영';
  if (tv && tv.checked && two) sum += 5;
  // 작가 지정은 고르신 분마다 값이 달라 data-price 로는 셈이 안 된다. 따로 더한다
  sum += pkFeeManwon();
  return sum;
};
if (bookingForm) {
  const totalEl = document.getElementById('bkTotal');
  const recalc = () => {
    totalEl.textContent = calcTotal().toLocaleString('ko-KR') + '만원';
  };
  bookingForm.addEventListener('change', recalc);
  recalc();

  /* 우선순위·지정 두 칸 (대표 2026-09-17).
     ⚠ 둘은 같이 못 고른다 — 한쪽을 켜면 다른 쪽이 꺼지고, 꺼진 쪽이 고른 것도 지운다.
       한쪽을 먼저 끄고 다른 쪽을 켜게 하면 두 번 눌러야 한다 */
  const wishEl = document.getElementById('f_pick_wish');
  const pinEl = document.getElementById('f_pick_pin');
  if (wishEl && pinEl) {
    wishEl.addEventListener('change', () => {
      if (wishEl.checked) { pinEl.checked = false; pkPin = null; } else pkWish = [];
      pkLoad(); pkRecalc();
    });
    pinEl.addEventListener('change', () => {
      if (pinEl.checked) { wishEl.checked = false; pkWish = []; } else pkPin = null;
      pkLoad(); pkRecalc();
    });
  }
}

// 수량 스테퍼(−/＋) 배선 — 값 변경 시 폼 change 이벤트로 합계 재계산
const setStepperVal = (input, v) => {
  const min = Number(input.min) || 0;
  const max = input.max === '' ? Infinity : Number(input.max);
  input.value = Math.max(min, Math.min(max, v));
  const st = input.closest('.qty-stepper');
  if (st) st.classList.toggle('on', (parseInt(input.value, 10) || 0) > 0);
};
// 앨범: 체크박스 ↔ 수량 연동 (수량>0이면 체크, 체크 해제면 0권)
const albumCheckboxSync = () => { const cb = document.getElementById('f_option_album'); const qi = document.getElementById('f_album_qty'); if (cb && qi) cb.checked = (parseInt(qi.value, 10) || 0) > 0; };
if (bookingForm) {
  bookingForm.querySelectorAll('.qty-stepper').forEach((st) => {
    const input = st.querySelector('.qty-input');
    if (!input) return;
    setStepperVal(input, parseInt(input.value, 10) || 0);
    st.querySelectorAll('.qty-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setStepperVal(input, (parseInt(input.value, 10) || 0) + (Number(btn.dataset.step) || 0));
        if (input.id === 'f_album_qty') albumCheckboxSync();
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  });
  const albumCb = document.getElementById('f_option_album');
  if (albumCb) albumCb.addEventListener('change', () => {
    const qi = document.getElementById('f_album_qty');
    if (qi) setStepperVal(qi, albumCb.checked ? Math.max(1, parseInt(qi.value, 10) || 0) : 0);
  });
}
const resetSteppers = () => { if (bookingForm) bookingForm.querySelectorAll('.qty-input').forEach((i) => setStepperVal(i, 0)); };

// Supabase client
const sb =
  window.supabase && window.OTB_CONFIG
    ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
    : null;

// ===== 상품·옵션 단가 동적 적용 (관리자 '상품관리' 설정 반영) =====
const _esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CODE_INPUT = { basic: 'f_basic', travel: 'f_travel', album: 'f_option_album', reception: 'f_option_reception', pyebaek: 'f_option_pyebaek', part2: 'f_option_part2', rep: 'f_rep' };
const _show = (el, on) => { if (el) el.style.display = on ? '' : 'none'; };
async function applyPricing() {
  if (!sb) return;
  let data;
  try { data = (await sb.rpc('pricing_public')).data; } catch (_) { return; }
  if (!Array.isArray(data)) return;
  const P = {}; data.forEach((p) => { P[p.code] = p; });
  window.__OTB_PRICING = P;
  // 예약 폼: 단가·이름·노출
  Object.entries(CODE_INPUT).forEach(([code, id]) => {
    const p = P[code], input = document.getElementById(id);
    if (!p || !input) return;
    input.dataset.price = p.price;
    const li = input.closest('li'); if (!li) return;
    const pe = li.querySelector('.opt-price'); if (pe) pe.textContent = (p.kind === 'product' ? '' : '+') + p.price + '만원';
    if (code !== 'basic') { if (code !== 'album') { const ne = li.querySelector('.opt-name'); if (ne) ne.textContent = p.name; } _show(li, p.active); }
  });
  // 2인 촬영(라디오)
  const twoR = bookingForm && bookingForm.querySelector('input[name="photographer"][value="2인 촬영"]');
  if (twoR && P.photographer_2p) { twoR.dataset.price = P.photographer_2p.price; const li = twoR.closest('li'); const pe = li && li.querySelector('.opt-price'); if (pe) pe.textContent = '+' + P.photographer_2p.price + '만원'; }
  // 홈 가격표(데이터-코드)
  document.querySelectorAll('[data-code]').forEach((el) => {
    const p = P[el.dataset.code]; if (!p) return;
    const num = el.querySelector('.price-num'); if (num) num.textContent = (p.price * 10000).toLocaleString('ko-KR');
    const won = el.querySelector('.opt-won'); if (won) { won.textContent = (p.price * 10000).toLocaleString('ko-KR') + '원'; _show(el, p.active); }
  });
  // 추가 옵션(손님용, is_core=false) 예약폼에 동적 체크박스로 노출
  const extraWrap = document.getElementById('extraOptions');
  if (extraWrap) {
    const extras = data.filter((p) => !p.is_core && p.active && p.kind === 'option');
    extraWrap.innerHTML = extras.map((p) => `<li class="opt"><label class="check"><input type="checkbox" class="f-extra" data-code="${_esc(p.code)}" data-name="${_esc(p.name)}" data-price="${p.price}" /> <span class="opt-name">${_esc(p.name)}</span></label><span class="opt-price">+${p.price}만원</span></li>`).join('');
  }
  if (bookingForm) { const t = document.getElementById('bkTotal'); if (t) t.textContent = calcTotal().toLocaleString('ko-KR') + '만원'; }
}
applyPricing();

const val = (id) => {
  const el = document.getElementById(id);
  return el ? el.value.trim() : '';
};
const checked = (id) => {
  const el = document.getElementById(id);
  return el ? el.checked : false;
};
const radioVal = (name) => {
  const el = bookingForm.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : null;
};

// 폼 선택 → 단가 스냅샷 line_items (DOM data-price 기준 → 화면 총액과 항상 일치)
const _price = (id) => { const el = document.getElementById(id); return el ? (Number(el.dataset.price) || 0) : 0; };
const _optName = (id, fb) => { const el = document.getElementById(id); const li = el && el.closest('li'); const n = li && li.querySelector('.opt-name'); return n ? n.textContent.trim() : fb; };
function buildLineItems() {
  const items = [];
  const two = radioVal('photographer') === '2인 촬영';
  if (checked('f_basic')) items.push({ group: '상품', name: '베이직', price: _price('f_basic') });
  if (checked('f_travel')) items.push({ group: '상품', name: '출장비', price: _price('f_travel') + (two ? 5 : 0) });
  if (albumQty() > 0) items.push({ group: '옵션', name: `${albumName()} ${albumQty()}권`, price: albumUnit() * albumQty(), qty: albumQty() });
  if (checked('f_option_reception')) items.push({ group: '옵션', name: _optName('f_option_reception', '연회장 인사촬영'), price: _price('f_option_reception') });
  if (checked('f_option_pyebaek')) items.push({ group: '옵션', name: _optName('f_option_pyebaek', '폐백촬영'), price: _price('f_option_pyebaek') });
  if (checked('f_option_part2')) items.push({ group: '옵션', name: _optName('f_option_part2', '2부 촬영'), price: _price('f_option_part2') });
  if (two) { const r = bookingForm.querySelector('input[name="photographer"][value="2인 촬영"]'); items.push({ group: '옵션', name: '2인 촬영', price: r ? (Number(r.dataset.price) || 0) : 25 }); }
  // ⚠ 대표지정 줄은 2026-09-17 에 화면에서 내렸다. 옛 예약에는 남아 있으니 셈은 남겨둔다
  if (checked('f_rep')) items.push({ group: '옵션', name: _optName('f_rep', '대표지정'), price: _price('f_rep') });
  /* 작가 지정 — 고르신 분마다 값이 다르다.
     ⚠ 이 줄은 신부님께 보여드리는 것이고, 접수될 때 **서버가 그 작가의 지금 금액으로 다시 만든다**
       (submit_booking_v2). 꾸며 보낸 값은 안 먹는다 */
  if (checked('f_pick_pin') && pkPin) {
    const s = pkOne(pkPin);
    if (s) items.push({ group: '옵션', name: '작가 지정 · ' + s.name, price: Math.round((Number(s.fee) || 0) / 10000) });
  }
  document.querySelectorAll('#extraOptions input.f-extra:checked').forEach((el) => {
    items.push({ group: '옵션', name: el.dataset.name, price: Number(el.dataset.price) || 0 });
  });
  return items;
}

// Booking — submit to Supabase
if (bookingForm) {
  const statusEl = document.getElementById('bkStatus');
  const submitBtn = bookingForm.querySelector('.bk-submit');
  const anywayBtn = document.getElementById('bkAnyway');
  const KAKAO_CHAT = 'http://pf.kakao.com/_pxeNAn/chat';
  let bookingDone = false; // 1차 제출 완료 여부
  /* 같은 번호·같은 예식일로 이미 들어온 신청이 있다고 알린 상태 (대표 2026-09-10
       «새벽에 예약신청하고 내가 응답이 없어서 다시 예약신청하는 경우 있는데 이거 막을 수 없나?»).
     이때 제출 단추는 「카카오톡 채팅 열기」가 되고, 그 아래 「그래도 새로 신청하기」가 나온다
     — 대표 «빠져나갈길 두자». 진짜 다른 건일 때와 대표가 시험 삼아 넣어보실 때 이 길로 지난다 */
  let dupPending = false;

  const setStatus = (msg, type) => {
    statusEl.textContent = msg;
    statusEl.className = 'bk-status' + (type ? ' ' + type : '');
  };

  const submitBooking = async (force) => {
    // 2차: 이미 접수됐거나 이미 들어온 게 있다고 알린 뒤면 카카오톡 채팅창으로 바로 연결
    if (!force && (bookingDone || dupPending)) {
      window.location.href = KAKAO_CHAT;
      return;
    }

    // required fields
    const required = [
      ['f_contractor_name', '계약자 성함'],
      ['f_contractor_phone', '연락처'],
      ['f_contractor_email', '이메일'],
      ['f_wedding_date', '예식날짜'],
      ['f_wedding_time', '예식시간'],
      ['f_wedding_venue', '예식장소'],
      ['f_groom_name', '신랑님 성함'],
      ['f_groom_phone', '신랑님 연락처'],
      ['f_bride_name', '신부님 성함'],
      ['f_bride_phone', '신부님 연락처'],
    ];
    const missing = required.filter(([id]) => !val(id)).map(([, label]) => label);
    if (missing.length) {
      setStatus('필수 항목을 입력해 주세요: ' + missing.join(', '), 'error');
      return;
    }
    /* 번호를 덜 적은 채로는 안 받는다 (대표 2026-12-30). 두 자리만 적힌 채 접수됐다가 고치려고 또 신청하셔서 두 건이 됐다.
       010 은 열한 자리. 그 밖(지역번호·해외 번호)은 짧은 것만 걸러낸다 — 진짜 번호를 막으면 신청이 안 된다 */
    const phoneOk = (v) => {
      const d = String(v).replace(/\D/g, '');
      if (d.startsWith('010')) return d.length === 11;
      if (d.startsWith('02')) return d.length >= 9;
      if (d.startsWith('0')) return d.length >= 10;
      return d.length >= 8;
    };
    const shortPhone = [
      ['f_contractor_phone', '계약자 연락처'],
      ['f_groom_phone', '신랑님 연락처'],
      ['f_bride_phone', '신부님 연락처'],
    ].filter(([id]) => !phoneOk(val(id))).map(([, label]) => label);
    if (shortPhone.length) {
      setStatus(['번호가 덜 적혀 있어요: ' + shortPhone.join(', '), '010-0000-0000 처럼 끝까지 적어 주세요.'].join('\n'), 'error');
      return;
    }
    // 예식 시간은 오전 9시 ~ 오후 8시만 — 예전 화면을 받아둔 폰에서 범위 밖이 올 수 있다 (DB 도 막는다)
    const wtm = /^(\d{1,2}):(\d{2})/.exec(val('f_wedding_time'));
    if (wtm && (wtm[1] * 60 + Number(wtm[2]) < 9 * 60 || wtm[1] * 60 + Number(wtm[2]) > 20 * 60)) {
      setStatus('예식시간은 오전 9시부터 오후 8시 사이로 골라 주세요.', 'error');
      return;
    }
    if (!checked('f_agree_available') || !checked('f_agree_terms') || !checked('f_agree_privacy')) {
      setStatus('확인사항 3개 항목(예약 가능 확인 · 규정 동의 · 개인정보 수집·이용 동의)에 모두 체크해 주세요.', 'error');
      return;
    }
    if (!sb) {
      setStatus('연결 설정 오류입니다. 잠시 후 다시 시도해 주세요.', 'error');
      return;
    }

    const lineItems = buildLineItems();
    const extraSel = Array.from(document.querySelectorAll('#extraOptions input.f-extra:checked')).map((el) => ({ name: el.dataset.name, price: Number(el.dataset.price) || 0 }));
    const row = {
      agree_available: checked('f_agree_available'),
      agree_terms: checked('f_agree_terms'),
      contractor_name: val('f_contractor_name'),
      contractor_phone: val('f_contractor_phone'),
      contractor_email: val('f_contractor_email'),
      wedding_date: val('f_wedding_date') || null,
      wedding_time: val('f_wedding_time'),
      wedding_venue: val('f_wedding_venue'),
      groom_name: val('f_groom_name'),
      groom_phone: val('f_groom_phone'),
      bride_name: val('f_bride_name'),
      bride_phone: val('f_bride_phone'),
      basic: checked('f_basic'),
      travel_fee: checked('f_travel'),
      option_album: albumQty() > 0,
      option_album_qty: albumQty(),
      option_reception: checked('f_option_reception'),
      option_pyebaek: checked('f_option_pyebaek'),
      option_part2: checked('f_option_part2'),
      photographer: radioVal('photographer') || '기본',
      rep_designation: checked('f_rep'),
      // 우선순위는 셋까지, 지정은 한 분. 둘은 같이 못 고른다 — 서버도 같은 것을 본다
      pick_wish: checked('f_pick_wish') ? pkWish.slice(0, PK_SLOTS) : [],
      pick_pin: checked('f_pick_pin') ? pkPin : null,
      photo_usage_agree: radioVal('usage') === 'yes',
      total_price: calcTotal(),
      line_items: lineItems,
      custom_options: extraSel,
    };

    if (force) row.force = true;   // 「그래도 새로 신청하기」 — 서버에서 중복 검사를 건너뛴다

    submitBtn.disabled = true;
    setStatus('접수 중입니다...', '');

    /* ⚠ 옛 submit_booking 이 아니라 _v2 다. 이미 들어온 것이 있으면 줄을 만들지 않고
       언제 들어왔는지를 돌려준다. 옛 함수도 DB 에 그대로 살아 있다 —
       손님 브라우저에 이미 받아둔 옛 main.js 가 그걸 부르고 있어서, 지우면 그 신청이 조용히 죽는다 */
    const { data, error } = await sb.rpc('submit_booking_v2', { payload: row });

    submitBtn.disabled = false;
    if (error) {
      console.error(error);
      setStatus(/예식 시간/.test(error.message || '')
        ? '예식시간은 오전 9시부터 오후 8시 사이로 골라 주세요.'
        : '접수 중 오류가 발생했어요. 다시 시도하시거나 onthebride@naver.com 으로 연락 주세요.', 'error');
      return;
    }

    /* 폼을 채우시는 사이에 지정한 작가님이 그날 차버렸다 (대표 2026-09-17).
       ⚠ 돈을 받는 자리라 **조용히 넘기지 않는다.** 그대로 접수되면 약속이 어긋난다.
         폼은 그대로 두고 그 작가님만 떨어뜨린 뒤 다시 고르시게 한다 */
    if (data && data.ok === false && (data.reason === 'pin_taken' || data.reason === 'pin_gone')) {
      pkPin = null;
      pkFor = null;                 // 목록을 다시 받는다 — 그 사이에 또 달라졌을 수 있다
      await pkLoad();
      pkRecalc();
      setStatus(data.reason === 'pin_taken'
        ? [(data.name ? data.name + ' 작가님이 ' : '') + '그 사이 예식날에 다른 일정이 잡혔어요.',
          '아래에서 다른 작가님을 골라주시거나, 우선순위로 바꿔주세요.'].join('\n')
        : '고르신 작가님을 지금은 지정하실 수 없어요. 아래에서 다시 골라주세요.', 'warn');
      return;
    }

    /* 이미 들어온 신청이 있다 — 폼은 그대로 두고 알리기만 한다.
       「그래도 새로 신청하기」를 누르면 채운 그대로 다시 보낸다 (처음부터 다시 채우게 하지 않는다) */
    if (data && data.ok === false) {
      dupPending = true;
      submitBtn.textContent = '카카오톡 채팅 열기 →';
      /* 적은 것이 모두 같으면 새로 넣을 까닭이 없다 — 접수됐다고만 알리고 빠져나갈 단추는 안 낸다
         (대표 2026-12-30 «다 같으면 접수되었으니 조금 기다려달라고 메세지»). 서버도 force 를 안 받는다 */
      if (anywayBtn) anywayBtn.hidden = data.same === true;
      if (data.same === true) {
        setStatus([
          '이미 접수되었습니다.',
          (data.at_txt ? data.at_txt + '에 ' : '') + '같은 내용으로 들어와 있습니다.',
          '다시 신청하지 않으셔도 됩니다.',
          '순서대로 확인해서 연락드리고 있으니 조금만 기다려 주세요.',
          '바꾸실 내용이 있으면 카카오톡으로 말씀해 주세요.',
        ].join('\n'), 'warn');
        return;
      }
      setStatus([
        '이미 접수된 신청이 있어요.',
        (data.at_txt ? data.at_txt + '에 ' : '') + '같은 연락처·같은 예식일로 들어와 있습니다.',
        '순서대로 확인해서 연락드리고 있으니 조금만 기다려 주세요.',
        '바꾸실 내용이 생기면 새로 신청하지 마시고 카카오톡으로 말씀해 주세요.',
      ].join('\n'), 'warn');
      return;
    }

    // 예약 내용을 계약안내서 양식으로 메일 전송 (Web3Forms)
    const w3key = window.OTB_CONFIG && window.OTB_CONFIG.WEB3FORMS_KEY;
    if (w3key) {
      const kTime = (t) => {
        if (!t) return '';
        const [hh, mm] = t.split(':').map(Number);
        return (hh < 12 ? '오전' : '오후') + ' ' + (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0');
      };
      // 계약안내 메일 항목 = 실제 스냅샷 단가 기준
      const items = lineItems.map((it) => `${it.name} (${it.price})`);

      const body = [
        '* 온더브라이드 계약안내서 *',
        '',
        '이 문자는 계약서를 대신하며 채팅창은 추후 상담 내용을 기록하는 수단이니',
        '보관 부탁드립니다.',
        '',
        '* 계약자 성함 : ' + (row.contractor_name || ''),
        '* 계약자 연락처 : ' + (row.contractor_phone || ''),
        '* 이메일 주소 : ' + (row.contractor_email || ''),
        '',
        '* 예식날짜 : ' + (row.wedding_date || ''),
        '* 예식장소 : ' + (row.wedding_venue || ''),
        '* 예식시간 : ' + kTime(row.wedding_time),
        '',
        '* 신부님 성함 : ' + (row.bride_name || ''),
        '* 신부님 연락처 : ' + (row.bride_phone || ''),
        '',
        '* 신랑님 성함 : ' + (row.groom_name || ''),
        '* 신랑님 연락처 : ' + (row.groom_phone || ''),
        '',
        '* 신청하신 상품 :',
        items.join('\n'),
        '',
        '* 포스팅 여부 :',
        row.photo_usage_agree ? 'YES' : 'NO',
        '',
        '* 총금액 : ' + row.total_price + ' 만원',
        '* 계약금 : 10 만원',
        '',
        '계약금을 48시간안에 입금 하시면 계약 확정됩니다.',
        '*입금은 반드시 계약자 성함으로 부탁드립니다',
        '',
        '카카오뱅크 / 3333-01-3327565 / 김병훈',
        '',
        '진행관련한 문의는 앞으로 이 채팅방을 이용 부탁드립니다~',
        '감사합니다!',
      ].join('\n');

      const fd = new FormData();
      fd.append('access_key', w3key);
      fd.append('subject', (row.contractor_name || '') + ' / ' + (row.wedding_date || '') + ' / ' + kTime(row.wedding_time) + ' / ' + (row.photo_usage_agree ? 'YES' : 'NO'));
      fd.append('from_name', '예약신청접수');
      fd.append('replyto', 'onthebride@gmail.com');
      fd.append('email', 'onthebride@gmail.com');
      fd.append('message', body);
      fetch('https://api.web3forms.com/submit', { method: 'POST', body: fd }).catch(() => {});
    }

    bookingForm.reset();
    resetSameAs();
    resetSteppers();
    if (fpDate) fpDate.clear();
    tpReset();
    document.getElementById('bkTotal').textContent = calcTotal().toLocaleString('ko-KR') + '만원';
    bookingDone = true;
    dupPending = false;
    if (anywayBtn) anywayBtn.hidden = true;
    submitBtn.textContent = '카카오톡 채팅 열기 →';
    /* 답이 늦어도 다시 넣지 마시라는 말을 여기서 한다 (대표 2026-09-10).
       새벽에 넣고 답이 없으면 다시 넣으신다 — 그렇게 두 건이 된다 */
    setStatus([
      '예약 신청이 접수되었습니다! 🤍',
      '카카오톡 채팅으로 예식 날짜와 성함을 보내주세요. 확인하셨으면 아래 버튼을 한 번 더 눌러주세요.',
      '확인 후 순서대로 연락드립니다. 답이 늦어도 다시 신청하지 마세요 — 두 번 들어오면 확인이 더 늦어집니다.',
      '바꾸실 내용은 새로 신청하지 마시고 카카오톡으로 말씀해 주세요.',
    ].join('\n'), 'success');
  };

  bookingForm.addEventListener('submit', (e) => { e.preventDefault(); submitBooking(false); });

  /* 「그래도 새로 신청하기」 — 채운 그대로 다시 보낸다.
     단추 글자는 «누르면 벌어질 일»을 말한다 (지금 상태가 아니라) */
  if (anywayBtn) {
    anywayBtn.addEventListener('click', () => {
      dupPending = false;
      anywayBtn.hidden = true;
      submitBtn.textContent = '제출하기';
      submitBooking(true);
    });
  }
}

// Inquiry form — send via Web3Forms (→ email)
const inquiryForm = document.getElementById('inquiryForm');
if (inquiryForm) {
  const statusEl = document.getElementById('inqStatus');
  const btn = document.getElementById('inqBtn');
  const setStatus = (msg, type) => {
    statusEl.textContent = msg;
    statusEl.className = 'bk-status' + (type ? ' ' + type : '');
  };

  inquiryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = val('f_inq_name');
    const email = val('f_inq_email');
    const message = val('f_inq_message');

    if (!name || !email || !message) {
      setStatus('성함, 이메일, 문의내용을 모두 입력해 주세요.', 'error');
      return;
    }
    const key = window.OTB_CONFIG && window.OTB_CONFIG.WEB3FORMS_KEY;
    if (!key) {
      setStatus('전송 설정 오류입니다. onthebride@naver.com 으로 연락 주세요.', 'error');
      return;
    }

    btn.disabled = true;
    setStatus('전송 중입니다...', '');
    try {
      const fd = new FormData();
      fd.append('access_key', key);
      fd.append('subject', '[온더브라이드] 홈페이지 문의 - ' + name);
      fd.append('from_name', name + ' (홈페이지 문의)');
      fd.append('replyto', email);
      fd.append('name', name);
      fd.append('email', email);
      fd.append('message', message);
      const res = await fetch('https://api.web3forms.com/submit', { method: 'POST', body: fd });
      const data = await res.json();
      btn.disabled = false;
      if (data.success) {
        inquiryForm.reset();
        setStatus('문의가 정상적으로 전송되었습니다! 빠르게 답변드리겠습니다. 감사합니다 🤍', 'success');
        // 메일 문의를 하나 센다 — 카톡 상담과 견주려고 (analytics.js · 대표 기기면 이 함수가 없다)
        if (window.OTB_MARK) window.OTB_MARK('inquiry-sent');
      } else {
        setStatus('전송에 실패했어요. 잠시 후 다시 시도하시거나 onthebride@naver.com 으로 연락 주세요.', 'error');
      }
    } catch (err) {
      btn.disabled = false;
      setStatus('전송 중 오류가 발생했어요. onthebride@naver.com 으로 연락 주세요.', 'error');
    }
  });
}

/* 메일로 문의하기는 접어 둔다 — 카톡 상담이 주 상담 창구다 (대표 2026-10-05
   «카톡 상담을 주 상담창구로 보이게 하고 메일로 문의하기는 누르면 접혀진게 펼쳐지면서 입력되게 해줘»).
   누르면 펴지고 **성함 칸에 바로** 쓸 수 있게 한다 (폰은 자판이 같이 올라온다). 다시 누르면 접힌다.
   ⚠ 화살표는 «누르면 벌어질 일» — CSS 가 aria-expanded 를 보고 ∨ / ∧ 로 돌린다 */
const mailToggle = document.getElementById('mailToggle');
if (mailToggle && inquiryForm) {
  mailToggle.addEventListener('click', () => {
    const open = inquiryForm.hidden;            // 지금 접혀 있으면 편다
    inquiryForm.hidden = !open;
    mailToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      const first = document.getElementById('f_inq_name');
      if (first) first.focus();
    }
  });
}

// 화면에 가까워질 때까지 기다린다. 안 내려가는 손님은 아예 안 받는다.
// 다만 갤러리를 곧장 보러 온 손님(?g=예식장, #gallery)은 기다리지 않는다.
// (2026-12-14 부터 그런 주소는 /gallery 로 넘어가고, 거기서는 사진이 위에 있어 곧바로 받는다)
function whenNear(el, margin) {
  return new Promise((go) => {
    if (!el || !('IntersectionObserver' in window)) return go();
    if (new URLSearchParams(location.search).get('g') || location.hash === '#gallery') return go();
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); }
    }, { rootMargin: margin || '1200px' });
    io.observe(el);
  });
}

// ===== Gallery (custom: 태그 필터 + 라이트박스) =====
/* 두 군데서 쓴다 (2026-12-14 대표 «갤러리 이벤트 다 페이지 분리해도 되지?»)
   · /gallery — 전부. 서버(api/gallery.js)가 첫 쪽 사진·예식장 이름표를 HTML 에 이미 그려 보내고
     자료 전부를 #glData 에 싣는다. 여기서는 그 차례 그대로 쓴다 (다시 섞으면 보이던 사진이 바뀐다).
     자료가 없으면(서버가 DB 를 못 읽음) 예전처럼 DB 에서 직접 받는다
   · 홈 — 맛보기. 칸에 data-peek="8" 이 있으면 그 수만 보여주고 이름표·쪽 단추·밀어 넘기기는 없다.
     확대보기는 전부를 넘겨 볼 수 있다 */
function galleryEmbedded() {
  const el = document.getElementById('glData');
  if (!el) return null;
  try {
    const d = JSON.parse(el.textContent);
    return Array.isArray(d) ? d : null;
  } catch (_) { return null; }
}

(async function initGallery() {
  const grid = document.getElementById('galleryGrid');
  const tagsEl = document.getElementById('galleryTags');
  const emptyEl = document.getElementById('galleryEmpty');
  if (!grid) return;
  const pre = galleryEmbedded();
  if (!pre && (typeof sb === 'undefined' || !sb)) return;
  const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const peek = Number(grid.dataset.peek) || 0;
  const section = grid.closest('section');

  let photos;
  if (pre) {
    photos = pre;                      // 서버가 섞은 차례 그대로
  } else {
    await whenNear(section, '1200px');
    // 사진 주소와 예식장만 있으면 된다. 관리자용 gallery_list 는 지우기에 쓸
    // 파일 경로까지 실어 오는데, 671장이면 그것만 40KB 다.
    const { data, error } = await sb.rpc('gallery_public');
    if (error) { console.error(error); return; }
    photos = data || [];
    // 썸네일 랜덤 순서 (로드마다)
    for (let i = photos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [photos[i], photos[j]] = [photos[j], photos[i]];
    }
  }
  if (!photos.length) { if (emptyEl) emptyEl.hidden = false; return; }

  const pagerEl = document.getElementById('galleryPager');
  const PER = peek || 16; // 4 x 4 (홈 맛보기는 data-peek 장)
  let activeTag = '전체';
  let searchTerm = '';
  let page = 1;
  // 작가로 골라 보기 (대표 2026-12-16 «후기나 갤러리 사진에 작가들 이름 뜨잖아 그거 누르면 그 작가 사진만 골라서 보게 해줘»).
  // /gallery?a=<작가> 로 들어오거나, 여기서 확대보기의 작가 이름을 누르면 그 작가 사진만 보인다.
  // 예식장 고르기·검색과는 하나만 — 하나를 고르면 다른 것은 풀린다.
  // ⚠ 위에 뜨는 줄(whoHtml)은 api/gallery.js 와 같은 모양이어야 한다 — 시험 galleryssr 이 견준다
  let activeStaff = '';
  const whoEl = document.getElementById('galleryWho');

  // 예식장 태그: 사진 많은 순 정렬
  const counts = {};
  photos.forEach((p) => { if (p.venue) counts[p.venue] = (counts[p.venue] || 0) + 1; });
  const venues = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  // 이름표는 예식장 페이지(/gallery/<예식장>)로 가는 링크다 — 검색 로봇이 따라가 예식장마다 제 쪽을 찾게
  // (대표 2026-12-16 «seo 상위노출 최적화 해줘»). 손님이 누르면 페이지를 옮기지 않고 여기서 거른다(아래).
  // ⚠ api/gallery.js 의 venueSlug 와 같아야 한다 — 시험 galleryssr 이 견준다
  const venueSlug = (v) => String(v || '').trim().toLowerCase().replace(/[\s_-]+/g, '-');
  const venueHref = (v) => '/gallery/' + encodeURIComponent(venueSlug(v));

  const visible = () => {
    if (activeStaff) return photos.filter((p) => p.staff_name === activeStaff);
    if (searchTerm) {
      const t = searchTerm.toLowerCase();
      return photos.filter((p) => (p.venue || '').toLowerCase().includes(t));
    }
    return activeTag === '전체' ? photos : photos.filter((p) => p.venue === activeTag);
  };

  const renderTags = () => {
    if (!tagsEl) return;               // 홈 맛보기에는 이름표가 없다
    if (!venues.length) { tagsEl.style.display = 'none'; return; }
    const allActive = activeTag === '전체' && !searchTerm && !activeStaff ? ' active' : '';
    tagsEl.innerHTML =
      `<a class="gtag${allActive}" href="/gallery" data-v="전체">전체</a>` +
      `<span class="gtag gtag-search"><input id="gtagSearch" type="text" placeholder="예식장 검색" autocomplete="off" /></span>` +
      venues.map((v) => `<a class="gtag${v === activeTag && !searchTerm && !activeStaff ? ' active' : ''}" href="${esc(venueHref(v))}" data-v="${esc(v)}">${esc(v)}</a>`).join('');
    const si = document.getElementById('gtagSearch');
    si.value = searchTerm;
    si.addEventListener('input', () => {
      const had = !!activeStaff;
      searchTerm = si.value.trim();
      activeTag = '전체';
      activeStaff = '';
      page = 1;
      tagsEl.querySelectorAll('.gtag[data-v]').forEach((b) => b.classList.toggle('active', searchTerm === '' && b.dataset.v === '전체'));
      renderGrid();
      if (had) { renderWho(); setUrl(); }
    });
  };
  const renderPager = (total) => {
    if (!pagerEl) return;              // 홈 맛보기에는 쪽 단추가 없다
    const pages = Math.ceil(total / PER);
    if (pages <= 1) { pagerEl.innerHTML = ''; return; }
    const WIN = 2; // 현재 페이지 좌우로 보여줄 개수
    const btn = (i) => `<button class="gpg${i === page ? ' active' : ''}" data-p="${i}">${i}</button>`;
    let html = `<button class="gpg nav" data-p="${page - 1}"${page === 1 ? ' disabled' : ''}>‹</button>`;
    const from = Math.max(1, page - WIN);
    const to = Math.min(pages, page + WIN);
    if (from > 1) { html += btn(1); if (from > 2) html += '<span class="gpg-dots">…</span>'; }
    for (let i = from; i <= to; i++) html += btn(i);
    if (to < pages) { if (to < pages - 1) html += '<span class="gpg-dots">…</span>'; html += btn(pages); }
    html += `<button class="gpg nav" data-p="${page + 1}"${page === pages ? ' disabled' : ''}>›</button>`;
    pagerEl.innerHTML = html;
  };
  // 썸네일: Supabase 이미지 변환으로 줄여 받는다 (원본은 긴 쪽 1400px)
  // ⚠ 폭만 주면 줄이지 않고 가운데를 그 폭만큼 **잘라** 준다 (1400×933 → 300×933). 2026-10-27 에 알았다 —
  //   PC 썸네일이 사진 가운데 20% 를 크게 확대해 보여서 대표 눈에 「자기 맘대로」 였다.
  //   가로·세로를 같이 주고 contain(사진 전체를 그 네모 안에)으로 받는다. 긴 쪽 = w × 1.5 라
  //   네모 칸을 채우는 짧은 쪽이 w 가 된다(3:2 사진). 아래 srcset 의 300w·600w·900w 는 그 짧은 쪽이다
  const thumb = (url, w) =>
    url && url.includes('/object/public/')
      ? url.replace('/object/public/', '/render/image/public/') +
        `?width=${Math.round(w * 1.5)}&height=${Math.round(w * 1.5)}&resize=contain&quality=82`
      : url;
  // 그리드 한 칸은 PC 285px, 폰 45vw(=약 175px). 폭 1000 을 받고 있었는데 3배 이상 과했다.
  // 몇 가지 크기를 알려주고 화면 해상도에 맞는 것을 브라우저가 고르게 한다.
  const TW = [300, 600, 900];
  const srcset = (url) => TW.map((w) => `${thumb(url, w)} ${w}w`).join(', ');
  const SIZES = '(max-width: 860px) 45vw, 285px';
  // 네모로 자를 자리 (대표 2026-10-27 «얼굴 위주로»). 세로 사진은 한가운데를 자르면 머리가 잘려서,
  // 얼굴이 잘리는 사진만 DB 에 자리를 적어 뒀다(focus_x·focus_y, %). 없거나 50·50 이면 예전처럼 한가운데
  const pos = (p) => {
    const x = Number(p.focus_x), y = Number(p.focus_y);
    if (p.focus_x == null || p.focus_y == null || !(x >= 0 && x <= 100 && y >= 0 && y <= 100)) return '';
    return x === 50 && y === 50 ? '' : ` style="object-position:${x}% ${y}%"`;
  };
  // 그림 설명 — 검색·AI 가 사진 대신 읽는 글 (2026-12-14 검색 노출 점검: 「예식장 이름만」 → 「… 본식스냅」)
  const altOf = (p) => (p.venue ? p.venue + ' 본식스냅' : '본식스냅');
  const renderGrid = () => {
    const list = visible();
    const start = (page - 1) * PER;
    grid.innerHTML = list
      .slice(start, start + PER)
      .map((p, i) => `<button class="gthumb" data-i="${start + i}"><img src="${esc(thumb(p.image_url, 600))}" srcset="${esc(srcset(p.image_url))}" sizes="${SIZES}" alt="${esc(altOf(p))}"${pos(p)} loading="lazy" decoding="async" /></button>`)
      .join('');
    renderPager(list.length);
  };
  const whoHtml = (name, n) => (n
    ? `<b>${esc(name)} 작가</b> 사진 ${n}장 <a class="gwho-all" href="/gallery">전체 사진 보기</a>`
    : `<b>${esc(name)} 작가</b> 사진은 아직 없습니다 <a class="gwho-all" href="/gallery">전체 사진 보기</a>`);
  const renderWho = () => {
    if (!whoEl) return;
    whoEl.hidden = !activeStaff;
    whoEl.innerHTML = activeStaff ? whoHtml(activeStaff, visible().length) : '';
  };
  // 주소에 작가를 적어 둔다 — 새로 고치거나 주소를 보내도 그 작가 사진 그대로. 뒤로 가기 칸은 늘리지 않는다
  const setUrl = () => {
    try {
      const u = new URL(location.href);
      u.searchParams.delete('g');
      if (activeStaff) u.searchParams.set('a', activeStaff); else u.searchParams.delete('a');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (_) { /* 주소만 못 바꾼다 — 화면은 그대로 */ }
  };
  const setStaff = (name) => {
    activeStaff = name || '';
    searchTerm = '';
    activeTag = '전체';
    page = 1;
    renderTags();
    renderGrid();
    renderWho();
    setUrl();
  };
  // 블로그 등에서 ?g=<예식장> 으로 들어오면 그 예식장으로 검색된 채 갤러리 표시.
  // 홈의 ?g= 는 머리의 스크립트가 /gallery?g= 로 넘기므로 여기(맛보기)서는 안 본다
  const urlG = peek ? null : new URLSearchParams(location.search).get('g');
  if (urlG) { searchTerm = urlG; activeTag = '전체'; }
  // ?a=<작가> — 후기 페이지·홈 맛보기·예식장 페이지의 작가 이름에서 온다. 갤러리 제 페이지에서만 본다 (이름표가 있는 곳)
  const urlA = tagsEl ? new URLSearchParams(location.search).get('a') : null;
  if (urlA) { activeStaff = urlA.trim().slice(0, 60); searchTerm = ''; activeTag = '전체'; }
  renderTags();
  // 서버가 첫 쪽을 이미 그려 보냈으면 다시 그리지 않는다 — 같은 사진이라도 새로 만들면 한 번 깜빡일 수 있다.
  // 쪽 단추·사진 누르기는 칸 자체에 걸어 두어(아래) 새로 그리지 않아도 산다
  if (!(pre && grid.children.length)) renderGrid();
  renderWho();
  hashRealign(); // 갤러리가 채워져 높이가 커진 직후 목표 앵커로 다시 정렬

  if (tagsEl) tagsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.gtag[data-v]');
    if (!b) return;
    // 새 탭·새 창으로 열면(ctrl·cmd·shift) 링크대로 예식장 페이지가 열린다
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const had = !!activeStaff;
    activeTag = b.dataset.v;
    searchTerm = '';
    activeStaff = '';
    page = 1;
    renderTags();
    renderGrid();
    if (had) { renderWho(); setUrl(); }
  });
  // 위 줄의 「전체 사진 보기」 — 이 자리에서 작가 고르기를 푼다
  if (whoEl && tagsEl) whoEl.addEventListener('click', (e) => {
    if (!e.target.closest('a.gwho-all')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setStaff('');
  });
  if (pagerEl) pagerEl.addEventListener('click', (e) => {
    const b = e.target.closest('.gpg');
    if (!b || b.disabled) return;
    page = Number(b.dataset.p);
    renderGrid();
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // 모바일: 좌우 스와이프로 페이지 넘김
  let swipeGuard = 0;
  let tX = 0, tY = 0;
  grid.addEventListener('touchstart', (e) => { tX = e.changedTouches[0].clientX; tY = e.changedTouches[0].clientY; }, { passive: true });
  grid.addEventListener('touchend', (e) => {
    if (peek) return;                  // 맛보기는 한 쪽뿐이다
    const dx = e.changedTouches[0].clientX - tX;
    const dy = e.changedTouches[0].clientY - tY;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const pages = Math.ceil(visible().length / PER);
    if (dx < 0 && page < pages) { page += 1; renderGrid(); }
    else if (dx > 0 && page > 1) { page -= 1; renderGrid(); }
    swipeGuard = Date.now();
  }, { passive: true });

  // lightbox
  const lb = document.getElementById('lightbox');
  const lbImg = document.getElementById('lbImg');
  const lbVenue = document.getElementById('lbVenue');
  let curList = [];
  let curIdx = 0;
  /* 넘어갈 때 살짝 움직여 준다 (대표 2026-09-04 «이거 약간 넘어가는 모션 줄 수 없나?»).
     ⚠ 확대보기는 원본(고화질)이라 곧바로 바꾸면 잠깐 빈 자리가 보인다.
       **다 받아온 뒤에** 바꾼다 — 그 전까지는 보던 사진이 그대로 있다.
     ⚠ 빨리 여러 번 넘기면 늦게 온 것이 나중에 덮어쓴다. 번호를 매겨 마지막 것만 그린다.
     ⚠ 방향을 준다. 왼쪽으로 밀었으면 다음 장이 오른쪽에서 들어와야 손과 맞는다. */
  let showSeq = 0;
  const show = (i, dir) => {
    curIdx = (i + curList.length) % curList.length;
    const p = curList[curIdx];
    const mine = ++showSeq;
    const paint = () => {
      if (mine !== showSeq) return;              // 그 사이 또 넘겼다
      lbImg.classList.remove('lb-in');
      lbImg.style.setProperty('--lb-from', (dir > 0 ? 28 : dir < 0 ? -28 : 0) + 'px');
      lbImg.src = p.image_url;
      void lbImg.offsetWidth;                    // 애니메이션을 다시 시작시킨다
      lbImg.classList.add('lb-in');
      // 누가 찍었는지 같이 보여준다 (대표 요청 2026-08-25 — 작가를 보고 고르시라고).
      // 아직 작가를 안 찍은 사진은 예식장만 나온다
      // 작가 이름은 누르면 그 작가 사진만 모아 보는 링크다 (대표 2026-12-16). 「사진 보기 ›」 — 누르면 벌어질 일
      lbVenue.innerHTML = [p.venue ? esc(p.venue) : '', p.staff_name ? `<a class="lb-staff" href="/gallery?a=${esc(encodeURIComponent(p.staff_name))}">${esc(p.staff_name)} 작가 <span class="lb-staff-go">사진 보기 ›</span></a>` : ''].filter(Boolean).join(' · ');
    };
    const pre = new Image();
    pre.src = p.image_url;
    if (pre.decode) pre.decode().then(paint, paint);
    else if (pre.complete) paint();
    else { pre.onload = paint; pre.onerror = paint; }
  };
  const open = (i) => { curList = visible(); show(i, 0); lb.hidden = false; lockScroll(); };
  const close = () => { lb.hidden = true; unlockScroll(); };
  grid.addEventListener('click', (e) => {
    if (Date.now() - swipeGuard < 350) return; // 스와이프 직후 클릭 무시
    const t = e.target.closest('.gthumb');
    if (t) open(Number(t.dataset.i));
  });
  document.getElementById('lbClose').addEventListener('click', close);
  // 확대보기의 작가 이름 — 갤러리 제 페이지에서는 확대보기를 닫고 이 자리에서 그 작가로 고른다.
  // 홈 맛보기·예식장 페이지(이름표가 없는 곳)에서는 링크대로 /gallery?a=<작가> 로 간다
  if (tagsEl) lbVenue.addEventListener('click', (e) => {
    if (!e.target.closest('a.lb-staff')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const cur = curList[curIdx];
    close();
    if (cur && cur.staff_name) setStaff(cur.staff_name);
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.getElementById('lbBackdrop').addEventListener('click', close);
  document.getElementById('lbPrev').addEventListener('click', () => show(curIdx - 1, -1));
  document.getElementById('lbNext').addEventListener('click', () => show(curIdx + 1, 1));
  // 모바일: 라이트박스 좌우 스와이프로 이전/다음 사진
  let lbTx = 0, lbTy = 0;
  lb.addEventListener('touchstart', (e) => { lbTx = e.changedTouches[0].clientX; lbTy = e.changedTouches[0].clientY; }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - lbTx;
    const dy = e.changedTouches[0].clientY - lbTy;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) show(curIdx + 1, 1); else show(curIdx - 1, -1);
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') show(curIdx - 1, -1);
    else if (e.key === 'ArrowRight') show(curIdx + 1, 1);
  });
})();

/* /dates 의 날짜·시간 고르개 (대표 2026-12-29 «날짜 넣는거랑 시간 넣는거 디자인좀 해줘 / 시간은 10시반~7시반 까지
   / 예식 시간이 10분 20분 다양해서 30분간격으로 고정 하면 안돼»)
   줄을 누르면 그 자리에서 펴진다. 날짜를 고르면 접히고 시간이 이어서 펴지고, 분까지 고르면 접힌다. 분은 10분 단위 (대표 «분은 10분단위만 해도 될거 같아»).
   칸(줄·감춘 값)은 api/dates.js 의 form() 이 그리고, 여기는 펴지는 속만 그린다. 고를 수 있는 끝은 거기서 적어 준 data-* 를 따른다 */
(function dtPicker() {
  const form = document.getElementById('dtForm');
  if (!form) return;
  const el = (i) => document.getElementById(i), p2 = (n) => String(n).padStart(2, '0');
  const { min, max } = form.dataset, toM = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const from = toM(form.dataset.from), to = toM(form.dataset.to), WD = '일월화수목금토';
  const row = { D: { val: el('dtD'), btn: el('dtDBtn'), box: el('dtDPanel') }, T: { val: el('dtT'), btn: el('dtTBtn'), box: el('dtTPanel') } };
  const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayText = (s) => { const [y, m, d] = s.split('-').map(Number); return y + '년 ' + m + '월 ' + d + '일 (' + WD[dow(y, m, d)] + ')'; };
  const hourText = (h) => (h < 12 ? '오전 ' + h : h === 12 ? '낮 12' : '오후 ' + (h - 12)) + '시';
  const show = (k) => Object.keys(row).forEach((x) => { const on = x === k; row[x].box.hidden = !on; row[x].btn.setAttribute('aria-expanded', String(on)); });
  const say = (k, text, has) => { row[k].btn.querySelector('b').textContent = text; row[k].btn.classList.toggle('has', has); row[k].btn.classList.remove('need'); };
  const stale = () => { const a = document.querySelector('.dt-ans'); if (a) a.remove(); };   // 날짜를 바꾸면 앞의 답은 지운다

  let ym = (row.D.val.value || new Date(Date.parse(min) + 14 * 86400e3).toISOString()).slice(0, 7);   // 월말에 열어도 지난 날짜로 찬 달이 먼저 안 뜨게
  const step = (n) => { const m = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5)) - 1 + n; return Math.floor(m / 12) + '-' + p2(m % 12 + 1); };
  const drawD = () => {
    const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5)), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let opts = '', cells = '';
    for (let k = min.slice(0, 7), t = Number(k.slice(0, 4)) * 12 + Number(k.slice(5)) - 1; k <= max.slice(0, 7); t++, k = Math.floor(t / 12) + '-' + p2(t % 12 + 1)) opts += '<option value="' + k + '"' + (k === ym ? ' selected' : '') + '>' + Number(k.slice(0, 4)) + '년 ' + Number(k.slice(5)) + '월</option>';
    for (let i = dow(y, m, 1); i > 0; i--) cells += '<span></span>';
    for (let d = 1; d <= last; d++) { const s = ym + '-' + p2(d), w = dow(y, m, d); cells += '<button type="button" data-d="' + s + '" aria-label="' + dayText(s) + '" class="' + (w % 6 ? '' : 'we') + (s === row.D.val.value ? ' on' : '') + '"' + (s < min || s > max ? ' disabled' : '') + '>' + d + '</button>'; }
    row.D.box.innerHTML = '<div class="dt-ym"><button type="button" data-go="-1" aria-label="이전 달"' + (ym <= min.slice(0, 7) ? ' disabled' : '') + '><i></i></button><select aria-label="달 고르기">' + opts + '</select><button type="button" class="next" data-go="1" aria-label="다음 달"' + (ym >= max.slice(0, 7) ? ' disabled' : '') + '><i></i></button></div>'
      + '<div class="dt-cal"><em>' + WD.split('').join('</em><em>') + '</em>' + cells + '</div>';
  };
  let hh = row.T.val.value ? Number(row.T.val.value.slice(0, 2)) : null, mm = row.T.val.value ? Number(row.T.val.value.slice(3)) : null;
  const okT = (h, m) => h * 60 + m >= from && h * 60 + m <= to;
  const drawT = () => {
    const hour = (h) => '<button type="button" data-h="' + h + '" aria-label="' + hourText(h) + '" class="' + (h === hh ? 'on' : '') + '">' + (h % 12 || 12) + '시</button>';
    let am = '', pm = '', ms = '';
    for (let h = Math.floor(from / 60); h <= Math.floor(to / 60); h++) { if (h < 12) am += hour(h); else pm += hour(h); }
    for (let m = 0; m < 60; m += 10) ms += '<button type="button" data-m="' + m + '" aria-label="' + m + '분" class="' + (m === mm ? 'on' : '') + '"' + (hh != null && !okT(hh, m) ? ' disabled' : '') + '>' + p2(m) + '</button>';
    row.T.box.innerHTML = '<p>오전</p><div class="dt-h">' + am + '</div><p>오후</p><div class="dt-h">' + pm + '</div><p>분</p><div class="dt-min">' + ms + '</div>';
  };
  const setT = () => {
    if (hh != null && mm != null && !okT(hh, mm)) mm = null;
    const full = hh != null && mm != null;
    row.T.val.value = full ? p2(hh) + ':' + p2(mm) : '';
    say('T', full ? hourText(hh) + (mm ? ' ' + mm + '분' : '') : hh != null ? hourText(hh) + ' · 분도 선택해 주세요' : '시간을 선택해 주세요', full);
    stale();
    drawT();
    return full;
  };

  row.D.box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.go) { ym = step(Number(b.dataset.go)); drawD(); return; }
    row.D.val.value = b.dataset.d;
    say('D', dayText(b.dataset.d), true);
    stale();
    drawD();
    show(row.T.val.value ? null : 'T');
  });
  row.D.box.addEventListener('change', (e) => { ym = e.target.value; drawD(); });
  row.T.box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.h) { hh = Number(b.dataset.h); setT(); return; }
    mm = Number(b.dataset.m);
    if (setT()) show(null);
  });
  Object.keys(row).forEach((k) => row[k].btn.addEventListener('click', () => show(row[k].box.hidden ? k : null)));
  form.addEventListener('submit', (e) => {
    const k = !row.D.val.value ? 'D' : !row.T.val.value ? 'T' : null;
    if (!k) return;
    e.preventDefault();
    row[k].btn.classList.add('need');
    show(k);
  });
  drawD();
  drawT();
  show(row.D.val.value ? (row.T.val.value ? null : 'T') : 'D');   // 처음 열면 달력부터
})();
/* /dates 에서 고른 날짜·시간을 예약 폼에 이어 준다 — /booking?d=2027-05-15&t=13:00 (대표 2026-12-29) */
(function bkFromDates() {
  if (!bookingForm || !fpDate) return;
  const q = new URLSearchParams(location.search), d = q.get('d') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
  fpDate.setDate(d, true);
  tpSet(q.get('t'));
})();
