/* ===== 작가용 설문 읽기 전용 보기 ===== */
const sb =
  window.supabase && window.OTB_CONFIG
    ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
    : null;

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const bookingId = qs.get('b');
const staffId = qs.get('s');   // 작가 번호가 실려 있으면 «확인했습니다» 단추가 붙는다
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s) =>
  (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const show = (el) => ['errCard', 'loadCard', 'viewCard'].forEach((id) => ($(id).hidden = $(id) !== el));

/* 날짜는 어디서나 한 모양 — 26.09.05 (대표 2026-09-10
     «우리 날짜를 26.09.05 이런 형식으로 다 바꿔줘»).
   셀렉 탭과 앨범 발주가 이미 이 모양이었다. 나머지를 거기 맞춘 것이다.
   ⚠ 「2027-04-17」처럼 시각이 없는 글자를 그냥 넘기면 UTC 로 읽혀 하루가 밀린다.
     T00:00:00 을 붙여 이 자리(서울) 시각으로 읽는다 */
const dPad = (n) => String(n).padStart(2, '0');
const ymdDot = (v) => {
  if (!v) return '-';
  const d = v instanceof Date ? v : new Date(String(v).length <= 10 ? String(v) + 'T00:00:00' : String(v));
  if (isNaN(d)) return String(v);
  return `${dPad(d.getFullYear() % 100)}.${dPad(d.getMonth() + 1)}.${dPad(d.getDate())}`;
};
const fmtDate = ymdDot;
const kTime = (t) => {
  if (!t) return '-';
  const [hh, mm] = String(t).split(':').map(Number);
  return (hh < 12 ? '오전' : '오후') + ' ' + (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0');
};

function person(name, phone) {
  const n = esc(name || '-');
  if (!phone) return n;
  const dial = String(phone).replace(/[^0-9+]/g, '');
  return `${n} (<a class="sv-tel" href="tel:${esc(dial)}">${esc(phone)}</a>)`;
}

function renderWeddingInfo(d) {
  // 현장 진행에 필요한 것만. 앨범·출장 같은 판매/정산 항목은 빼서 중요한 게 묻히지 않게 한다.
  const opts = [];
  if (d.option_reception) opts.push('연회장 인사촬영');
  if (d.option_pyebaek) opts.push('폐백촬영');
  if (d.option_part2) opts.push('2부 촬영');
  if (d.photographer === '2인 촬영') opts.push('2인 촬영');
  // 대표가 「작가에게도 보이기」를 켠 직접 넣은 옵션(예: 얼리스타트). 서버가 이름만 걸러서 준다 (2026-11-22)
  (Array.isArray(d.custom_shoot) ? d.custom_shoot : []).forEach((n) => { if (n) opts.push(String(n)); });
  const optHtml = opts.length
    ? `<div class="ss-opts">${opts.map((x) => `<span class="ss-opt${x === '2인 촬영' ? ' two' : ''}">${esc(x)}</span>`).join('')}</div>`
    : '<span class="sv-none">없음</span>';

  $('weddingInfo').innerHTML = `
    <h2>📷 촬영 정보</h2>
    <ul>
      <li><b>예식 날짜</b> ${esc(fmtDate(d.wedding_date))}${d.wedding_time ? ' ' + esc(kTime(d.wedding_time)) : ''}</li>
      <li><b>예식 장소</b> ${esc(d.wedding_venue || '-')}</li>
      <li><b>신랑</b> ${person(d.groom_name, d.groom_phone)}</li>
      <li><b>신부</b> ${person(d.bride_name, d.bride_phone)}</li>
      ${d.rep_designation ? '<li><b>촬영</b> 대표지정</li>' : ''}
      <li><b>촬영 옵션</b> ${optHtml}</li>
    </ul>`;
}

function row(label, value) {
  return value
    ? `<div class="sv-vrow"><span class="sv-vl">${esc(label)}</span><span class="sv-vv">${esc(value)}</span></div>`
    : '';
}

function renderSurvey(d) {
  const yn = (v) => (v ? '예' : '');
  const prog = Array.isArray(d.prog_items) ? d.prog_items.join(', ') : '';
  const refs = Array.isArray(d.refs) ? d.refs : [];
  const refHtml = refs.length
    ? `<div class="sv-vrow col"><span class="sv-vl">레퍼런스 (${refs.length})</span>
        <div class="sv-vrefs">${refs.map((u) => `<img src="${esc(u)}" alt="레퍼런스" loading="lazy" />`).join('')}</div></div>`
    : '';
  $('surveyBody').innerHTML = `
    <section class="sv-sec" style="border-bottom:none">
      <h2 class="sv-h">📝 설문 답변</h2>
      <div class="sv-vlist">
        ${row('촬영 우선순위', d.priority)}
        ${row('반지·청첩장 소품', yn(d.prop_ring))}
        ${row('신부대기실 요청', d.bride_room_req)}
        ${row('본식 진행항목', prog)}
        ${row('본식 중점', d.bridal_focus)}
        ${row('원판 선진행', yn(d.wonpan_first))}
        ${row('원판 조명', d.wonpan_light)}
        ${row('추가 요청', d.extra_req)}
        ${row('기타 요청', d.etc_req)}
        ${refHtml}
      </div>
    </section>`;

  // 레퍼런스 크게 보기 — 좌우로 밀어 넘길 수 있다
  bindRefLightbox($('surveyBody'), '.sv-vrefs img');
}

/* ── 레퍼런스 사진 크게 보기 ────────────────────────────────
   한 장만 띄우던 것을 여러 장 넘겨보게 바꿨다 (대표 요청).
   폰은 좌우로 밀어서, 컴퓨터는 ‹ › 나 화살표 키로. 배경을 누르면 닫힌다.
   사진 자체를 눌러도 안 닫는다 — 밀다가 손을 떼면 눌린 것으로 잡혀 꺼져버린다 */
function bindRefLightbox(root, sel) {
  if (!root || root.dataset.lbBound) return;
  root.dataset.lbBound = '1';
  root.addEventListener('click', (e) => {
    const im = e.target.closest(sel);
    if (!im) return;
    const list = Array.from(root.querySelectorAll(sel)).map((x) => x.src);
    openRefLightbox(list, list.indexOf(im.src));
  });
}

function openRefLightbox(list, start) {
  if (!list.length) return;
  let i = Math.max(0, start);
  const lb = document.createElement('div');
  lb.className = 'sv-lb';
  lb.innerHTML = '<img alt="레퍼런스" />'
    + (list.length > 1 ? '<button type="button" class="sv-lb-nav prev" aria-label="이전">‹</button>'
      + '<button type="button" class="sv-lb-nav next" aria-label="다음">›</button>'
      + '<span class="sv-lb-n"></span>' : '')
    + '<button type="button" class="sv-lb-x" aria-label="닫기">&times;</button>';
  const img = lb.querySelector('img');
  const cnt = lb.querySelector('.sv-lb-n');
  const draw = () => {
    img.src = list[i];
    if (cnt) cnt.textContent = `${i + 1} / ${list.length}`;
  };
  const go = (step) => { i = (i + step + list.length) % list.length; draw(); };
  // 뒤가 안 움직이게 잠근다 (대표 2026-09-06). 셈은 config.js 한 곳에 있다
  const close = () => { lb.remove(); document.removeEventListener('keydown', onKey); window.otbUnlockScroll(); };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
  };
  lb.addEventListener('click', (e) => {
    if (e.target.closest('.sv-lb-x')) return close();
    if (e.target.closest('.sv-lb-nav.prev')) return go(-1);
    if (e.target.closest('.sv-lb-nav.next')) return go(1);
    if (e.target === lb) close();          // 배경만. 사진을 눌러서는 안 닫힌다
  });
  // 좌우로 밀어 넘기기 — 세로로 긁는 손짓과 헷갈리지 않게 가로가 더 클 때만
  let x0 = null, y0 = null;
  lb.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0, dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener('keydown', onKey);
  draw();
  window.otbLockScroll();
  document.body.appendChild(lb);
}

/* ── 작가가 «봤다» 고 남기는 자리 ──────────────────────────
   예식 하루 전쯤 대표가 이 링크를 보내면, 작가가 읽고 아래 단추를 누른다.
   링크에 작가 번호(&s=)가 실려 있을 때만 나온다 — 대표가 그냥 열어보면 안 나온다. */
const fmtAck = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return `${ymdDot(d)} ${dPad(d.getHours())}:${dPad(d.getMinutes())}`;
};

/* 신부님께 남기는 말 (대표 2026-11-29 «버튼만 누르는것 말고도 신부에게 하고싶은 말 메모로 남길 수 있게 하자
   · 뭐 잘 진행해드리겠습니다 같은 메모»).
   · 확인하면서 같이 남기거나, 확인한 뒤에 따로 남기고 고치고 지울 수 있다
   · 신부님 예약 확인 페이지의 담당 작가 아래에 이름과 함께 보인다 — 그래서 화면에서 먼저 알려 준다
   · 글은 서버(private.survey_memo_clean)가 200자·제어문자까지 거른다. 여기서는 maxlength 만 둔다
   · 말이 비었으면 p_memo 를 아예 안 보낸다 — 이미 남겨 둔 말을 모르고 지우지 않게 */
const MEMO_MAX = 200;
const MEMO_HOLDER = '예) 잘 진행해드리겠습니다. 편하게 말씀해 주세요.';

function renderAck(d) {
  const box = $('ackBox');
  if (!d.can_ack) return;
  box.hidden = false;
  let memo = d.ack_memo || '';       // 지금 남겨 둔 말
  let ackAt = d.ack_at || null;
  let editing = false;               // 확인한 뒤 말을 고치는 중인가

  const field = (val) =>
    '<label class="sv-memo-l" for="memoIn">신부님께 남길 말 <small>(선택)</small></label>'
    + `<textarea class="sv-memo-in" id="memoIn" rows="4" maxlength="${MEMO_MAX}" placeholder="${esc(MEMO_HOLDER)}">${esc(val)}</textarea>`
    + '<p class="sv-memo-hint">신부님 예약 확인 페이지에 작가님 이름과 함께 보여요.</p>';
  const typed = () => { const ta = $('memoIn'); return ta ? String(ta.value || '').trim() : ''; };

  const draw = () => {
    if (!ackAt) {
      box.innerHTML = `<p class="sv-ack-lead">${esc(d.staff_name || '')} 작가님, 위 내용을 확인하셨으면 눌러주세요.</p>`
        + field(memo)
        + '<button type="button" class="sv-ack-btn" id="ackBtn">확인했습니다</button>';
    } else {
      const done = `<p class="sv-ack-done">✓ 확인하셨습니다 <span>${esc(fmtAck(ackAt))}</span></p>`;
      if (editing) {
        box.innerHTML = done + '<div class="sv-memo-box edit">' + field(memo)
          + '<div class="sv-memo-acts"><button type="button" class="sv-memo-save" id="memoSave">저장</button>'
          + '<button type="button" class="sv-memo-link" id="memoCancel">취소</button></div>'
          + '<p class="sv-memo-hint">글을 비우고 저장하면 남긴 말이 지워져요.</p></div>';
      } else if (memo) {
        box.innerHTML = done + '<div class="sv-memo-box"><p class="sv-memo-t">신부님께 남긴 말</p>'
          + `<p class="sv-memo-v">${esc(memo)}</p>`
          + '<button type="button" class="sv-memo-link" id="memoEdit">고치기</button></div>';
      } else {
        box.innerHTML = done + '<div class="sv-memo-box"><button type="button" class="sv-memo-link" id="memoEdit">신부님께 한마디 남기기</button></div>';
      }
    }
    wire();
  };

  const wire = () => {
    const btn = $('ackBtn');
    if (btn) btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '저장 중…';
      const args = { p_booking_id: bookingId, p_staff_id: staffId };
      const text = typed();
      if (text) args.p_memo = text;
      const { data, error } = await sb.rpc('survey_ack', args);
      if (error || !data) {
        btn.disabled = false;
        btn.textContent = '확인했습니다';
        alert('저장하지 못했어요. 잠시 후 다시 눌러주세요.');   // 쓴 글은 그대로 남아 있다
        return;
      }
      ackAt = data.at;
      memo = data.memo || '';
      draw();
    });

    const edit = $('memoEdit');
    if (edit) edit.addEventListener('click', () => { editing = true; draw(); });
    const cancel = $('memoCancel');
    if (cancel) cancel.addEventListener('click', () => { editing = false; draw(); });
    const save = $('memoSave');
    if (save) save.addEventListener('click', async () => {
      save.disabled = true;
      save.textContent = '저장 중…';
      // 빈 글자도 보낸다 — 비우고 저장하면 지우라는 뜻이다
      const { data, error } = await sb.rpc('survey_memo', { p_booking_id: bookingId, p_staff_id: staffId, p_memo: typed() });
      if (error || !data) {
        save.disabled = false;
        save.textContent = '저장';
        alert('저장하지 못했어요. 잠시 후 다시 눌러주세요.');
        return;
      }
      memo = data.memo || '';
      editing = false;
      draw();
    });
  };
  draw();
}

async function init() {
  if (!sb || !bookingId || !uuidRe.test(bookingId)) { show($('errCard')); return; }
  const { data, error } = await sb.rpc('survey_view', {
    p_booking_id: bookingId,
    p_staff_id: staffId && uuidRe.test(staffId) ? staffId : null,
  });
  if (error || !data) { show($('errCard')); return; }
  renderWeddingInfo(data);
  if (data.has_survey) {
    renderSurvey(data);
  } else {
    $('surveyBody').innerHTML = `<section class="sv-sec" style="border-bottom:none"><p class="sv-sub">아직 신부님이 설문을 작성하지 않았어요.</p></section>`;
  }
  renderAck(data);
  show($('viewCard'));
}

init();
