/* ===== 작가 예식 전 스케줄 확인 ===== */
const sb = window.supabase && window.OTB_CONFIG
  ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
  : null;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let staffId = params.get('s');
let bookingId = params.get('b');
const shortCode = params.get('k');
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 이 화면에는 신부 설문이 없다. 대표 요청 2026-08-24:
//   "월요일에 나가는 작가들 스케줄 체크에는 신부 설문들은 안보이게 해줘
//    설문은 예식 전날 최종 체크할때 설문 보내주는걸로"
//   "월요일에는 작가가 이번주 스케줄을 우리랑 확인하는 과정이야"
// 이 화면이 하는 일은 «이번 주 스케줄 확인» 하나다.
// 신부 설문은 예식 전날 대표가 「다가오는 예식」에서 survey-view 링크를 따로 보낸다.
// (작가 알림톡 S·T 가 아직 승인 전이라 손으로 보낸다. 승인되면 그 톡에 실린다)
// 주소에 b 가 있으면 한 건만, 없으면 그 주 전체를 보여주는 것은 그대로다.
const esc = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const show = (el) => ['errCard', 'loadCard', 'mainCard'].forEach((id) => ($(id).hidden = $(id) !== el));

// 전화번호는 눌러서 바로 걸리게 (대표 요청). 거는 번호에서는 하이픈을 빼고,
// 보이는 글자는 받은 그대로 둔다. 번호가 없으면 아무것도 안 붙인다.
const tel = (phone) => {
  if (!phone) return '';
  const dial = String(phone).replace(/[^0-9+]/g, '');
  if (!dial) return '';
  return ` <a class="ss-tel" href="tel:${esc(dial)}">${esc(phone)}</a>`;
};

const WD = ['일', '월', '화', '수', '목', '금', '토'];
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
/* 시각 — 오전/오후 h:mm (집 안에서 쓰는 모양) */
const hm = (d) => (d.getHours() < 12 ? '오전' : '오후') + ' '
  + (d.getHours() % 12 === 0 ? 12 : d.getHours() % 12) + ':' + dPad(d.getMinutes());
function fmt(d) {
  if (!d) return '-';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  return `${ymdDot(dt)}(${WD[dt.getDay()]})`;
}
// 촬영 현장에서 작가가 알아야 할 것만. 앨범·플러스 같은 판매 옵션은 현장 진행과 무관해 뺀다.
function opts(w) {
  const o = [];
  if (w.option_reception) o.push('연회장 인사촬영');
  if (w.option_pyebaek) o.push('폐백촬영');
  if (w.option_part2) o.push('2부 촬영');
  if (w.photographer === '2인 촬영') o.push('2인 촬영');
  // 대표가 「작가에게도 보이기」를 켠 직접 넣은 옵션(예: 얼리스타트). 서버가 이름만 걸러서 준다 (2026-11-22)
  (Array.isArray(w.custom_shoot) ? w.custom_shoot : []).forEach((n) => { if (n) o.push(String(n)); });
  return o;
}

/* 예식 시각 — 설문 보기·캘린더와 같은 「오후 1:30」. 「13:30」 모양이 아니면 받은 그대로 둔다 */
const kTime = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  if (!m) return String(t || '');
  const h = Number(m[1]);
  return (h < 12 ? '오전' : '오후') + ' ' + (h % 12 === 0 ? 12 : h % 12) + ':' + m[2];
};
/* 한 줄 — 왼쪽 이름, 오른쪽 값. 값이 길어 접혀도 이름 밑으로 안 들어간다 (디자인 3, 2026-12-28) */
const row = (label, html) => `<div class="ss-row"><b>${label}</b><span>${html}</span></div>`;

function pkgLabel(p) { return (String(p || '').replace(/\s*\(.*\)\s*/, '') || '베이직'); }

function card(w) {
  const c = w.chk || {};
  // 완료 판정은 서버(check_done)가 준다. 설문이 아직 안 들어온 예식은 넷째를 안 따진다
  const done = c.done != null ? !!c.done : !!(c.attend && c.arrival && c.options);
  const o = opts(w);
  const isSub = w.role === '서브';
  const product = isSub ? '서브촬영' : pkgLabel(w.package);
  return `
  <div class="ss-card${done ? ' done' : ''}" data-bid="${w.booking_id}">
    <div class="ss-head">
      <span class="ss-date">${esc(fmt(w.wedding_date))} ${esc(kTime(w.wedding_time))}</span>
      <span class="ss-role ${w.role === '서브' ? 'sub' : 'main'}">${esc(w.role)}작가</span>
      ${done ? '<span class="ss-doneflag">확인완료 ✓</span>' : ''}
    </div>
    <div class="ss-info">
      ${row('상품', esc(product))}
      ${row('예식장', esc(w.wedding_venue || '-'))}
      ${row('신랑', `${esc(w.groom_name || '-')}${tel(w.groom_phone)}`)}
      ${row('신부', `${esc(w.bride_name || '-')}${tel(w.bride_phone)}`)}
      ${o.length ? `<div class="ss-row"><b>옵션</b><div class="ss-opts">${o.map((x) => `<span class="ss-opt${x === '2인 촬영' ? ' two' : ''}">${esc(x)}</span>`).join('')}</div></div>` : ''}
      ${w.sub_name ? row('서브작가', `${esc(w.sub_name)}${tel(w.sub_phone)}`) : ''}
      ${w.rep_designation ? row('촬영', '대표지정') : ''}
    </div>
    <div class="ss-checks">
      <label class="ss-chk"><input type="checkbox" data-k="attend" ${c.attend ? 'checked' : ''} /> <span>참석 / 스케줄 확정 <em>*</em></span></label>
      <label class="ss-chk"><input type="checkbox" data-k="arrival" ${c.arrival ? 'checked' : ''} /> <span>도착 시간 숙지 (예식 1시간 30분 전) <em>*</em></span></label>
      <label class="ss-chk"><input type="checkbox" data-k="options" ${c.options ? 'checked' : ''} /> <span>촬영 옵션 확인 <em>*</em></span></label>
    </div>
    <div class="ss-foot">
      <span class="ss-status">${c.checked_at ? '최근 확인: ' + ymdDot(c.checked_at) + ' ' + hm(new Date(c.checked_at)) : ''}</span>
      <button class="ss-submit" type="button">${done ? '다시 확인' : '확인 완료'}</button>
    </div>
  </div>`;
}

async function init() {
  if (!sb) { show($('errCard')); return; }
  // 단축 코드면 먼저 풀어서 staffId/bookingId 채우기
  if (shortCode && !staffId) {
    const { data } = await sb.rpc('resolve_link', { p_code: shortCode });
    if (!data || !data.staff_id) { show($('errCard')); return; }
    staffId = data.staff_id;
    bookingId = data.booking_id;
  }
  if (!staffId || !uuidRe.test(staffId)) { show($('errCard')); return; }
  const single = bookingId && uuidRe.test(bookingId);
  const { data, error } = single
    ? await sb.rpc('staff_one', { p_booking_id: bookingId, p_staff_id: staffId })
    : await sb.rpc('staff_schedule', { p_staff_id: staffId });
  if (error || !data) { show($('errCard')); return; }
  // 어느 기간의 예식인지는 다음 줄에 따로 — 인사말 끝에 붙이면 폰에서 날짜 한가운데가 접힌다
  const range = (!single && data.week_from) ? `<span class="ss-range">${fmt(data.week_from)} ~ ${fmt(data.week_to)} 예식</span>` : '';
  $('greet').innerHTML = `<b>${esc(data.staff_name || '')}</b> 작가님, ${single ? '아래 예식을 확인해 주세요.' : '이번에 확인하실 예식입니다.' + range}`;
  const list = Array.isArray(data.schedule) ? data.schedule : [];
  $('emptyMsg').hidden = list.length > 0;
  $('schedule').innerHTML = list.map(card).join('');
  bind();
  show($('mainCard'));
}

function bind() {
  document.querySelectorAll('.ss-card').forEach((el) => {
    if (el.dataset.bound) return;      // '더 보기' 로 다시 부를 때 중복 등록 방지
    el.dataset.bound = '1';
    el.querySelector('.ss-submit').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const bid = el.dataset.bid;
      const get = (k) => el.querySelector(`input[data-k="${k}"]`).checked;
      // 신부 설문 확인은 여기 없다 — 예식 전날 설문 링크를 받고 그 화면에서 따로 누른다
      if (!(get('attend') && get('arrival') && get('options'))) {
        alert('3가지 항목을 모두 체크해야 확인이 완료됩니다.');
        return;
      }
      btn.disabled = true;
      const { error } = await sb.rpc('submit_assignment_check', {
        payload: { booking_id: bid, staff_id: staffId, attend: true, arrival: true, options: true },
      });
      btn.disabled = false;
      if (error) { alert('저장 실패: 잠시 후 다시 시도해 주세요.'); return; }
      const done = true;
      el.classList.toggle('done', done);
      el.querySelector('.ss-status').textContent = '방금 확인됨';
      btn.textContent = done ? '다시 확인' : '확인 완료';
      const hf = el.querySelector('.ss-head');
      let flag = hf.querySelector('.ss-doneflag');
      if (done && !flag) { hf.insertAdjacentHTML('beforeend', '<span class="ss-doneflag">확인완료 ✓</span>'); }
      else if (!done && flag) { flag.remove(); }
    });
  });
}

init();
