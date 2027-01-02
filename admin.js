/* ===== Supabase ===== */
const sb = window.supabase.createClient(
  window.OTB_CONFIG.SUPABASE_URL,
  window.OTB_CONFIG.SUPABASE_KEY
);

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
const won = (n) => (n == null ? '-' : Number(n).toLocaleString('ko-KR') + '만원');
// 전화번호에 하이픈 넣기. 모르는 모양은 손대지 않는다(국제번호·자릿수 안 맞는 것).
function fmtPhone(v) {
  const s = String(v == null ? '' : v);
  if (!s.trim()) return s;
  const d = s.replace(/[^0-9]/g, '');
  const cut = (a, b) => d.slice(0, a) + '-' + d.slice(a, a + b) + '-' + d.slice(a + b);
  if (/^01[016789][0-9]{7}$/.test(d)) return cut(3, 3);
  if (/^01[016789][0-9]{8}$/.test(d)) return cut(3, 4);
  if (/^02[0-9]{7}$/.test(d)) return cut(2, 3);
  if (/^02[0-9]{8}$/.test(d)) return cut(2, 4);
  if (/^0[3-6][0-9]{8}$/.test(d)) return cut(3, 3);
  if (/^0[3-6][0-9]{9}$/.test(d)) return cut(3, 4);
  if (/^1[0-9]{7}$/.test(d)) return d.slice(0, 4) + '-' + d.slice(4);
  return s;
}
// 칸을 벗어날 때 한 번 다듬는다 — 타이핑 중에 끼어들면 커서가 튄다
function hookPhone(root2) {
  (root2 || document).querySelectorAll('.js-phone').forEach((el) => {
    if (el.dataset.phoneHooked) return;
    el.dataset.phoneHooked = '1';
    el.addEventListener('blur', () => { el.value = fmtPhone(el.value); });
  });
}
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
const fmtDateShort = ymdDot;            // 옛 이름 — 부르던 자리가 남아 있다
/* 시각은 집 안에서 쓰는 모양 그대로 — 오전/오후 h:mm.
   ⚠ toLocaleTimeString 에 맡기면 돌리는 곳에 따라 «PM 9:28» 이 나온다 (시험을 돌리는 Node 가 그렇다) */
const hmDisp = (d) => (d.getHours() < 12 ? '오전' : '오후') + ' '
  + (d.getHours() % 12 === 0 ? 12 : d.getHours() % 12) + ':' + dPad(d.getMinutes());
const fmtDateTime = (s) => (s ? ymdDot(s) + ' ' + hmDisp(new Date(s)) : '-');

let allBookings = [];
let eventDiscounts = {}; // {booking_id: 승인된 할인 만원}
/* 배정을 작가가 확인했나 {booking_id: {main_sent,main_ok,main_at,sub_sent,sub_ok,sub_at}}
   (대표 2026-09-08 «앞으로 배정하는거 작가들이 확인 누르면 내가 알 수 있게해줘»)
   ⚠ **알림이 나간 것만** 들어 있다. 8/31 이전 배정분은 물어본 적이 없어 아예 없다 —
     없는 것을 「확인 안 함」으로 그리면 작가가 안 한 것처럼 보인다 */
let assignAck = {};
const evDc = (b) => Number(eventDiscounts[b.id]) || 0;
const effBalance = (b) => (b.total_price != null ? b.total_price - 10 - evDc(b) : null);
let filter = '전체';
let bkSearchTerm = '';
let bkMonth = null; // 예약 목록 월별 페이지 {y, m}
let surveyIds = new Set(); // 설문 제출된 예약 ID
let allUnconfirmed = []; // 작가 미확인 (admin_unconfirmed)
let penaltyData = { sum: {}, rows: [] };  // 작가 감점 (admin_penalties)
let alimtalkFails = []; // 알림톡 발송 실패 (admin_alimtalk_failures)
let reminders = []; // 관리자 할 일 리마인더 (admin_reminders_list)
/* 작가비를 아직 안 드린 것 (admin_pay_overdue)
   ⚠ 목록과 알림의 범위가 **다르다.** 일부러 그렇다.
     · 목록 : 예식이 지난 것 **전부**. 여기서 밀린 것을 다 처리하시게 한다.
     · 알림 : 2026-09-03 부터. 그 앞은 «안 드린 것»이 아니라 **우리가 안 적어둔 것**이라,
       알림까지 옆으로 열면 첫날부터 55건이 밀렸다고 울린다.
       헛경보를 한 번 내면 다음 경보를 안 믿게 된다 */
let payList = [];
// 작가 톡을 오늘/이번 주만 안 보내기로 했나 — { today, T, S } (admin_send_hold_state)
let sendHold = {};
let pricingList = []; // 상품·옵션 카탈로그 (admin_pricing_list)
let pricingMap = {}; // code → {name, price, active, ...}
let calMonth = null; // 캘린더 현재 월 {y, m}
let dayOvKey = null; // 캘린더 날짜 팝업 열린 날 {y, m, d}
let unpaidTab = 'deposit'; // 미입금 탭: deposit | balance
let allStaff = [];
let staffMap = {};
const ATK_TPLS = [['A', '계약안내'], ['B', '한달 전'], ['C', '잔금안내'], ['D', '최종안내'], ['E', '링크안내'], ['F', '입금확인'], ['G', '촬영설문']];
const notCancelled = (b) => b.status !== '취소';
/* 이름 옆 딱지 — 예약 목록 · 홈 카드 · 날짜 카드가 다 이것을 쓴다.
   「지정」 (대표 2026-10-06 «이거 지정인데 지정이면 카드에 표시를 해줘»):
   옛 「대표지정」(rep_designation)은 예약 폼에서 내렸고 이제 지정은 pick_pin 으로 온다.
   이 딱지가 옛것만 알아서 새 지정에는 아무 표시가 없었다.
   ⚠ 지정한 작가와 배정된 작가가 다르면 이름을 붙여 다른 색으로 — 돈을 받은 약속이라 어긋나면 보여야 한다 */
function phBadge(b) {
  return pickBadge(b) + twoBadge(b);
}
/* 위 딱지를 둘로 나눈 것 — 날짜 팝업은 「지정」을 이름 옆이 아니라 작가 이름 옆에 단다
   (대표 2026-12-20 «여기 지정은 강조를 좀 해주고 작가이름 옆에 딱지 붙여줘»). 지정은 작가에 대한 약속이라서다.
   다른 화면은 phBadge 그대로 — 내는 글이 예전과 한 글자도 안 다르다 */
function pickBadge(b) {
  return (b.rep_designation ? ' <span class="ph-badge rep">대표지정</span>' : '')
    + (b.pick_pin
      ? (b.assignee_id === b.pick_pin
        ? ' <span class="ph-badge rep">지정</span>'
        : ' <span class="ph-badge pinx">지정 ' + esc(pickName(b.pick_pin)) + '</span>')
      : '');
}
function twoBadge(b) {
  return b.photographer === '2인 촬영' ? ' <span class="ph-badge two">2인촬영</span>' : '';
}
// 색상환을 고르게 돌며 서로 멀리 떨어진 색들 — 앞쪽일수록 대비가 크다(작가 수가 적을 때 최대 구분).
// 작가 수가 이 색 개수를 넘으면 색이 한 바퀴 돌아 겹칠 수 있음 → 그때는 작가별 색 직접지정 권장.
const STAFF_COLORS = ['#2f6fae', '#cf4d4d', '#3f9d5a', '#8a52c0', '#d98a2b', '#2fa3a3', '#c04d95', '#7a6a55', '#a9a832', '#5b5bbf', '#1f7a6b', '#b5462f'];
const isHex = (c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
// 작가별 색: ① 담당자 관리에서 직접 지정한 색(staff.color)이 있으면 그걸 최우선.
// ② 없으면 자동 배정 — id 해시는 두 작가가 겹칠 수 있어서, 정렬한 '자리 순서'로 팔레트 배정.
function staffColor(id) {
  if (!id) return null;
  const s = allStaff.find((x) => x.id === id);
  if (s && isHex(s.color)) return s.color;
  const ids = allStaff.map((x) => x.id).sort();
  const idx = ids.indexOf(id);
  if (idx >= 0) return STAFF_COLORS[idx % STAFF_COLORS.length];
  let h = 0; // 목록에 없는 id(삭제된 작가 등)는 해시로 대체
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return STAFF_COLORS[h % STAFF_COLORS.length];
}
function tint(hex, a) { // 작가 색을 옅은 배경(rgba)으로
  if (!hex || hex[0] !== '#') return 'transparent';
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/* ===== Auth views ===== */
const SAVED_EMAIL_KEY = 'otb_admin_email';
const SAVED_PW_KEY = 'otb_admin_pw';   // 예전에 저장하던 자리 — 지우기만 한다
// 예전 버전이 비밀번호를 이 브라우저에 남겨뒀을 수 있다. 열자마자 지운다.
try { localStorage.removeItem(SAVED_PW_KEY); } catch (_) {}
const showLogin = () => {
  $('loginView').hidden = false;
  $('dashView').hidden = true;
  // 아이디만 자동 입력한다 (비밀번호는 저장하지 않는다)
  let savedEmail = '';
  try { savedEmail = localStorage.getItem(SAVED_EMAIL_KEY) || ''; } catch (_) {}
  if (savedEmail) $('email').value = savedEmail;
  if ($('saveCreds')) $('saveCreds').checked = !!savedEmail;
  const pw = $('password');
  if (savedEmail && pw) setTimeout(() => pw.focus(), 0);
};
// 이 브라우저는 대표 것이다 — 공개 사이트 통계에서 뺀다 (analytics.js 가 읽는다, 2026-08-28).
// 로그인할 때만이 아니라 관리자 화면이 뜰 때마다 남긴다. 이미 로그인돼 있던 기기도 잡아야 해서.
// 로그아웃해도 지우지 않는다 — 로그아웃한 채 홈을 확인하셔도 방문으로 세면 안 된다.
const ADMIN_DEVICE_KEY = 'otb_admin_device';
const showDash = (email) => {
  try { localStorage.setItem(ADMIN_DEVICE_KEY, '1'); } catch (_) {}
  $('loginView').hidden = true;
  $('dashView').hidden = false;
  $('dashUser').textContent = email || '';
  syncHeadHeight();  // 숨김 상태에선 높이가 0이라 표시 직후 다시 실측
  // 예약 데이터를 먼저 받은 뒤 탭을 복원한다. 먼저 복원하면 캘린더 같은 탭이
  // 빈 데이터로 그려진 채 남는다(loadBookings 는 캘린더를 다시 그리지 않음).
  loadBookings().then(applyHash);
  initPush();
};

// onAuthStateChange fires INITIAL_SESSION on load (handling the initial view)
// and SIGNED_IN / SIGNED_OUT thereafter — single source of truth, no race.
sb.auth.onAuthStateChange((_event, session) => {
  if (session) showDash(session.user.email);
  else showLogin();
});

/* ===== Login ===== */
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('loginBtn');
  const msg = $('loginMsg');
  msg.textContent = '';
  btn.disabled = true;
  btn.textContent = '로그인 중...';
  const email = $('email').value.trim();
  const { error } = await sb.auth.signInWithPassword({
    email,
    password: $('password').value,
  });
  btn.disabled = false;
  btn.textContent = '로그인';
  if (error) {
    msg.textContent = '로그인 실패: 이메일 또는 비밀번호를 확인해 주세요.';
  } else {
    // '저장' 체크 ON이면 아이디만 남긴다. 비밀번호는 어떤 경우에도 저장하지 않는다.
    try {
      if ($('saveCreds') && $('saveCreds').checked) localStorage.setItem(SAVED_EMAIL_KEY, email);
      else localStorage.removeItem(SAVED_EMAIL_KEY);
      localStorage.removeItem(SAVED_PW_KEY);
    } catch (_) {}
  }
});

$('logoutBtn').addEventListener('click', () => {
  try { localStorage.removeItem(SAVED_PW_KEY); } catch (_) {}
  sb.auth.signOut();
});
/* 「새로고침」 은 자료만 다시 받는다. 그래서 내가 새 판을 올려도 화면은 옛것 그대로였다 —
   대표가 고쳤다는 자리를 눌러보고 «똑같은데?» 하시게 된다 (2026-09-14).
   ⚠ 아이폰 홈 화면 앱은 화면을 통째로 다시 받는 길이 「당겨서 새로고침」 뿐이다.
     그걸 모르면 고친 것이 며칠씩 안 보인다.
   그래서 누를 때마다 서버의 admin 화면이 가리키는 도장을 견줘 본다.
   ⚠ 자료 받기를 막지 않는다 — 먼저 받고, 새 판이 있으면 그다음에 통째로 다시 연다.
   ⚠ 창이 열려 있으면 다시 열지 않는다. 쓰던 것이 날아간다 */
/* 지금 돌고 있는 판의 도장. 맨 아래에 적어두면 «옛 화면을 보고 계신지» 를 바로 여쭤볼 수 있다.
   ⚠ **글(js)과 모양(css)을 같이 본다.** 전에는 admin.js 만 봐서,
     모양만 고친 판을 「그대로네」 로 읽었다 (2026-09-14 c474984 가 그랬다).
     한 화면에 여러 벌이 실릴 수 있어 **맨 처음 것**으로 잡는다 */
const stampsOf = (html) => ['admin.js', 'admin.css']
  .map((f) => ((html.match(new RegExp(f.replace('.', '\\.') + '\\?v=([a-z0-9]+)')) || [])[1] || '').slice(0, 6))
  .join('·');
function myBuild() {
  const tags = [...document.querySelectorAll('[src*="admin.js?v="], [href*="admin.css?v="]')]
    .map((el) => el.getAttribute('src') || el.getAttribute('href') || '').join(' ');
  const v = stampsOf(tags);
  return v === '·' ? '' : v;
}
if ($('buildStamp')) $('buildStamp').textContent = myBuild();

async function newBuildWaiting() {
  try {
    const mine = myBuild();
    if (!mine) return false;
    const res = await fetch('/admin', { cache: 'no-store' });
    if (!res.ok) return false;
    const theirs = stampsOf(await res.text());
    return theirs !== '·' && theirs !== mine;
  } catch (_) { return false; }
}
$('refreshBtn').addEventListener('click', () => {
  loadBookings();
  newBuildWaiting().then((fresh) => {
    if (fresh && $('modal') && $('modal').hidden) { toast('새 판을 받아옵니다…'); location.reload(); }
  });
});

/* ===== Load + render ===== */
async function loadBookings() {
  // 모든 조회는 서로 독립적이라 한 번에 병렬로 — 순차 대기 제거(체감 속도 개선)
  const [res, sres, ures, dres, fres, rres, pres, hres, yres, ares] = await Promise.all([
    sb.rpc('admin_list_bookings'),    // 예약 목록
    sb.rpc('admin_survey_ids'),       // 설문 제출 여부
    sb.rpc('admin_unconfirmed'),      // 작가 미확인
    sb.rpc('admin_event_discounts'),  // 이벤트 할인
    sb.rpc('admin_alimtalk_log'),     // 알림톡 발송 실패 (성공은 안 온다)
    sb.rpc('admin_reminders_list'),   // 할 일 리마인더
    sb.rpc('admin_pricing_list'),     // 상품·옵션 카탈로그
    sb.rpc('admin_send_hold_state'),  // 작가 톡을 오늘 막아뒀나
    // 작가비를 아직 안 드린 것. p_days 0 = 예식 지난 것 전부, p_since = 옛것까지
    // (알림은 9/3 부터만 — 아래 loadPay 설명 참고)
    sb.rpc('admin_pay_overdue', { p_days: 0, p_since: '2000-01-01' }),
    sb.rpc('admin_assign_ack'),          // 배정을 작가가 확인했나
    loadStaff(),                      // 작가 목록
  ]);
  const { data, error } = res;
  if (error) {
    console.error(error);
    $('bkRows').innerHTML =
      '<tr><td colspan="6" style="padding:40px;text-align:center;color:#c0392b">목록을 불러오지 못했습니다. (' +
      esc(error.message) + ')</td></tr>';
    return;
  }
  allBookings = data || [];
  surveyIds = new Set(Array.isArray(sres.data) ? sres.data : []);
  allUnconfirmed = Array.isArray(ures.data) ? ures.data : [];
  eventDiscounts = (dres.data && typeof dres.data === 'object') ? dres.data : {};
  alimtalkFails = Array.isArray(fres.data) ? fres.data : [];
  reminders = Array.isArray(rres.data) ? rres.data : [];
  sendHold = (hres.data && typeof hres.data === 'object') ? hres.data : {};
  pricingList = Array.isArray(pres.data) ? pres.data : [];
  pricingMap = {}; pricingList.forEach((p) => { pricingMap[p.code] = p; });
  payList = Array.isArray(yres.data) ? yres.data : [];
  assignAck = (ares.data && typeof ares.data === 'object') ? ares.data : {};
  render();
  renderDashboard();
  renderPay();
  renderReminders();
  refreshEventBadge();
  loadHomeRt();   // 홈 「보정 작업」 (대표 4018)
}

// 시작할 때 이벤트를 받아둔다. 예전엔 배지 숫자만 챙기면 됐지만
// 이제 홈 카드라서 목록까지 그려야 한다 (2026-08-24)
async function refreshEventBadge() {
  await loadEvents();
}

// 작가 평가 점수를 받아둔다 — 배정 드롭다운에서 이름 옆에 보여준다 (대표 요청 2026-08-24).
// 전체 기간으로 본다. 배정할 때 궁금한 건 «이 사람이 어떤 작가인가» 라 기간을 좁힐 이유가 없다
async function loadStaffScores() {
  /* 설문 점수와 감점을 함께 받는다 (대표 요청 2026-08-28).
     ⚠ 배정 드롭다운과 통계가 **같은 값**을 봐야 한다 — 한쪽만 감점을 빼면 순서가 어긋난다.
     설문은 이름으로, 감점은 작가 번호로 온다. 여기서 한 번에 붙인다 */
  const [fr, pr] = await Promise.all([
    sb.rpc('admin_feedback', { p_days: 3650 }),
    sb.rpc('admin_penalties'),
  ]);
  if (fr.error || !fr.data) return;
  penaltyData = (pr && !pr.error && pr.data) ? pr.data : { sum: {}, rows: [] };
  const byName = {};
  (fr.data.staff || []).forEach((x) => { byName[x.staff_name] = x; });
  staffScore = {};
  allStaff.forEach((s) => {
    const v = byName[s.name];
    const pen = Number((penaltyData.sum || {})[s.id] && penaltyData.sum[s.id].total) || 0;
    // 추천 의향도 같이 담는다 — 지정 근거로 보는 값이다 (2026-08-25)
    if (v || pen) {
      const base = v ? Number(v.avg_score) : null;
      staffScore[s.id] = {
        score: base, n: v ? Number(v.n) || 0 : 0,
        rec: v ? v.avg_rec : null, recN: v ? Number(v.rec_n) || 0 : 0,
        pen,
        // 감점을 뺀 값. 설문이 아직 없으면 뺄 것도 없다
        final: base == null ? null : Math.round((base - pen) * 10) / 10,
      };
    }
  });
}

async function loadStaff() {
  const { data } = await sb.rpc('admin_staff_list');
  allStaff = data || [];
  staffMap = {};
  allStaff.forEach((s) => { staffMap[s.id] = s; });
  populateAssigneeSelects();
  loadStaffScores();          // 늦게 와도 된다 — 오면 다음에 그릴 때 붙는다
  loadStaffVisits();          // 캘린더를 언제 열었나 (대표 요청 2026-08-28)
}

/* 작가별 캘린더 접속 (대표 «접속 기록이 있음 좋을거 같은데»).
   ⚠ 불가일을 안 적었다고 「안 봤다」 고 할 수 없다 — 진짜로 다 가능했을 수도 있다.
      그래서 «열었는지» 를 따로 본다 */
let staffVisits = {};
async function loadStaffVisits() {
  const { data, error } = await sb.rpc('admin_staff_visits', { p_days: 30 });
  if (error || !data) return;
  staffVisits = data;
  renderStaff();              // 늦게 왔으면 그 자리에 채워 넣는다
}

/* 줄마다 글자를 붙이니 목록이 빽빽했다 (대표 «너무 많아서 복잡해», 2026-08-28).
   화면에는 **동그라미 하나만** 남기고, 자세한 것은 손가락을 올리면 나오게 한다.
     🟢 일주일 안 · 🟡 한 달 안 · ⚪ 한 달 넘음 · 🔴 연 적 없음 */
const SEEN_ICON = { ok: '🟢', mid: '🟡', old: '⚪', none: '🔴' };

function seenText(id) {
  const v = staffVisits[id];
  if (!v || !v.last) {
    return { txt: '접속 없음', cls: 'none', icon: SEEN_ICON.none, tip: '캘린더를 연 기록이 없습니다' };
  }
  const day = new Date(v.last);
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const gap = Math.floor((d0 - new Date(day.getFullYear(), day.getMonth(), day.getDate())) / 86400000);
  const txt = gap <= 0 ? '오늘' : gap === 1 ? '어제' : gap + '일 전';
  const cls = gap <= 7 ? 'ok' : gap <= 30 ? 'mid' : 'old';
  return {
    txt, cls, icon: SEEN_ICON[cls],
    tip: `캘린더 접속 ${txt} · 마지막 ${fmtDateTime(v.last)}`
      + ` · 최근 30일 ${v.days || 0}일 (${v.opens || 0}번 열어봄)`,
  };
}
const staffName = (id) => (id && staffMap[id] ? staffMap[id].name : '');

/* 배정 충돌 — 예약id별 { 작가id: {s:'off'|'tight'|'same', d:'사유', n:그날 건수, sd:'그날 뭐가 있나'} }
   off   = 작가가 그날을 촬영 불가로 찍음
   tight = 같은 날 다른 일정과 4시간 안에 붙음
   same  = 겹치진 않지만 그날 뭔가 있다 — 이때만 sd 가 온다 (시간·장소, 이른 것부터) */
let confMap = {};
/* 겹침표는 달 단위로 한 번 받아 들고 있다. 오래 들고 있으면 옛것이 된다 —
   그 사이 작가가 제 캘린더에서 「촬영 불가」를 찍었을 수 있다
   (대표 2026-09-10 «작가가 촬영 불가를 새로 찍는 것도 바로 반영되게 할까요?» → «되면 좋겠네»).
   그래서 받은 시각을 적어두고 2분이 지나면 다시 받는다.
   ⚠ 배정을 바꿨을 때는 invalidateConf() — 표까지 버린다 (확실히 틀린 것이라)
   ⚠ 폰을 다시 켰을 때는 expireConf() — 시각만 지운다. 표를 버리면 화면이 한 번 깜빡인다 */
const confAt = new Map();               // 달 → 언제 받았나
const CONF_FRESH = 2 * 60e3;            // 이만큼은 그대로 쓴다
const confWait = new Map();             // 달 → 받는 중에 또 부른 화면들 (오면 같이 채운다)
let allowConf = false;                  // '겹쳐도 배정' 스위치
const monthKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
async function ensureConf(y, m, onLoad) {
  const key = monthKey(y, m);
  const at = confAt.get(key);
  if (at && Date.now() - at < CONF_FRESH) {
    // 아직 오는 중이면 줄을 선다 — 안 그러면 그 사이 다시 그린 화면은 「불가·겹침」 이 안 채워진 채로 남는다 (2027-01-02)
    if (onLoad && confWait.has(key)) confWait.get(key).push(onLoad);
    return;
  }
  confAt.set(key, Date.now());          // 먼저 적어야 다시 그릴 때 또 부르지 않는다
  if (!confWait.has(key)) confWait.set(key, []);
  const last = new Date(y, m + 1, 0).getDate();
  const { data, error } = await sb.rpc('admin_assign_conflicts',
    { p_from: `${key}-01`, p_to: `${key}-${String(last).padStart(2, '0')}` });
  const wait = confWait.get(key) || [];
  confWait.delete(key);
  if (error) { confAt.delete(key); return; }
  Object.assign(confMap, data || {});
  if (onLoad) onLoad();
  wait.forEach((f) => f());
}
function invalidateConf() { confMap = {}; confAt.clear(); }
// 폰을 다시 켰을 때 — 표는 두고 「오래됐다」 로만 표시한다. 다음에 쓸 때 새로 받는다
function expireConf() { confAt.clear(); }
// 예약 하나에 대한 충돌표(없으면 아직 안 불러온 것)
function confOf(b) { return confMap[b && b.id] || null; }

/* 배정을 작가가 확인했나 (대표 2026-09-08
     «작가들 스케줄 줬는데 작가들이 확인을 햇는지 물어보기전에 알 수가 없네»
     «확인을 거기 넣지 말고 배정이력에 넣어»)

   처음엔 예약 상세의 작가 고르는 칸 옆과 날짜 카드에 붙였는데 대표가 바로 물리셨다.
   **배정 이력 한 곳**에만 둔다 — 설정 → 배정 이력.
   배정한 일과 그 확인은 같은 이야기라 한 줄에서 보는 게 맞다.

   세 가지다.
     · 알림이 가고 눌렀다     → 확인함 (언제 눌렀는지까지)
     · 알림이 갔는데 안 눌렀다 → 확인 전
     · 알림이 간 적이 없다     → **아무것도 안 적는다**
   ⚠ 마지막을 「확인 안 함」으로 적으면 안 된다. 작가가 안 한 게 아니라 물어본 적이 없는 것이다.
     8/31 이전 배정 92건이 여기 해당한다 (대표가 그건 그냥 두기로 하셨다) */
function ackOf(bookingId, field, staffName0) {
  const a = assignAck[bookingId];
  if (!a) return null;
  const main = field === 'assignee_id';
  const sent = main ? a.main_sent : a.sub_sent;
  if (!sent) return null;
  /* ⚠ 확인 여부는 **지금 배정된 사람**의 것이다. 그 뒤에 작가가 또 바뀌었다면
       옛 줄에 붙이면 안 된다 — 「전 작가가 확인했으니 됐다」 로 읽힌다.
       이력 줄에 적힌 이름과 지금 배정된 이름이 같을 때만 붙인다 */
  const b = allBookings.find((x) => x.id === bookingId);
  if (!b) return null;
  const nowName = staffName(main ? b.assignee_id : b.sub_assignee_id) || '';
  if (!nowName || nowName !== (staffName0 || '')) return null;
  return { ok: main ? a.main_ok : a.sub_ok, at: main ? a.main_at : a.sub_at };
}

// slot: 'main' | 'sub' — 그 자리를 맡을 수 있는 작가를 위로 올린다.
// 역할이 안 맞아도 잠그지는 않는다. 겹침과 달리 '못 하는 것'이 아니라 '보통 안 하는 것'이라서.
// 작가 평가 점수 — 배정할 때 같이 보이게 (대표 요청 2026-08-24).
// { 작가id: { score: 99.1, n: 2 } }. loadStaffScores() 가 채운다
let staffScore = {};
// 이름 뒤에 붙일 점수. 응답이 적으면 그렇다고 적는다 — 한 건짜리 100점을 곧이곧대로
// 보면 안 된다. 아직 평가가 없는 작가는 «-» 로 두고 만점으로 채우지 않는다
function scoreTag(id) {
  const v = staffScore[id];
  if (!v || v.score == null) {
    // 설문은 없는데 감점만 있는 경우도 알려준다
    return v && v.pen ? ` · 평가 - · 감점 -${v.pen}` : ' · 평가 -';
  }
  // 추천 의향이 쌓이면 같이 보여준다. 100점 점수는 다들 만점 언저리라 안 갈리는데
  // 이건 갈린다 — 지정할 때 실제로 볼 값이다 (2026-08-25).
  // 줄 세우는 기준은 아직 점수 그대로다. 추천이 충분히 쌓이면 그때 바꾼다
  const rec = v.rec == null ? '' : ' · 추천 ' + v.rec;
  // 감점이 있으면 «깎인 뒤 점수 + 왜» 를 함께 보여준다. 안 그러면 왜 낮은지 알 수 없다
  const pen = v.pen ? ` · 감점 -${v.pen}` : '';
  return ' · ' + (v.pen ? v.final : v.score) + '점' + pen + rec
    + (v.n < FB_THIN ? '(응답 ' + v.n + ')' : '');
}

/* 네 번째 칸 bk 는 「신부님이 누구를 고르셨나」를 보려고 받는다 (대표 2026-09-17
     «우선순위면 배정에 우선 순위 1,2, 3 보여주면 될거 같은데»)
   ⚠ 안 넘겨도 된다 — 없으면 예전 그대로 그린다 (한꺼번에 배정하는 칸은 예약이 없다) */
function assigneeOptions(selId, conf, slot, bk) {
  /* 사유·그날 일정은 길면 자른다. 한 줄에 이름·점수까지 같이 들어가야 한다
     ⚠ 이 함수 안에 둔다 — 밖에 두면 소스를 잘라와 돌리는 시험이 부를 때 터진다 */
  const cutWhy = (raw, max) => {
    const d = raw ? String(raw) : '';
    const n = max || 16;
    return d.length > n ? d.slice(0, n) + '…' : d;
  };
  /* 신부님이 고르신 것을 이름 바로 뒤에 적는다 — 고르개를 여는 자리가 곧 정하는 자리다.
     ⚠ 지정과 우선순위는 함께 올 수 없다 (DB 가 막는다: bookings_pick_one_way).
     ⚠ 겹침·불가 무리에도 적는다 — 지정받은 분이 그날 안 되는 것이야말로 먼저 보여야 한다 */
  const pin0 = bk && bk.pick_pin ? bk.pick_pin : null;
  const wish0 = bk && Array.isArray(bk.pick_wish) ? bk.pick_wish : [];
  const pickTag = (id) => {
    if (pin0) return id === pin0 ? ' · 📌 지정' : '';
    const i = wish0.indexOf(id);
    return i >= 0 ? ` · 📋 ${i + 1}순위` : '';
  };
  const one = (s, extra, dis) =>
    `<option value="${s.id}"${s.id === selId ? ' selected' : ''}${dis ? ' disabled' : ''}>${esc(s.name)}${pickTag(s.id)}${extra}</option>`;
  if (!conf && !slot) {
    return '<option value="">미배정</option>' +
      allStaff.map((s) => one(s, s.active ? '' : ' (비활성)', false)).join('');
  }
  const fits = (s) => !slot || (slot === 'sub' ? s.can_sub !== false : s.can_main !== false);
  const ok = [], bad = [], other = [], off = [];
  // 배정 가능한 사람은 점수 높은 순으로. 평가가 없는 사람은 뒤로 —
  // 만점으로 쳐서 위로 올리면 거짓말이 된다
  // ⚠ 줄 세우는 값도 «감점을 뺀 뒤» 여야 한다. 딱지만 고치면 보이는 점수와 순서가 어긋난다
  const byScore = allStaff.slice().sort((a, b) => {
    const x = staffScore[a.id], y = staffScore[b.id];
    const xs = x && x.score != null ? Number(x.final != null ? x.final : x.score) : -1;
    const ys = y && y.score != null ? Number(y.final != null ? y.final : y.score) : -1;
    return ys - xs;
  });
  byScore.forEach((s) => {
    if (!s.active) { off.push(one(s, ' (비활성)', false)); return; }
    const v = conf ? conf[s.id] : null;
    /* ⚠ 그날 안 되는 사람은 **자리가 맞든 안 맞든** 여기서 먼저 걸린다 (대표 2026-09-10
         «이거 ○○○ 작가 불가로 했는데 왜 저기에 뜨지?»).
       전에는 자리부터 봤다. 그래서 「메인 전용」 으로 빠진 사람은 그날 불가·겹침이어도
       아무 표시 없이, 잠기지도 않은 채 그냥 고를 수 있었다 —
       실제로 ○○○ 작가가 촬영 불가로 찍어둔 날(26.10.31 ○○○)에 서브로 들어가 있었다 */
    if (v && (v.s === 'off' || v.s === 'tight')) {
      const why = v.s === 'off' ? '불가' : '겹침';
      const shortD = cutWhy(v.d);
      // 자리까지 안 맞으면 그것도 함께 적는다 (왜 여기 있는지 알아야 한다)
      const only = fits(s) ? '' : (slot === 'sub' ? ' · 메인 전용' : ' · 서브 전용');
      // 지금 배정된 작가는 잠그지 않는다 — 잠그면 되돌릴 수가 없다
      bad.push(one(s, ` · ${why}${shortD ? ' ' + esc(shortD) : ''}${only}`, s.id !== selId && !allowConf));
      return;
    }
    /* 겹치진 않지만 그날 다른 일정이 있다 (대표 «그날 1건 있음 살짝 넣어줘», 2026-08-28).
       ⚠ 막지 않는다 — 시간이 넉넉하면 진짜로 배정할 수 있는 자리다.
          「배정 가능」 에 그대로 두고 글자만 붙인다
       그리고 시간·장소까지 적는다 (대표 2026-09-17 «장소랑 시간은 알 수 있음 하는데
       그래야 배정을 할수 있을지 없을지 알거 같아») — 「그날 1건」 넉 자로는 정할 수가 없다 */
    /* 겹침 사유보다 조금 길게 자른다 — 작가가 적어둔 것은
       「오후 12:30 타사 스튜디오 다른 촬영 (작가 등록)」 처럼 길다 */
    const sameD = v && v.s === 'same' ? cutWhy(v.sd, 22) : '';
    const sameTag = v && v.s === 'same'
      ? ` · 그날 ${v.n || 1}건${sameD ? ' ' + esc(sameD) : ''}` : '';
    // 이 자리를 안 하는 사람 (서브 칸의 메인 전용 · 그 반대). 막지는 않는다 — 대표가 정할 일이다
    if (!fits(s)) { other.push(one(s, scoreTag(s.id) + sameTag, false)); return; }
    ok.push(one(s, scoreTag(s.id) + sameTag, false));
  });
  const grp = (label, arr) => (arr.length ? `<optgroup label="${label}">${arr.join('')}</optgroup>` : '');
  return '<option value="">미배정</option>'
    + grp(`배정 가능 ${ok.length}명 (점수 높은 순)`, ok)
    + grp(`겹침·불가 ${bad.length}명`, bad)
    + grp(`${slot === 'sub' ? '메인 전용' : '서브 전용'} ${other.length}명`, other)
    + grp('비활성', off);
}
function populateAssigneeSelects() {
  const sa = $('schedAssignee');
  if (sa) sa.innerHTML = '<option value="">담당자 선택…</option>' +
    allStaff.filter((s) => s.active).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
}

/* ===== 예약 목록 필터 · 월 이동 헬퍼 ===== */
// 계약금 입금확인 후 이 시간(72h) 동안은 '신규' 목록에 계속 보여줌 — 입금 즉시 사라져 놓치는 것 방지
const NEW_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
// 입금확인 시각: deposit_paid_at(정식) → 없으면 입금확인 알림톡(F) 발송시각으로 대체
function depositPaidAt(b) {
  const t = b.deposit_paid_at || (b.alimtalk_sent && b.alimtalk_sent.F);
  const ms = t ? Date.parse(t) : NaN;
  return Number.isNaN(ms) ? null : ms;
}
// '신규' 필터 대상: 신규 + 최근 3일 내 입금확인된 확정 건
function isNewish(b) {
  if (b.status === '신규') return true;
  if (b.status !== '확정' || !b.deposit_paid) return false;
  const ms = depositPaidAt(b);
  return ms != null && Date.now() - ms < NEW_GRACE_MS;
}
// 현재 필터·검색어에 해당하는 예약 (월 제한 없음)
function bkFiltered() {
  const term = bkSearchTerm.toLowerCase();
  return allBookings.filter((b) => {
    if (filter === '신규') { if (!isNewish(b)) return false; }
    else if (filter !== '전체' && b.status !== filter) return false;
    if (!term) return true;
    return [b.contractor_name, b.wedding_venue, b.contractor_phone, b.groom_name, b.bride_name]
      .some((v) => (v || '').toLowerCase().includes(term));
  });
}
const mKey = (y, m) => y * 12 + m;
const fromKey = (k) => ({ y: Math.floor(k / 12), m: k % 12 });
// 해당 필터의 예약이 실제로 있는 월 목록(오름차순) — 빈 달은 건너뛰기 위함
function bkMonthKeys() {
  const set = new Set();
  bkFiltered().forEach((b) => { const d = wDate(b); if (d) set.add(mKey(d.getFullYear(), d.getMonth())); });
  return [...set].sort((a, b) => a - b);
}
// 오늘 기준 가장 가까운 월(이번 달 이후 우선, 없으면 가장 최근 과거 달)
function bkNearestMonth() {
  const keys = bkMonthKeys();
  if (!keys.length) return null;
  const t = new Date();
  const now = mKey(t.getFullYear(), t.getMonth());
  const next = keys.find((k) => k >= now);
  return fromKey(next != null ? next : keys[keys.length - 1]);
}
// 예약이 있는 이전/다음 달로만 이동
function bkStepMonth(dir) {
  if (!bkMonth) return;
  const keys = bkMonthKeys();
  const cur = mKey(bkMonth.y, bkMonth.m);
  const target = dir < 0 ? keys.filter((k) => k < cur).pop() : keys.find((k) => k > cur);
  if (target == null) return;
  bkMonth = fromKey(target);
  render();
}

function render() {
  const counts = { 전체: allBookings.length, 신규: 0, 확정: 0, 미입금: 0, 취소: 0 };
  allBookings.forEach((b) => {
    if (counts[b.status] != null) counts[b.status]++;
    if (b.status !== '신규' && isNewish(b)) counts['신규']++;  // 입금확인 3일 유예분
  });
  $('c_all').textContent = counts['전체'];
  $('c_new').textContent = counts['신규'];
  if ($('c_confirm')) $('c_confirm').textContent = counts['확정'];
  if ($('c_unpaid')) $('c_unpaid').textContent = counts['미입금'];
  if ($('c_cancel')) $('c_cancel').textContent = counts['취소'];

  if (!bkMonth) {
    const t = new Date();
    bkMonth = { y: t.getFullYear(), m: t.getMonth() };
    const near = bkNearestMonth(); // 이번 달에 예약이 없으면 가장 가까운 달로
    if (near && !bkFiltered().some((b) => { const d = wDate(b); return d && d.getFullYear() === bkMonth.y && d.getMonth() === bkMonth.m; })) bkMonth = near;
  }
  const searching = !!bkSearchTerm;

  let rows = bkFiltered();

  if (searching) {
    if ($('bkMonthNav')) $('bkMonthNav').hidden = true;
    rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  } else {
    if ($('bkMonthNav')) $('bkMonthNav').hidden = false;
    const totalAll = rows.filter((b) => wDate(b)).length;
    rows = rows.filter((b) => { const d = wDate(b); return d && d.getFullYear() === bkMonth.y && d.getMonth() === bkMonth.m; });
    rows.sort((a, b) => (wDate(a) - wDate(b)) || (a.wedding_time || '').localeCompare(b.wedding_time || ''));
    const other = totalAll - rows.length;
    if ($('bkMonthLabel')) $('bkMonthLabel').textContent =
      `${bkMonth.y}년 ${bkMonth.m + 1}월 · ${rows.length}건` + (other > 0 ? ` (다른 달 ${other}건)` : '');
    const keys = bkMonthKeys();
    const cur = mKey(bkMonth.y, bkMonth.m);
    if ($('bkPrev')) $('bkPrev').disabled = !keys.some((k) => k < cur);
    if ($('bkNext')) $('bkNext').disabled = !keys.some((k) => k > cur);
  }
  $('emptyMsg').hidden = rows.length > 0;

  $('bkRows').innerHTML = rows
    .map((b) => {
      const opts = bookingOpts(b);
      return `<tr data-id="${b.id}">
        <td data-label="예식일">${esc(fmtDateShort(b.wedding_date))}</td>
        <td data-label="계약자">${esc(b.contractor_name || '-')}${phBadge(b)}${surveyIds.has(b.id) ? ' <span class="survey-badge" title="설문 제출됨">📝</span>' : ''}</td>
        <td data-label="예식장">${esc(b.wedding_venue || '-')}</td>
        <td data-label="작가">${esc(staffName(b.assignee_id) || '-')}</td>
        <td data-label="옵션">${opts.length ? opts.map((o) => `<span class="bk-opt">${esc(o)}</span>`).join('') : '<span class="muted">-</span>'}</td>
        <td data-label="상태"><span class="badge ${esc(b.status)}">${esc(b.status)}</span>${b.status !== '신규' && isNewish(b) ? ' <span class="bk-fresh">입금확인</span>' : ''}</td>
      </tr>`;
    })
    .join('');

  document.querySelectorAll('#bkRows tr').forEach((tr) =>
    tr.addEventListener('click', () => openDetail(tr.dataset.id))
  );
}

$('filters').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter');
  if (!btn) return;
  filter = btn.dataset.f;
  document.querySelectorAll('.filter').forEach((f) => f.classList.toggle('active', f === btn));
  const near = bkNearestMonth(); // 오늘 기준 가장 가까운 해당 예약이 있는 달로 이동
  if (near) bkMonth = near;
  render();
});

if ($('bkSearch')) {
  $('bkSearch').addEventListener('input', (e) => { bkSearchTerm = e.target.value.trim(); render(); });
}
if ($('bkPrev')) {
  $('bkPrev').addEventListener('click', () => bkStepMonth(-1));
  $('bkNext').addEventListener('click', () => bkStepMonth(1));
}

/* ===== Detail modal ===== */
// 베이직(데이터형) 기본가: 상시 55만원. 단, 2026-06-24~07-05 인하기간 접수분만 49만원 유지.
// 각 예약은 접수일(created_at) 기준 단가 유지(저장된 총액·내역 보존).
const PRICE49_FROM = Date.parse('2026-06-24T01:00:00Z');
const PRICE55_AGAIN_FROM = Date.parse('2026-07-05T10:50:00Z'); // 다시 55만원으로 환원한 시점
// 49만원 인하 스킴(2026-06-24~) 접수 여부 — 촬영본 사용동의 -1만원 폐지 등 스킴 판정용
const isNewPricing = (b) => !!(b && b.created_at && Date.parse(b.created_at) >= PRICE49_FROM);
// 베이직 49만원 적용 대상: 인하기간(2026-06-24 ~ 2026-07-05) 접수분만
const isBasic49 = (b) => { const t = (b && b.created_at) ? Date.parse(b.created_at) : 0; return t >= PRICE49_FROM && t < PRICE55_AGAIN_FROM; };
// 촬영본 사용동의 -1만원 할인.
// 접수일(created_at)로 판정하면 안 된다 — 지금 데이터의 접수일은 '시스템에 옮겨 적은 날'이라
// 실제 계약 시점이 아니다. 같은 6월 9일 접수 안에도 할인 받은 건과 아닌 건이 섞여 있다.
// 그래서 그 예약의 스냅샷(line_items)에 적힌 대로만 따른다. 스냅샷이 아직 없는 예약만 규칙으로.
const USAGE_DC = '촬영본 사용동의';
function usageDcPrice(b) {
  const li = Array.isArray(b && b.line_items) ? b.line_items : null;
  if (li && li.length) { const it = li.find((x) => x && x.name === USAGE_DC); return it ? (Number(it.price) || 0) : 0; }
  return isNewPricing(b) ? 0 : -1;
}

// 앨범 1권 추가 옵션: 5만원. (2026-06-25~07-04 잠시 10만원 적용했으나 해당 기간 앨범 예약 0건 → 5만원 환원)
const albumPrice = (b) => 5;
function basicBasePrice(b) {
  if (b.package === '베이직(구)') return 50;
  if (b.package === '스페셜') return 55; // 구상품
  return isBasic49(b) ? 49 : 55; // 베이직(데이터형): 인하기간만 49, 그 외 55
}

// 상품 + 옵션을 한 카테고리로 (가격 분리표시)
// 예약 시점 스냅샷(line_items)이 있으면 그대로 사용 → 가격 변경돼도 기존 예약 보존
function productOptions(b) {
  if (Array.isArray(b.line_items) && b.line_items.length) {
    return b.line_items.map((it) => ({ name: it.name, price: Number(it.price) || 0 }));
  }
  const rows = [];
  const base = basicBasePrice(b);
  if (b.package) rows.push({ name: String(b.package).replace('(데이터형)', ''), price: base });
  if (b.travel_fee) rows.push({ name: '출장비', price: b.photographer === '2인 촬영' ? 10 : 5 });
  if (b.option_album) rows.push({ name: '앨범 1권 추가', price: albumPrice(b) });
  if (b.option_reception) rows.push({ name: '연회장 인사촬영', price: 5 });
  if (b.option_pyebaek) rows.push({ name: '폐백촬영', price: 10 });
  if (b.option_part2) rows.push({ name: '2부 촬영', price: 10 });
  (Array.isArray(b.custom_options) ? b.custom_options : []).forEach((o) => { if (o && o.name) rows.push({ name: o.name, price: Number(o.price) || 0 }); });
  if (b.photographer === '2인 촬영') rows.push({ name: '2인 촬영', price: 25 });
  if (b.rep_designation) rows.push({ name: '대표지정', price: 35 });
  if (b.photo_usage_agree && usageDcPrice(b)) rows.push({ name: USAGE_DC, price: usageDcPrice(b) });
  return rows;
}
function productOptionsHtml(b) {
  const rows = productOptions(b);
  if (!rows.length) return '<span class="dv">없음</span>';
  return '<div class="po-list">' + rows.map((r) =>
    `<div class="po-row"><span class="po-nm">${esc(r.name)}</span><span class="po-pr">${won(r.price)}</span></div>`).join('') + '</div>';
}

/* ===== 상품·가격 관리 (카탈로그) ===== */
// 카탈로그 현재 단가
const catPrice = (code, dflt) => { const c = pricingMap[code]; return c && c.price != null ? c.price : dflt; };
// 수정폼 단가: 이 예약 스냅샷에 있으면 그 값(기존 예약 보존), 없으면 현재 카탈로그가
function editPrice(b, name, code) {
  const snap = Array.isArray(b.line_items) ? b.line_items.find((it) => it.name === name) : null;
  if (snap && snap.price != null) return Number(snap.price) || 0;
  return catPrice(code, 0);
}
// 앨범 추가 수량·단가: line_items 스냅샷 우선(신규 예약), 없으면 boolean(과거=1권)
function albumSnap(b) {
  const li = Array.isArray(b.line_items) ? b.line_items : [];
  const it = li.find((x) => x && /앨범/.test(x.name || ''));
  if (it) {
    const cat = catPrice('album', 5) || 5;
    const qty = (it.qty != null) ? Math.max(0, parseInt(it.qty, 10) || 0)
                                 : Math.max(1, Math.round((Number(it.price) || 0) / cat));
    const unit = qty > 0 ? Math.round((Number(it.price) || 0) / qty) : cat;
    return { qty, unit: unit || cat };
  }
  return { qty: b.option_album ? 1 : 0, unit: catPrice('album', 5) || 5 };
}
function renderPricing() {
  const wrap = $('pricingList');
  if (!wrap) return;
  if (!pricingList.length) { wrap.innerHTML = '<p class="empty">불러오는 중…</p>'; return; }
  const kindLabel = { product: '상품', option: '옵션', photographer: '작가' };
  wrap.innerHTML = pricingList.map((p) => `
    <div class="pr-row${p.editable ? '' : ' locked'}" data-code="${p.code}">
      <input class="pr-name" value="${esc(p.name)}" ${p.editable ? '' : 'disabled'} />
      <span class="pr-kind">${kindLabel[p.kind] || esc(p.kind)}${p.is_core ? '' : ' · 추가'}</span>
      <div class="pr-price"><input class="pr-price-in" type="number" min="0" value="${p.price}" ${p.editable ? '' : 'disabled'} /><span>만원</span></div>
      <label class="pr-active"><input type="checkbox" class="pr-active-in" ${p.active ? 'checked' : ''} ${p.editable ? '' : 'disabled'} /> 폼 노출</label>
      ${p.editable ? '<button class="btn-sm pr-save">저장</button>' : '<span class="pr-locktag">구상품</span>'}
      ${p.is_core ? '' : '<button class="btn-sm pr-del">삭제</button>'}
      <span class="pr-msg"></span>
    </div>`).join('') + `
    <div class="pr-add">
      <input class="pr-add-name" placeholder="새 옵션 이름 (예: 드론 촬영)" />
      <div class="pr-price"><input class="pr-add-price" type="number" min="0" placeholder="가격" /><span>만원</span></div>
      <button class="btn-primary pr-add-btn">+ 옵션 추가</button>
      <span class="pr-add-msg"></span>
    </div>`;
  wrap.querySelectorAll('.pr-save').forEach((btn) => btn.addEventListener('click', () => savePricing(btn.closest('.pr-row'))));
  wrap.querySelectorAll('.pr-del').forEach((btn) => btn.addEventListener('click', () => deletePricing(btn.closest('.pr-row'))));
  const addBtn = wrap.querySelector('.pr-add-btn');
  if (addBtn) addBtn.addEventListener('click', () => addPricing(wrap));
}
async function addPricing(wrap) {
  const name = wrap.querySelector('.pr-add-name').value.trim();
  const price = Number(wrap.querySelector('.pr-add-price').value);
  const msg = wrap.querySelector('.pr-add-msg');
  if (!name) { msg.textContent = '이름을 입력하세요'; msg.style.color = '#c0392b'; return; }
  if (!(price >= 0)) { msg.textContent = '가격 확인'; msg.style.color = '#c0392b'; return; }
  msg.textContent = '추가 중…'; msg.style.color = 'var(--ink-soft)';
  const { data, error } = await sb.rpc('admin_pricing_add', { p_name: name, p_price: price });
  if (error) { msg.textContent = '실패: ' + error.message; msg.style.color = '#c0392b'; return; }
  if (data) { pricingList.push(data); pricingMap[data.code] = data; }
  renderPricing();
  toast('옵션을 추가했어요. 예약 폼에 바로 노출됩니다.');
}
async function deletePricing(row) {
  const code = row.dataset.code;
  const name = row.querySelector('.pr-name').value;
  if (!confirm(`"${name}" 옵션을 삭제할까요?\n예약 폼에서 사라집니다. 이미 이 옵션으로 접수된 예약은 그대로 유지돼요.`)) return;
  const { error } = await sb.rpc('admin_pricing_delete', { p_code: code });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  pricingList = pricingList.filter((p) => p.code !== code); delete pricingMap[code];
  renderPricing();
}
async function savePricing(row) {
  const code = row.dataset.code;
  const name = row.querySelector('.pr-name').value.trim();
  const price = Number(row.querySelector('.pr-price-in').value);
  const active = row.querySelector('.pr-active-in').checked;
  const msg = row.querySelector('.pr-msg');
  if (!name) { msg.textContent = '이름을 입력하세요'; msg.style.color = '#c0392b'; return; }
  if (!(price >= 0)) { msg.textContent = '가격 확인'; msg.style.color = '#c0392b'; return; }
  msg.textContent = '저장 중…'; msg.style.color = 'var(--ink-soft)';
  const { data, error } = await sb.rpc('admin_pricing_update', { p_code: code, p_name: name, p_price: price, p_active: active });
  if (error) { msg.textContent = '실패: ' + error.message; msg.style.color = '#c0392b'; return; }
  const p = pricingMap[code]; if (p && data) { p.name = data.name; p.price = data.price; p.active = data.active; }
  msg.textContent = '저장됨 ✓'; msg.style.color = '#2f7d4f';
  setTimeout(() => { msg.textContent = ''; }, 2000);
}
// 수정폼 → line_items 스냅샷 (총액은 recalcEdit 사용, 항목은 이 배열)
/* 수정 폼의 작가 지정 줄 (2026-12-09).
   전에는 수정 폼이 「작가 지정 · 이름」 줄을 몰랐다 — 지정 예약을 수정해서 저장하면 그 줄이 빠지고
   총액이 지정비만큼 줄었다 (pick_pin·pick_fee_won 은 남아 돈만 어긋난다).
   ⚠ 여기서는 못 끄게 잠근다. 지정을 없애는 것은 상세 화면의 「지정 취소」 다 — 그래야 pick_pin 도 같이 빠진다.
   ⚠ 잠긴 체크도 :checked 라 합계(recalcEdit)에 들어간다.
   줄이 없던 옛 예약이면 pick_fee_won 으로 줄을 만든다 — 수정 폼은 줄을 통째로 새로 쓰기 때문이다 */
function editPickRow(b) {
  if (!b || !b.pick_pin) return '';
  const line = (Array.isArray(b.line_items) ? b.line_items : [])
    .find((x) => x && String(x.name || '').startsWith('작가 지정'));
  const price = line ? (Number(line.price) || 0) : Math.round((Number(b.pick_fee_won) || 0) / 10000);
  const name = line ? String(line.name) : '작가 지정 · ' + pickName(b.pick_pin);
  return `<label class="eopt eopt-pick" style="margin-top:8px"><input type="checkbox" id="e_pick" data-price="${price}" data-name="${esc(name)}" checked disabled />`
    + `<span>${esc(name)} <small>· 빼려면 상세의 「지정 취소」</small></span><b>+${price}만원</b></label>`;
}

function buildEditLineItems() {
  const items = [];
  const two = $('e_photographer') && $('e_photographer').value === '2인 촬영';
  const pkSel = $('e_package') && $('e_package').selectedOptions[0];
  const pkPriceEl = $('e_package_price');
  const pkPrice = pkPriceEl ? (Number(pkPriceEl.value) || 0) : (pkSel ? (Number(pkSel.dataset.price) || 0) : 0);
  if (pkSel && $('e_package').value) items.push({ group: '상품', name: $('e_package').value.replace('(데이터형)', ''), price: pkPrice });
  if ($('e_travel') && $('e_travel').checked) items.push({ group: '상품', name: '출장비', price: (Number($('e_travel').dataset.price) || 0) + (two ? 5 : 0) });
  const _aqi = $('e_album_qty');
  const _aq = _aqi ? (parseInt(_aqi.value, 10) || 0) : 0;
  if (_aq > 0) items.push({ group: '옵션', name: `앨범 추가 ${_aq}권`, price: (Number(_aqi.dataset.unit) || 0) * _aq, qty: _aq });
  [['e_option_reception', '연회장 인사촬영'], ['e_option_pyebaek', '폐백촬영'], ['e_option_part2', '2부 촬영']].forEach(([id, nm]) => {
    if ($(id) && $(id).checked) items.push({ group: '옵션', name: nm, price: Number($(id).dataset.price) || 0 });
  });
  if (two) items.push({ group: '옵션', name: '2인 촬영', price: Number($('e_photographer').selectedOptions[0].dataset.price) || 0 });
  if ($('e_rep') && $('e_rep').checked) items.push({ group: '옵션', name: '대표지정', price: Number($('e_rep').dataset.price) || 0 });
  // 작가 지정 줄 — 수정 폼에서는 못 끄고 그대로 싣는다 (editPickRow 참고)
  const _pk = $('e_pick');
  if (_pk && _pk.checked) items.push({ group: '옵션', name: _pk.dataset.name, price: Number(_pk.dataset.price) || 0 });
  document.querySelectorAll('#customOpts .co-row').forEach((r) => {
    const nm = r.querySelector('.co-name').value.trim();
    if (nm) items.push({ group: '옵션', name: nm, price: Number(r.querySelector('.co-price').value) || 0 });
  });
  const dcEl = $('e_usage');
  if (dcEl && dcEl.checked && Number(dcEl.dataset.price)) {
    items.push({ group: '할인', name: USAGE_DC, price: Number(dcEl.dataset.price) });
  }
  return items;
}

const kTimeDisp = (t) => {
  if (!t) return '-';
  const [hh, mm] = t.split(':').map(Number);
  return (hh < 12 ? '오전' : '오후') + ' ' + (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0');
};

async function openDetail(id) {
  const b = allBookings.find((x) => x.id === id);
  if (!b) return;
  $('modal').hidden = false;
  renderView(b);
  // 설문: 작성됐으면 내용, 아니면 고객 설문 링크 복사 바
  let surveyData = null;
  if (surveyIds.has(id)) {
    const { data } = await sb.rpc('admin_survey_get', { p_booking_id: id });
    surveyData = data;
  }
  const slot = $('surveySlot');
  if (slot && slot.dataset.bid === id) { slot.innerHTML = renderSurvey(surveyData, id); bindSurveyControls(); }
  // 작가 예식 전 확인 상태
  if (b.assignee_id) {
    const cr = await sb.rpc('admin_booking_checks', { p_booking_id: id });
    const cslot = $('checkSlot');
    if (cslot && cslot.dataset.bid === id) {
      cslot.innerHTML = renderChecks(b, Array.isArray(cr.data) ? cr.data : []);
      cslot.querySelectorAll('.chk-link').forEach((btn) => btn.addEventListener('click', () => copyCheckLink(btn.dataset.bid, btn.dataset.staff, btn.dataset.role, btn.dataset.role)));
    }
  }
}

function copyCheckLink(bid, sid, roleLabel, role) {
  if (!sid) { toast('먼저 작가를 배정하세요.'); return; }
  const buildUrl = async () => {
    const lr = await sb.rpc('admin_make_check_link', { p_booking_id: bid, p_staff_id: sid });
    return lr.data ? location.origin + '/c?k=' + lr.data : location.origin + '/staff-schedule?s=' + sid + '&b=' + bid;
  };
  const finish = async (url) => {
    const { data } = await sb.rpc('admin_mark_check_sent', { p_id: bid, p_on: true, p_role: String(role || '').includes('서브') ? '서브' : '메인' });
    const i = allBookings.findIndex((x) => x.id === bid);
    if (i >= 0 && data) allBookings[i] = data;
    const ures = await sb.rpc('admin_unconfirmed');
    allUnconfirmed = Array.isArray(ures.data) ? ures.data : [];
    toast(`${roleLabel} 체크 링크 복사됨 · 보냄 표시`);
    renderDashboard();
  };
  // iOS 포함: 사용자 제스처 안에서 비동기 URL을 클립보드에 (ClipboardItem + Promise). 실패 시 writeText 폴백.
  if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
    let u;
    navigator.clipboard.write([
      new ClipboardItem({ 'text/plain': buildUrl().then((url) => { u = url; return new Blob([url], { type: 'text/plain' }); }) }),
    ]).then(() => finish(u)).catch(async () => {
      const url = u || await buildUrl();
      try { await navigator.clipboard.writeText(url); } catch (_) {}
      finish(url);
    });
  } else {
    buildUrl().then(async (url) => { try { await navigator.clipboard.writeText(url); } catch (_) {} finish(url); });
  }
}

// 작가 체크 링크를 카톡 등으로 공유 (모바일 공유 시트) — 공유 후 '보냄' 표시
async function shareCheckLink(bid, sid, roleLabel, role) {
  if (!sid) { toast('먼저 작가를 배정하세요.'); return; }
  const b = allBookings.find((x) => x.id === bid);
  const lr = await sb.rpc('admin_make_check_link', { p_booking_id: bid, p_staff_id: sid });
  const url = lr.data ? location.origin + '/c?k=' + lr.data : location.origin + '/staff-schedule?s=' + sid + '&b=' + bid;
  const head = b ? [fmtDate(b.wedding_date), kTimeShort(b.wedding_time), b.contractor_name, b.wedding_venue].filter(Boolean).join(' · ') : '';
  // 메시지(설명)가 먼저, 링크가 그 다음에 오도록 한 덩어리로 합쳐서 공유 — url 필드를 따로 넘기면 카톡이 링크 카드를 위에 띄움
  const text = ((head ? head + '\n' : '') + '예식 전 확인 부탁드려요\n' + url).trim();
  const markSent = async () => {
    const { data } = await sb.rpc('admin_mark_check_sent', { p_id: bid, p_on: true, p_role: String(role || '').includes('서브') ? '서브' : '메인' });
    const i = allBookings.findIndex((x) => x.id === bid);
    if (i >= 0 && data) allBookings[i] = data;
    const ures = await sb.rpc('admin_unconfirmed');
    allUnconfirmed = Array.isArray(ures.data) ? ures.data : [];
    renderDashboard();
  };
  if (navigator.share) {
    try {
      await navigator.share({ text });
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 사용자가 공유 취소 — 보냄 표시 안 함
      try { await navigator.clipboard.writeText(text); } catch (_) {}
      await markSent();
      toast(`${roleLabel} 링크 복사됨 · 보냄 표시`);
      return;
    }
    await markSent();
    toast(`${roleLabel} 공유 완료 · 보냄 표시`);
  } else {
    try { await navigator.clipboard.writeText(text); } catch (_) {}
    await markSent();
    toast(`${roleLabel} 링크 복사됨 (공유 미지원) · 보냄 표시`);
  }
}

function renderChecks(b, checks) {
  const byName = {};
  checks.forEach((c) => { byName[c.staff] = c; });
  const line = (sid, role) => {
    if (!sid) return '';
    const name = staffName(sid);
    const c = byName[name];
    // 완료 판정은 서버(check_done)가 준다 — 배정 체크 셋만 본다
    const ok = c && (c.done != null ? c.done : (c.attend && c.arrival && c.options));
    const items = c ? `참석 ${c.attend ? '✓' : '✕'} · 도착 ${c.arrival ? '✓' : '✕'} · 옵션 ${c.options ? '✓' : '✕'}` : '';
    // 설문 확인은 따로 — 예식 하루 전 설문 링크를 받고 그 화면에서 누른다
    const sv = c && c.survey_ack_at
      ? `<div class="chk-sv ok">설문 확인 <small>${esc(fmtDateTime(c.survey_ack_at))}</small></div>`
      : (c ? '<div class="chk-sv">설문 미확인</div>' : '');
    const st = c ? (ok ? '확인완료' : '일부확인') : '미확인';
    return `<div class="chk-line ${ok ? 'ok' : c ? 'partial' : 'none'}">
      <div class="chk-head">
        <span class="chk-role">${esc(role)} · ${esc(name)}</span>
        <span class="chk-st">${st}${c && c.checked_at ? ' <small>' + esc(fmtDateTime(c.checked_at)) + '</small>' : ''}</span>
        <button class="btn-sm chk-link" data-bid="${esc(b.id)}" data-staff="${esc(sid)}" data-role="${esc(role)}">${ok ? '재전송' : '체크 링크'}</button>
      </div>
      ${items ? `<div class="chk-items">${esc(items)}</div>` : ''}
      ${sv}
      ${c && c.survey_memo ? `<div class="chk-memo"><b>신부님께 남긴 말</b>${esc(c.survey_memo)}</div>` : ''}
      ${c && c.note ? `<div class="chk-note">${esc(c.note)}</div>` : ''}
    </div>`;
  };
  return `<div class="chk-box"><p class="chk-title">작가 예식 전 확인</p>${line(b.assignee_id, '메인작가')}${(b.photographer === '2인 촬영' && b.sub_assignee_id) ? line(b.sub_assignee_id, '서브작가') : ''}</div>`;
}

function renderSurvey(s, bid) {
  const customerUrl = location.origin + '/survey?b=' + bid;
  if (!s) return ''; // 설문 미작성 박스는 표시 안 함 (설문은 고객 포털에 통합됨)
  const row = (label, value) =>
    value ? `<div class="sv-row"><span class="sv-l">${esc(label)}</span><span class="sv-v">${esc(value)}</span></div>` : '';
  const yn = (v) => (v ? '예' : '');
  const prog = Array.isArray(s.prog_items) ? s.prog_items.join(', ') : '';
  const refs = Array.isArray(s.refs) ? s.refs : [];
  const refHtml = refs.length
    ? `<div class="sv-row col"><span class="sv-l">레퍼런스 (${refs.length})</span>
        <div class="sv-refs">${refs.map((u, i) => `<img src="${esc(u)}" data-i="${i}" alt="레퍼런스" />`).join('')}</div></div>`
    : '';
  // 배정된 작가를 실어 보내야 그 작가가 [확인했습니다] 를 누를 수 있다
  const sb0 = allBookings.find((x) => x.id === bid);
  const shareUrl = location.origin + '/survey-view?b=' + bid
    + (sb0 && sb0.assignee_id ? '&s=' + sb0.assignee_id : '');
  return `
    <div class="survey-box">
      <div class="survey-bar">
        <button type="button" class="survey-toggle" id="svToggle" aria-expanded="false">
          예식 전 설문 <small>${esc(fmtDateTime(s.updated_at))} 작성</small> <span class="sv-caret">▾</span>
        </button>
        <button type="button" class="survey-share" data-url="${esc(customerUrl)}">고객 링크</button>
        <button type="button" class="survey-share" data-url="${esc(shareUrl)}">작가 공유</button>
      </div>
      <div class="survey-detail" id="svDetail" hidden>
        ${row('안내사항 확인', yn(s.agree_check))}
        ${row('촬영 우선순위', s.priority)}
        ${row('반지·청첩장 소품', yn(s.prop_ring))}
        ${row('신부대기실 요청', s.bride_room_req)}
        ${row('본식 진행항목', prog)}
        ${row('본식 중점', s.bridal_focus)}
        ${row('원판 선진행', yn(s.wonpan_first))}
        ${row('원판 조명', s.wonpan_light)}
        ${row('추가 요청', s.extra_req)}
        ${row('기타 요청', s.etc_req)}
        ${row('설문 이메일', s.email)}
        ${refHtml}
      </div>
    </div>`;
}

function bindSurveyControls() {
  const toggle = $('svToggle');
  const detail = $('svDetail');
  if (toggle && detail) {
    toggle.addEventListener('click', () => {
      const open = detail.hidden;
      detail.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      const caret = toggle.querySelector('.sv-caret');
      if (caret) caret.textContent = open ? '▴' : '▾';
    });
  }
  document.querySelectorAll('#surveySlot .survey-share').forEach((share) => {
    share.addEventListener('click', async () => {
      const url = share.dataset.url;
      try {
        await navigator.clipboard.writeText(url);
        const t = share.textContent;
        share.textContent = '복사됨! ✓';
        share.classList.add('copied');
        setTimeout(() => { share.textContent = t; share.classList.remove('copied'); }, 1600);
      } catch (_) {
        prompt('아래 링크를 복사하세요:', url);
      }
    });
  });
}

// 읽기 전용 보기 (한눈에) — "수정" 누르면 편집 모드로
function renderView(b, flash) {
  const field = (label, value) =>
    `<div><p class="dl">${label}</p><p class="dv">${esc(value || '-')}</p></div>`;
  $('modalCard').innerHTML = `
    <button class="modal-close" id="modalClose">&times;</button>
    <!-- 수정·취소·삭제를 **맨 위 오른쪽**에 붙인다 (대표 요청 2026-08-27
         «길면 스크롤이 너무 기네 폰에서도 그렇고 / 버튼은 좀 작아도 돼»).
         아래에 두면 예약이 길 때 한참 내려가야 눌린다 -->
    <div class="md-head">
      <div class="md-head-t">
        <p class="modal-title">${esc(b.contractor_name || '예약')} 님 <span class="badge ${esc(b.status)}">${esc(b.status)}</span></p>
        <p class="modal-sub">접수 ${esc(fmtDateTime(b.created_at))}</p>
      </div>
      <div class="md-acts">
        <button class="btn-sm btn-primary-sm" id="mEdit">수정</button>
        <button class="btn-sm" id="mCancelBk">${b.status === '취소' ? '취소 해제' : '예약 취소'}</button>
        <button class="btn-sm od-cancel" id="mDelete">삭제</button>
      </div>
    </div>
    ${flash ? `<p class="save-msg ok" style="text-align:left;margin:0 0 12px">${esc(flash)}</p>` : ''}

    ${pickLine(b)}

    <!-- ⚠ 고르는 즉시 저장하지 않는다 (대표 2026-09-17
         «내가 메인작가 를 선택하고 확인 눌러야 저장되게 해줘»).
         고르는 순간 저장되면 손이 스쳐도 배정이 바뀌고 **작가 폰까지 울린다.**
         고른 뒤 「확인」을 눌러야 저장되고, 그때 작가 캘린더에도 알림이 남는다.
         ⚠ 안 바뀌었으면 단추를 잠가 둔다 — 누를 것이 없는데 눌리면 헷갈린다. -->
    <div class="md-assignee">
      <span class="md-asg-label">메인작가</span>
      <select id="mAssignee" class="md-sel">${assigneeOptions(b.assignee_id, confOf(b), 'main', b)}</select>
      ${b.photographer === '2인 촬영' ? `<span class="md-asg-label">서브작가</span><select id="mSubAssignee" class="md-sel">${assigneeOptions(b.sub_assignee_id, confOf(b), 'sub', b)}</select>` : ''}
      <button type="button" class="btn-sm md-asg-ok" id="mAsgOk" disabled>확인</button>
    </div>

    <!-- 세 덩이로 묶는다 (대표 2026-08-30 «다 늘어져잇으니까 눈에 잘 안들어오네»).
         ① 예식 — 날짜·시간·장소·신랑·신부   ② 무엇을 찍나 — 상품·옵션·사용동의
         ③ 돈 — 합계·계약금·잔금
         연락처·이메일은 맨 위 이름 아래에 그대로 둔다 (계약자에 딸린 것이라) -->
    <div class="detail-grid">
      ${field('연락처', b.contractor_phone)}
      ${field('이메일', b.contractor_email)}
    </div>

    <div class="md-box">
      <div class="detail-grid">
        ${field('예식일', fmtDate(b.wedding_date))}
        ${field('예식시간', kTimeDisp(b.wedding_time))}
        <div class="full2">${field('예식장소', b.wedding_venue)}</div>
        ${field('신랑님', (b.groom_name || '') + ' / ' + (b.groom_phone || ''))}
        ${field('신부님', (b.bride_name || '') + ' / ' + (b.bride_phone || ''))}
      </div>
    </div>

    <div class="md-box">
      <div class="detail-grid">
        <div class="full2"><p class="dl">상품 · 옵션</p>${productOptionsHtml(b)}</div>
        <div class="full2"><p class="dl">촬영본 사용동의</p><p class="dv"><span class="usage-${b.photo_usage_agree ? 'yes' : 'no'}">${b.photo_usage_agree ? 'YES' : 'NO'}</span></p></div>
      </div>
    </div>

    <div class="md-box">
      <div class="detail-grid">
        ${field('합계', won(b.total_price))}
        <div><p class="dl">계약금</p><p class="dv">${won(10)} · <span class="pay-st ${b.deposit_paid ? 'paid' : ''}">${b.deposit_paid ? '입금완료 ✓' : '미입금'}</span> <button class="pay-toggle" data-pay="deposit">${b.deposit_paid ? '해제' : '입금확인'}</button></p></div>
        ${evDc(b) > 0 ? `<div><p class="dl">이벤트 할인</p><p class="dv" style="color:#2f7d4f;font-weight:600">−${evDc(b)}만원</p></div>` : ''}
        <div><p class="dl">잔금${evDc(b) > 0 ? ' <small style="color:#2f7d4f">(할인적용)</small>' : ''}</p><p class="dv">${effBalance(b) != null ? won(effBalance(b)) : '-'} · <span class="pay-st ${b.balance_paid ? 'paid' : ''}">${b.balance_paid ? '입금완료 ✓' : '미입금'}</span> <button class="pay-toggle" data-pay="balance">${b.balance_paid ? '해제' : '입금확인'}</button></p></div>
      </div>
    </div>

    ${b.admin_note ? `<div class="detail-grid"><div class="full2">${field('관리자 메모', b.admin_note)}</div></div>` : ''}

    ${b.assignee_id ? `<div id="checkSlot" data-bid="${esc(b.id)}">${renderChecks(b, [])}</div>` : ''}
    <div id="eventSlot" data-bid="${esc(b.id)}">${eventSlotHtml(null)}</div>
    <div id="surveySlot" data-bid="${esc(b.id)}">${surveyIds.has(b.id) ? '<p class="survey-loading">설문 불러오는 중…</p>' : ''}</div>

    <div class="portal-link">
      <p class="dl">고객 예약확인 페이지</p>
      <div class="portal-link-actions">
        <a class="btn-sm" href="portal?b=${esc(b.id)}" target="_blank" rel="noopener">열기</a>
        <button class="btn-sm" id="copyPortal" data-bid="${esc(b.id)}">링크 복사</button>
      </div>
    </div>

    <div class="dl-detail-box">
      <p class="dl">촬영본 원본 링크 ${(b.alimtalk_sent && b.alimtalk_sent.E) ? '<span class="dl-esent">· E 발송됨 ✓</span>' : ''}</p>
      ${b.balance_paid
        ? `<div class="dl-dlrow">
             <input type="text" class="dl-link dl-link-d" placeholder="다운로드 링크 붙여넣기" value="${esc(b.download_link || '')}" />
             <button class="btn-sm dl-save-btn" id="dlSaveD" data-id="${esc(b.id)}">저장</button>
           </div>
           ${b.download_link ? `<a class="dl-open-d" href="${esc(b.download_link)}" target="_blank" rel="noopener">현재 링크 열기 ↗</a>` : '<span class="dl-empty-hint">아직 등록된 링크가 없어요</span>'}
           <button class="btn-sm dbx-btn" id="dbxBtn">드롭박스에서 공유</button>
           <button class="btn-sm dbx-btn" id="selBtn">RAW 찾기</button>
           <div id="dbxBox"></div>
           <div id="selBox"></div>`
        : `<span class="dl-blocked-msg">잔금 입금 확인 후 입력 가능</span>`}
    </div>

    <div class="atk-prog">
      <p class="dl">알림톡 발송 <small>([발송]=실제 전송 · 배지=보냄 수동표시 · [복사]=문구 복사해 카톡 수동발송)</small></p>
      <div class="atk-rows">
        ${ATK_TPLS.map(([k, label]) => {
          const on = b.alimtalk_sent && b.alimtalk_sent[k];
          return `<div class="atk-row">
            <button class="atk-send" data-send-atk="${k}">발송</button>
            <button class="atk-badge${on ? ' on' : ''}" data-atk="${k}">${esc(k)}. ${esc(label)}${on ? ' ✓' : ''}</button>
            <button class="atk-copy" data-copy-atk="${k}" title="이 안내 문구를 복사 — 카톡에 붙여넣어 수동 발송(외국 고객 등 알림톡 불가 시)">복사</button>
          </div>`;
        }).join('')}
      </div>
    </div>

    `;

  if ($('dbxBtn')) $('dbxBtn').addEventListener('click', () =>
    dbxShare(b, $('dbxBtn'), $('dbxBox'), document.querySelector('.dl-link-d')));
  if ($('selBtn')) $('selBtn').addEventListener('click', () => dbxSelect(b));
  $('modalClose').addEventListener('click', closeModal);
  $('mEdit').addEventListener('click', () => renderEdit(b));
  $('mDelete').addEventListener('click', () => deleteBooking(b.id));
  $('mCancelBk').addEventListener('click', () => cancelBooking(b.id));
  const saveAssignees = async () => {
    const main = $('mAssignee').value || null;
    // 서브 선택칸이 없으면(=2인 촬영 아님) 서브는 비움
    const sub = $('mSubAssignee') ? ($('mSubAssignee').value || null) : null;
    /* ⚠ 신부님이 고르신 것과 어긋나면 **한 번 물어본다** (대표 2026-09-17).
       지정은 돈을 받은 것이라 특히 그렇다. 막지는 않는다 — 대표가 정하실 일이다 */
    if (main && !pickOk(b, main)
      && !confirm(b.pick_pin
        ? `신부님이 ${pickName(b.pick_pin)} 작가님을 지정하셨습니다 (${b.pick_fee_won ? won(b.pick_fee_won / 10000) : '지정비'} 받음).\n다른 작가님으로 배정할까요?`
        : `신부님이 고르신 우선순위에 없는 작가님입니다.\n(${(b.pick_wish || []).map(pickName).join(' · ')})\n그래도 배정할까요?`)) {
      /* 안 하기로 하셨으면 고르개를 **저장된 값으로 되돌린다** (고른 채로 두면 저장된 줄 아신다)
         ⚠⚠ 여기서 mAssignee 를 **if 로 감싸 쓰지 말 것.** confrefresh.test.mjs 가 그 글자꼴을
           아래 손잡이 거는 자리까지 **잘라오는 끝 표지**로 쓴다. 앞에 하나 더 생기면
           잘라올 데가 짧아져 시험이 조용히 터진다. 그래서 back() 으로 돌려 쓴다
           (이 주석에도 그 글자꼴을 적지 않는다 — 주석이라도 indexOf 는 걸린다) */
      const back = (id, v) => { const el = $(id); if (el) el.value = v || ''; };
      back('mAssignee', b.assignee_id);
      back('mSubAssignee', b.sub_assignee_id);
      syncAsgOk();
      return;
    }
    const { error } = await sb.rpc('admin_set_assignees', { p_id: b.id, p_main: main, p_sub: sub });
    if (error) { alert('배정 실패: ' + error.message); return; }
    b.assignee_id = main; b.sub_assignee_id = sub;
    const i = allBookings.findIndex((x) => x.id === b.id);
    if (i >= 0) { allBookings[i].assignee_id = main; allBookings[i].sub_assignee_id = sub; }
    /* ⚠ 겹침표는 서버에서 달 단위로 받아 들고 있다. 배정을 바꾸면 그 표가 옛것이 된다
       (대표 2026-09-10 «○○○ 작가 했다가 바꾸고 여기 넣으려니까 바로 반영이 안되네?» —
        비워준 작가가 다른 예식에서 계속 「겹침」 으로 잠겨 있었다).
       지우고 이 선택칸부터 새 표로 다시 채운다 */
    invalidateConf();
    refillAsg(b, { mAssignee: ['assignee_id', 'main'], mSubAssignee: ['sub_assignee_id', 'sub'] });
    syncAsgOk();
    renderDashboard();
    toast('작가 배정을 저장했어요. 작가 캘린더에도 알림이 갑니다.');
  };

  /* ⚠ 고른 것과 저장된 것이 다를 때만 「확인」이 살아난다 (대표 2026-09-17).
     고르는 순간 저장되면 손이 스쳐도 배정이 바뀌고 작가 폰까지 울린다.
     ⚠ refillAsg 는 <option> 만 갈아끼운다 — <select> 는 그대로라 손잡이가 안 떨어진다 */
  const asgVal = (id) => ($(id) ? ($(id).value || null) : null);
  const asgDirty = () => asgVal('mAssignee') !== (b.assignee_id || null)
    || ($('mSubAssignee') ? asgVal('mSubAssignee') !== (b.sub_assignee_id || null) : false);
  function syncAsgOk() {
    const btn = $('mAsgOk');
    if (!btn) return;
    const d = asgDirty();
    btn.disabled = !d;
    btn.classList.toggle('on', d);
    btn.textContent = d ? '확인 — 저장하기' : '확인';
  }
  if ($('mAssignee')) $('mAssignee').addEventListener('change', syncAsgOk);
  if ($('mSubAssignee')) $('mSubAssignee').addEventListener('change', syncAsgOk);
  if ($('mAsgOk')) $('mAsgOk').addEventListener('click', saveAssignees);
  syncAsgOk();
  refillAsg(b, { mAssignee: ['assignee_id', 'main'], mSubAssignee: ['sub_assignee_id', 'sub'] });

  /* 지정 취소 — 그 작가님이 못 하게 되었을 때 (대표 2026-09-17
       «그 작가가 개인적인 일로 캘린더에 표시를 안해서 안된다고하면 그 옵션을 취소도 할 수 있게 해줘»)
     ⚠ 돈이 빠지는 일이라 한 번 물어본다.
     ⚠ **배정은 건드리지 않는다.** 작가를 바꾸는 것은 바로 아래 고르개에서 대표가 하실 일이고,
       그래야 배정 이력에 «대표가 바꿨다» 로 남는다. 그래서 말로 짚어 드린다 */
  if ($('mPickCancel')) $('mPickCancel').addEventListener('click', async () => {
    const nm = pickName(b.pick_pin);
    const fee = b.pick_fee_won ? won(b.pick_fee_won / 10000) : '지정비';
    if (!confirm(`${nm} 작가님 지정을 취소합니다.\n${fee}이 총액에서 빠집니다.\n\n`
      + '배정은 그대로 둡니다 — 작가를 바꾸시려면 아래에서 고르고 확인을 눌러 주세요.')) return;
    const { data, error } = await sb.rpc('admin_cancel_pick', { p_id: b.id });
    if (error) { alert('지정 취소 실패: ' + error.message); return; }
    if (!data || !data.ok) { alert('지정을 취소하지 못했습니다. (' + ((data && data.reason) || '?') + ')'); return; }
    const nb = data.b || b;
    const i = allBookings.findIndex((x) => x.id === b.id);
    if (i >= 0) allBookings[i] = nb;
    render();
    renderDashboard();
    renderCalendar();
    renderView(nb);
    toast(data.still_assigned
      ? `지정을 취소했어요 (${won(data.fee / 10000)} 뺌). 배정은 그대로 두었으니 필요하면 작가를 바꿔 주세요.`
      : `지정을 취소했어요 (${won(data.fee / 10000)} 뺌).`);
  });

  /* 우선순위 바꾸기 (대표 2026-12-30) — 우선순위만 바뀐다. 배정·금액·작가 알림은 그대로 */
  if ($('mWishSet')) $('mWishSet').addEventListener('click', async () => {
    const box = $('mWishBox');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return; }      // 다시 누르면 닫힌다
    if ($('mPickBox')) $('mPickBox').hidden = true;        // 상자는 하나만 연다
    box.hidden = false;
    box.innerHTML = '<p class="mpb-note">작가 목록 불러오는 중…</p>';
    const { data, error } = await sb.rpc('admin_wish_choices', { p_id: b.id });
    if (error || !data || !data.ok) {
      box.innerHTML = '<p class="mpb-note">목록을 못 불러왔어요. ' + esc((error && error.message) || (data && WISH_WHY[data.reason]) || '') + '</p>';
      return;
    }
    const was = data.wish || [];
    let cur = was.slice();
    box.innerHTML = wishBox(b, data.list || [], cur);
    const paint = () => {
      box.querySelectorAll('.mpb-opt').forEach((el) => {
        const no = cur.indexOf(el.dataset.id) + 1;
        el.dataset.no = no || '';
        el.setAttribute('aria-pressed', String(no > 0));
      });
      $('mWishGo').disabled = cur.join() === was.join();
      $('mWishGo').textContent = !cur.length && was.length ? '우선순위 비우기' : '저장';
    };
    box.querySelectorAll('.mpb-opt').forEach((el) => el.addEventListener('click', () => {
      const i = cur.indexOf(el.dataset.id);
      if (i >= 0) cur.splice(i, 1);
      else if (cur.length < WISH_MAX) cur.push(el.dataset.id);
      else { toast('세 분까지예요. 먼저 한 분을 눌러 빼 주세요.'); return; }
      paint();
    }));
    $('mWishNo').addEventListener('click', () => { box.hidden = true; });
    $('mWishGo').addEventListener('click', async () => {
      if (!cur.length && !confirm('작가 우선순위를 비웁니다.\n배정은 그대로 둡니다.')) return;
      $('mWishGo').disabled = true;
      const r = await sb.rpc('admin_set_wish', { p_id: b.id, p_wish: cur });
      const d = r.data || {};
      if (r.error || !d.ok) {
        $('mWishGo').disabled = false;
        alert(r.error ? '우선순위를 바꾸지 못했어요: ' + r.error.message
          : (WISH_WHY[d.reason] || '우선순위를 바꾸지 못했어요.') + (d.name ? `\n(${d.name} 작가님)` : ''));
        return;
      }
      const nb = d.b || b;
      const i = allBookings.findIndex((x) => x.id === b.id);
      if (i >= 0) allBookings[i] = nb;
      render();
      renderDashboard();
      renderView(nb);
      toast(cur.length ? '작가 우선순위를 바꿨어요.' : '작가 우선순위를 비웠어요.');
    });
  });

  /* 지정으로 바꾸기 (대표 2026-12-09) — 지정·지정비·메인 배정·작가 알림을 한 번에.
     ⚠ 배정이 바뀌는 자리다. 대표가 고르고 누르고 한 번 더 확인하셔야 바뀐다. 서버 UPDATE 라 배정 이력에 남는다 */
  if ($('mPickSet')) $('mPickSet').addEventListener('click', async () => {
    const box = $('mPickBox');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return; }      // 다시 누르면 닫힌다
    if ($('mWishBox')) $('mWishBox').hidden = true;        // 상자는 하나만 연다
    box.hidden = false;
    box.innerHTML = '<p class="mpb-note">작가 목록 불러오는 중…</p>';
    const { data, error } = await sb.rpc('admin_pick_choices', { p_id: b.id });
    if (error || !data || !data.ok) {
      box.innerHTML = '<p class="mpb-note">목록을 못 불러왔어요. ' + esc((error && error.message) || (data && data.reason) || '') + '</p>';
      return;
    }
    const list = data.list || [];
    box.innerHTML = pickSetBox(b, list);
    let cur = null;                                         // 지금 누른 작가 — 카드는 하나만 눌린다
    const pick = () => cur;
    box.querySelectorAll('.mpb-opt').forEach((el) => el.addEventListener('click', () => {
      cur = list.find((s) => s.id === el.dataset.id) || null;
      box.querySelectorAll('.mpb-opt').forEach((x) => x.setAttribute('aria-pressed', String(x === el)));
      $('mPickGo').disabled = !cur;
      $('mPickNote').classList.toggle('on', !!cur);
      $('mPickNote').innerHTML = cur ? pickSetLines(b, cur).map((l) => '<span>· ' + esc(l) + '</span>').join('') : MPICK_HINT;
    }));
    if ($('mPickMore')) $('mPickMore').addEventListener('click', () => {
      const off = $('mPickOff');
      off.hidden = !off.hidden;
      $('mPickMore').setAttribute('aria-expanded', String(!off.hidden));
      $('mPickMore').querySelector('span').textContent = off.hidden ? '∨' : '∧';   // 누르면 벌어질 일
    });
    $('mPickNo').addEventListener('click', () => { box.hidden = true; });
    $('mPickGo').addEventListener('click', async () => {
      const s = pick();
      if (!s) return;
      if (!confirm(`${s.name} 작가님 지정으로 바꿉니다.\n\n` + pickSetLines(b, s).map((l) => '· ' + l).join('\n'))) return;
      $('mPickGo').disabled = true;
      const r = await sb.rpc('admin_set_pick', { p_id: b.id, p_staff: s.id });
      if (r.error) { $('mPickGo').disabled = false; alert('지정으로 바꾸지 못했어요: ' + r.error.message); return; }
      const d = r.data || {};
      if (!d.ok) {
        $('mPickGo').disabled = false;
        alert((PICK_SET_WHY[d.reason] || '지정으로 바꾸지 못했어요.')
          + (d.why ? `\n(${d.name || ''} 작가님 — ${d.why})` : '') + (d.reason ? `\n[${d.reason}]` : ''));
        return;
      }
      const nb = d.b || b;
      const i = allBookings.findIndex((x) => x.id === b.id);
      if (i >= 0) allBookings[i] = nb;
      invalidateConf();                                    // 메인이 바뀌었을 수 있다 — 겹침표가 옛것이 된다
      render();
      renderDashboard();
      renderCalendar();
      renderView(nb);
      toast(d.held
        ? `${d.name} 작가님 지정으로 바꿨어요 (${won(d.fee / 10000)} 더함). 계약금 확인 때 작가님께 알림이 가요.`
        : `${d.name} 작가님 지정으로 바꿨어요 (${won(d.fee / 10000)} 더함). 작가님께 지정 촬영 알림이 가요.`);
    });
  });

  // 계약금/잔금 입금 토글 (잘못 누르면 다시 눌러 해제)
  $('modalCard').querySelectorAll('.pay-toggle').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.pay;
      const fn = kind === 'balance' ? 'admin_set_balance' : 'admin_set_deposit';
      const cur = kind === 'balance' ? b.balance_paid : b.deposit_paid;
      btn.disabled = true;
      const { data, error } = await sb.rpc(fn, { p_id: b.id, p_paid: !cur });
      if (error) { btn.disabled = false; alert('처리 실패: ' + error.message); return; }
      const i = allBookings.findIndex((x) => x.id === b.id);
      if (i >= 0 && data) allBookings[i] = data;
      // '미입금'으로 분류했던 건이 실제로 계약금을 내면 확정으로 되돌림
      // (admin_set_deposit 은 신규→확정만 자동전환하므로 여기서 보완)
      if (kind === 'deposit' && !cur && data && data.status === '미입금') {
        const { data: cd } = await sb.rpc('admin_update_booking', { p_id: b.id, p_status: '확정' });
        if (i >= 0 && cd) allBookings[i] = cd;
      }
      render();
      renderDashboard();
      renderView(allBookings[i] || data || b);
      // 계약금을 '입금완료'로 켤 때 입금확인 알림톡(F) 발송 — 이미 보냈으면 생략
      const nb = allBookings[i] || data || b;
      if (kind === 'deposit' && !cur && !(nb && nb.alimtalk_sent && nb.alimtalk_sent.F)) sendAlimtalk(b.id, 'F');
    })
  );
  $('modalCard').querySelectorAll('.atk-badge').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const k = btn.dataset.atk;
      const on = !(b.alimtalk_sent && b.alimtalk_sent[k]);
      btn.disabled = true;
      const { data, error } = await sb.rpc('admin_set_alimtalk', { p_id: b.id, p_template: k, p_on: on });
      if (error) { btn.disabled = false; alert('처리 실패: ' + error.message); return; }
      const i = allBookings.findIndex((x) => x.id === b.id);
      if (i >= 0 && data) allBookings[i] = data;
      renderDashboard();
      renderView(data || b);
    })
  );
  // 알림톡 실제 발송
  $('modalCard').querySelectorAll('.atk-send').forEach((btn) =>
    btn.addEventListener('click', () => sendAlimtalk(b.id, btn.dataset.sendAtk))
  );
  // 수동발송용 문구 복사 (알림톡 못 받는 외국 고객 등 → 카톡에 붙여넣기)
  $('modalCard').querySelectorAll('.atk-copy').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await copySchedText(atkManualText(b, btn.dataset.copyAtk), '문구를 복사했어요 📋 카톡에 붙여넣어 보내세요');
      const t = btn.textContent; btn.textContent = '복사됨 ✓';
      setTimeout(() => (btn.textContent = t), 1400);
    })
  );

  // 고객 예약확인 페이지 링크 복사
  const cpBtn = $('copyPortal');
  if (cpBtn) cpBtn.addEventListener('click', () => {
    const url = `${location.origin}/portal?b=${b.id}`;
    navigator.clipboard?.writeText(url);
    cpBtn.textContent = '복사됨 ✓';
    setTimeout(() => (cpBtn.textContent = '링크 복사'), 1500);
  });

  // 촬영본 원본 링크 저장 (상세)
  const dlSaveD = $('dlSaveD');
  if (dlSaveD) dlSaveD.addEventListener('click', async () => {
    const inp = $('modalCard').querySelector('.dl-link-d');
    dlSaveD.disabled = true;
    const { data, error } = await sb.rpc('admin_set_download_link', { p_id: b.id, p_link: inp.value.trim() });
    if (error) { dlSaveD.disabled = false; alert('저장 실패: ' + error.message); return; }
    const i = allBookings.findIndex((x) => x.id === b.id);
    if (i >= 0 && data) allBookings[i] = data;
    toast('다운로드 링크를 저장했어요.');
    renderDashboard();
    renderView(allBookings[i] || b);
  });

  // 작가 확인 박스: 즉시 표시된 골격에 버튼 바인딩(상태는 openDetail에서 비동기 갱신)
  const cslot0 = $('checkSlot');
  if (cslot0) cslot0.querySelectorAll('.chk-link').forEach((btn) => btn.addEventListener('click', () => copyCheckLink(btn.dataset.bid, btn.dataset.staff, btn.dataset.role, btn.dataset.role)));
  // 이벤트 참여 박스: 골격은 즉시 보이고, 실제 상태·바인딩은 비동기 갱신
  loadEventSlot(b);

  // 레퍼런스 사진 클릭 → 크게 보기 (좌우로 밀어 넘길 수 있다)
  bindRefLightbox($('modalCard'), '.sv-refs img');
}

/* ── 레퍼런스 사진 크게 보기 ────────────────────────────────
   한 장만 띄우던 것을 여러 장 넘겨보게 바꿨다 (대표 요청).
   폰은 좌우로 밀어서, 컴퓨터는 ‹ › 나 화살표 키로. 배경을 누르면 닫힌다.
   사진 자체를 눌러도 안 닫는다 — 밀다가 손을 떼면 눌린 것으로 잡혀 꺼져버린다.
   ※ 작가용 설문 보기(survey-view.js)에도 같은 것이 있다. 고칠 땐 둘 다 */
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

// big(i) 를 주면 작은 그림을 먼저 보이고, 큰 그림이 오면 바꿔 끼운다 (올린 보정본 썸네일 — 대표 4353)
function openRefLightbox(list, start, big) {
  if (!list.length) return;
  let i = Math.max(0, start);
  const lb = document.createElement('div');
  lb.className = 'sv-lb';
  lb.innerHTML = '<img alt="레퍼런스" />'
    + (list.length > 1 ? '<button type="button" class="sv-lb-nav prev" aria-label="이전">‹</button>'
      + '<button type="button" class="sv-lb-nav next" aria-label="다음">›</button>'
      + '<span class="sv-lb-n"></span>' : '')
    + (big ? '<span class="sv-lb-wait" role="status" hidden></span>' : '')
    + '<button type="button" class="sv-lb-x" aria-label="닫기">&times;</button>';
  const img = lb.querySelector('img');
  const wait = lb.querySelector('.sv-lb-wait');
  const cnt = lb.querySelector('.sv-lb-n');
  if (big) lb.className += ' big';
  const draw = () => {
    img.src = list[i];
    if (big) {   // 큰 사진이 오는 2~3초 동안은 작은 그림이 늘어난 것이라고 적는다 (2026-12-31 대표 4836)
      const at = i;
      wait.textContent = '선명한 사진 불러오는 중…';
      wait.hidden = false;
      big(at).catch(() => null).then((s) => {
        if (at !== i) return;
        if (s) { img.src = s; wait.hidden = true; } else wait.textContent = '선명한 사진을 못 불러왔어요 — 닫았다 다시 열면 또 받아요';
      });
    }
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
    // 손가락으로 키워 놓고 옆을 보려고 미는 것은 넘기기가 아니다
    if (e.touches.length !== 1 || (window.visualViewport && window.visualViewport.scale > 1.05)) { x0 = null; return; }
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

// 이벤트 참여 박스 HTML (data=null이면 기본 골격 — 즉시 표시용)
// 짝꿍은 두 줄 (대표 2026-10-08 «짝궁 2번까지») — 줄마다 그 짝꿍 하나를 켜고 끈다.
// 앞 줄이 비었으면 뒷줄은 못 켠다 — 켜면 새 짝꿍이 앞 줄로 들어가 헷갈린다
function evBuddyRows(data) {
  if (data && Array.isArray(data.buddies)) return data.buddies;
  const bd = data && data.buddy; // 옛 서버 답 — 최근 1건
  return bd && bd.state && bd.state !== 'none' ? [bd] : [];
}
const evBuddyMax = (data) => (data && Number(data.buddy_max)) || 2;

function eventSlotHtml(data) {
  const list = evBuddyRows(data);
  const rv = data && data.review;
  const reviewApproved = !!(rv && rv.status === 'approved');
  const rewardSel = (id, val, off) =>
    `<select class="evd-reward" id="${id}"${off ? ' disabled' : ''}><option value="할인"${val === '할인' ? ' selected' : ''}>1만원 할인</option><option value="앨범"${val === '앨범' ? ' selected' : ''}>앨범 1권</option></select>`;
  const stateTxt = { sent_waiting: '상대 확인 대기', incoming_confirm: '고객 확인 대기', matched: '고객 확인됨 · 승인 대기' };
  let buddyRows = '';
  for (let i = 0; i < evBuddyMax(data); i++) {
    const bd = list[i];
    const on = !!(bd && bd.state === 'approved');
    const off = !bd && i > list.length;
    // 승인된 줄도 누구와 맺었는지는 보인다 — 줄이 둘이라 이름이 있어야 가른다
    const ctx = bd ? [bd.partner_name ? esc(bd.partner_name) + '님' : '', on ? '' : (stateTxt[bd.state] || '')].filter(Boolean).join(' · ') : '';
    buddyRows += `
      <div class="evd-ctrl">
        <label class="evd-chk${off ? ' off' : ''}"><input type="checkbox" id="evBuddyOn${i}"${on ? ' checked' : ''}${off ? ' disabled' : ''}/> 짝꿍 ${i + 1}</label>
        ${rewardSel('evBuddyReward' + i, bd && bd.reward, off)}
        ${ctx ? `<span class="evd-ctx">${ctx}</span>` : ''}
      </div>`;
  }
  const reviewCtx = (rv && rv.status !== 'approved' && rv.link && rv.link !== '(관리자 처리)')
    ? `<span class="evd-ctx"><a href="${esc(rv.link)}" target="_blank" rel="noopener" class="evd-link">후기 링크</a></span>` : '';
  return `
    <div class="ev-detail">
      <p class="dl">이벤트 참여 <small>(관리자 직접 체크 — 할인은 잔금에 반영)</small></p>${buddyRows}
      <div class="evd-ctrl">
        <label class="evd-chk"><input type="checkbox" id="evReviewOn" ${reviewApproved ? 'checked' : ''}/> 후기 참여</label>
        ${rewardSel('evReviewReward', rv && rv.reward)}
        ${reviewCtx}
      </div>
    </div>`;
}

// 예약 상세: 이벤트 참여 관리자 직접 체크(참여 토글 + 혜택)
async function loadEventSlot(b) {
  const slot = document.getElementById('eventSlot');
  if (!slot) return;
  const { data } = await sb.rpc('portal_booking_info', { p_booking_id: b.id });
  if (slot.dataset.bid !== b.id) return; // 그 사이 다른 예약 열면 무시
  slot.innerHTML = eventSlotHtml(data);
  bindEventSlot(b, data);
}

function bindEventSlot(b, data) {
  if (!document.getElementById('evBuddyOn0')) return;
  const afterEv = async (res) => {
    if (res && res.error) { alert('처리 실패: ' + res.error.message); return; }
    const dres = await sb.rpc('admin_event_discounts');
    eventDiscounts = (dres.data && typeof dres.data === 'object') ? dres.data : {};
    toast('이벤트 참여를 저장했어요.');
    renderDashboard();
    renderView(b);
  };
  // 짝꿍 줄마다 그 짝꿍 id 로 — 빈 줄을 켜면 관리자가 직접 넣는 짝꿍이 하나 생긴다
  const list = evBuddyRows(data);
  for (let i = 0; i < evBuddyMax(data); i++) {
    const on = $('evBuddyOn' + i), sel = $('evBuddyReward' + i);
    if (!on || !sel) continue;
    const bd = list[i];
    const apply = () => sb.rpc('admin_buddy_slot', { p_booking: b.id, p_buddy_id: bd ? bd.id : null, p_on: on.checked, p_reward: sel.value }).then(afterEv);
    on.addEventListener('change', apply);
    sel.addEventListener('change', () => { if (on.checked) apply(); });
  }
  const applyReview = () => sb.rpc('admin_set_review', { p_booking: b.id, p_on: $('evReviewOn').checked, p_reward: $('evReviewReward').value }).then(afterEv);
  $('evReviewOn').addEventListener('change', applyReview);
  $('evReviewReward').addEventListener('change', () => { if ($('evReviewOn').checked) applyReview(); });
}

// 편집 모드
function renderEdit(b) {
  const v = (s) => esc(s == null ? '' : s);
  const dval = (s) => (s ? esc(String(s).slice(0, 10)) : '');
  const ck = (c) => (c ? 'checked' : '');
  const sl = (a, bb) => (a === bb ? 'selected' : '');
  const asnap = albumSnap(b);
  const basicPrice = editPrice(b, '베이직', 'basic'); // 베이직(데이터형) 단가(스냅샷 우선, 없으면 카탈로그가)
  // 가격칸 초깃값은 '이 예약의 상품' 기준이어야 함.
  // 베이직가로 채우면 스페셜·베이직(구) 예약을 열어 저장만 해도 베이직가로 덮어써짐.
  const OLD_PKG_PRICE = { '스페셜': 55, '베이직(구)': 50 };  // 구상품 정가(카탈로그에 없음)
  const pkgVal = b.package || '베이직(데이터형)';
  const pkgSnap = Array.isArray(b.line_items)
    ? b.line_items.find((it) => it && it.name === pkgVal.replace('(데이터형)', ''))  // 스냅샷 이름 규칙은 buildEditLineItems와 동일
    : null;
  const basePrice = pkgSnap && pkgSnap.price != null
    ? (Number(pkgSnap.price) || 0)
    : (OLD_PKG_PRICE[pkgVal] != null ? OLD_PKG_PRICE[pkgVal] : basicPrice);

  $('modalCard').innerHTML = `
    <button class="modal-close" id="modalClose">&times;</button>
    <p class="modal-title">예약 수정</p>
    <p class="modal-sub">접수 ${esc(fmtDateTime(b.created_at))}</p>

    <h5 class="eg">계약자 정보</h5>
    <div class="edit-grid">
      <div class="field"><label>계약자 성함</label><input id="e_contractor_name" value="${v(b.contractor_name)}" /></div>
      <div class="field"><label>연락처</label><input id="e_contractor_phone" class="js-phone" value="${v(b.contractor_phone)}" /></div>
      <div class="field full2"><label>이메일</label><input id="e_contractor_email" value="${v(b.contractor_email)}" /></div>
    </div>

    <h5 class="eg">예식 정보</h5>
    <div class="edit-grid dt">
      <div class="field"><label>예식날짜</label><input type="date" id="e_wedding_date" value="${dval(b.wedding_date)}" /></div>
      <div class="field"><label>예식시간</label><input type="time" id="e_wedding_time" min="09:00" max="20:00" value="${v(b.wedding_time)}" /></div>
      <div class="field full2"><label>예식장소</label><input id="e_wedding_venue" value="${v(b.wedding_venue)}" /></div>
    </div>

    <h5 class="eg">신랑 · 신부</h5>
    <div class="edit-grid">
      <div class="field"><label>신랑 성함</label><input id="e_groom_name" value="${v(b.groom_name)}" /></div>
      <div class="field"><label>신랑 연락처</label><input id="e_groom_phone" class="js-phone" value="${v(b.groom_phone)}" /></div>
      <div class="field"><label>신부 성함</label><input id="e_bride_name" value="${v(b.bride_name)}" /></div>
      <div class="field"><label>신부 연락처</label><input id="e_bride_phone" class="js-phone" value="${v(b.bride_phone)}" /></div>
    </div>

    <h5 class="eg">상품 · 옵션 <small>(체크 시 합계 자동 변경)</small></h5>
    <div class="field" style="margin-bottom:10px">
      <label>상품 <small style="font-weight:400;opacity:.6">· 가격 직접 수정 가능</small></label>
      <div style="display:flex;gap:8px;align-items:center">
        <select id="e_package" style="flex:1;min-width:0">
          <option value="베이직(데이터형)" data-price="${basicPrice}" ${sl(b.package, '베이직(데이터형)')}>베이직 (데이터형)</option>
          <option value="스페셜" data-price="55" ${sl(b.package, '스페셜')}>스페셜 (구상품)</option>
          <option value="베이직(구)" data-price="50" ${sl(b.package, '베이직(구)')}>베이직(구) (구상품)</option>
        </select>
        <div style="display:flex;align-items:center;gap:4px;white-space:nowrap"><input id="e_package_price" type="number" min="0" step="1" value="${basePrice}" inputmode="numeric" aria-label="상품 가격(만원)" style="width:72px;text-align:right" /><span>만원</span></div>
      </div>
    </div>
    <div class="edit-opts">
      <label class="eopt"><input type="checkbox" id="e_travel" data-price="${catPrice('travel', 5)}" ${ck(b.travel_fee)} /><span>출장비</span><b>${catPrice('travel', 5)}만원</b></label>
      <div class="eopt eopt-qty"><input type="checkbox" id="e_option_album" ${asnap.qty > 0 ? 'checked' : ''} /><span>앨범 추가</span><div class="qty-stepper" data-qty-for="e_album"><button type="button" class="qty-btn" data-step="-1" aria-label="수량 줄이기">−</button><input type="number" id="e_album_qty" class="qty-input" value="${asnap.qty}" min="0" max="9" step="1" inputmode="numeric" data-unit="${asnap.unit}" readonly aria-label="앨범 수량" /><button type="button" class="qty-btn" data-step="1" aria-label="수량 늘리기">+</button></div><b>+${asnap.unit}만원</b></div>
      <label class="eopt"><input type="checkbox" id="e_option_reception" data-price="${editPrice(b, '연회장 인사촬영', 'reception')}" ${ck(b.option_reception)} /><span>연회장 인사촬영</span><b>+${editPrice(b, '연회장 인사촬영', 'reception')}만원</b></label>
      <label class="eopt"><input type="checkbox" id="e_option_pyebaek" data-price="${editPrice(b, '폐백촬영', 'pyebaek')}" ${ck(b.option_pyebaek)} /><span>폐백촬영</span><b>+${editPrice(b, '폐백촬영', 'pyebaek')}만원</b></label>
      <label class="eopt"><input type="checkbox" id="e_option_part2" data-price="${editPrice(b, '2부 촬영', 'part2')}" ${ck(b.option_part2)} /><span>2부 촬영</span><b>+${editPrice(b, '2부 촬영', 'part2')}만원</b></label>
    </div>
    <div class="field" style="margin-top:10px">
      <label>작가 선택</label>
      <select id="e_photographer">
        <option value="기본" data-price="0" ${sl(b.photographer, '기본')}>기본 (1인 촬영)</option>
        <option value="2인 촬영" data-price="${catPrice('photographer_2p', 25)}" ${sl(b.photographer, '2인 촬영')}>2인 촬영 (+${catPrice('photographer_2p', 25)}만원)</option>
      </select>
    </div>
    <label class="eopt" style="margin-top:8px"><input type="checkbox" id="e_rep" data-price="${editPrice(b, '대표지정', 'rep')}" ${ck(b.rep_designation)} /><span>대표지정</span><b>+${editPrice(b, '대표지정', 'rep')}만원</b></label>
    ${editPickRow(b)}
    <label class="eopt" style="margin-top:8px"><input type="checkbox" id="e_usage" data-price="${usageDcPrice(b)}" ${ck(b.photo_usage_agree)} /><span>촬영본 사용동의 (YES)</span><b>${usageDcPrice(b) ? usageDcPrice(b) + '만원' : ''}</b></label>

    <h5 class="eg">커스텀 옵션 <small>(예전·비표준 옵션)</small></h5>
    <div id="customOpts" class="custom-opts"></div>
    <p class="co-note">「메인 작가에게 보이기」를 켜거나 끄고 저장하면, 배정된 작가님 폰으로도 알려 드려요.</p>
    <button type="button" class="btn-sm" id="addCustom" style="margin-top:8px">+ 옵션 추가</button>

    <h5 class="eg">작가 배정 · 입금</h5>
    <div class="edit-grid asg">
      <div class="field"><label>메인작가</label><select id="e_assignee">${assigneeOptions(b.assignee_id, confOf(b), 'main', b)}</select></div>
      ${b.photographer === '2인 촬영' ? `<div class="field"><label>서브작가</label><select id="e_sub_assignee">${assigneeOptions(b.sub_assignee_id, confOf(b), 'sub', b)}</select></div>` : ''}
    </div>
    <label class="eopt"><input type="checkbox" id="e_deposit" ${ck(b.deposit_paid)} /><span>계약금 입금 완료</span><b></b></label>
    <label class="eopt"><input type="checkbox" id="e_balance" ${ck(b.balance_paid)} /><span>잔금 입금 완료</span><b></b></label>

    <h5 class="eg">확인사항</h5>
    <label class="eopt"><input type="checkbox" id="e_agree_available" ${ck(b.agree_available)} /><span>예약가능 답변 확인</span><b></b></label>
    <label class="eopt"><input type="checkbox" id="e_agree_terms" ${ck(b.agree_terms)} /><span>규정 동의</span><b></b></label>

    <div class="bk-total" style="margin-top:16px"><span>합계</span><strong id="eTotal">${won(b.total_price)}</strong></div>

    <div class="row-2" style="margin-top:14px">
      <div class="field"><label>상태</label>
        <select id="mStatus">
          <option value="신규" ${sl(b.status, '신규')}>신규</option>
          <option value="확정" ${sl(b.status, '확정')}>확정</option>
          <option value="미입금" ${sl(b.status, '미입금')}>미입금</option>
          <option value="취소" ${sl(b.status, '취소')}>취소</option>
        </select>
      </div>
    </div>
    <div class="field" style="margin-top:12px"><label>관리자 메모</label><textarea id="mNote" rows="2">${esc(b.admin_note || '')}</textarea></div>

    <div class="modal-btns">
      <button class="btn-ghost" id="mCancel">취소</button>
      <button class="btn-primary" id="mSave">저장</button>
    </div>
    <p class="save-msg" id="mMsg"></p>`;

  const recalcEdit = () => {
    let sum = 0;
    $('modalCard')
      .querySelectorAll('input[data-price]:checked')
      .forEach((el) => (sum += Number(el.dataset.price) || 0));
    const aqi = $('e_album_qty');
    if (aqi) sum += (Number(aqi.dataset.unit) || 0) * (parseInt(aqi.value, 10) || 0);
    const pkPriceEl = $('e_package_price');
    const pk = $('e_package') && $('e_package').selectedOptions[0];
    if (pkPriceEl) sum += Number(pkPriceEl.value) || 0;
    else if (pk) sum += Number(pk.dataset.price) || 0;
    const ph = $('e_photographer').selectedOptions[0];
    if (ph) sum += Number(ph.dataset.price) || 0;
    // 2인 촬영 + 출장비 → 출장비 1인당(+5)
    if ($('e_travel') && $('e_travel').checked && $('e_photographer').value === '2인 촬영') sum += 5;
    document.querySelectorAll('#customOpts .co-price').forEach((el) => (sum += Number(el.value) || 0));
    $('eTotal').textContent = sum.toLocaleString('ko-KR') + '만원';
    return sum;
  };
  renderCustomOpts(Array.isArray(b.custom_options) ? b.custom_options : []);
  $('addCustom').addEventListener('click', () => { addCustomRow('', ''); recalcEdit(); });
  $('modalCard').addEventListener('change', recalcEdit);
  $('modalCard').addEventListener('input', (e) => { if (e.target.classList.contains('co-price') || e.target.id === 'e_package_price') recalcEdit(); });
  // 상품 바꾸면 가격칸을 그 상품 기본가로 채움(그 뒤 직접 수정 가능)
  if ($('e_package')) $('e_package').addEventListener('change', () => {
    const opt = $('e_package').selectedOptions[0];
    const pp = $('e_package_price');
    if (opt && pp) pp.value = Number(opt.dataset.price) || 0;
    recalcEdit();
  });
  $('modalCard').querySelectorAll('.qty-stepper').forEach((st) => {
    const input = st.querySelector('.qty-input');
    if (!input) return;
    st.classList.toggle('on', (parseInt(input.value, 10) || 0) > 0);
    st.querySelectorAll('.qty-btn').forEach((btn) => btn.addEventListener('click', () => {
      const min = Number(input.min) || 0, max = input.max === '' ? Infinity : Number(input.max);
      input.value = Math.max(min, Math.min(max, (parseInt(input.value, 10) || 0) + (Number(btn.dataset.step) || 0)));
      st.classList.toggle('on', (parseInt(input.value, 10) || 0) > 0);
      if (input.id === 'e_album_qty' && $('e_option_album')) $('e_option_album').checked = (parseInt(input.value, 10) || 0) > 0;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }));
  });
  if ($('e_option_album')) $('e_option_album').addEventListener('change', () => {
    const qi = $('e_album_qty'); if (!qi) return;
    const max = qi.max === '' ? Infinity : Number(qi.max);
    qi.value = $('e_option_album').checked ? Math.max(1, Math.min(max, parseInt(qi.value, 10) || 0)) : 0;
    const st = qi.closest('.qty-stepper'); if (st) st.classList.toggle('on', (parseInt(qi.value, 10) || 0) > 0);
  });
  recalcEdit();

  hookPhone($('modalCard'));
  $('modalClose').addEventListener('click', closeModal);
  $('mCancel').addEventListener('click', () => renderView(b));
  $('mSave').addEventListener('click', () => saveDetail(b.id, recalcEdit));
}

function closeModal() {
  $('modal').hidden = true;
}
$('modalBackdrop').addEventListener('click', closeModal);

// 설문 레퍼런스 사진 파일 삭제 (DB 행은 예약 삭제 시 cascade 되지만 스토리지 파일은 남으므로 직접 지움)
async function removeRefFiles(id) {
  const dir = `refs/${id}`;
  const { data: files, error } = await sb.storage.from('gallery').list(dir, { limit: 200 });
  if (error) return { ok: false, msg: error.message };
  if (!files || !files.length) return { ok: true, n: 0 };
  const { error: rmErr } = await sb.storage.from('gallery').remove(files.map((f) => `${dir}/${f.name}`));
  if (rmErr) return { ok: false, msg: rmErr.message };
  return { ok: true, n: files.length };
}

async function deleteBooking(id) {
  if (!confirm('이 예약을 완전히 삭제할까요?\n설문·레퍼런스도 함께 삭제되며 되돌릴 수 없습니다.')) return;
  // 파일 먼저 삭제 — 예약을 지우면 경로를 찾을 근거(설문 행)가 사라지기 때문
  const rf = await removeRefFiles(id);
  if (!rf.ok && !confirm('레퍼런스 사진 파일을 지우지 못했어요: ' + rf.msg + '\n\n예약만 삭제하고 사진 파일은 남겨둘까요?')) return;
  const { error } = await sb.rpc('admin_delete_booking', { p_id: id });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  allBookings = allBookings.filter((b) => b.id !== id);
  invalidateConf();                  // 그 자리가 비었다 — 겹침표를 새로 받는다
  closeModal();
  render();
  renderDashboard();
  toast('예약을 삭제했어요.' + (rf.ok && rf.n ? ` (레퍼런스 사진 ${rf.n}장 함께 삭제)` : ''));
}

async function markUnpaid(id) {
  const b = allBookings.find((x) => x.id === id);
  if (!b) return;
  const revert = b.status === '미입금';
  if (!confirm(revert
    ? '미입금 분류를 해제할까요? (신규로 되돌림)'
    : '이 예약을 "미입금"으로 분류할까요?\n계약 의사가 없는 건으로 표시됩니다. (기록은 남고, 나중에 되돌릴 수 있어요)')) return;
  const { data, error } = await sb.rpc('admin_update_booking', { p_id: id, p_status: revert ? '신규' : '미입금' });
  if (error) { alert('처리 실패: ' + error.message); return; }
  const i = allBookings.findIndex((x) => x.id === id);
  if (i >= 0 && data) allBookings[i] = data;
  render();
  renderDashboard();
  renderView(data || b);
  toast(revert ? '미입금 분류를 해제했어요.' : '미입금으로 분류했어요.');
}

async function cancelBooking(id) {
  const b = allBookings.find((x) => x.id === id);
  if (!b) return;
  const reactivate = b.status === '취소';
  if (!confirm(reactivate ? '예약 취소를 해제할까요? (신규로 되돌림)' : '이 예약을 취소 처리할까요? (기록은 남고 목록/캘린더에서 제외)')) return;
  const { data, error } = await sb.rpc('admin_update_booking', { p_id: id, p_status: reactivate ? '신규' : '취소' });
  if (error) { alert('처리 실패: ' + error.message); return; }
  const i = allBookings.findIndex((x) => x.id === id);
  if (i >= 0 && data) allBookings[i] = data;
  // 취소된 예식은 겹침에서 빠진다 (해제하면 다시 든다) — 표를 새로 받는다
  invalidateConf();
  render();
  renderDashboard();
  renderView(data || b);
  toast(reactivate ? '취소를 해제했어요.' : '예약을 취소 처리했어요.');
}

/* 직접 넣은 옵션 한 줄. 「작가에게도 보이기」(.co-staff-ck)를 켠 것만 작가 화면에 이름이 간다
   (대표 2026-11-22 — 얼리스타트처럼 작가가 알아야 하는 것). 값(만원)은 작가에게 안 간다.
   ⚠ 그 예약의 **메인 작가에게만** 간다. 서브에게는 안 간다 — 얼리스타트는 메인만 하는 일이다 (대표 2026-11-22).
   ⚠ 끄면 안 보인다. 새 줄은 꺼진 채로 시작한다 — 플러스·할인·출장비는 작가가 볼 것이 아니다
   ⚠ 이미 배정된 메인 작가께는 켜거나 끄고 저장할 때 폰 알림도 간다 (대표 2026-12-10 — DB private.booking_change_notify) */
function addCustomRow(name, price, staff) {
  const wrap = $('customOpts');
  if (!wrap) return;
  const div = document.createElement('div');
  div.className = 'co-row';
  div.innerHTML = `<input type="text" class="co-name" placeholder="옵션명 (예: 플러스)" value="${esc(name || '')}" />
    <input type="number" class="co-price" placeholder="0" value="${price === '' || price == null ? '' : esc(price)}" /><span class="co-unit">만원</span>
    <button type="button" class="co-del" aria-label="삭제">×</button>
    <label class="co-staff"><input type="checkbox" class="co-staff-ck" ${staff === true ? 'checked' : ''} /> 메인 작가에게 보이기 <small>(이름만 · 서브·금액은 안 보임)</small></label>`;
  div.querySelector('.co-del').addEventListener('click', () => {
    div.remove();
    $('modalCard').dispatchEvent(new Event('change', { bubbles: true }));
  });
  wrap.appendChild(div);
}
function renderCustomOpts(list) {
  const wrap = $('customOpts');
  if (!wrap) return;
  wrap.innerHTML = '';
  list.forEach((o) => addCustomRow(o.name, o.price, o.staff));
}

async function saveDetail(id, recalcEdit) {
  const btn = $('mSave');
  const msg = $('mMsg');
  btn.disabled = true;
  msg.className = 'save-msg';
  msg.textContent = '저장 중...';
  const cv = (eid) => $(eid).value.trim();
  const cc = (eid) => $(eid).checked;
  const payload = {
    status: $('mStatus').value,
    admin_note: $('mNote').value,
    contractor_name: cv('e_contractor_name'),
    contractor_phone: cv('e_contractor_phone'),
    contractor_email: cv('e_contractor_email'),
    wedding_date: cv('e_wedding_date'),
    wedding_time: cv('e_wedding_time'),
    wedding_venue: cv('e_wedding_venue'),
    groom_name: cv('e_groom_name'),
    groom_phone: cv('e_groom_phone'),
    bride_name: cv('e_bride_name'),
    bride_phone: cv('e_bride_phone'),
    package: $('e_package') ? $('e_package').value : '베이직(데이터형)',
    travel_fee: cc('e_travel'),
    option_album: ($('e_album_qty') ? (parseInt($('e_album_qty').value, 10) || 0) : 0) > 0,
    option_album_qty: $('e_album_qty') ? (parseInt($('e_album_qty').value, 10) || 0) : 0,
    option_reception: cc('e_option_reception'),
    option_pyebaek: cc('e_option_pyebaek'),
    option_part2: cc('e_option_part2'),
    photographer: $('e_photographer').value,
    rep_designation: cc('e_rep'),
    photo_usage_agree: cc('e_usage'),
    agree_available: cc('e_agree_available'),
    agree_terms: cc('e_agree_terms'),
    total_price: recalcEdit(),
    deposit_paid: cc('e_deposit'),
    balance_paid: cc('e_balance'),
    assignee_id: $('e_assignee') ? $('e_assignee').value : '',
  };
  // 2인 촬영이 아니면 서브작가는 항상 비움(2인 → 기본 변경 시 잔존 방지)
  payload.sub_assignee_id = (payload.photographer === '2인 촬영' && $('e_sub_assignee')) ? ($('e_sub_assignee').value || null) : null;
  payload.custom_options = Array.from(document.querySelectorAll('#customOpts .co-row'))
    .map((r) => {
      const o = { name: r.querySelector('.co-name').value.trim(), price: Number(r.querySelector('.co-price').value) || 0 };
      // 켠 것만 표를 단다 — 안 켠 줄은 예전 모양 그대로 (이름·값)
      const ck = r.querySelector('.co-staff-ck');
      if (ck && ck.checked) o.staff = true;
      return o;
    })
    .filter((o) => o.name);
  payload.line_items = buildEditLineItems(); // 수정 내용으로 단가 스냅샷 갱신
  // 예식 시간은 09:00 ~ 20:00 만 (대표 2026-10-31). 폰의 시각 바퀴는 min·max 를 안 지켜서 여기서 한 번 더 본다
  const wtm = /^(\d{1,2}):(\d{2})/.exec(payload.wedding_time);
  if (wtm && (wtm[1] * 60 + Number(wtm[2]) < 9 * 60 || wtm[1] * 60 + Number(wtm[2]) > 20 * 60)) {
    btn.disabled = false;
    msg.className = 'save-msg err';
    msg.textContent = '예식시간은 오전 9시(09:00)부터 오후 8시(20:00) 사이로 넣어 주세요.';
    return;
  }
  const { data, error } = await sb.rpc('admin_save_booking', { p_id: id, payload });
  btn.disabled = false;
  if (error) {
    msg.className = 'save-msg err';
    msg.textContent = '저장 실패: ' + error.message;
    return;
  }
  const i = allBookings.findIndex((x) => x.id === id);
  if (i >= 0 && data) allBookings[i] = data;
  // 배정·예식일·시간이 바뀌면 겹침표가 옛것이 된다 — 지운다 (renderView 가 새로 받아 채운다)
  invalidateConf();
  render();
  renderDashboard();
  renderView(data || allBookings[i], '저장되었습니다.');
}

/* ===== Dashboard ===== */
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function wDate(b) {
  if (!b.wedding_date) return null;
  const d = new Date(b.wedding_date); d.setHours(0, 0, 0, 0); return d;
}
const kTimeShort = (t) => {
  if (!t) return '';
  const [hh, mm] = String(t).split(':').map(Number);
  return (hh < 12 ? '오전' : '오후') + (hh % 12 === 0 ? 12 : hh % 12) + ':' + String(mm).padStart(2, '0');
};

// 알림톡을 못 받는 외국 고객(한국번호 없음) 등에게 수동발송할 문구 — 카톡에 붙여넣어 보냄.
// 실제 카카오 알림톡 템플릿(A~F)과 문구를 동일하게 맞춘다. 변수는 #{고객명} 하나뿐이고,
// 금액·계좌·일정 등 나머지 정보는 [내 예약 확인하기] 포털 페이지가 항상 최신으로 보여준다.
const ATK_MANUAL = {
  A: `#{고객명}님,

온더브라이드 본식스냅 예약이 접수되었습니다

신청하신 상품·옵션, 입금 계좌, 앞으로의 진행 안내, 예식 전 설문, 짝꿍·후기 이벤트까지

아래 [내 예약 확인하기]에서 한 번에 확인하실 수 있어요.

계약금 입금이 확인되면 예약이 확정됩니다.

궁금하신 점은 카카오톡 채널로 편하게 문의해 주세요. 😊`,
  B: `#{고객명}님,

예식이 한 달 앞으로 다가왔어요! 🤍

[내 예약 확인하기]에서 예식 정보가 맞는지 확인해 주시고, '예식 전 설문'을 미리 작성해 주세요.

짝꿍·후기 이벤트도 페이지에서 바로 신청하시면 혜택이 있어요!

예식 일주일 전 최종 스케줄 체크 안내 드리겠습니다!`,
  C: `#{고객명}님,

예식이 일주일 앞으로 다가왔어요!

[내 예약 확인하기]에서 스케줄이 맞는지 한번 더 확인 부탁드립니다!

· 담당 작가 확인
· 최종 스케줄 체크
· 잔금 결제 (계좌는 페이지에 안내)
· 예식 전 설문 (아직이면 꼭 작성 부탁드려요)

확인 후 잔금 결제까지 마쳐주시면 됩니다. 🤍`,
  D: `#{고객명}님,

예식이 코앞이에요! 😊

· 작가님은 예식 1시간 30분 전 도착합니다.
· 담당 작가 정보는 [내 예약 확인하기]에서 확인하실 수 있어요!

· 촬영본 원본은 예식 후 약 일주일 내 [내 예약 확인하기]에서 받으실 수 있어요. (잔금 입금 확인 후 활성화)

행복한 예식 되세요! 🤍`,
  E: `#{고객명}님,

온더브라이드로 본식스냅을 예약하신 고객님께 안내 드립니다!

소중한 예식 촬영본이 준비됐어요! 🤍

[내 예약 확인하기]의 '원본파일 다운로드'에서 받으실 수 있어요.

· 잔금 입금이 확인되면 다운로드가 열립니다.
· 링크는 3개월간 유지돼요. 기간 내 꼭 받아주세요.

궁금하신 점 있으시면 카톡으로 문의주세요!`,
  F: `#{고객명}님,

계약금 입금 확인되어 예약이 확정되었습니다.

궁금하신 점 있으시면 언제든 톡으로 문의주시면 바로 답변드리겠습니다!

감사합니다!`,
};
function atkManualText(b, tpl) {
  const name = b.contractor_name || '고객';
  const portal = `${location.origin}/portal?b=${b.id}`;
  const body = (ATK_MANUAL[tpl] || `#{고객명}님,`).replace(/#\{고객명\}/g, name);
  // 알림톡의 [내 예약 확인하기] 버튼은 수동발송 시 링크로 대체
  return `${body}\n\n▶ 내 예약 확인하기\n${portal}`;
}

// 목록을 예식 날짜별로 묶어 날짜 헤더 삽입
const dateGroupLabel = (dstr) => {
  if (!dstr) return '날짜 미정';
  const d = new Date(dstr);
  return `${ymdDot(d)}(${WD[d.getDay()]})`;
};
function groupByDate(items, renderItem) {
  let last = null, out = '';
  for (const b of items) {
    if (b.wedding_date !== last) { out += `<div class="dl-datehdr">${esc(dateGroupLabel(b.wedding_date))}</div>`; last = b.wedding_date; }
    out += renderItem(b);
  }
  return out;
}

function toast(msg) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

// 알림톡 실제 발송 (솔라피)
const ATK_NAME = { A: '계약안내', B: '한달전', C: '잔금안내', D: '최종안내', E: '링크안내', F: '입금확인', G: '촬영설문' };
// 계약금 확인 톡(F)을 처음 보낼 때 잔금 안내(C)도 이어서 나가는 예약인가 (대표 2026-11-23 «일주일 안 예약은 확정 톡과 함께 바로 나가도록»).
// 서버(private.alimtalk_c_with_f)와 같은 규칙이다 — 예식이 1~7일 뒤 · 취소 아님 · 계약금 입금됨 · 연락처 있음 · F·C 모두 아직 안 나감.
// 해당하면 남은 날수를, 아니면 0 을 낸다. (C 를 빼 둔 예약은 서버만 안다 — 그때는 서버가 안 보내고 응답 c_sent 가 false 다)
function cWithFDays(b) {
  if (!b || b.status === '취소' || !b.deposit_paid || !b.contractor_phone) return 0;
  const s = b.alimtalk_sent && typeof b.alimtalk_sent === 'object' ? b.alimtalk_sent : {};
  if (s.F || s.C) return 0;
  const d = new Date(String(b.wedding_date).slice(0, 10) + 'T00:00:00');
  if (isNaN(d.getTime())) return 0;
  const n = Math.round((d.getTime() - startOfToday().getTime()) / 86400000);
  return n >= 1 && n <= 7 ? n : 0;
}
/* 지정이 들어왔는데 그 작가님이 그날 다른 예식을 일반 배정으로 맡고 계신 것
     (대표 2027-01-02 «지정으로 예약이 들어오면 나한테 그냥 알려줘 그리고 스케줄을 바꾸고 계약카톡을 눌러서 보내게»).
   ⚠ 저절로 바꾸지 않는다. 홈 「신규 예약」 줄에서 먼저 있던 예식의 작가님을 고르고 「바꾸기」 를 누르실 때만 바뀐다.
   이미 지정받은 예식이 있는 날은 서버가 접수에서 막는다 (private.pick_day_ok) — 그래도 지정끼리는 여기 안 올린다 */
function pinClash(b) {
  if (!b || !b.pick_pin || b.assignee_id !== b.pick_pin || !b.wedding_date || b.status === '취소') return [];
  return allBookings.filter((o) => o.id !== b.id && o.status !== '취소' && o.wedding_date === b.wedding_date
    && (o.sub_assignee_id === b.pick_pin
      || (o.assignee_id === b.pick_pin && o.pick_pin !== b.pick_pin && !o.rep_designation)));
}
// 그 예식에서 지정 작가님이 맡고 계신 자리 (대표 2027-01-02 «서브로 들어간날도 지정할 수 있게 해야지»)
const pinSlot = (o, pin) => (o.assignee_id === pin ? 'main' : 'sub');
// 시작 시각이 4시간 이상 떨어져 있나 (서버 too_close 와 같은 자). 시간을 모르면 아니라고 본다
function pinFar(a, b) {
  const m = (x) => { const r = /^(\d{1,2}):(\d{2})/.exec(x.wedding_time || ''); return r ? r[1] * 60 + Number(r[2]) : null; };
  const x = m(a), y = m(b);
  return x != null && y != null && Math.abs(x - y) >= 240;
}
function pinSwapHtml(b) {
  return pinClash(b).map((o) => { const slot = pinSlot(o, b.pick_pin); return `
        <div class="pinsw" data-pinsw="${esc(o.id)}" data-slot="${slot}">
          <p class="pinsw-t">${esc(pickName(b.pick_pin))} 작가님의 그날 다른 예식${slot === 'sub' ? ' (서브)' : ''}</p>
          <p class="pinsw-m">${esc([kTimeShort(o.wedding_time) || '시간 미정', o.wedding_venue, o.contractor_name].filter(Boolean).join(' · '))}</p>
          <div class="pinsw-row"><select aria-label="대신할 작가님">${assigneeOptions(b.pick_pin, confOf(o), slot, o)}</select><button type="button" class="btn-sm pinsw-go" disabled>바꾸기</button></div>
          <p class="pinsw-n">${pinFar(o, b)
            ? '시작 시간이 4시간 이상 떨어져 있어 둘 다 맡기셔도 돼요. 바꾸시려면 계약안내를 보내기 전에 해 주세요.'
            : `이 예식${slot === 'sub' ? '의 서브작가를' : '을'} 다른 작가님으로 바꾸신 뒤 계약안내를 보내 주세요.`}</p>
        </div>`; }).join('');
}
function bindPinSwap() {
  document.querySelectorAll('#listNew .pinsw').forEach((box) => {
    const o = allBookings.find((x) => x.id === box.dataset.pinsw);
    const sel = box.querySelector('select'), btn = box.querySelector('.pinsw-go');
    if (!o || !sel || !btn) return;
    const slot = box.dataset.slot === 'sub' ? 'sub' : 'main';
    const now = slot === 'sub' ? o.sub_assignee_id : o.assignee_id, other = slot === 'sub' ? o.assignee_id : o.sub_assignee_id;
    // 고른 것이 지금 작가님과 다를 때만 「바꾸기」 가 살아난다. 비우는 것(미배정)과 이 예식의 다른 자리 작가님은 안 된다
    const sync = () => {
      const ok = !!sel.value && sel.value !== now && sel.value !== other;
      btn.disabled = !ok;
      btn.classList.toggle('on', ok);
    };
    sel.addEventListener('change', sync);
    sync();
    const d = wDate(o);
    if (d) ensureConf(d.getFullYear(), d.getMonth(), () => {      // 그날 되는 분이 누구인지 늦게 오면 선택칸만 갈아끼운다
      if (!confOf(o)) return;
      const keep = sel.value;
      sel.innerHTML = assigneeOptions(now || '', confOf(o), slot, o);
      sel.value = keep;
      sync();
    });
    btn.addEventListener('click', async () => {
      const who = sel.value;
      if (slot === 'main' && !pickOk(o, who)
        && !confirm(`이 예식 신부님이 고르신 우선순위에 없는 작가님입니다.\n(${(o.pick_wish || []).map(pickName).join(' · ')})\n그래도 바꿀까요?`)) return;
      btn.disabled = true;                      // 두 번 눌리지 않게
      const { error } = await sb.rpc('admin_set_assignees', { p_id: o.id, p_main: slot === 'main' ? who : (o.assignee_id || null), p_sub: slot === 'sub' ? who : (o.sub_assignee_id || null) });
      if (error) { alert('배정 실패: ' + error.message); sync(); return; }
      if (slot === 'sub') o.sub_assignee_id = who; else o.assignee_id = who;
      invalidateConf();
      renderDashboard();
      toast(`${o.contractor_name ? o.contractor_name + '님 예식' + (slot === 'sub' ? '의 서브작가를 ' : '을 ') : ''}${pickName(who)} 작가님으로 바꿨어요. 작가님들 캘린더에도 알림이 갑니다.`);
    });
  });
}

async function sendAlimtalk(id, tpl) {
  const b = allBookings.find((x) => x.id === id);
  const withC = tpl === 'F' ? cWithFDays(b) : 0;
  // 지정 작가님의 그날 다른 예식을 아직 안 바꾸셨으면 계약안내를 보내기 전에 한 번 짚는다
  const clash = tpl === 'A' ? pinClash(b).filter((o) => !pinFar(o, b)) : [];
  const ask = `${b ? b.contractor_name + '님께 ' : ''}"${ATK_NAME[tpl] || tpl}" 알림톡을 실제로 발송할까요?`
    + (withC ? `\n\n예식이 ${withC}일 뒤라 "${ATK_NAME.C}" 알림톡도 이어서 같이 나갑니다.` : '')
    + (clash.length ? `\n\n⚠ ${pickName(b.pick_pin)} 작가님이 그날 다른 예식에도 배정돼 있습니다. 아직 바꾸지 않으셨습니다.` : '');
  if (!confirm(ask)) return;
  const { data, error } = await sb.rpc('admin_send_alimtalk', { p_booking_id: id, p_template: tpl });
  if (error) { alert('발송 실패: ' + error.message); return; }
  const cSent = !!(data && data.c_sent);                      // 서버가 C 도 같이 보냈나
  const i = allBookings.findIndex((x) => x.id === id);
  if (i >= 0) {
    if (!allBookings[i].alimtalk_sent || typeof allBookings[i].alimtalk_sent !== 'object') allBookings[i].alimtalk_sent = {};
    allBookings[i].alimtalk_sent[tpl] = new Date().toISOString();
    if (cSent) allBookings[i].alimtalk_sent.C = new Date().toISOString();
  }
  toast(cSent ? `"${ATK_NAME[tpl] || tpl}"과 "${ATK_NAME.C}" 알림톡 발송 완료 📨` : `"${ATK_NAME[tpl] || tpl}" 알림톡 발송 완료 📨`);
  renderDashboard();
  if (!$('modal').hidden && b) renderView(allBookings[i] || b);
}

// 작가 공유용 설문(읽기전용) 링크 복사 — 예식날짜·성함을 링크 위에 함께 복사
function copySurveyShare(id) {
  const b = allBookings.find((x) => x.id === id);
  // 배정된 작가를 링크에 실어야 그 작가 화면에 [확인했습니다] 단추가 뜬다.
  // 배정 전이면 그냥 읽기 전용 링크가 된다
  const url = location.origin + '/survey-view?b=' + id
    + (b && b.assignee_id ? '&s=' + b.assignee_id : '');
  const head = b ? `${fmtDate(b.wedding_date)} ${b.contractor_name || ''}`.trim() + ' 예식 설문' : '';
  const text = head ? `${head}\n${url}` : url;
  if (navigator.clipboard) navigator.clipboard.writeText(text);
  toast(surveyIds.has(id) ? '작가 공유용 설문 링크를 복사했어요 📋 (날짜·성함 포함)' : '설문 링크 복사 — 아직 고객이 설문 미작성 상태예요');
}

/* 알림톡 template 글자 → 사람이 읽는 이름.
   ⚠ 여기 없는 글자는 **코드가 그대로 화면에 나온다** (대표 2026-09-18 «저거 t 붙은거는 뭘 말하는거야?»
     — 「○○○ T」 라고만 떠 있었다). 새 템플릿을 만들면 여기도 같이 더한다.
   ⚠ S·T 는 **작가에게** 나가는 것이다. 이 카드에는 손님 것과 작가 것이 섞여 있는데,
     줄에 적히는 이름은 늘 계약자라 「작가」를 안 붙이면 손님에게 간 줄로 읽힌다.
   ⚠ 이름은 대표가 보시는 말로 적는다 — 서버(private.atk_name)와 글자가 조금 다르다.
     C·D·E 가 서버에선 「잔금안내·최종안내·링크안내」다. 뜻은 같고, 화면 쪽이 더 자세하다 */
const ATK_FAIL_NAME = { A: '계약안내', B: '한달전', C: '일주일전·잔금', D: '전날', E: '촬영본 안내', F: '입금확인', G: '촬영 설문', H: '보정완료', I: '수정완료',
  S: '작가 스케줄확인', T: '작가 설문안내' };
// 모르는 글자여도 「알림톡 X」로 읽히게 한다 — 글자 하나만 덩그러니 있으면 무엇인지 알 수가 없다
const atkName = (t) => ATK_FAIL_NAME[t] || ('알림톡 ' + (t || '?'));
const ATK_FAILCODE = { '3101': '발신프로필 오류', '3102': '카카오채널 친구 아님', '3103': '템플릿 불일치', '3104': '카카오톡 미사용자(번호 오류 등)', '3105': '미등록 템플릿', '3106': '메시지 타입 오류', '3107': '비활성/수신차단', '3108': '발송가능시간 외(08~20시)' };
const atkFailReason = (code) => (code ? (ATK_FAILCODE[code] || ('전달실패 코드 ' + code)) : '전달 실패');
/* 이 칸에는 **실패만** 온다 (대표 2026-10-15 «알림톡 발송 성공여부는 내부적으로 판단하고 실패 하는것만 알려줘»).
   성공(completed)은 서버가 거른다 — admin_alimtalk_log (20261015a).
   sent·delivered 가 오면 「보낸 지 1시간이 넘도록 결과가 안 온 것」 이다. 평소엔 3분 안에 갈린다.
   ⚠ 그건 실제로 갔을 수도 있다 — 「다시 보내기」 를 달지 않는다 (두 번 받으시게 된다) */
const ATK_STATUS = (s) => ({
  delivered: '<span style="color:#b9770e;font-weight:600">⏳ 결과 모름</span>',
  sent: '<span style="color:#b9770e;font-weight:600">⏳ 결과 모름</span>',
  failed: '<span style="color:#c0392b;font-weight:600">❌ 실패</span>',
  gaveup: '<span style="color:#c0392b;font-weight:600">❌ 실패</span>',
}[s] || esc(s || ''));
function renderAtkFail() {
  const card = $('card-atkfail');
  if (!card) return;
  const items = alimtalkFails || [];
  card.hidden = items.length === 0;
  $('dcAtkFail').textContent = items.length;
  if (!items.length) { $('listAtkFail').innerHTML = ''; return; }
  $('listAtkFail').innerHTML = items.map((f) => {
    const failed = f.status === 'failed' || f.status === 'gaveup';
    const detail = f.status === 'failed' ? '❌ ' + atkFailReason(f.fail_code)
      : f.status === 'gaveup' ? '발송 실패 (접수 안 됨)'
      : '보낸 지 1시간이 넘었는데 결과가 안 왔어요';
    return `
    <div class="dl-item overdue" data-id="${f.booking_id}">
      <div class="dl-main">
        <span class="dl-name">${esc(f.name || '-')} <b style="font-weight:600;color:var(--ink-soft)">${esc(atkName(f.template))}</b> ${ATK_STATUS(f.status)}</span>
        <span class="dl-meta">${esc(fmtDate(f.wedding_date))} · ${esc(detail)}</span>
      </div>
      <div class="dl-actions">
        ${failed ? `<button class="btn-sm atk-copytext" data-id="${f.booking_id}" data-tpl="${f.template}">📋 내용 복사</button>
        <button class="btn-sm btn-kakao-sm atk-resend" data-id="${f.booking_id}" data-tpl="${f.template}">다시 보내기</button>` : ''}
        <button class="btn-sm atk-dismiss" data-id="${f.booking_id}" data-tpl="${f.template}">✓ 확인</button>
      </div>
    </div>`;
  }).join('');
  $('listAtkFail').querySelectorAll('.atk-resend').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); resendFailed(btn.dataset.id, btn.dataset.tpl); }));
  $('listAtkFail').querySelectorAll('.atk-copytext').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); copyFailText(btn.dataset.id, btn.dataset.tpl); }));
  $('listAtkFail').querySelectorAll('.atk-dismiss').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); dismissFail(btn.dataset.id, btn.dataset.tpl); }));
  $('listAtkFail').querySelectorAll('.dl-main').forEach((m) =>
    m.addEventListener('click', () => openDetail(m.closest('.dl-item').dataset.id)));
}

async function resendFailed(id, tpl) {
  const b = allBookings.find((x) => x.id === id);
  if (!confirm(`${b ? b.contractor_name + '님께 ' : ''}"${atkName(tpl)}" 알림톡을 다시 보낼까요?`)) return;
  const { error } = await sb.rpc('admin_send_alimtalk', { p_booking_id: id, p_template: tpl });
  if (error) { alert('재발송 실패: ' + error.message); return; }
  alimtalkFails = alimtalkFails.filter((f) => !(f.booking_id === id && f.template === tpl));
  toast('다시 보냈어요. (1분 뒤 결과 자동 확인)');
  renderAtkFail();
}

// 실패 건 메시지 본문 복사 (수동 발송용) — 본문 + 내 예약 확인 링크
function copyFailText(id, tpl) {
  const f = (alimtalkFails || []).find((x) => x.booking_id === id && x.template === tpl);
  const portal = location.origin + '/portal?b=' + id;
  const body = (f && f.text) ? f.text : '';
  const text = (body ? body + '\n\n' : '') + '▶ 내 예약 확인하기\n' + portal;
  copySchedText(text, '메시지 내용을 복사했어요 — 고객에게 직접 보내세요 📋');
}

// 실패 내역 '확인'(숨김) — 개별 (확인 즉시 숨김, 별도 확인창 없음)
async function dismissFail(id, tpl) {
  const { error } = await sb.rpc('admin_dismiss_alimtalk_fail', { p_booking_id: id, p_template: tpl });
  if (error) { alert('처리 실패: ' + error.message); return; }
  alimtalkFails = (alimtalkFails || []).filter((x) => !(x.booking_id === id && x.template === tpl));
  renderAtkFail();
}
// 실패 내역 전체 '확인'(숨김)
async function dismissAllAtk() {
  if (!confirm('실패 내역을 전부 확인 처리할까요? (목록에서 사라집니다)')) return;
  const { error } = await sb.rpc('admin_dismiss_alimtalk_all');
  if (error) { alert('처리 실패: ' + error.message); return; }
  alimtalkFails = [];
  toast('전체 확인 처리했어요.');
  renderAtkFail();
}
if ($('atkDismissAll')) $('atkDismissAll').addEventListener('click', dismissAllAtk);

/* ===== 할 일 리마인더 (상단 배너) ===== */
function renderReminders() {
  const bar = $('reminderBar');
  if (!bar) return;
  const items = reminders || [];
  bar.hidden = items.length === 0;
  if ($('remCount')) $('remCount').textContent = items.length;
  if (!items.length) { $('reminderList').innerHTML = ''; return; }
  $('reminderList').innerHTML = items.map((r) => {
    /* 폰으로 나간 알림도 여기 남는다 (대표 2026-09-15 «홈에 내용이 공지처럼 바로 보였으면»).
       제목 앞에 그림이 붙어 오므로(🚨 배정 데이터 이상 …) 그걸 그대로 아이콘으로 쓰고
       제목에서는 뗀다 — 같은 그림이 두 번 보이면 지저분하다 */
    /* ⚠ 갈래가 «push:1a2b3c4d» 꼴이다 — 제목+내용 도장을 붙였다.
       admin_reminders 에 unique(kind, due_date, booking_id) 가 걸려 있어
       kind 를 'push' 로만 두면 하루에 한 줄밖에 못 들어간다. 그래서 **시작하는지**를 본다 */
    const isPush = String(r.kind || '').indexOf('push') === 0;
    const em = isPush ? (String(r.title || '').match(/^(\p{Extended_Pictographic}\uFE0F?)\s*/u) || null) : null;
    const title = em ? r.title.slice(em[0].length) : r.title;
    const ico = isPush ? (em ? em[1] : '🔔')
      : r.kind === 'staff_survey' ? '📋' : r.kind === 'survey_share' ? '📋' : '🗓';
    const openable = !!r.booking_id;
    // 작가에게 가는 톡은 «자동으로 나간다» — 설문은 매일 오전 10시 2분, 스케줄은 월요일 오전 10시.
    // 이 알림은 나가기 전에 미리 보여주는 것이다 (대표 2026-08-29). 그래서 단추가 둘이다.
    //   [지금 보내기]  — 10시를 기다리지 않고 바로
    //   [오늘은 안 보내기] — 그날(스케줄은 그 주) 자동을 막는다. 다음 날은 다시 정상
    const holdKind = r.kind === 'staff_survey' ? 'T' : r.kind === 'weekly_schedule' ? 'S' : '';
    const held = holdKind ? !!sendHold[holdKind] : false;
    const sendable = r.kind === 'staff_survey' ? '지금 보내기'
                   : r.kind === 'weekly_schedule' ? '지금 보내기' : '';
    // ⚠ 단추를 한 상자에 묶는다 — 안 묶으면 좁은 화면에서 아무 데서나 접힌다
    const acts = holdKind ? `
      <div class="rem-acts">
        ${held ? '' : `<button class="btn-sm btn-kakao-sm rem-send" data-id="${r.id}" data-kind="${esc(r.kind)}">${sendable}</button>`}
        <button class="btn-sm rem-hold" data-id="${r.id}" data-hold="${holdKind}" data-on="${held ? '0' : '1'}">${held ? '↩ 다시 보내기로' : '오늘은 안 보내기'}</button>
        <button class="btn-sm rem-dismiss" data-id="${r.id}">✓ 확인</button>
      </div>` : `
      <div class="rem-acts"><button class="btn-sm rem-dismiss" data-id="${r.id}">✓ 확인</button></div>`;
    return `
    <div class="reminder-item${held ? ' rem-held' : ''}" data-id="${r.id}">
      <span class="reminder-ico">${ico}</span>
      <div class="reminder-text${openable ? ' rem-open' : ''}"${openable ? ` data-bid="${r.booking_id}"` : ''}>
        <b>${esc(title)}</b>${r.body ? `<span>${esc(r.body)}</span>` : ''}
        ${held ? '<span class="rem-held-tag">오늘은 안 나갑니다</span>' : ''}
      </div>${acts}
    </div>`;
  }).join('');
  $('reminderList').querySelectorAll('.rem-send').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); sendReminderBatch(btn); }));
  $('reminderList').querySelectorAll('.rem-hold').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); toggleSendHold(btn); }));
  $('reminderList').querySelectorAll('.rem-dismiss').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); dismissReminder(btn.dataset.id); }));
  $('reminderList').querySelectorAll('.rem-open').forEach((el) =>
    el.addEventListener('click', () => openDetail(el.dataset.bid)));
}


/* ===== 오늘 자동 발송을 막기 / 다시 풀기 =====
   작가에게 가는 톡은 크론이 스스로 내보낸다. 이 단추는 그날 것만 막는다 — 끄는 게 아니다.
   내일이 되면 다시 정상으로 나간다. (대표 2026-08-29 «확인 후 발송 아니었나?») */
async function toggleSendHold(btn) {
  const kind = btn.dataset.hold;             // 'T' 설문 · 'S' 스케줄
  const on = btn.dataset.on === '1';
  const what = kind === 'T' ? '내일 예식 작가 설문 안내' : '이번 주 작가 스케줄 톡';
  if (on && !confirm(what + '를 보내지 않습니다.\n\n오늘 오전 10시에 나갈 것이 나가지 않습니다.\n내일은 다시 정상으로 나갑니다.')) return;

  btn.disabled = true;
  const { data, error } = await sb.rpc('admin_send_hold_set', { p_kind: kind, p_on: on });
  btn.disabled = false;
  if (error) { alert('처리 실패: ' + error.message); return; }

  sendHold[kind] = !!(data && data.held);
  renderReminders();
  toast(sendHold[kind] ? '오늘은 안 보냅니다' : '다시 보내기로 했습니다');
}

/* ===== '오늘 할 일'에서 알림톡 일괄 발송 =====
   10시를 기다리지 않고 지금 바로 보낸다. 자동으로도 나가지만, 손으로 먼저 보내면
   같은 표시(alimtalk_sent 의 'T:<작가ID>')를 남기므로 10시에 또 가지 않는다.
   한 명씩 순서대로 보내고, 중간에 실패해도 나머지는 계속 보낸 뒤 결과를 알려준다. */
async function sendReminderBatch(btn) {
  const kind = btn.dataset.kind;
  const isSurvey = kind === 'staff_survey';
  const rpcList = isSurvey ? 'admin_staff_survey_targets' : 'admin_staff_check_targets';
  const { data, error } = await sb.rpc(rpcList);
  if (error) { alert('대상을 불러오지 못했습니다.\n' + error.message); return; }

  let list = (Array.isArray(data) ? data : []).filter((x) => x.has_phone);
  if (isSurvey) list = list.filter((x) => !x.sent);        // 이미 보낸 건 제외
  if (!list.length) {
    alert(isSurvey ? '보낼 대상이 없습니다. (이미 다 보냈거나 배정·연락처가 없습니다)'
                   : '보낼 대상이 없습니다. (모두 확인했거나 연락처가 없습니다)');
    return;
  }

  const lines = isSurvey
    ? list.map((x) => '· ' + x.staff_name + ' (' + x.role + ') — ' + x.line + (x.has_survey ? '' : ' ※설문 미작성'))
    : list.map((x) => '· ' + x.staff_name + ' — 미확인 ' + x.unchecked + '건');
  if (!confirm((isSurvey ? '내일 예식 담당 작가에게 설문 안내를 보냅니다.' : '작가에게 스케줄 확인 톡을 보냅니다.')
    + '\n\n' + lines.join('\n'))) return;

  btn.disabled = true;
  const before = btn.textContent;
  let ok = 0; const failed = [];
  for (const x of list) {
    btn.textContent = '보내는 중 ' + (ok + failed.length + 1) + '/' + list.length;
    const res = isSurvey
      ? await sb.rpc('admin_send_staff_survey', { p_booking_id: x.booking_id, p_staff_id: x.staff_id })
      : await sb.rpc('admin_send_staff_check', { p_staff_id: x.id });
    if (res.error) failed.push(x.staff_name + ' (' + res.error.message + ')'); else ok++;
  }
  btn.disabled = false;
  btn.textContent = before;

  if (failed.length) alert('보냄 ' + ok + '건 / 실패 ' + failed.length + '건\n\n' + failed.join('\n'));
  else { toast(ok + '건 보냈습니다'); await dismissReminder(btn.dataset.id); }
}

async function dismissReminder(id) {
  const { error } = await sb.rpc('admin_reminder_dismiss', { p_id: id });
  if (error) { alert('처리 실패: ' + error.message); return; }
  reminders = (reminders || []).filter((r) => r.id !== id);
  renderReminders();
}

async function dismissAllReminders() {
  if (!confirm('할 일 알림을 전부 확인 처리할까요? (배너에서 사라집니다)')) return;
  const { error } = await sb.rpc('admin_reminders_dismiss_all');
  if (error) { alert('처리 실패: ' + error.message); return; }
  reminders = [];
  renderReminders();
}
if ($('remDismissAll')) $('remDismissAll').addEventListener('click', dismissAllReminders);

/* ===== 🚨 작가 미배정 — 한 달 안 예식 (대표 2026-10-31 «일주일전 미배정 알림 강하게 줘라» → «한달 전부터 알려줘») =====
   모든 탭 맨 위 빨간 칸. 「할 일」 배너와 달리 확인 단추가 없다 — 지울 수 있으면 지나친다.
   배정하면 저절로 빠지고, 다 차면 칸이 통째로 사라진다.
   · 일주일 안 것은 남은 날 딱지를 빨갛게 채우고, 그 밖은 테두리만 — 가까울수록 세게 (폰 알림도 일주일 안은 저녁에 한 번 더)
   · 고르는 기준은 캘린더·날짜 카드와 같다 (취소 아님 + 계약금 확인). 폰 알림(DB unassigned_soon)도 같다
   · 2인 촬영은 서브가 비어도 잡는다 — 다가오는 예식에서 아무 표시가 안 나던 자리다
   · 줄을 누르면 예약이 열린다. 거기서 작가를 고르고 「확인」 */
function renderUnasg() {
  const bar = $('unasgBar');
  if (!bar) return;
  const t = startOfToday();
  const end = new Date(t); end.setDate(end.getDate() + 30);
  const items = allBookings.filter((b) => {
    const d = wDate(b);
    return d && d >= t && d <= end && notCancelled(b) && b.deposit_paid
      && (!b.assignee_id || (b.photographer === '2인 촬영' && !b.sub_assignee_id));
  }).sort((a, b) => (wDate(a) - wDate(b)) || String(a.wedding_time || '').localeCompare(String(b.wedding_time || '')));
  bar.hidden = items.length === 0;
  if ($('unasgCount')) $('unasgCount').textContent = items.length;
  if (!items.length) { $('unasgList').innerHTML = ''; return; }
  $('unasgList').innerHTML = items.map((b) => {
    const d = wDate(b);
    const left = Math.round((d - t) / 86400000);
    const need = !b.assignee_id
      ? (b.photographer === '2인 촬영' && !b.sub_assignee_id ? '메인·서브 없음' : '메인 없음')
      : '서브 없음';
    return `<button type="button" class="unasg-row" data-id="${esc(b.id)}">
      <span class="unasg-d${left > 7 ? ' far' : ''}">${left === 0 ? '오늘' : 'D-' + left}</span>
      <span class="unasg-w"><b>${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]}) ${esc(kTimeShort(b.wedding_time))}</b>
        <span>${esc(String(b.wedding_venue || '').trim() || '예식장 미정')}${b.contractor_name ? ' · ' + esc(b.contractor_name) : ''}</span></span>
      <span class="unasg-need">${need}</span><i aria-hidden="true">›</i>
    </button>`;
  }).join('');
  $('unasgList').querySelectorAll('.unasg-row').forEach((row) =>
    row.addEventListener('click', () => openDetail(row.dataset.id)));
}

/* ===== 📸 오늘 예식 (대표 2026-10-09 «관리자 홈에 오늘 예식 정보를 띄워줬음 좋겠엉») =====
   예식 날 아침에 「오늘 누가 어디로 가나」 를 홈 맨 위에서 본다.
   「다가오는 예식」 에도 오늘 것이 있지만, 폰에서는 왼쪽 칸(신규·미입금·작가비·미확인) 밑으로
   밀려 한참 내려가야 보였다.
   · 고르는 기준은 캘린더·날짜 카드와 같다 (dayItems — 취소 아님 + 계약금 확인).
     기준이 둘이면 캘린더의 「4건」 과 여기 숫자가 어긋난다
   · 번호는 눌러서 바로 건다. 이름 옆에 번호 — 작가 캘린더 예식 줄과 같은 모양
     (대표 «신랑 ○○○ 연락처 / 이름옆에 연락처오게»). 작가 번호도 적는다 —
     「작가님이 안 보여요」 전화를 받으면 제일 먼저 거는 번호다
   · 예식이 없는 날은 카드를 통째로 접는다 (이벤트·작가비 카드와 같다)
   · 머리를 누르면 접힌다. 접은 것은 **그날만** 기억한다 — 다음 예식 날 아침엔 펴져 있어야 한다
   ⚠ 폰에 켜 둔 채 날이 바뀌면 어제 것이 「오늘」 로 남는다. 머리에 날짜를 적고,
     돌아왔을 때 날이 바뀌었으면 새로 받는다 (파일 맨 아래) */
const TODAY_SHUT_KEY = 'otb_today_shut';
let todayDrawn = '';      // 마지막으로 그린 날 YYYY-MM-DD
let todayShutDay = (() => { try { return localStorage.getItem(TODAY_SHUT_KEY) || ''; } catch (_) { return ''; } })();
const dayKeyOf = (d) => `${d.getFullYear()}-${dPad(d.getMonth() + 1)}-${dPad(d.getDate())}`;
const todayStale = () => !!todayDrawn && todayDrawn !== dayKeyOf(startOfToday());

function renderToday() {
  const card = $('card-today');
  const box = $('listToday');
  if (!card || !box) return;
  const t = startOfToday();
  todayDrawn = dayKeyOf(t);
  const items = dayItems(t.getFullYear(), t.getMonth(), t.getDate());
  card.hidden = items.length === 0;
  if ($('dcToday')) $('dcToday').textContent = items.length;
  if ($('todayDate')) $('todayDate').textContent = `${ymdDot(t)}(${WD[t.getDay()]})`;
  const shut = todayShutDay === todayDrawn;
  if ($('todayToggle')) $('todayToggle').setAttribute('aria-expanded', String(!shut));
  box.hidden = shut;
  if (!items.length) { box.innerHTML = ''; return; }

  /* 거는 쪽은 숫자만, 보이는 쪽은 하이픈을 넣어. 번호가 없으면 아무것도 안 붙인다.
     ⚠ 앞의 띄어쓰기 하나가 「여기서는 줄을 바꿔도 된다」 는 자리다. 이름(tdy-n)은 통째로 붙여 두고,
       폰에서 모자라면 번호만 아랫줄로 내려간다 — 이름이 가운데서 잘리면 못 읽는다 */
  const tel = (p) => {
    const dial = String(p || '').replace(/[^0-9+]/g, '');
    return dial ? ` <a class="tdy-tel" href="tel:${esc(dial)}">${esc(fmtPhone(p))}</a>` : '';
  };
  const guest = (role, name, phone) => (name && String(name).trim()
    ? `<span class="tdy-p"><span class="tdy-n"><i>${role}</i>${esc(name)}</span>${tel(phone)}</span>` : '');
  // 작가는 딱지 색을 달리한다 — 손님 번호와 작가 번호를 헷갈려 걸면 안 된다
  const crewOf = (role, id) => {
    if (!id) return `<span class="tdy-p staff"><span class="tdy-n"><i>${role}</i><span class="dchip warn">미배정</span></span></span>`;
    const s = staffMap[id];
    return `<span class="tdy-p staff"><span class="tdy-n"><i>${role}</i><b style="color:${staffColor(id)}">● ${
      esc(s ? s.name : '(알 수 없는 작가)')}</b></span>${tel(s && s.phone)}</span>`;
  };
  // 옵션 딱지 — 2인은 그날 판이 제일 크게 달라지고, 지정은 돈을 받은 약속이다
  // ⚠ 직접 넣은 옵션 이름이 글자가 아닐 수도 있다 (jsonb) — String 으로 감싸 본다
  const optCls = (o) => (o === '2인' ? ' two'
    : (o === '지정' || o === '대표지정') ? ' pin'
    : String(o).indexOf('지정 ') === 0 ? ' pinx' : '');

  box.innerHTML = items.map((b) => {
    // 서브는 2인 촬영일 때만. 옵션을 되돌린 자국으로 서브가 남아 있어도 안 보인다 (다가오는 예식과 같다)
    const crew = crewOf('메인', b.assignee_id)
      + (b.photographer === '2인 촬영' ? crewOf('서브', b.sub_assignee_id) : '');
    // 신랑·신부가 비어 있는 옛 예약은 계약자로 (날짜 카드와 같은 규칙)
    const couple = guest('신랑', b.groom_name, b.groom_phone) + guest('신부', b.bride_name, b.bride_phone)
      || guest('계약자', b.contractor_name || '-', b.contractor_phone);
    const pkg = b.package ? String(b.package).replace('(데이터형)', '') : '';
    const opts = bookingOpts(b);
    const venue = String(b.wedding_venue || '').trim();
    const foot = (pkg ? `<b>${esc(pkg)}</b>` : '')
      + opts.map((o) => `<span class="tdy-opt${optCls(o)}">${esc(o)}</span>`).join('')
      + (b.balance_paid ? '' : '<span class="dchip bal">잔금 미입금</span>');
    return `<div class="tdy-row" data-id="${esc(b.id)}">
      <p class="tdy-v"><b class="tdy-time">${esc(kTimeShort(b.wedding_time) || '시간 미정')}</b>${esc(venue || '-')}${venue
        ? `<a class="tdy-map" href="https://map.naver.com/p/search/${esc(encodeURIComponent(venue))}" target="_blank" rel="noopener">길찾기</a>`
        : ''}</p>
      <div class="tdy-ppl"><div class="tdy-grp">${crew}</div><div class="tdy-grp">${couple}</div></div>
      ${foot ? `<div class="tdy-foot">${foot}</div>` : ''}
    </div>`;
  }).join('');
  box.querySelectorAll('.tdy-row').forEach((row) => row.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;       // 번호·길찾기는 제 일만 한다 — 상세를 같이 열지 않는다
    openDetail(row.dataset.id);
  }));
}
function toggleToday() {
  const shut = todayShutDay !== todayDrawn;  // 지금 펴 있으면 → 접는다
  todayShutDay = shut ? todayDrawn : '';
  try {
    if (shut) localStorage.setItem(TODAY_SHUT_KEY, todayDrawn);
    else localStorage.removeItem(TODAY_SHUT_KEY);
  } catch (_) { /* 저장이 막힌 기기도 이번 화면에서는 접힌다 */ }
  renderToday();
}
if ($('todayToggle')) $('todayToggle').addEventListener('click', toggleToday);

function renderDashboard() {
  if (!$('tab-dashboard')) return;
  try { renderUnasg(); } catch (e) { console.error('미배정', e); }
  renderAtkFail();
  renderHomeStats();          // 홈의 「한눈에」 — 늦게 와도 되니 기다리지 않는다
  // 맨 위 「📸 오늘 예식」. ⚠ 여기서 터져도 아래 카드(신규·미입금·작가비…)는 그려져야 한다
  try { renderToday(); } catch (e) { console.error('오늘 예식', e); }
  const today = startOfToday();

  // 🔔 신규 예약 (계약안내 보내기 전)
  const news = allBookings.filter((b) => b.status === '신규' && !(b.alimtalk_sent && b.alimtalk_sent.A))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  $('dcNew').textContent = news.length;
  $('listNew').innerHTML = news.length
    ? news.slice(0, 40).map((b) => { const sw = pinSwapHtml(b); return `
      <div class="dl-item${sw ? ' has-sw' : ''}" data-id="${b.id}">
        <div class="dl-main">
          <span class="dl-name">${esc(b.contractor_name || '-')}${phBadge(b)}</span>
          <span class="dl-meta">${esc(fmtDate(b.wedding_date))} · ${esc(b.wedding_venue || '-')} · ${esc(won(b.total_price))}</span>
        </div>
        <div class="dl-actions">
          <button class="btn-sm btn-kakao-sm" data-send="${b.id}" data-tpl="A">계약안내 전송</button>
        </div>${sw}
      </div>`; }).join('')
    : '<p class="dash-empty">새 예약이 없어요.</p>';

  // 📅 다가오는 예식 (오늘 ~ 일주일)
  const in7 = new Date(today); in7.setDate(in7.getDate() + 7);
  const upcoming = allBookings.filter((b) => { const d = wDate(b); return d && d >= today && d <= in7 && b.status === '확정'; })
    .sort((a, b) => wDate(a) - wDate(b));
  $('dcUpcoming').textContent = upcoming.length;
  // 작가 확인 여부 맵 (admin_unconfirmed: main_ok/sub_ok)
  const confMap = {};
  allUnconfirmed.forEach((u) => { confMap[u.booking_id] = u; });
  $('listUpcoming').innerHTML = upcoming.length
    ? groupByDate(upcoming, (b) => {
      const d = wDate(b);
      const dleft = Math.round((d - today) / 86400000);
      const dtag = dleft === 0 ? '오늘' : 'D-' + dleft;
      const mainSent = !!b.check_sent_at;
      const subSent = !!b.sub_check_sent_at;
      const needsSub = b.photographer === '2인 촬영' && !!b.sub_assignee_id;
      // 2인 촬영이면 서브작가도 함께 보여준다 (대표 요청) — 누가 같이 가는지 목록에서 바로 보이게
      const asgBadge = b.assignee_id
        ? `<span class="dl-asgs">
             <span class="dl-asg" style="color:${staffColor(b.assignee_id)}">● ${esc(staffName(b.assignee_id))}</span>
             ${needsSub ? `<span class="dl-asg sub" style="color:${staffColor(b.sub_assignee_id)}">＋ ${esc(staffName(b.sub_assignee_id))}</span>` : ''}
             ${b.photographer === '2인 촬영' && !b.sub_assignee_id ? '<span class="dl-asg none">서브 미배정</span>' : ''}
           </span>`
        : '<span class="dl-asg none">미배정</span>';
      const conf = confMap[b.id];
      const mainOk = !!(conf && conf.main_ok);
      const subOk = !!(conf && conf.sub_ok);
      const roleFlag = (sent, ok, role) => ok
        ? `<span class="chk-confirmed">${role} 확인 ✓</span>`
        : (sent ? '<span class="chk-sentflag">보냄 ✓</span>' : '');
      // 설문 복사는 첫 줄 오른쪽 끝에 붙인다 — 아래로 한 줄 더 내려가지 않게 (대표 요청)
      const svCopyBtn = (x) => `<button class="btn-sm sv-copy${surveyIds.has(x.id) ? '' : ' muted'}" data-id="${x.id}">${surveyIds.has(x.id) ? '설문 복사' : '설문 복사(미작성)'}</button>`;
      return `
      <div class="dl-item soon" data-id="${b.id}">
        <div class="dl-main">
          <div class="dl-toprow">
            <span class="dl-name">${esc(b.contractor_name || '-')}${phBadge(b)} <span class="dday">${dtag}</span></span>
            ${asgBadge}
          </div>
          <span class="dl-meta">${esc(fmtDate(b.wedding_date))} ${esc(kTimeShort(b.wedding_time))} · ${esc(b.wedding_venue || '-')}</span>
        </div>
        <div class="dl-actions">
          ${b.assignee_id
            ? `<div class="chk-rolerow">
                 <button class="btn-sm btn-kakao-sm chk-share" data-id="${b.id}" data-staff="${b.assignee_id}" data-role="메인">${needsSub ? '메인 공유' : '공유'}</button>
                 ${roleFlag(mainSent, mainOk, '메인')}
                 ${svCopyBtn(b)}
               </div>
               ${needsSub ? `<div class="chk-rolerow">
                 <button class="btn-sm btn-kakao-sm chk-share" data-id="${b.id}" data-staff="${b.sub_assignee_id}" data-role="서브">서브 공유</button>
                 ${roleFlag(subSent, subOk, '서브')}
               </div>` : ''}`
            : `<div class="chk-rolerow"><span class="dl-na">작가 미배정</span>${svCopyBtn(b)}</div>`}
        </div>
      </div>`;
    })
    : '<p class="dash-empty">일주일 내 예식이 없어요.</p>';

  // 💳 미입금 (계약금 / 잔금)
  const byDate = (a, b) => (wDate(a) || 0) - (wDate(b) || 0);
  // 계약금 미입금: 계약안내(A) 보낸 뒤 ~ 입금 확인 전 ('미입금'으로 분류한 건은 팔로업 목록에서 제외)
  const depUnpaid = allBookings.filter((b) => b.alimtalk_sent && b.alimtalk_sent.A && !b.deposit_paid && notCancelled(b) && b.status !== '미입금').sort(byDate);
  // 잔금 미입금: 잔금안내(C) 보낸 뒤 ~ 입금 확인 전.
  // ⚠ C 를 시스템이 안 보낸 예약도 예식이 일주일 안(오늘 포함)이거나 이미 지났으면 같이 올린다 (대표 2026-11-29
  //   «오늘 ○○○는 잔금 입금 안했는데 왜 미입금 내역에 안뜰까?»). 늦게 확정돼 안내 날을 놓치고 대표가 카톡으로 직접
  //   보낸 예약은 C 기록이 없어서, 「C 보냄」만 보면 영영 안 뜬다. 예식이 먼 것은 C 날(7일 전)이 와야 뜬다.
  //   계약금부터 안 낸 예약은 위 계약금 칸에 이미 있으니 여기엔 또 안 올린다 (C 를 보낸 것은 예전 그대로)
  const balSoon = new Date(); balSoon.setHours(0, 0, 0, 0); balSoon.setDate(balSoon.getDate() + 7);
  const balUnpaid = allBookings.filter((b) => !b.balance_paid && notCancelled(b) && b.status !== '미입금'
    && ((b.alimtalk_sent && b.alimtalk_sent.C) || (b.deposit_paid && wDate(b) && wDate(b) <= balSoon))).sort(byDate);
  const nowMs = Date.now();
  const unpaidItem = (b, kind) => {
    const amt = kind === 'deposit' ? won(10) : (effBalance(b) != null ? won(effBalance(b)) : '-');
    const sent = b.alimtalk_sent && b.alimtalk_sent[kind === 'deposit' ? 'A' : 'C'];
    const days = sent ? Math.floor((nowMs - new Date(sent).getTime()) / 86400000) : 0;
    const overdue = days >= 5;
    return `
    <div class="dl-item${overdue ? ' overdue' : ''}" data-id="${b.id}">
      <div class="dl-main">
        <span class="dl-name">${esc(b.contractor_name || '-')}${phBadge(b)}${overdue ? ` <span class="od-badge">⚠️ ${days}일 미입금</span>` : ''}</span>
        <span class="dl-meta">${esc(fmtDate(b.wedding_date))} · ${esc(b.wedding_venue || '-')} · ${kind === 'deposit' ? '계약금' : '잔금'} ${esc(amt)}</span>
      </div>
      <div class="dl-actions">
        <button class="btn-sm dl-paid" data-id="${b.id}" data-pay="${kind}">${kind === 'deposit' ? '계약금 확인' : '잔금 확인'}</button>
        ${overdue && kind === 'deposit' ? `<button class="btn-sm od-unpaid" data-id="${b.id}">미입금 처리</button>` : ''}
        ${overdue && kind === 'deposit' ? `<button class="btn-sm od-cancel" data-id="${b.id}">예약 취소</button>` : ''}
      </div>
    </div>`;
  };
  $('dcUnpaid').textContent = depUnpaid.length + balUnpaid.length;
  // 선택 탭이 비어 있고 다른 탭에 미입금이 있으면 그 탭을 우선 표시
  let activeTab = unpaidTab;
  if (activeTab === 'deposit' && depUnpaid.length === 0 && balUnpaid.length > 0) activeTab = 'balance';
  else if (activeTab === 'balance' && balUnpaid.length === 0 && depUnpaid.length > 0) activeTab = 'deposit';
  const activeUnpaid = activeTab === 'balance' ? balUnpaid : depUnpaid;
  // 단추는 목록 바깥 칸에 그린다 — 목록이 그 안에서 굴러가도 늘 보인다
  // (대표 2026-10-12 «계약금 잔금은 고정되게 해줘 스크롤내리면 카드들이 잔금인지 계약금인지 알기가 어렵네»)
  $('unpaidTabs').innerHTML =
    `<button class="upt${activeTab === 'deposit' ? ' active' : ''}" data-upt="deposit">계약금 ${depUnpaid.length}</button>
    <button class="upt${activeTab === 'balance' ? ' active' : ''}" data-upt="balance">잔금 ${balUnpaid.length}</button>`;
  $('listUnpaid').innerHTML = activeUnpaid.length
    ? activeUnpaid.slice(0, 40).map((b) => unpaidItem(b, activeTab)).join('')
    : '<p class="dash-empty sm">없음</p>';

  // ⬇️ 다운로드 링크 필요 (예식 당일·이후 + E 미발송)
  const endToday = new Date(today); endToday.setHours(23, 59, 59, 999);
  const needDl = allBookings.filter((b) => { const d = wDate(b); return d && d <= endToday && !(b.alimtalk_sent && b.alimtalk_sent.E) && notCancelled(b) && b.status !== '미입금'; })
    .sort((a, b) => wDate(b) - wDate(a));
  $('dcDownload').textContent = needDl.length;
  $('listDownload').innerHTML = needDl.length
    ? groupByDate(needDl.slice(0, 40), (b) => {
        const dlrow = b.balance_paid
          ? `<div class="dl-dlrow">
               <input type="text" class="dl-link" data-id="${b.id}" placeholder="다운로드 링크 붙여넣기" value="${esc(b.download_link || '')}" />
               <button class="btn-sm dl-save" data-id="${b.id}">저장</button>
               <button class="btn-sm dbx-row-btn" data-id="${b.id}">📦 드롭박스</button>
               <button class="btn-sm btn-kakao-sm" data-send="${b.id}" data-tpl="E">카톡 전송</button>
             </div>
             <div class="dbx-box" data-id="${b.id}"></div>`
          : `<div class="dl-dlrow dl-blocked">
               <span class="dl-blocked-msg">🔒 잔금 입금 확인 후 링크 입력 가능</span>
               <button class="btn-sm dl-paid" data-id="${b.id}" data-pay="balance">잔금 확인</button>
             </div>`;
        return `
      <div class="dl-item dl-download" data-id="${b.id}">
        <div class="dl-main">
          <span class="dl-name">${esc(b.contractor_name || '-')}${phBadge(b)}</span>
          <span class="dl-meta">${esc(fmtDate(b.wedding_date))} · ${esc(b.wedding_venue || '-')}</span>
        </div>
        ${dlrow}
      </div>`;
      })
    : '<p class="dash-empty">모두 처리됐어요 👍</p>';

  /* 🧑‍🎨 작가 미확인 (30일 내) — 두 가지를 나눠 본다 (대표 요청 2026-08-28).
       ① 월요일 체크 : 배정받고 누르는 참석·도착·옵션
       ② 설문 확인   : 예식 하루 전 설문 톡을 받고 누르는 것
     ⚠ 설문 쪽은 «톡을 보낸 사람» 만 센다. 안 보낸 것까지 세면 다음 달 예식이 전부 벌겋게 뜬다.
        월요일 체크 쪽은 예전 기준을 그대로 둔다 — 지금 보고 계신 줄이 사라지면 안 된다 */
  const unconfRow = (u, who, late) => `<div class="dl-item${late ? ' late' : ''}" data-id="${u.booking_id}">
        <div class="dl-main">
          <span class="dl-name">${esc(u.contractor_name || '-')}${late ? `<span class="lateb">${esc(late)}</span>` : ''}</span>
          <span class="dl-meta">${esc(fmtDate(u.wedding_date))} ${esc(kTimeShort(u.wedding_time))} · ${esc(u.wedding_venue || '-')} · <span class="unconf-who">${esc(who.join(', ') || '미확인')}</span></span>
        </div>
      </div>`;
  const unconfDraw = (cntId, listId, rows, empty) => {
    if ($(cntId)) $(cntId).textContent = rows.length;
    if ($(listId)) $(listId).innerHTML = rows.length
      ? rows.slice(0, 40).map(([u, who, late]) => unconfRow(u, who, late)).join('')
      : `<p class="dash-empty">${empty}</p>`;
  };

  /* 보낸 지 하루가 넘도록 안 누른 것 (대표 2026-09-08
       «하루이상 확인이 안되는거는 홈에서 알려줘»)
     ⚠ 예식이 코앞인지가 아니라 **보낸 지 얼마나 됐나**로 잰다. 대표가 물으신 것은
       「내가 준 지 하루가 지났는데 아직도 안 봤나」 이지 「예식이 며칠 남았나」가 아니다.
     ⚠ 시간은 서버가 센다(admin_assign_ack 의 *_hrs). 브라우저 시계로 재면
       기기 시계가 틀어진 만큼 어긋난다 */
  const lateWord = (u) => {
    const a = assignAck[u.booking_id];
    if (!a) return '';
    const h = Math.max(Number(a.main_hrs) || 0, Number(a.sub_hrs) || 0);
    if (h < 24) return '';
    const d = Math.floor(h / 24);
    return d >= 1 ? `${d}일째 확인 없음` : '';
  };

  /* ③ 배정 확인 — 배정 알림을 읽었나 (대표 2026-08-31
       «이거 배정을 작가가 확인했다는 사실을 나는 어디서 알 수 있나?»)
     ⚠ 알림이 **간 사람만** 센다. 배정 알림은 2026-08-31 부터 나므로 그 전 배정은 여기 안 뜬다.
     ⚠ 「봤다」이지 「하겠다」가 아니다 — 진짜 확답은 월요일 체크다. 묶음을 따로 두는 까닭이다 */
  const unconfAs = allUnconfirmed
    .filter((u) => (u.main_as_sent && !u.main_as_ok) || (u.sub_as_sent && !u.sub_as_ok))
    .map((u) => {
      const who = [];
      if (u.main_as_sent && !u.main_as_ok && u.assignee_id) who.push('메인 ' + staffName(u.assignee_id));
      if (u.sub_as_sent && !u.sub_as_ok && u.sub_assignee_id) who.push('서브 ' + staffName(u.sub_assignee_id));
      return [u, who, lateWord(u)];
    })
    // 오래 묵은 것을 위로 (대표 2026-09-08). 아래로 밀리면 못 보신다
    .sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
  unconfDraw('dcUnconfAs', 'listUnconfAs', unconfAs, '배정을 모두 확인했어요 👍');
  /* 확인한 지 하루가 안 된 것은 그 아래에 ✓ 확인함 으로 남긴다 (대표 2026-12-06
       «지정 들어간건 홈에 배정확인이 안뜨네?» → «응 하루만 보이게 해줘»).
     지정 예약은 접수와 동시에 배정·알림이 가서, 계약금을 확인하실 즈음엔 작가가 이미 눌러 둔 일이 많다 —
     그러면 이 칸에 한 번도 안 떠서 「안 간 건가?」 로 보였다.
     ⚠ 칸 옆 숫자는 그대로 **안 누른 것만** 센다. 확인한 것까지 세면 할 일이 남은 것처럼 보인다
     ⚠ 하루는 서버가 센다(admin_assign_ack 의 *_seen_hrs) — 브라우저 시계로 재지 않는다
     ⚠ 한 사람이라도 아직이면 위(미확인)에 있다. 여기는 남은 사람이 없는 예식만 */
  const seenWho = (u) => {
    const a = assignAck[u.booking_id];
    if (!a) return [];
    const fresh = (h) => h != null && Number(h) < 24;
    const who = [];
    if (u.assignee_id && a.main_ok && fresh(a.main_seen_hrs))
      who.push('메인 ' + staffName(u.assignee_id) + (a.main_at ? ' ' + a.main_at : ''));
    if (u.sub_assignee_id && a.sub_ok && fresh(a.sub_seen_hrs))
      who.push('서브 ' + staffName(u.sub_assignee_id) + (a.sub_at ? ' ' + a.sub_at : ''));
    return who;
  };
  const asIds = new Set(unconfAs.map(([u]) => u.booking_id));
  const seenAs = allUnconfirmed
    .filter((u) => !asIds.has(u.booking_id))
    .map((u) => [u, seenWho(u)])
    .filter(([, who]) => who.length);
  if (seenAs.length && $('listUnconfAs')) {
    $('listUnconfAs').insertAdjacentHTML('beforeend', seenAs.slice(0, 40).map(([u, who]) =>
      `<div class="dl-item seen" data-id="${u.booking_id}">
        <div class="dl-main">
          <span class="dl-name">${esc(u.contractor_name || '-')}<span class="ackm ok">✓ 확인함</span></span>
          <span class="dl-meta">${esc(fmtDate(u.wedding_date))} ${esc(kTimeShort(u.wedding_time))} · ${esc(u.wedding_venue || '-')} · ${who.map((w) => `<span class="seen-who">${esc(w)}</span>`).join(', ')}</span>
        </div>
      </div>`).join(''));
  }
  /* 하루 넘은 것이 있으면 칸 이름 옆 숫자를 붉게 (대표 «홈에서 알려줘»).
     ⚠ 그 칸을 안 열고 있어도 보여야 한다 — 숫자만으로도 눈에 들어오게 */
  {
    const n = unconfAs.filter((x) => x[2]).length;
    const el = $('dcUnconfAs');
    if (el) {
      el.classList.toggle('late', n > 0);
      el.title = n > 0 ? `${n}건이 하루 넘게 확인되지 않았습니다` : '';
    }
  }

  /* ⚠ **보낸 것만 센다.** 2026-08-31 대표 «저거 ○○○이 왜 월요일체크에 들어가 있나?» —
       배정만 하고 월요일 체크는 안 나간 예식이 여기 떴다. 작가님이 안 한 게 아니라
       받은 적이 없는 것이다.
     전에는 바깥 울타리(admin_unconfirmed 의 where)가 대신 막아주고 있었는데,
     배정 알림을 «보낸 것» 에 넣으면서 그 울타리가 넓어져 뚫렸다.
     묶음마다 제 «보냈나» 를 봐야 한다 — 설문·배정 쪽은 처음부터 그랬다 */
  const unconf = allUnconfirmed
    .filter((u) => (u.main_chk_sent && !u.main_ok) || (u.sub_chk_sent && !u.sub_ok))
    .map((u) => {
      const who = [];
      if (u.main_chk_sent && !u.main_ok && u.assignee_id) who.push('메인 ' + staffName(u.assignee_id));
      if (u.sub_chk_sent && !u.sub_ok && u.sub_assignee_id) who.push('서브 ' + staffName(u.sub_assignee_id));
      return [u, who];
    });
  unconfDraw('dcUnconf', 'listUnconf', unconf, '모두 확인됐어요 👍');

  const unconfSv = allUnconfirmed
    .filter((u) => (u.main_sv_sent && !u.main_sv_ok) || (u.sub_sv_sent && !u.sub_sv_ok))
    .map((u) => {
      const who = [];
      if (u.main_sv_sent && !u.main_sv_ok && u.assignee_id) who.push('메인 ' + staffName(u.assignee_id));
      if (u.sub_sv_sent && !u.sub_sv_ok && u.sub_assignee_id) who.push('서브 ' + staffName(u.sub_assignee_id));
      return [u, who];
    });
  unconfDraw('dcUnconfSv', 'listUnconfSv', unconfSv, '설문도 모두 확인됐어요 👍');

  bindDashEvents();
  renderCalendar();
  renderSchedule();
}

function bindDashEvents() {
  // 미입금 탭(계약금/잔금)
  // 단추는 목록 바깥 칸에 있다. 바꾸면 새 목록을 맨 위부터 보인다 — 내려 둔 자리가 남으면 첫 줄을 못 본다
  document.querySelectorAll('#unpaidTabs .upt').forEach((btn) =>
    btn.addEventListener('click', () => { unpaidTab = btn.dataset.upt; renderDashboard(); $('listUnpaid').scrollTop = 0; })
  );
  /* 「메인 체크」·「서브 체크」 단추는 뺐다 (대표 2026-08-31
     «다가오는 예식 체크 버튼은 필요없는거 같고 공유만 하나 넣어줘»).
     월요일 아침 알림톡이 알아서 나가므로 손으로 보낼 일이 거의 없다.
     ⚠ copyCheckLink 자체는 살아 있다 — 예약 상세의 `.chk-link` 가 아직 쓴다 */
  // 작가 체크 링크 카톡 공유(공유 시트 + 보냄 표시)
  document.querySelectorAll('#tab-dashboard .chk-share').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); shareCheckLink(btn.dataset.id, btn.dataset.staff, `${btn.dataset.role} 작가(${staffName(btn.dataset.staff)})`, btn.dataset.role); })
  );
  // 작가 공유용 설문 링크 복사
  document.querySelectorAll('#tab-dashboard .sv-copy').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); copySurveyShare(btn.dataset.id); })
  );
  // 항목(이름/메타) 클릭 → 상세
  document.querySelectorAll('#tab-dashboard .dl-main').forEach((m) =>
    m.addEventListener('click', () => openDetail(m.closest('.dl-item').dataset.id))
  );
  bindPinSwap();        // 지정 작가님의 그날 다른 예식 — 「바꾸기」
  // 카톡 전송
  document.querySelectorAll('#tab-dashboard [data-send]').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); sendAlimtalk(btn.dataset.send, btn.dataset.tpl); })
  );
  // 5일+ 미입금 → '미입금'으로 분류 (취소와 달리 기록·목록 유지, 미입금 탭으로 이동)
  document.querySelectorAll('#tab-dashboard .od-unpaid').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); markUnpaid(btn.dataset.id); })
  );
  // 5일+ 미입금 → 예약 취소
  document.querySelectorAll('#tab-dashboard .od-cancel').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); cancelBooking(btn.dataset.id); })
  );
  // 입금 확인 (계약금/잔금)
  document.querySelectorAll('#tab-dashboard .dl-paid').forEach((btn) =>
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const kind = btn.dataset.pay;
      const fn = kind === 'balance' ? 'admin_set_balance' : 'admin_set_deposit';
      btn.disabled = true;
      const { data, error } = await sb.rpc(fn, { p_id: id, p_paid: true });
      if (error) { btn.disabled = false; alert('처리 실패: ' + error.message); return; }
      const i = allBookings.findIndex((x) => x.id === id);
      if (i >= 0 && data) allBookings[i] = data;
      toast((kind === 'balance' ? '잔금' : '계약금') + ' 입금 확인했어요.');
      renderDashboard();
      // 계약금 확인 시 입금확인 알림톡(F) 발송 — 이미 보냈으면 생략
      const nb = allBookings[i] || data;
      if (kind === 'deposit' && !(nb && nb.alimtalk_sent && nb.alimtalk_sent.F)) sendAlimtalk(id, 'F');
    })
  );
  // 홈 목록에서 드롭박스 폴더 골라 공유
  document.querySelectorAll('#tab-dashboard .dbx-row-btn').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const b = allBookings.find((x) => x.id === id);
      if (!b) return;
      dbxShare(b, btn,
        document.querySelector('#tab-dashboard .dbx-box[data-id="' + id + '"]'),
        document.querySelector('#tab-dashboard .dl-link[data-id="' + id + '"]'));
    })
  );

  // 다운로드 링크 저장
  document.querySelectorAll('#tab-dashboard .dl-save').forEach((btn) =>
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const inp = document.querySelector(`#tab-dashboard .dl-link[data-id="${id}"]`);
      btn.disabled = true; btn.textContent = '저장중';
      const { data, error } = await sb.rpc('admin_set_download_link', { p_id: id, p_link: inp.value.trim() });
      btn.disabled = false;
      if (error) { btn.textContent = '저장'; alert('저장 실패: ' + error.message); return; }
      const i = allBookings.findIndex((x) => x.id === id);
      if (i >= 0 && data) allBookings[i] = data;
      btn.textContent = '저장됨 ✓';
      setTimeout(() => { btn.textContent = '저장'; }, 1500);
    })
  );
}

function renderCalendar() {
  if (!calMonth) { const t = new Date(); calMonth = { y: t.getFullYear(), m: t.getMonth() }; }
  const { y, m } = calMonth;
  document.querySelectorAll('.cal-label').forEach((el) => (el.textContent = `${y}년 ${m + 1}월`));
  const startDay = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const today = startOfToday();

  const byDay = {};
  allBookings.forEach((b) => {
    const d = wDate(b);
    if (d && d.getFullYear() === y && d.getMonth() === m && notCancelled(b) && b.deposit_paid) (byDay[d.getDate()] = byDay[d.getDate()] || []).push(b);
  });

  const legend = allStaff.filter((s) => s.active).map((s) => `<span class="cal-leg"><i style="background:${staffColor(s.id)}"></i>${esc(s.name)}</span>`).join('');
  let html = legend ? `<div class="cal-legend">${legend}</div>` : '';
  html += '<div class="cal-grid">';
  ['일', '월', '화', '수', '목', '금', '토'].forEach((w) => (html += `<div class="cal-wd">${w}</div>`));
  for (let i = 0; i < startDay; i++) html += '<div class="cal-cell empty"></div>';
  for (let dnum = 1; dnum <= days; dnum++) {
    const items = (byDay[dnum] || []).sort((a, b) => (a.wedding_time || '').localeCompare(b.wedding_time || ''));
    const isToday = today.getFullYear() === y && today.getMonth() === m && today.getDate() === dnum;
    const cnt = items.length;
    const bal = items.filter((b) => !b.balance_paid).length;
    const noAsg = items.filter((b) => !b.assignee_id).length;
    const subNoAsg = items.filter((b) => b.photographer === '2인 촬영' && !b.sub_assignee_id).length;
    const dots = items.slice(0, 12).map((b) => `<i style="background:${staffColor(b.assignee_id) || '#c9c4bc'}"></i>`).join('');
    html += `<div class="cal-cell${isToday ? ' today' : ''}${cnt ? ' has' : ''}"${cnt ? ` data-day="${dnum}"` : ''}>
      <span class="cal-d">${dnum}</span>
      ${cnt ? `<div class="cal-dots">${dots}</div>
        <div class="cal-sum"><b>${cnt}건</b>${noAsg ? `<span class="cal-flag asg">미배정 ${noAsg}</span>` : ''}${subNoAsg ? `<span class="cal-flag subasg">서브 ${subNoAsg}</span>` : ''}${bal ? `<span class="cal-flag bal">잔금 ${bal}</span>` : ''}</div>` : ''}
    </div>`;
  }
  html += '</div>';
  document.querySelectorAll('.cal-mount').forEach((mount) => {
    mount.innerHTML = html;
    mount.querySelectorAll('.cal-cell.has').forEach((c) =>
      c.addEventListener('click', () => showDayList(y, m, +c.dataset.day))
    );
  });
  renderDayOv(); // 열려있는 날짜 팝업도 현재 데이터로 갱신
}

// 특정 날짜의 (확정·미취소) 예약을 시간순으로
function dayItems(y, m, d) {
  return allBookings.filter((b) => {
    const dt = wDate(b);
    return dt && dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d && notCancelled(b) && b.deposit_paid;
  }).sort((a, b) => (a.wedding_time || '').localeCompare(b.wedding_time || ''));
}
function showDayList(y, m, d) { dayOvKey = { y, m, d }; renderDayOv(); }

function closeDayOv() { dayOvKey = null; const o = document.getElementById('dayOv'); if (o) o.remove(); }
/* 「신랑 ○○○ · 신부 ○○○」 — 한 사람만 적혀 있으면 그 사람만, 둘 다 없으면 계약자.
   ⚠ 「신랑」·「신부」는 <i> 로 감싼다. 이름보다 작고 얇게 둬야 이름이 먼저 읽힌다
     (대표 2026-08-30 «신랑 신부 글자 크기 줄이고 얇은 폰트로»).
     작가 캘린더의 .sc-nx-p i 와 같은 방식이다 — 두 화면이 같은 모양이라야 한다 */
function dayOvWho(b) {
  const who = [b.groom_name && '<i>신랑</i>' + esc(b.groom_name),
               b.bride_name && '<i>신부</i>' + esc(b.bride_name)].filter(Boolean);
  return who.length ? who.join('<em>·</em>') : esc(b.contractor_name || '-');
}

function renderDayOv() {
  if (!dayOvKey) return;
  const { y, m, d } = dayOvKey;
  const sorted = dayItems(y, m, d);
  /* 날짜 카드에 신랑·신부 이름을 다 적는다 (대표 2026-08-30 «카드 신랑 신부 이름 다 나오게»).
     예전엔 계약자 한 사람만 나왔다. 계약자는 늘 신랑 아니면 신부라(246건 다 그랬다)
     둘을 적으면 계약자도 그 안에 들어 있다.
     ⚠ 이름이 비어 있는 예약이 생길 수 있으니 그때는 예전처럼 계약자를 쓴다 */
  const old = document.getElementById('dayOv');
  if (sorted.length === 0) { closeDayOv(); return; } // 그날 예약이 다 없어지면 팝업 닫기
  const label = `${y}년 ${m + 1}월 ${d}일`;
  if (old) old.remove();
  const ov = document.createElement('div');
  ov.id = 'dayOv';
  ov.className = 'day-ov';
  ov.innerHTML = `<div class="day-ov-bg"></div>
    <div class="day-ov-card">
      <div class="day-ov-head"><strong>${esc(label)}</strong> <span class="muted">${sorted.length}건</span><button class="day-ov-x" aria-label="닫기">&times;</button></div>
      <div class="day-ov-list">${sorted.map((b) => {
        const main = b.assignee_id
          ? `<span class="dchip ok" style="color:${staffColor(b.assignee_id)}">● ${esc(staffName(b.assignee_id))}</span>`
          : '<span class="dchip warn">메인 미배정</span>';
        const sub = b.photographer === '2인 촬영'
          ? (b.sub_assignee_id ? `<span class="dchip ok" style="color:${staffColor(b.sub_assignee_id)}">● ${esc(staffName(b.sub_assignee_id))}</span>` : '<span class="dchip warn">서브 미배정</span>')
          : '';
        const balf = !b.balance_paid ? '<span class="dchip bal">잔금 미입금</span>' : '';
        return `<button class="day-ov-item${b.assignee_id ? '' : ' unassigned'}" data-id="${b.id}"${b.assignee_id ? ` style="--sc:${staffColor(b.assignee_id)}"` : ''}>
          <span class="day-ov-time">${esc(kTimeShort(b.wedding_time)) || '-'}</span>
          <span class="day-ov-name">${dayOvWho(b)}${twoBadge(b)}</span>
          <span class="day-ov-venue">${esc(b.wedding_venue || '-')}</span>
          <span class="day-ov-status">${main}${pickBadge(b)}${sub}${balf}</span>
        </button>`;
      }).join('')}</div>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('.day-ov-bg').addEventListener('click', closeDayOv);
  ov.querySelector('.day-ov-x').addEventListener('click', closeDayOv);
  ov.querySelectorAll('.day-ov-item').forEach((it) => it.addEventListener('click', () => openDetail(it.dataset.id)));
}

/* ===== 작가비 입금 (대표 2026-09-03)
   처음에는 «캘린더 날짜 카드에 체크» 였는데 바로 바꾸셨다 —
   «아니다 간단하게 홈화면에 작가 입금 처리 목록을 따로 줘 그래서 체크해서 없애는걸로».
   그 편이 낫다. 캘린더 카드에 넣으면 그 날짜를 찾아 들어가야 하는데,
   여기서는 줄 것이 한 곳에 모여 있고 누르면 사라진다.

   ⚠ 「입금」이 두 가지라 헷갈린다. 이것은 **우리가 작가에게 주는 돈**이다.
     손님이 우리에게 넣는 계약금·잔금과 다르다. 그래서 「작가비」로 적는다.
   ⚠ 준 뒤에 배정을 바꾸시면 «받은 적 없는 사람»이 받은 것처럼 보인다.
     그래서 준 사람을 같이 적어두고(pay_to), 어긋나면 말해준다. */

function renderPay() {
  /* 금액 (대표 2026-09-16 «거기에 얼마를 입금해야하는지 적어달라고 / 메인 25 서브 15
     출장비 있으면 3만원 더해주고»). 값은 **서버가 준다**(private.staff_pay_rule) —
     여기서 또 세면 매출 화면과 어긋난다.
     ⚠ **이 함수 안에 둔다.** payui.test.mjs 가 renderPay 만 잘라와 돌려서,
       밖에 두면 부를 때 «payWon is not defined» 로 터진다 (CLAUDE.md 에 적힌 그 자리다).
       같은 까닭으로 won() 을 부르지 않고 만원 셈을 여기 적어 둔다
     ⚠ 만원으로 안 떨어지는 값이 오면 그대로 원으로 적는다. 25.5만원 같은 글을 만들지 않는다 */
  const payWon = (n) => {
    const v = Number(n) || 0;
    return v % 10000 === 0 ? (v / 10000).toLocaleString('ko-KR') + '만원'
      : v.toLocaleString('ko-KR') + '원';
  };
  const box = $('listPay');
  if (!box) return;
  if ($('dcPay')) $('dcPay').textContent = payList.length;
  const card = $('card-pay');
  if (card) card.hidden = payList.length === 0;   // 줄 것이 없으면 통째로 접는다
  /* 머리말에 **다 합쳐 얼마인지**를 적는다 (대표 2026-09-16 «총금액도 알려주고»).
     ⚠ 비었을 때도 되돌려 놓는다 — 안 그러면 다 처리하신 뒤에도 옛 합계가 남는다 */
  const sumEl = $('dcPaySum');
  if (sumEl) {
    const tot = payList.reduce((a, p) => a + (Number(p.pay_won) || 0), 0);
    sumEl.textContent = tot ? `(예식 끝난 것 · 모두 ${payWon(tot)})` : '(예식 끝난 것)';
  }
  if (!payList.length) { box.innerHTML = ''; return; }

  /* ⚠ 단추 이름에 dl-paid 를 쓰면 안 된다. 그 이름은 「#tab-dashboard .dl-paid」 로
       손님 계약금·잔금 확인에 통째로 걸려 있어서 여기까지 같이 집힌다 —
       작가비를 누르면 손님 입금이 확인 처리되고 알림톡(F)까지 나간다 */
  const today = startOfToday();
  box.innerHTML = payList.map((p) => {
    const d = new Date(String(p.wedding_date).slice(0, 10) + 'T00:00:00');
    const days = Math.round((today - d) / 86400000);
    /* 대표 2026-09-03 «카드 이름만 바꾸자 / 메인 누구누구 / 신부 이름 / 신랑 이름 / 예식날짜».
       윗줄은 **누구에게 줄 돈인지**, 아랫줄은 **어느 예식인지**.
       ⚠ 옛 예약은 신부·신랑이 비어 있을 수 있다. 그때는 계약자로 (날짜 카드와 같은 규칙) */
    const who = [p.bride_name, p.groom_name].filter((x) => x && String(x).trim()).join(' / ')
      || (p.contractor_name || '-');
    return `<div class="dl-item pay-item" data-id="${esc(p.booking_id)}">
      <div class="dl-main">
        <span class="dl-name"><span class="pay-role${p.role === '서브' ? ' sub' : ''}">${esc(p.role)}</span>
          ${esc(p.staff_name || '')}</span>
        <span class="dl-meta">${esc(who)} / <span class="${days >= 7 ? 'pay-late' : ''}"
          >${esc(fmtDate(p.wedding_date))}</span></span>
      </div>
      <div class="dl-actions">
        <b class="pay-won">${esc(payWon(p.pay_won))}${Number(p.travel_won)
          /* 출장비가 섞이면 **왜 28만원인지**를 옆에 적는다. 폰에서는 손가락을 올려둘 수
             없으니 title= 로 숨기지 않는다 (올리기 전 점검 ①) */
          ? `<em>${esc(payWon(p.pay_won - p.travel_won))} + 출장 ${esc(payWon(p.travel_won))}</em>`
          : ''}</b>
        <button class="btn-sm pay-ok" data-pay-id="${esc(p.booking_id)}"
          data-pay-role="${esc(p.role)}">입금 확인</button>
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-pay-id]').forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { error } = await sb.rpc('admin_mark_pay',
      { p_id: btn.dataset.payId, p_role: btn.dataset.payRole, p_on: true });
    btn.disabled = false;
    if (error) { toast(error.message); return; }
    /* 누른 줄만 지운다. 통째로 다시 불러오면 화면이 깜빡이고, 여러 건 처리하실 때
       방금 어디까지 했는지 놓치신다 */
    payList = payList.filter((p) => !(p.booking_id === btn.dataset.payId && p.role === btn.dataset.payRole));
    renderPay();
    toast('작가비 입금 확인했습니다');
  }));
}

function ensureCalMonth() { if (!calMonth) { const t = new Date(); calMonth = { y: t.getFullYear(), m: t.getMonth() }; } }
document.querySelectorAll('.cal-prev').forEach((b) =>
  b.addEventListener('click', () => { ensureCalMonth(); calMonth.m--; if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } renderCalendar(); renderSchedule(); }));
document.querySelectorAll('.cal-next').forEach((b) =>
  b.addEventListener('click', () => { ensureCalMonth(); calMonth.m++; if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } renderCalendar(); renderSchedule(); }));
document.querySelectorAll('.cal-today').forEach((b) =>
  b.addEventListener('click', () => { const t = new Date(); calMonth = { y: t.getFullYear(), m: t.getMonth() }; renderCalendar(); renderSchedule(); }));

/* ===== 날짜 조회 · 배정 가능 작가 =====
   문의가 왔을 때 "그날 받을 수 있나"를 바로 보기 위한 화면.
   가능 여부는 서버(admin_day_check → admin_staff_availability)가 판단하고,
   여기서는 보여주기만 한다. 순서: 가능한 사람 먼저 → 평점 → 최근 배정 적은 순 */
// 평점은 100점 만점 가중 점수다 (도착25·친절25·요청15·진행15·하객20, 전체만족도는 뺌)
function dcStar(s) {
  if (s.fb_avg == null) return '<span class="dc-none">평가 없음</span>';
  return `<b>${Number(s.fb_avg).toFixed(1)}</b><small>점 · ${s.fb_n}건</small>`
    + (s.fb_n < FB_THIN ? '<small class="dc-thin">응답 적음</small>' : '');
}
function dayCheckHtml(r) {
  const d = new Date(String(r.the_date).slice(0, 10) + 'T00:00:00');
  const label = `${ymdDot(d)}(${WD[d.getDay()]})`
    + (r.at_time ? ' ' + (kTimeShort(r.at_time) || r.at_time) : '');
  const can = r.ok_n > 0;
  const head = `<div class="dc-head ${can ? 'can' : 'cant'}">
      <b>${esc(label)}</b>
      <span>${can ? `메인 가능 ${r.ok_n}명 / ${r.total_n}명` : '메인을 맡을 작가가 없습니다'}`
    + (r.ok_sub_n != null ? ` · 서브 가능 ${r.ok_sub_n}명` : '') + `</span>
    </div>`;

  const w = r.weddings || [];
  const weds = w.length
    ? `<p class="dc-sub">이 날 예식 ${w.length}건</p>
       <ul class="dc-weds">${w.map((x) => `<li><b>${esc(kTimeShort(x.wedding_time) || '-')}</b>
         ${esc(x.contractor_name || '')} · ${esc(x.wedding_venue || '-')}
         <span>${x.main_name ? esc(x.main_name) : '미배정'}${x.sub_name ? ' + ' + esc(x.sub_name) : ''}</span></li>`).join('')}</ul>`
    : '<p class="dc-sub">이 날 잡힌 예식은 없습니다.</p>';

  let rank = 0;
  const row = (s) => {
    const badge = s.status === 'ok' ? '<span class="dc-b ok">가능</span>'
      : s.status === 'off' ? '<span class="dc-b off">불가</span>'
      : r.at_time ? '<span class="dc-b tight">겹침</span>'
      : '<span class="dc-b tight">일정 있음</span>';
    // 순위는 '메인을 맡을 수 있고 그날 되는' 작가에게만 매긴다
    const main = s.can_main !== false;
    const ranked = s.status === 'ok' && main;
    if (ranked) rank += 1;
    return `<li class="dc-row ${esc(s.status)}${main ? '' : ' subonly'}">
      <span class="dc-rank">${ranked ? rank : '·'}</span>
      <span class="dc-name">${esc(s.name)}${main ? '' : '<span class="dc-role">서브 전용</span>'}</span>
      <span class="dc-star">${dcStar(s)}</span>
      <span class="dc-load">최근 배정 ${s.load_n}건</span>
      ${badge}
      ${s.detail ? `<span class="dc-detail">${esc(s.detail)}</span>` : ''}
    </li>`;
  };
  // 작가가 많으면 다 보기 불편하다 → 위 3명만 두고 나머지는 접는다
  const list = r.staff || [];
  const top = list.slice(0, 3).map(row).join('');
  const rest = list.slice(3).map(row).join('');

  const notes = [];
  if (!r.at_time) {
    notes.push('시간을 안 넣으면 그날 일정이 있는 작가는 모두 «일정 있음»으로 둡니다.'
      + ' 시간을 넣으면 4시간 규칙으로 정확히 봅니다.');
  }
  if ((r.fb_total || 0) < 10) {
    notes.push(`촬영 후 설문이 아직 ${r.fb_total || 0}건이라 평점 순위는 참고만 해주세요.`
      + ' 평점이 없는 작가는 최근 배정이 적은 순으로 놓았습니다.');
  }
  return head + weds
    + `<ol class="dc-staff">${top}</ol>`
    + (rest ? `<ol class="dc-staff" id="dcRest" hidden>${rest}</ol>
         <button type="button" class="btn-sm dc-more" id="dcMore">나머지 ${list.length - 3}명 더보기</button>` : '')
    + (notes.length ? `<p class="dc-note">${notes.map(esc).join('<br />')}</p>` : '');
}
/* ── 문의 글에서 날짜·시간 읽어내기 (대표 요청) ──────────────
   카톡으로 온 문의를 그대로 붙여넣으면 날짜 칸을 채워준다.
   AI 를 부르지 않고 규칙으로 읽는다 — 즉시 나오고, 돈이 안 들고, 늘 같은 답을 준다.
   대신 «이렇게 읽었습니다» 를 화면에 보여줘서 대표가 눈으로 확인하게 한다. */
function dcParse(text, today) {
  const now = today || new Date();
  let s = String(text || '');
  // 전화번호·금액·장수를 먼저 걷어낸다 — 010-0000-0000 를 날짜로 읽으면 안 된다
  s = s.replace(/01[016-9][-. ]?\d{3,4}[-. ]?\d{4}/g, ' ')
       .replace(/\d+\s*만\s*원|\d+\s*원|\d+\s*장|\d+\s*명|\d+\s*인/g, ' ');

  let y = null, mo = null, d = null;
  const pick = (yy, mm, dd) => { y = yy; mo = mm; d = dd; };
  let m;
  // 2026-10-03 · 2026.10.3 · 2026/10/03 · 2026년 10월 3일
  if ((m = s.match(/(20\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/))) pick(+m[1], +m[2], +m[3]);
  // 26.10.03 · 26년 10월 3일
  else if ((m = s.match(/(?:^|[^\d])(\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?!\d)/))) pick(2000 + +m[1], +m[2], +m[3]);
  // 20261003 · 261003
  else if ((m = s.match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})(?!\d)/))) pick(+m[1], +m[2], +m[3]);
  else if ((m = s.match(/(?:^|[^\d])(\d{2})(\d{2})(\d{2})(?!\d)/))) pick(2000 + +m[1], +m[2], +m[3]);
  // 10월 3일 · 10/3 · 10.3  (연도는 아래서 정한다)
  else if ((m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일?/))) pick(null, +m[1], +m[2]);
  else if ((m = s.match(/(?:^|[^\d])(\d{1,2})\s*[/.]\s*(\d{1,2})(?!\d)/))) pick(null, +m[1], +m[2]);
  // 오늘·내일·모레
  else if (/글피/.test(s)) { const t = new Date(now); t.setDate(t.getDate() + 3); pick(t.getFullYear(), t.getMonth() + 1, t.getDate()); }
  else if (/모레/.test(s)) { const t = new Date(now); t.setDate(t.getDate() + 2); pick(t.getFullYear(), t.getMonth() + 1, t.getDate()); }
  else if (/내일/.test(s)) { const t = new Date(now); t.setDate(t.getDate() + 1); pick(t.getFullYear(), t.getMonth() + 1, t.getDate()); }
  else if (/오늘/.test(s)) pick(now.getFullYear(), now.getMonth() + 1, now.getDate());

  if (mo == null || mo < 1 || mo > 12 || d == null || d < 1 || d > 31) return { date: null, time: null };
  // 연도를 안 적었으면 «앞으로 오는 그날» 로 — 예식 문의는 지난 날을 묻지 않는다
  if (y == null) {
    y = now.getFullYear();
    const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (new Date(y, mo - 1, d) < today0) y += 1;
  }
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1 || dt.getDate() !== d) return { date: null, time: null };  // 2월 30일 같은 것
  const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  /* ── 시간 ── */
  let hh = null, mi = 0, ampm = null;
  if (/오전|아침/.test(s)) ampm = 'am';
  else if (/오후|저녁|낮/.test(s)) ampm = 'pm';
  // 날짜로 이미 쓴 부분은 시간 후보에서 뺀다
  const rest = m ? s.replace(m[0], ' ') : s;
  let t2;
  if ((t2 = rest.match(/(\d{1,2})\s*:\s*(\d{2})/))) { hh = +t2[1]; mi = +t2[2]; }
  else if ((t2 = rest.match(/(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?/))) {
    hh = +t2[1]; mi = t2[3] ? 30 : (t2[2] ? +t2[2] : 0);
  }
  if (hh == null) return { date, time: null };
  if (ampm === 'pm' && hh < 12) hh += 12;
  else if (ampm === 'am' && hh === 12) hh = 0;
  // 오전·오후를 안 적은 한 자리 시각은 낮으로 본다 — 예식은 새벽에 없다
  else if (ampm == null && hh >= 1 && hh <= 7) hh += 12;
  if (hh > 23 || mi > 59) return { date, time: null };
  return { date, time: `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}` };
}

/* 조회한 날을 캘린더에서 짚어준다 (대표 2026-09-01).
   ⚠ renderCalendar() 는 칸을 통째로 다시 그린다. 그래서 그린 **뒤에** 표시를 붙인다.
     달을 안 옮겨도 (이미 그 달을 보고 있어도) 짚어줘야 한다 — 어느 칸인지 찾는 게 일이다 */
function dcMark(ymd) {
  document.querySelectorAll('.cal-cell.dc-pick').forEach((el) => el.classList.remove('dc-pick'));
  if (!ymd) return;
  const d = new Date(ymd + 'T00:00:00');
  ensureCalMonth();
  if (calMonth.y !== d.getFullYear() || calMonth.m !== d.getMonth()) return;
  const cells = document.querySelectorAll('.cal-grid .cal-cell:not(.empty)');
  const cell = cells[d.getDate() - 1];
  if (cell) cell.classList.add('dc-pick');
}

/* 홈페이지에는 그날이 어떻게 보이나 · 「문의」 로 돌려 두기 (대표 2026-12-29 4540, DB 20261229a)
   작가 캘린더에 안 적힌 일정은 서버가 모른다 — 대표가 아시는 날은 여기서 돌려 둔다 */
const OPEN_KT = (t) => (kTimeShort(t) || t);
function dcOpenHtml(r) {
  if (!r || r.past) return '';
  const run = [];   // 이어진 시각은 한 토막으로
  r.ask.forEach((t) => { const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), l = run[run.length - 1]; if (l && l.m === m - 30) { l.m = m; l.b = t; } else run.push({ a: t, b: t, m }); });
  const some = run.map((x) => OPEN_KT(x.a) + (x.a === x.b ? '' : '~' + OPEN_KT(x.b))).join(', ');
  const all = r.ask.length >= r.slots;
  const say = r.forced ? '<b class="ask">문의</b> — 직접 돌려 두신 날이에요'
    : r.near ? '<b class="ask">문의</b> — 예식이 2주 안이라서요' : r.far ? '<b class="ask">문의</b> — 1년 반 뒤라서요'
    : all ? '<b class="ask">문의</b> — 남는 메인 작가가 2명 이하예요'
    : r.ask.length ? '<b class="ask">' + esc(some) + ' 문의</b>, 나머지 시간은 <b>가능</b>' : '모든 시간 <b>가능</b>';
  const btn = r.forced ? '<button type="button" class="btn-sm" data-dc-open="0">원래대로 (작가 일정대로)</button>'
    : r.near || r.far || all ? '' : '<button type="button" class="btn-sm" data-dc-open="1">이날을 「문의」로 돌리기</button>';
  return '<span>홈페이지에 보이는 말 : ' + say + '</span>' + btn;
}
async function dcOpenLoad(d, on) {
  const box = $('dcResult');
  if (!box) return;
  const r = on == null ? await sb.rpc('admin_open_state', { p_date: d }) : await sb.rpc('admin_open_ask', { p_date: d, p_on: on });
  if (r.error) { if (on != null) toast('못 바꿨어요: ' + r.error.message); return; }
  if ($('dcDate').value !== d) return;   // 그 사이 다른 날을 조회했다
  if (on != null) toast((on ? '홈페이지에 「문의」로 보여요' : '작가 일정대로 보여요') + ' (10분 안에 바뀌어요)');   // api/dates.js 가 5분 남기고, 그 뒤 한 번은 헌 것을 먼저 준다
  let el = $('dcOpen');
  if (!el) { el = document.createElement('div'); el.id = 'dcOpen'; el.className = 'dc-open'; const head = box.querySelector('.dc-head'); if (!head) return; head.after(el); }
  el.innerHTML = dcOpenHtml(r.data);
  el.hidden = !el.innerHTML;
  const b = el.querySelector('[data-dc-open]');
  if (b) b.addEventListener('click', () => { b.disabled = true; dcOpenLoad(d, b.dataset.dcOpen === '1').then(() => { b.disabled = false; }); });
}
async function dayCheck() {
  const box = $('dcResult');
  const d = $('dcDate') ? $('dcDate').value : '';
  if (!box) return;
  if (!d) { box.innerHTML = '<p class="dash-empty">날짜를 선택해 주세요.</p>'; return; }
  box.innerHTML = '<p class="dash-empty">확인 중…</p>';
  const { data, error } = await sb.rpc('admin_day_check', { p_date: d, p_time: $('dcTime').value || null });
  if (error) { box.innerHTML = `<p class="dash-empty">${esc(error.message)}</p>`; return; }
  box.innerHTML = dayCheckHtml(data);
  dcOpenLoad(d);
  /* 조회한 날의 달로 아래 캘린더도 같이 옮긴다 (대표 2026-09-01
     «날짜 조회 넣잖아? 확인 넣으면 아래 캘린더도 그 월로 딱가게 되나?»)
     — 10월 3일을 물어보고 아래를 보면 8월이 떠 있어 두 번 손이 갔다.
     ⚠ 보고 있던 달과 같으면 다시 그리지 않는다. 괜히 화면이 깜빡인다 */
  const dd = new Date(d + 'T00:00:00');
  ensureCalMonth();
  if (calMonth.y !== dd.getFullYear() || calMonth.m !== dd.getMonth()) {
    calMonth = { y: dd.getFullYear(), m: dd.getMonth() };
    renderCalendar();
    renderSchedule();      // 월별 일정도 같은 달을 봐야 한다
  }
  // 그 날을 캘린더에서 짚어준다 — 달만 맞으면 어느 칸인지 또 찾아야 한다
  dcMark(d);
  const more = $('dcMore');
  if (more) more.addEventListener('click', () => {
    const rest = $('dcRest');
    rest.hidden = !rest.hidden;
    more.textContent = rest.hidden ? `나머지 ${rest.children.length}명 더보기` : '접기';
  });
}
// 붙여넣은 글에서 날짜를 읽어 칸을 채우고 바로 조회한다
function dcFromPaste() {
  const inp = $('dcPaste'), read = $('dcRead');
  if (!inp || !read) return;
  const txt = inp.value.trim();
  if (!txt) { read.textContent = ''; read.className = 'dc-read'; return; }
  const r = dcParse(txt);
  if (!r.date) {
    read.textContent = '날짜를 못 찾았어요. 아래에서 직접 골라주세요.';
    read.className = 'dc-read miss';
    return;
  }
  $('dcDate').value = r.date;
  $('dcTime').value = r.time || '';
  const d = new Date(r.date + 'T00:00:00');
  read.textContent = `${ymdDot(d)}(${WD[d.getDay()]})`
    + (r.time ? ' ' + kTimeShort(r.time) : ' · 시간 없음') + ' 로 읽었어요';
  read.className = 'dc-read ok';
  dayCheck();
}

if ($('dcGo')) {
  $('dcGo').addEventListener('click', dayCheck);
  if ($('dcPaste')) {
    // 붙여넣기는 값이 들어온 다음에 읽어야 한다
    $('dcPaste').addEventListener('paste', () => setTimeout(dcFromPaste, 0));
    $('dcPaste').addEventListener('input', dcFromPaste);
    $('dcPaste').addEventListener('keydown', (e) => { if (e.key === 'Enter') dcFromPaste(); });
  }
  ['dcDate', 'dcTime'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', dayCheck);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') dayCheck(); });
  });
  // 처음 열면 오늘 날짜만 채워두고, 조회는 누를 때 한다
  dcToday();
  if ($('dcReset')) $('dcReset').addEventListener('click', dcClear);
}
function dcToday() {
  const t = new Date();
  $('dcDate').value = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
/* 초기화 (대표 2026-12-17 «날짜 조회 배정가능작가 조회하는거 초기화 버튼 하나 넣어줘»)
   — 다음 문의를 붙여넣기 전에 처음 연 모양으로 되돌린다: 붙여넣은 글·읽은 글·시간·결과를 비우고 날짜는 오늘.
   아래 캘린더는 보던 달 그대로 두고 짚어 둔 칸 표시만 지운다 (이번 달로는 캘린더의 「오늘」).
   ⚠ 칸에 일부러 손을 대지 않는다(focus) — 폰에서 자판이 저절로 올라온다 */
function dcClear() {
  ['dcPaste', 'dcTime'].forEach((id) => { if ($(id)) $(id).value = ''; });
  const read = $('dcRead');
  if (read) { read.textContent = ''; read.className = 'dc-read'; }
  if ($('dcResult')) $('dcResult').innerHTML = '';
  dcToday();
  dcMark(null);
}

/* ===== 월별 일정 · 담당자 배정 ===== */
if ($('schedToggle')) {
  $('schedToggle').addEventListener('click', () => {
    const body = $('schedBody');
    const open = body.hidden;
    body.hidden = !open;
    $('schedToggle').setAttribute('aria-expanded', String(open));
    const caret = $('schedToggle').querySelector('.sv-caret');
    if (caret) caret.textContent = open ? '▴' : '▾';
    if (open) renderSchedule();
  });
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const wdLabel = (b) => { const d = wDate(b); return d ? WD[d.getDay()] : ''; };
/* 작가에게 보여줄 옵션은 **촬영에만** 관계된 것이다 (대표 2026-08-31
   «옵션은 촬영옵션만 보이게 되어 있을텐데? 앨범 플러스 같은거 빼고
     연회장 2부 폐백 2인촬영 옵션들은 보여»).
   앨범·출장·대표지정·직접 넣은 옵션은 작가가 할 일이 아니다 — 그날 판이 달라지지 않는다.
   다만 직접 넣은 옵션 중 대표가 「작가에게도 보이기」를 켠 것(예: 얼리스타트)은 보인다 (2026-11-22).
   ⚠ 작가 체크 페이지(staff-schedule.js 의 opts)와 **같은 넷 + 켠 것**이라야 한다.
     켠 것의 규칙은 서버(private.custom_shoot)와 같다 — staff 가 진짜 true 인 줄만, 이름만, 40자까지 */
function shootOpts(b) {
  const o = [];
  if (b.option_reception) o.push('연회장 인사촬영');
  if (b.option_pyebaek) o.push('폐백촬영');
  if (b.option_part2) o.push('2부 촬영');
  if (b.photographer === '2인 촬영') o.push('2인 촬영');
  (Array.isArray(b.custom_options) ? b.custom_options : []).forEach((c) => {
    const n = c && c.staff === true ? String(c.name == null ? '' : c.name).trim().slice(0, 40) : '';
    if (n) o.push(n);
  });
  return o;
}

// 대표가 보는 목록용 — 여기는 앨범·출장까지 다 보여야 한다
function bookingOpts(b) {
  const o = [];
  if (b.option_album) { const q = albumSnap(b).qty; o.push(q > 1 ? `앨범×${q}` : '앨범'); }
  if (b.option_reception) o.push('연회장');
  if (b.option_pyebaek) o.push('폐백');
  if (b.option_part2) o.push('2부');
  if (b.travel_fee) o.push('출장');
  if (b.photographer === '2인 촬영') o.push('2인');
  if (b.rep_designation) o.push('대표지정');
  // 새 지정도 (대표 2026-10-06) — 배정과 어긋나면 누구를 지정했는지 적는다
  if (b.pick_pin) o.push(b.assignee_id === b.pick_pin ? '지정' : '지정 ' + pickName(b.pick_pin));
  (Array.isArray(b.custom_options) ? b.custom_options : []).forEach((c) => { if (c && c.name) o.push(c.name); });
  return o;
}
function schedMonthItems() {
  if (!calMonth) return [];
  const { y, m } = calMonth;
  return allBookings
    .filter((b) => { const d = wDate(b); return d && d.getFullYear() === y && d.getMonth() === m && notCancelled(b) && b.deposit_paid; })
    .sort((a, b) => (wDate(a) - wDate(b)) || (a.wedding_time || '').localeCompare(b.wedding_time || ''));
}

let schedFilter = 'all'; // 'all' | 'none' | staffId
let schedLock = (() => { try { return localStorage.getItem('otb_sched_lock') === '1'; } catch (_) { return false; } })(); // 수정금지: 배정된 일정 잠금
function setSchedFilter(s) { schedFilter = s; renderSchedule(); }
function schedMatch(b) {
  if (schedFilter === 'all') return true;
  if (schedFilter === 'none') return !b.assignee_id;
  return b.assignee_id === schedFilter || b.sub_assignee_id === schedFilter;
}

function renderSchedule() {
  const wrap = $('schedList');
  if (!wrap || !calMonth) return;
  ensureConf(calMonth.y, calMonth.m, renderSchedule);   // 오면 다시 그린다
  const wasChecked = schedChecked();                    // 다시 그려도 선택은 유지
  const all = schedMonthItems();
  renderSchedTags(all);

  if (!all.length) { wrap.innerHTML = '<p class="dash-empty">이 달 예식이 없어요.</p>'; updateSchedCount(); return; }
  const items = all.filter(schedMatch);
  if (!items.length) { wrap.innerHTML = '<p class="dash-empty">해당 작가 일정이 없어요.</p>'; updateSchedCount(); return; }

  const groups = {};
  items.forEach((b) => { const k = fmtDate(b.wedding_date); (groups[k] = groups[k] || []).push(b); });

  wrap.innerHTML = Object.keys(groups).map((k) => `
    <div class="sched-group">
      <p class="sched-date">${esc(k)}${groups[k][0] ? ' (' + wdLabel(groups[k][0]) + ')' : ''} <span>· ${groups[k].length}건</span></p>
      ${groups[k].map((b) => {
        const opts = bookingOpts(b);
        const is2 = b.photographer === '2인 촬영';
        const assigned = b.assignee_id && (!is2 || b.sub_assignee_id); // 배정 완료(2인은 서브까지)
        // 배정 행: 작가 색은 --sc 로만 넘기고 CSS 가 왼쪽 가는 세로줄(3px)로 그린다 — 바탕은 칠하지 않는다
        //   (12/19 대표 3836·3843 디자인 3. 7/14 에 굵은 띠를 빼고 바탕 tint 로 바꿨었고, 이번에 가는 줄로 돌아왔다 · 미배정은 빨강)
        const sc = staffColor(b.assignee_id);
        const bg = assigned ? ` style="--sc:${sc}"` : '';
        const flag = !b.assignee_id ? '미배정' : (is2 && !b.sub_assignee_id ? '서브 미배정' : '');
        // 촬영본 사용동의 = 블로그·SNS 에 올려도 되는지 (대표 요청 2026-08-28).
        // 「가능」만 붙이면 나머지가 «안 물어본 건지 안 되는 건지» 헷갈린다 — 둘 다 적는다
        const post = b.photo_usage_agree
          ? '<span class="sched-post ok" title="촬영본 사용동의 YES">포스팅 가능</span>'
          : '<span class="sched-post no" title="촬영본 사용동의 NO">포스팅 불가</span>';
        return `
        <div class="sched-row${assigned ? ' assigned' : ' unassigned'}" data-id="${b.id}"${bg}>
          <input type="checkbox" class="sched-cb" value="${b.id}" />
          <span class="sched-time">${esc(kTimeShort(b.wedding_time)) || '-'}</span>
          <span class="sched-name">${esc(b.contractor_name || '-')}</span>
          <div class="sched-mid">
            ${flag ? `<span class="sched-flag">⚠ ${flag}</span>` : ''}
            <span class="sched-venue">${esc(b.wedding_venue || '-')}</span>
            ${opts.length ? `<span class="sched-opts">${opts.map((o) => `<span class="sched-optag">${esc(o)}</span>`).join('')}</span>` : ''}
          </div>
          <div class="sched-asg-ctrls">
            ${post}
            <div class="sched-sels">
              <select class="sched-main" data-id="${b.id}" title="메인작가">${assigneeOptions(b.assignee_id, confOf(b), 'main', b)}</select>
              ${is2 ? `<select class="sched-sub" data-id="${b.id}" title="서브작가">${assigneeOptions(b.sub_assignee_id, confOf(b), 'sub', b)}</select>` : ''}
            </div>
            <button type="button" class="sched-asg-ok" data-id="${b.id}" disabled>확인</button>
            <button type="button" class="sched-copy1" data-id="${b.id}" title="이 예식 스케줄 복사">📋</button>
          </div>
        </div>`;
      }).join('')}
    </div>`).join('');
  wasChecked.forEach((id) => {
    const cb = wrap.querySelector('.sched-cb[value="' + id + '"]');
    if (cb) cb.checked = true;
  });
  bindSchedule();
}

function clearSchedChecks() {
  document.querySelectorAll('#schedList .sched-cb').forEach((c) => { c.checked = false; });
  if ($('schedAll')) $('schedAll').checked = false;
  updateSchedCount();
}

function renderSchedTags(items) {
  const el = $('schedTags');
  if (!el) return;
  const used = {};
  items.forEach((b) => { [b.assignee_id, b.sub_assignee_id].forEach((id) => { if (id) used[id] = (used[id] || 0) + 1; }); });
  const ids = Object.keys(used).sort((a, b) => used[b] - used[a]);
  const unassigned = items.filter((b) => !b.assignee_id).length;
  const on = (s) => (schedFilter === s ? ' active' : '');
  el.innerHTML =
    '<span class="sched-tags-label">작가별 보기:</span>' +
    `<button type="button" class="sched-tag${on('all')}" data-staff="all">전체 ${items.length}</button>` +
    ids.map((id) => `<button type="button" class="sched-tag${on(id)}" data-staff="${id}"><i style="background:${staffColor(id)}"></i>${esc(staffName(id))} ${used[id]}</button>`).join('') +
    (unassigned ? `<button type="button" class="sched-tag none${on('none')}" data-staff="none">미배정 ${unassigned}</button>` : '');
  el.querySelectorAll('.sched-tag').forEach((btn) => btn.addEventListener('click', () => setSchedFilter(btn.dataset.staff)));
}

function schedChecked() {
  return Array.from(document.querySelectorAll('#schedList .sched-cb:checked')).map((c) => c.value);
}
function updateSchedCount() {
  const n = schedChecked().length;
  if ($('schedSelCount')) $('schedSelCount').textContent = n ? `${n}건 선택` : '';
}
/* 한 줄에서 지금 「고른 값」을 읽는다 (저장된 값이 아니라 화면에 보이는 값) */
function schedSelVals(row) {
  const subEl = row.querySelector('.sched-sub');
  return {
    main: (row.querySelector('.sched-main') || {}).value || null,
    // 서브 선택칸이 없으면(=2인 촬영 아님) 서브는 비움
    sub: subEl ? (subEl.value || null) : null,
  };
}
/* 「확인」은 고른 것과 저장된 것이 다를 때만 살아난다 (대표 2026-09-17).
   ⚠ 잠긴 줄(수정금지)은 고르개가 막혀 있으니 단추도 같이 잠근다 —
     고르개는 잠겼는데 저장 단추만 살아 있으면 헷갈린다 */
function syncSchedOk(row) {
  const btn = row.querySelector('.sched-asg-ok');
  if (!btn) return;
  const b = allBookings.find((x) => x.id === row.dataset.id);
  const v = schedSelVals(row);
  const locked = !!row.querySelector('.sched-main.locked, .sched-sub.locked');
  const d = !locked && !!b
    && (v.main !== (b.assignee_id || null) || v.sub !== (b.sub_assignee_id || null));
  btn.disabled = !d;
  btn.classList.toggle('on', d);
}
// 수정금지: 배정된 드롭다운(메인/서브)만 잠그고, 미배정은 수정 가능하게
function applySchedLock() {
  document.querySelectorAll('#schedList .sched-main, #schedList .sched-sub').forEach((sel) => {
    const lock = schedLock && !!sel.value;
    sel.disabled = lock;
    sel.classList.toggle('locked', lock);
  });
  document.querySelectorAll('#schedList .sched-row').forEach(syncSchedOk);
}
function bindSchedule() {
  document.querySelectorAll('#schedList .sched-cb').forEach((c) => c.addEventListener('change', updateSchedCount));
  // 행 클릭 → 체크 토글 (작가 드롭다운/체크박스 클릭은 제외)
  document.querySelectorAll('#schedList .sched-row').forEach((row) =>
    row.addEventListener('click', (e) => {
      if (e.target.closest('.sched-asg-ctrls') || e.target.classList.contains('sched-cb')) return;
      const cb = row.querySelector('.sched-cb');
      cb.checked = !cb.checked; updateSchedCount();
    })
  );
  // 개별 스케줄 복사
  document.querySelectorAll('#schedList .sched-copy1').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = allBookings.find((x) => x.id === btn.dataset.id);
      if (!b) return;
      copySchedText(schedShareText([b]), `${b.contractor_name || ''} 스케줄 복사됨!`);
    })
  );
  /* 인라인 작가 배정 (메인/서브)
     ⚠ 고르는 즉시 저장하지 않는다 (대표 2026-09-17 «확인 눌러야 저장되게 해줘»).
       고르는 순간 저장되면 손이 스쳐도 배정이 바뀌고 **작가 폰까지 울린다** —
       되돌려도 「배정됐다 / 해제됐다」 두 통이 이미 나간 뒤다.
       일정표는 한 화면에 고르개가 수십 개라 모달보다 더 그렇다.
     그래서 고르개를 바꾸면 단추만 살아나고, 「확인」을 눌러야 저장된다 */
  document.querySelectorAll('#schedList .sched-main, #schedList .sched-sub').forEach((sel) =>
    sel.addEventListener('change', () => syncSchedOk(sel.closest('.sched-row')))
  );
  document.querySelectorAll('#schedList .sched-asg-ok').forEach((btn) =>
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const row = btn.closest('.sched-row');
      const id = btn.dataset.id;
      const { main, sub } = schedSelVals(row);
      btn.disabled = true;                      // 두 번 눌리지 않게
      const { error } = await sb.rpc('admin_set_assignees', { p_id: id, p_main: main, p_sub: sub });
      if (error) { alert('배정 실패: ' + error.message); syncSchedOk(row); return; }
      const b = allBookings.find((x) => x.id === id);
      if (b) { b.assignee_id = main; b.sub_assignee_id = sub; }
      invalidateConf();
      renderCalendar(); renderDashboard(); renderSchedule();
      toast('작가 배정을 저장했어요. 작가 캘린더에도 알림이 갑니다.');
    })
  );
  applySchedLock();
  updateSchedCount();
}
if ($('schedAll')) {
  $('schedAll').addEventListener('change', (e) => {
    document.querySelectorAll('#schedList .sched-cb').forEach((c) => { c.checked = e.target.checked; });
    updateSchedCount();
  });
}
if ($('schedAllowConf')) {
  const wrap = $('schedAllowConfWrap');
  $('schedAllowConf').addEventListener('change', (e) => {
    allowConf = e.target.checked;
    if (wrap) wrap.classList.toggle('is-on', allowConf);
    renderSchedule();
  });
}

// 모달·편집 폼은 화면을 다시 그리기 어렵다 → 충돌표가 늦게 오면 선택칸만 갈아끼운다
function refillAsg(b, map) {
  const d = wDate(b);
  if (!d) return;
  const fill = () => Object.keys(map).forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = assigneeOptions(b[map[id][0]] || '', confOf(b), map[id][1], b);
    sel.value = keep;
  });
  /* 표가 있어도 오래됐으면 다시 받는다 — 그 사이 작가가 「촬영 불가」를 찍었을 수 있다.
     신선하면 ensureConf 가 곧바로 돌아오고 fill 도 안 부른다 (그릴 때 이미 반영됐다) */
  ensureConf(d.getFullYear(), d.getMonth(), fill);
}

if ($('schedLock')) {
  const wrap = $('schedLockWrap');
  const syncLock = () => { if (wrap) wrap.classList.toggle('is-on', schedLock); };
  $('schedLock').checked = schedLock;
  syncLock();
  $('schedLock').addEventListener('change', (e) => {
    schedLock = e.target.checked;
    try { localStorage.setItem('otb_sched_lock', schedLock ? '1' : '0'); } catch (_) {}
    syncLock();
    applySchedLock();
    toast(schedLock ? '🔒 수정금지 ON · 배정된 일정 잠금' : '🔓 수정금지 해제');
  });
}
let lastAssign = null; // 직전 배정 스냅샷 [{id, main, sub}]
function updateUndoBtn() { if ($('schedUndo')) $('schedUndo').hidden = !lastAssign; }
async function bulkAssign(role) {
  let ids = schedChecked();
  const aid = $('schedAssignee').value;
  if (!ids.length) { toast('배정할 일정을 선택하세요.'); return; }
  if (!aid) { toast('담당자를 선택하세요.'); return; }
  let skipped = 0;
  if (schedLock) { // 수정금지: 이미 배정된 일정은 제외하고 미배정만 배정
    const before = ids.length;
    ids = ids.filter((id) => { const b = allBookings.find((x) => x.id === id) || {}; return role === 'sub' ? !b.sub_assignee_id : !b.assignee_id; });
    skipped = before - ids.length;
    if (!ids.length) { toast('🔒 수정금지: 이미 배정된 일정은 변경되지 않아요.'); return; }
  }
  const who = staffMap[aid] || {};
  const fitsRole = role === 'sub' ? who.can_sub !== false : who.can_main !== false;
  if (!fitsRole && !confirm(`${staffName(aid)} 작가는 ${role === 'sub' ? '서브' : '메인'} 배정 대상이 아닙니다.\n그래도 배정할까요?`)) return;

  // 겹치거나 불가인 일정이 섞여 있으면 알려주고 물어본다.
  // ⚠ 'same'(그날 다른 일정은 있지만 시간은 넉넉함) 은 막을 일이 아니다 — 물어보지 않는다
  const clash = ids.filter((id) => {
    const v = (confMap[id] || {})[aid];
    return v && v.s !== 'same';
  });
  if (clash.length && !allowConf) {
    const lines = clash.slice(0, 6).map((id) => {
      const b = allBookings.find((x) => x.id === id) || {};
      const v = (confMap[id] || {})[aid] || {};
      return `· ${fmtDate(b.wedding_date)} ${kTimeShort(b.wedding_time) || ''} ${b.contractor_name || ''}`
        + ` — ${v.s === 'off' ? '작가가 불가로 표시' : '겹침 ' + (v.d || '')}`;
    }).join('\n');
    const more = clash.length > 6 ? `\n… 외 ${clash.length - 6}건` : '';
    if (!confirm(`${staffName(aid)} 작가는 아래 ${clash.length}건이 걸립니다.\n\n${lines}${more}\n\n그래도 배정할까요?`)) return;
  }
  // 되돌리기용 직전 상태 스냅샷
  lastAssign = ids.map((id) => { const b = allBookings.find((x) => x.id === id) || {}; return { id, main: b.assignee_id || '', sub: b.sub_assignee_id || '' }; });
  const { error } = await sb.rpc('admin_assign_role', { p_ids: ids, p_assignee: aid, p_role: role });
  if (error) { lastAssign = null; alert('배정 실패: ' + error.message); return; }
  ids.forEach((id) => { const b = allBookings.find((x) => x.id === id); if (b) { if (role === 'sub') b.sub_assignee_id = aid; else b.assignee_id = aid; } });
  toast(`${ids.length}건 → ${staffName(aid)} ${role === 'sub' ? '서브' : '메인'} 배정 완료${skipped ? ` (배정된 ${skipped}건 제외)` : ''}`);
  invalidateConf();
  updateUndoBtn();
  renderSchedule(); renderCalendar(); renderDashboard();
  clearSchedChecks();
}
if ($('schedAssignMain')) $('schedAssignMain').addEventListener('click', () => bulkAssign('main'));
if ($('schedAssignSub')) $('schedAssignSub').addEventListener('click', () => bulkAssign('sub'));
if ($('schedUndo')) {
  $('schedUndo').addEventListener('click', async () => {
    if (!lastAssign || !lastAssign.length) { toast('되돌릴 배정이 없어요.'); return; }
    const snap = lastAssign;
    const { error } = await sb.rpc('admin_restore_assignees', { p_rows: snap });
    if (error) { alert('되돌리기 실패: ' + error.message); return; }
    snap.forEach((s) => { const b = allBookings.find((x) => x.id === s.id); if (b) { b.assignee_id = s.main || null; b.sub_assignee_id = s.sub || null; } });
    lastAssign = null; updateUndoBtn(); invalidateConf();
    toast(`${snap.length}건 직전 배정으로 되돌림`);
    renderSchedule(); renderCalendar(); renderDashboard();
  });
}
function schedShareText(rows) {
  const fmtDot = ymdDot;   // 작가에게 보내는 글도 같은 모양으로
  const pkg = (b) => ((b.package || '').replace(/\s*\(.*\)\s*/, '') || '베이직');
  return rows.map((b) => {
    // ⚠ 작가에게 나가는 글이다. 앨범·출장·대표지정은 뺀다 (대표 2026-08-31)
    const opts = shootOpts(b);
    return [
      `* 예식날짜 : ${fmtDot(b.wedding_date)}`,
      `* 예식장소 : ${b.wedding_venue || '-'}`,
      `* 예식시간 : ${b.wedding_time || '-'}`,
      '',
      `* 신부님 성함 : ${b.bride_name || '-'}`,
      `* 신부님 연락처 : ${b.bride_phone || '-'}`,
      '',
      `* 신랑님 성함 : ${b.groom_name || '-'}`,
      `* 신랑님 연락처 : ${b.groom_phone || '-'}`,
      '',
      `* 상품 : ${pkg(b)}`,
      `* 옵션 : ${opts.length ? opts.join(', ') : '없음'}`,
    ].join('\n');
  }).join('\n\n━━━━━━━━━━\n\n');
}
async function copySchedText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch (_) { prompt('아래 내용을 복사하세요:', text); }
}
if ($('schedShare')) {
  $('schedShare').addEventListener('click', async () => {
    const ids = schedChecked();
    if (!ids.length) { toast('공유할 일정을 선택하세요.'); return; }
    const rows = ids.map((id) => allBookings.find((b) => b.id === id)).filter(Boolean)
      .sort((a, b) => (wDate(a) - wDate(b)) || (a.wedding_time || '').localeCompare(b.wedding_time || ''));
    await copySchedText(schedShareText(rows), `${rows.length}건 스케줄 복사됨! 작가에게 붙여넣기 하세요.`);
  });
}

/* ===== 담당자 관리 ===== */
// 작가 카카오톡 채널 '온더브라이드 작가전용'.
// 채널을 추가하고 작가가 먼저 말을 걸어와야 우리가 카톡을 보낼 수 있다.
// 채널 홈(http://pf.kakao.com/_LmxgiX) 대신 채팅 주소를 쓴다 — 누르면 바로 채팅창이라
// '성함 한 번 보내기' 까지 손이 제일 적게 간다. 비워두면 안내문에서 채널 부분이 통째로 빠진다.
const STAFF_CHANNEL = 'https://pf.kakao.com/_LmxgiX/chat';
const STAFF_CHANNEL_NAME = '온더브라이드 작가전용';

/* 작가에게 보낼 안내문 (대표 2026-08-31 «작가 안내문을 만들자» → «넘 긴데 간결하게 가자»).
   링크는 작가마다 다르다 — 작가 관리에서 📋 를 누르면 그 사람 것이 만들어진다.

   ⚠ 짧게 쓴다. 카톡에서 읽는 글이라 길면 안 읽고 넘기신다.
     자세한 것은 캘린더 [안내] 칸에 다 있다 — 여기서는 **거기로 보내기만** 한다.
     4시간 규칙·연락처 2주·석 달 자동 멈춤 같은 것을 여기 또 적지 않는다.
   ⚠ 그래도 이 넷은 뺄 수 없다.
     ① 링크 ② 홈 화면 추가·알림 켜기 ③ 카톡 안에서는 그 둘이 안 된다는 것
     ④ 개인 일정은 대표가 못 본다는 것 (안 적으면 아무도 안 쓰신다) */
/* 다 같이 보내는 캘린더 안내문 (대표 2026-08-31
   «작가한테 캘린더 안내보내는거 그냥 통일해서 한꺼번에 보내게 다시 적어줘봐 링크 안줘도 돼»)

   작가마다 다른 링크가 없어서 단체 대화방에 한 번만 붙이면 된다.
   링크는 전에 각자 받으신 것을 쓰시면 된다 — 그래서 「전에 보내드린 링크」 로 짚어준다.
   ⚠ 사람마다 다른 링크가 필요하면 staffCalMsg 를 쓴다 (작가 관리의 📋). 그건 그대로 둔다.
   ⚠ 두 글이 서로 다른 말을 하면 안 된다. 고칠 때 둘 다 본다 */
function staffGuideMsg() {
  return [
    '[온더브라이드] 작가님, 캘린더가 새로워졌습니다.',
    '',
    '예식이 배정되면 캘린더에 바로 뜨고 알림도 갑니다.',
    '전에 보내드린 작가님 캘린더 링크로 들어가 주세요.',
    '',
    '두 가지만 부탁드립니다.',
    '1. 맨 아래 [홈 화면에 추가]',
    '2. 홈에 생긴 앱을 열고 [알림 받기]',
    '',
    '※ 이 둘은 카카오톡 안에서는 안 됩니다.',
    '   링크를 누른 뒤 오른쪽 위 ⋮ 를 눌러',
    '   [다른 브라우저로 열기] 로 열어주세요.',
    '',
    '배정·변경·취소는 [확인] 칸에 모입니다.',
    '보시고 [확인했어요] 만 눌러주시면 됩니다.',
    '',
    '촬영이 안 되는 날은 [촬영불가],',
    '다른 촬영은 [다른촬영등록],',
    '개인 일정은 [개인일정등록] 에 적어주세요.',
    '개인 일정은 저에게 「개인 일정」 이라고만 보입니다.',
    '',
    /* ⚠ 「불가 여부를 수요일까지」는 뺐다 (대표 2026-08-31 «이번 일회성이니까 빼»).
       이 글은 새 작가 들어오실 때도 다시 쓰는 틀이라, 이번 한 번만 필요한 말을 넣어두면
       다음에 그대로 나간다. 이번에 보내실 때만 대표가 한 줄 붙이신다 */
    '자세한 사용법은 [안내] 칸에 있습니다.',
    '링크를 잃어버리셨으면 말씀해 주세요. 다시 보내드립니다.',
  ].join('\n');
}

function staffCalMsg(id) {
  const s = staffMap[id] || {};
  const url = location.origin + '/staff-calendar?s=' + id;
  const ch = STAFF_CHANNEL
    ? ['', '카카오톡 채널 [' + STAFF_CHANNEL_NAME + ']', STAFF_CHANNEL]
    : [];
  return [
    '[온더브라이드] ' + (s.name || '') + ' 작가님, 캘린더가 새로워졌습니다.',
    '',
    '예식이 배정되면 캘린더에 바로 뜨고 알림도 갑니다.',
    '',
    url,
    '',
    '두 가지만 부탁드립니다.',
    '1. 맨 아래 [홈 화면에 추가]',
    '2. 홈에 생긴 앱을 열고 [알림 받기]',
    '',
    '※ 이 둘은 카카오톡 안에서는 안 됩니다.',
    '   링크를 누른 뒤 오른쪽 위 ⋮ 를 눌러',
    '   [다른 브라우저로 열기] 로 열어주세요.',
    '',
    '배정·변경·취소는 [확인] 칸에 모입니다.',
    '보시고 [확인했어요] 만 눌러주시면 됩니다.',
    '',
    '촬영이 안 되는 날은 [촬영불가],',
    '다른 촬영은 [다른촬영등록],',
    '개인 일정은 [개인일정등록] 에 적어주세요.',
    '개인 일정은 저에게 「개인 일정」 이라고만 보입니다.',
    '',
    /* ⚠ 「불가 여부를 수요일까지」는 뺐다 (대표 2026-08-31 «이번 일회성이니까 빼»).
       이 글은 새 작가 들어오실 때도 다시 쓰는 틀이라, 이번 한 번만 필요한 말을 넣어두면
       다음에 그대로 나간다. 이번에 보내실 때만 대표가 한 줄 붙이신다 */
    '자세한 사용법은 [안내] 칸에 있습니다.',
    '링크는 작가님 전용이니 전달하지 말아 주세요.',
  ].concat(ch).join('\n');
}

function renderStaff() {
  if (!$('staffList')) return;
  $('staffEmpty').hidden = allStaff.length > 0;
  $('staffList').innerHTML = allStaff.map((s) => `
    <div class="staff-item${s.active ? '' : ' inactive'}" data-id="${s.id}"
      style="--sc:${isHex(s.color) ? s.color : (staffColor(s.id) || '#888888')}">
      <!-- --sc = 그 작가의 캘린더 색. 디자인 3 에서 줄 왼쪽 가는 세로줄로 그린다 (12/19 대표 3848) -->
      <!-- 폰에서 흩어지지 않게 세 묶음으로 나눈다 (대표 «모바일이 영 정리정돈이 안되네», 2026-08-28).
           넓은 화면에서는 display: contents 라 예전처럼 한 줄로 늘어선다 -->
      <div class="st-r1">
        <!-- 캘린더를 마지막으로 연 때 — 줄 맨 왼쪽 (대표 «이름 왼쪽 제일 왼쪽에»).
             ⚠ 폰에는 «손가락 올려두기» 가 없다. title 은 컴퓨터용으로 두고, **눌러서도** 보게 한다 -->
        ${(() => { const v = seenText(s.id);
          return `<button type="button" class="st-seen ${v.cls}" data-seen="${esc(v.tip)}"
            title="${esc(v.tip)}" aria-label="${esc(v.tip)}">${v.icon}</button>`; })()}
        <input type="text" class="st-name" data-id="${s.id}" value="${esc(s.name || '')}" placeholder="이름" />
        <input type="text" class="st-phone js-phone" data-id="${s.id}" value="${esc(s.phone || '')}" placeholder="연락처" />
      </div>
      <div class="st-r2">
        <span class="st-color-wrap" title="달력·스케줄에 표시될 작가 색">
          <input type="color" class="st-color" data-id="${s.id}" value="${isHex(s.color) ? s.color : (staffColor(s.id) || '#888888')}" ${isHex(s.color) ? '' : 'disabled'} />
          <label class="st-active"><input type="checkbox" class="st-auto" data-id="${s.id}" ${isHex(s.color) ? '' : 'checked'} /> 자동색</label>
        </span>
        <label class="st-active" title="메인 작가로 배정할 수 있음"><input type="checkbox" class="st-main" data-id="${s.id}" ${s.can_main !== false ? 'checked' : ''} /> 메인</label>
        <label class="st-active" title="2인 촬영 서브로 배정할 수 있음"><input type="checkbox" class="st-sub" data-id="${s.id}" ${s.can_sub !== false ? 'checked' : ''} /> 서브</label>
        <button type="button" class="st-rep${s.is_rep ? ' on' : ''}" data-id="${s.id}"
          title="${s.is_rep ? '대표입니다' : '이 분을 대표로 지정'}">대표</button>
        <label class="st-active"><input type="checkbox" class="st-act" data-id="${s.id}" ${s.active ? 'checked' : ''} /> 활성</label>
      </div>
      <div class="st-r3">
        <!-- 캘린더 열기·안내문 복사 — 글자를 떼고 그림만 (대표 «이걸 이모티콘으로»)
             adm=1 — 대표가 확인하려고 여는 것이라 접속으로 세지 않는다 (2026-08-28) -->
        <a class="btn-ic st-cal" href="/staff-calendar?s=${s.id}&adm=1" target="_blank" rel="noopener"
          title="작가 캘린더 열기" aria-label="작가 캘린더 열기">📅</a>
        <button type="button" class="btn-ic st-callink" data-id="${s.id}"
          title="작가에게 그대로 붙여넣을 안내문 복사" aria-label="안내문 복사">📋</button>
        <button class="btn-sm st-save" data-id="${s.id}">저장</button>
        <button class="btn-sm st-del" data-id="${s.id}">삭제</button>
      </div>
    </div>`).join('');

  hookPhone($('staffList'));

  /* 접속 동그라미를 누르면 설명이 뜬다 (대표 «손가락 올려서 시간 나오는건 작동이 안되는데?»).
     폰에는 «올려두기» 가 없어 title 이 안 보인다 — 눌러도 같은 말이 나오게 한다 */
  $('staffList').querySelectorAll('.st-seen').forEach((b) =>
    b.addEventListener('click', () => toast(b.dataset.seen || '')));

  // 작가에게 카톡으로 그대로 붙여넣을 안내문 (링크 포함)
  $('staffList').querySelectorAll('.st-callink').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const text = staffCalMsg(btn.dataset.id);
      try { await navigator.clipboard.writeText(text); toast('안내문 복사됨 · 작가에게 붙여넣으세요'); }
      catch (_) { prompt('아래 내용을 복사하세요:', text); }
    }));

  // 대표는 한 명뿐이라 줄마다 네모를 두지 않는다 (대표 요청 2026-08-24).
  // 누르면 그 자리에서 바로 옮겨간다 — 저장을 따로 안 눌러도 된다.
  // 서버(admin_staff_update)가 나머지 사람의 대표 표시를 알아서 내린다.
  $('staffList').querySelectorAll('.st-rep').forEach((el) =>
    el.addEventListener('click', async () => {
      if (el.classList.contains('on')) { toast('이미 대표로 되어 있습니다.'); return; }
      const id = el.dataset.id;
      const q = (c) => $('staffList').querySelector(`.${c}[data-id="${id}"]`);
      const auto = q('st-auto').checked;
      el.disabled = true;
      // 이 줄에 손대던 값이 있으면 그대로 함께 보낸다 (대표만 바꾸다 다른 걸 날리지 않게)
      const { error } = await sb.rpc('admin_staff_update', {
        p_id: id, p_name: q('st-name').value.trim(), p_phone: q('st-phone').value.trim(),
        p_active: q('st-act').checked, p_rep: true,
        p_color: auto ? '' : q('st-color').value,
        p_can_main: q('st-main').checked, p_can_sub: q('st-sub').checked });
      el.disabled = false;
      if (error) { alert('대표 지정 실패: ' + error.message); return; }
      await loadStaff();
      invalidateConf();
      renderStaff();
      renderDashboard();
      toast((staffMap[id] || {}).name + ' 작가님을 대표로 지정했습니다.');
    }));

  // '자동색' 체크 → 색 선택기 비활성(자동 팔레트), 해제 → 직접 지정 가능
  $('staffList').querySelectorAll('.st-auto').forEach((cb) =>
    cb.addEventListener('change', () => {
      const picker = $('staffList').querySelector(`.st-color[data-id="${cb.dataset.id}"]`);
      picker.disabled = cb.checked;
    })
  );

  /* 한 줄을 통째로 저장한다. 저장 단추와 **체크 세 개가 같은 길**을 쓴다
     (대표 2026-09-15 «○○○ 손대희 활성 해제 했는데» — 체크만 풀고 저장을 안 누르셔서
      DB 는 그대로였다. 대표 지정은 누르면 바로 저장되는데 활성·메인·서브만 단추를 기다렸다) */
  const saveStaffRow = async (id, said) => {
    const pick = (c) => $('staffList').querySelector(`.${c}[data-id="${id}"]`);
    const name = pick('st-name').value.trim();
    const phone = pick('st-phone').value.trim();
    const active = pick('st-act').checked;
    const rep = pick('st-rep').classList.contains('on');
    const auto = pick('st-auto').checked;
    const color = auto ? '' : pick('st-color').value;   // ''=자동, #RRGGBB=지정
    const canMain = pick('st-main').checked;
    const canSub = pick('st-sub').checked;
    if (!name) { alert('이름을 입력하세요.'); return false; }
    if (!canMain && !canSub) { alert('메인·서브 중 하나는 체크해 주세요.'); renderStaff(); return false; }
    const { error } = await sb.rpc('admin_staff_update', { p_id: id, p_name: name, p_phone: phone, p_active: active, p_rep: rep, p_color: color, p_can_main: canMain, p_can_sub: canSub });
    if (error) { alert('저장 실패: ' + error.message); renderStaff(); return false; }
    await loadStaff();
    invalidateConf();
    renderStaff();
    renderDashboard();
    toast(said || '저장되었습니다.');
    return true;
  };

  $('staffList').querySelectorAll('.st-save').forEach((btn) =>
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      await saveStaffRow(btn.dataset.id);
      btn.disabled = false;
    })
  );

  /* ★ 체크는 **누르는 즉시** 저장한다 — 저장 단추를 기다리지 않는다.
     ⚠ 무엇이 어떻게 바뀌었는지 말로 알려준다. 「저장되었습니다」 만으로는
       내가 무엇을 껐는지 확인이 안 된다 */
  const FLAG = { 'st-act': '활성', 'st-main': '메인', 'st-sub': '서브' };
  Object.keys(FLAG).forEach((cls) =>
    $('staffList').querySelectorAll('.' + cls).forEach((cb) =>
      cb.addEventListener('change', () => {
        const who = (staffMap[cb.dataset.id] || {}).name || '';
        saveStaffRow(cb.dataset.id, who + ' — ' + FLAG[cls] + (cb.checked ? ' 켰습니다' : ' 껐습니다'));
      })));
  $('staffList').querySelectorAll('.st-del').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('이 담당자를 삭제할까요? (배정된 예식은 미배정으로 바뀝니다)')) return;
      const { error } = await sb.rpc('admin_staff_delete', { p_id: btn.dataset.id });
      if (error) { alert('삭제 실패: ' + error.message); return; }
      await loadStaff();
      renderStaff();
    })
  );
}
/* ===== 작가 등록 접기 (대표 2026-10-09 «작가등록은 접어놔주고») =====
   새 작가는 가끔이다 — 평소엔 머리 한 줄만 보이고 누르면 펴진다. 펴면 이름 칸에 바로 쓴다.
   화살표는 누르면 벌어질 일: 접혀 있으면 ∨ · 펴 있으면 ∧ (aria-expanded 를 보고 CSS 가 돌린다) */
function toggleStaffAdd() {
  const btn = $('stAddToggle');
  const body = $('stAddBody');
  if (!btn || !body) return;
  const open = body.hidden;            // 지금 접혀 있으면 → 편다
  body.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open && $('stName')) $('stName').focus();
}
if ($('stAddToggle')) $('stAddToggle').addEventListener('click', toggleStaffAdd);
if ($('stAddBtn')) {
  $('stAddBtn').addEventListener('click', async () => {
    const name = $('stName').value.trim();
    const phone = $('stPhone').value.trim();
    const msg = $('stMsg');
    if (!name) { msg.textContent = '이름을 입력하세요.'; return; }
    $('stAddBtn').disabled = true;
    const { error } = await sb.rpc('admin_staff_add', { p_name: name, p_phone: phone });
    $('stAddBtn').disabled = false;
    if (error) { msg.textContent = '추가 실패: ' + error.message; return; }
    $('stName').value = ''; $('stPhone').value = ''; msg.textContent = '';
    await loadStaff();
    renderStaff();
    toast('담당자를 추가했어요.');
  });
}

/* ===== Gallery management ===== */
// 다가오는 예식 / 다운로드 링크 — 한 박스 안 탭 전환
const schedTabs = document.querySelector('#card-schedule .sched-tabs');
if (schedTabs) {
  schedTabs.addEventListener('click', (e) => {
    const t = e.target.closest('.stab');
    if (!t) return;
    const which = t.dataset.stab;
    schedTabs.querySelectorAll('.stab').forEach((x) => x.classList.toggle('active', x === t));
    $('listUpcoming').hidden = which !== 'upcoming';
    $('listDownload').hidden = which !== 'download';
  });
}

/* 작가 미확인 — 배정 확인 / 월요일 체크 / 설문 확인
   (2026-08-28 둘로 나눔 · 2026-08-31 「배정 확인」이 앞에 붙음 · 2026-09-17 이름을 그렇게 고침)
   ⚠ 묶음을 더할 때 여기 줄도 같이 늘려야 한다. 안 그러면 새 목록이 안 닫힌다 */
const UNCONF_LISTS = { as: 'listUnconfAs', chk: 'listUnconf', sv: 'listUnconfSv' };
const unconfTabs = $('unconfTabs');
if (unconfTabs) {
  unconfTabs.addEventListener('click', (e) => {
    const t = e.target.closest('.stab');
    if (!t) return;
    const which = t.dataset.utab;
    unconfTabs.querySelectorAll('.stab').forEach((x) => x.classList.toggle('active', x === t));
    Object.entries(UNCONF_LISTS).forEach(([k, id]) => { if ($(id)) $(id).hidden = which !== k; });
  });
}

/* 탭바 고정: 헤더 높이를 실측해 --headh 로 넘김(버튼 줄바꿈·모바일 대응) */
function syncHeadHeight() {
  const head = document.querySelector('.dash-head');
  if (!head || !head.offsetHeight) return;
  document.documentElement.style.setProperty('--headh', head.offsetHeight + 'px');
}
window.addEventListener('resize', syncHeadHeight);
window.addEventListener('load', syncHeadHeight);
if (window.ResizeObserver) {
  const h = document.querySelector('.dash-head');
  if (h) new ResizeObserver(syncHeadHeight).observe(h);
}
syncHeadHeight();

/* ===== 새로고침·뒤로가기해도 보던 탭 유지 =====
   현재 위치를 주소 해시(#stats/feedback 같은)에 적어두고, 열 때 그대로 되살린다.
   되살리는 동안에는 해시를 다시 쓰지 않도록 applyingHash 로 잠근다(무한루프 방지). */
let applyingHash = false;
function setHash(v) {
  if (applyingHash) return;
  if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
}
function applyHash() {
  let [tab, sub] = (location.hash.slice(1) || 'dashboard').split('/');
  /* 배정 이력이 설정 → 캘린더로 옮겨갔다 (대표 2026-09-08).
     예전 주소(#settings/audit)를 눌러 들어오시면 새 자리로 보낸다 —
     그냥 두면 설정만 열리고 이력은 안 나온다 */
  if (tab === 'settings' && sub === 'audit') { tab = 'calendar'; sub = 'audit'; }
  const btn = document.querySelector('.dtab[data-tab="' + (tab || 'dashboard') + '"]');
  if (!btn) return;
  applyingHash = true;
  try {
    if (!btn.classList.contains('active') || tab === 'dashboard') btn.click();
    if (tab === 'settings' && sub) {
      const sb2 = document.querySelector('#tab-settings .sub-tab[data-subtab="' + sub + '"]');
      if (sb2) sb2.click();
    }
    // 2026-08-28 새 서브 칸들 — 새로고침해도 보던 자리로 돌아온다
    if (tab === 'calendar') calSub(sub || 'cal');
    if (tab === 'people') peSub(sub || 'eval');
    if (tab === 'stats' && (sub || stFirst()) !== stCur) stSub(sub || stFirst());
  } finally { applyingHash = false; }
}
window.addEventListener('hashchange', applyHash);

/* ===== 캘린더 안의 두 칸 (캘린더 · 예약) — 대표 지시 2026-08-28
   «캘린더가 상위 메뉴 / 그 안에 들어가면 기본은 캘린더 / 다른 서브메뉴로 예약» ===== */
/* 2026-09-08 「배정 이력」이 설정에서 여기로 왔다 (대표 «캘린더메뉴에 서브로 넣어줘
   캘린더에서 배정하고 바로 확인 할 수 있게»). 세 칸이 됐다 */
const CAL_SUBS = ['cal', 'book', 'audit'];
let calCur = 'cal';
function calSub(sub) {
  calCur = CAL_SUBS.indexOf(sub) >= 0 ? sub : 'cal';
  if ($('calBody')) $('calBody').hidden = calCur !== 'cal';
  if ($('bookBody')) $('bookBody').hidden = calCur !== 'book';
  if ($('tab-audit')) $('tab-audit').hidden = calCur !== 'audit';
  const box = $('calSubtabs');
  if (box) box.querySelectorAll('.sub-tab').forEach((b) =>
    b.classList.toggle('active', b.dataset.csub === calCur));
  if (calCur === 'cal') { renderCalendar(); renderSchedule(); }
  if (calCur === 'audit') renderAudit();
  setHash(calCur === 'cal' ? 'calendar' : 'calendar/' + calCur);
}
const calSubtabs = $('calSubtabs');
if (calSubtabs) calSubtabs.addEventListener('click', (e) => {
  const b = e.target.closest('.sub-tab');
  if (b) calSub(b.dataset.csub);
});

/* ===== 「작가」 메뉴의 네 칸 — 대표 지시 2026-08-28
   «작가 평가+감점 / 받은응답 / 작가관리», 2026-08-29 «공지» 하나 더
   ⚠ 평가와 받은 응답은 같은 자료를 쓴다 — 어느 칸이든 renderFeedback() 한 번이면 된다 ===== */
let peCur = 'eval';
function peSub(sub) {
  peCur = ['eval', 'items', 'manage', 'notice'].indexOf(sub) >= 0 ? sub : 'eval';
  if ($('peEval')) $('peEval').hidden = peCur !== 'eval';
  if ($('peItems')) $('peItems').hidden = peCur !== 'items';
  if ($('peManage')) $('peManage').hidden = peCur !== 'manage';
  if ($('peNotice')) $('peNotice').hidden = peCur !== 'notice';
  const box = $('peSubtabs');
  if (box) box.querySelectorAll('.sub-tab').forEach((b) =>
    b.classList.toggle('active', b.dataset.psub === peCur));
  if (peCur === 'eval' || peCur === 'items') renderFeedback();
  if (peCur === 'manage') renderStaff();
  if (peCur === 'notice') noticeInit();
  setHash(peCur === 'eval' ? 'people' : 'people/' + peCur);
}

/* ===== 전체 작가 공지 (대표 2026-08-29 «전체 작가 공지 캘린더로 할 수 있게 해줘»)
   한 번 쓰면 받을 작가들 캘린더 「알림」 칸에 남고 폰도 울린다. 알림톡으로는 안 나간다.
   받을 사람 = 활성화 + (스케줄 받는 중 이거나 앞으로 잡힌 예식이 있는 사람).
   ⚠ 보내기 전에 **누구에게 가는지 이름을 먼저 보여준다** — 전체에게 한 번에 가는 것이라
     잘못 보내면 되돌릴 수 없다 */
let ntTargets = null;

async function noticeInit() {
  const who = $('ntWho');
  const len = $('ntBody');
  if (len && !len.dataset.bound) {
    len.dataset.bound = '1';
    len.addEventListener('input', () => { if ($('ntLen')) $('ntLen').textContent = len.value.length; });
  }
  const btn = $('ntSend');
  if (btn && !btn.dataset.bound) { btn.dataset.bound = '1'; btn.addEventListener('click', noticeSend); }

  /* 다 같이 보낼 캘린더 안내문 — 보이는 대로 복사된다 (대표 2026-08-31).
     ⚠ 화면에 글을 두 벌 두지 않는다. 상자에 채운 그 글을 그대로 복사한다 —
       따로 만들면 보시는 것과 붙여넣는 것이 어긋나는 날이 온다 */
  const gb = $('guideBox');
  if (gb) gb.textContent = staffGuideMsg();
  const gc = $('guideCopy');
  if (gc && !gc.dataset.bound) {
    gc.dataset.bound = '1';
    gc.addEventListener('click', async () => {
      const text = gb ? gb.textContent : staffGuideMsg();
      try { await navigator.clipboard.writeText(text); if ($('guideMsg')) $('guideMsg').textContent = '복사됐습니다. 단체 대화방에 붙여넣으세요.'; }
      catch (_) { prompt('아래 내용을 복사하세요:', text); }
    });
  }

  if (ntTargets) { noticeWho(); return; }
  const { data, error } = await sb.rpc('admin_staff_notice_targets');
  if (error) { if (who) who.textContent = '받을 사람을 불러오지 못했습니다. (' + error.message + ')'; return; }
  ntTargets = Array.isArray(data) ? data : [];
  noticeWho();
}

function noticeWho() {
  const who = $('ntWho');
  if (!who) return;
  const list = ntTargets || [];
  if (!list.length) { who.textContent = '지금은 받을 작가가 없습니다.'; return; }
  who.innerHTML = `<b>${list.length}명</b>에게 갑니다 — ${esc(list.map((x) => x.name).join(', '))}`;
}

async function noticeSend() {
  const btn = $('ntSend');
  const title = String(($('ntTitle') || {}).value || '').trim();
  const body = String(($('ntBody') || {}).value || '').trim();
  const msg = $('ntMsg');
  if (msg) msg.textContent = '';
  if (!title) { if (msg) msg.textContent = '제목을 적어주세요.'; return; }
  if (!body) { if (msg) msg.textContent = '내용을 적어주세요.'; return; }

  const list = ntTargets || [];
  if (!confirm(`작가 ${list.length}명에게 공지를 보냅니다.\n\n`
    + list.map((x) => '· ' + x.name).join('\n')
    + `\n\n제목: ${title}\n\n${body}\n\n캘린더 알림 칸에 남고 폰으로도 울립니다. 알림톡은 안 갑니다.`)) return;

  btn.disabled = true;
  const before = btn.textContent;
  btn.textContent = '보내는 중…';
  const { data, error } = await sb.rpc('admin_staff_notice_send', { p_title: title, p_body: body });
  btn.disabled = false;
  btn.textContent = before;
  if (error) { if (msg) msg.textContent = '보내지 못했습니다. (' + error.message + ')'; return; }

  $('ntTitle').value = '';
  $('ntBody').value = '';
  if ($('ntLen')) $('ntLen').textContent = '0';
  toast((data && data.n ? data.n : 0) + '명에게 보냈습니다');
}
const peSubtabs = $('peSubtabs');
if (peSubtabs) peSubtabs.addEventListener('click', (e) => {
  const b = e.target.closest('.sub-tab');
  if (b) peSub(b.dataset.psub);
});

const dashTabs = document.querySelector('.dash-tabs');
if (dashTabs) {
  dashTabs.addEventListener('click', (e) => {
    const t = e.target.closest('.dtab');
    if (!t) return;
    document.querySelectorAll('.dtab').forEach((x) => x.classList.toggle('active', x === t));
    const tab = t.dataset.tab;
    /* 2026-08-28 메뉴 재편 (대표 지시)
         캘린더 안에 예약이 서브로 들어왔다 · 「작가」 상위 메뉴가 새로 생겼다 */
    $('tab-dashboard').hidden = tab !== 'dashboard';
    $('tab-calendar').hidden = tab !== 'calendar';
    $('tab-people').hidden = tab !== 'people';
    $('tab-select').hidden = tab !== 'select';
    $('tab-album').hidden = tab !== 'album';
    $('tab-stats').hidden = tab !== 'stats';
    $('tab-settings').hidden = tab !== 'settings';
    if (tab === 'dashboard') { renderDashboard(); loadEvents(); loadHomeRt(); }
    if (tab === 'calendar') calSub(calCur);
    if (tab === 'people') peSub(peCur);
    if (tab === 'select') renderSelect();
    if (tab === 'album') renderAlbum();
    // 통계를 열면 홈의 「한눈에」 숫자도 같이 새로 받아둔다
    if (tab === 'stats') { stSub(stCur); renderHomeStats(true); }
    if (tab === 'settings') showSubtab(currentSubtab);
    if (tab !== 'calendar' && tab !== 'people' && tab !== 'settings' && tab !== 'stats') setHash(tab);
    if (window.scrollY > 0) window.scrollTo({ top: 0 });  // 새 탭 내용을 처음부터 보이게
  });
}


/* ===== 통계 (자체 방문 집계) =====
   수집은 analytics.js → log_pageview RPC. 여기서는 admin_analytics 로 집계만 읽는다. */
let statsDays = 7;
let statsLoaded = false;

/* 유입 도메인을 사람이 읽는 묶음으로 (2026-11-29 «어디서 들어온 통계 더 디테일하게»)
   네이버는 검색·블로그·카페가 전혀 다른 곳이라 갈라 센다. 모르는 도메인은 그 이름 그대로 한 묶음.
   ⚠ 순서가 중요하다 — 네이버 검색·블로그·카페를 «네이버 기타» 보다 앞에 둔다 (먼저 맞는 것이 이긴다) */
const SRC_GROUPS = [
  [/(^|\.)search\.naver\.com$/, '네이버 검색'], [/(^|\.)blog\.naver\.com$/, '네이버 블로그'],
  [/(^|\.)cafe\.naver\.com$/, '네이버 카페'], [/(^|\.)naver\.com$/, '네이버 기타'],
  [/(^|\.)google\./, '구글'], [/(^|\.)instagram\.com$/, '인스타그램'], [/(^|\.)threads\.(com|net)$/, '쓰레드'],
  [/(^|\.)facebook\.com$|(^|\.)fb\.com$/, '페이스북'], [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, '유튜브'],
  [/(^|\.)daum\.net$|(^|\.)kakao\.com$/, '다음·카카오'], [/(^|\.)bing\.com$/, '빙'], [/(^|\.)tistory\.com$/, '티스토리'],
];
const SRC_NONE = '출처 없음';
function srcGroupOf(ref) {
  if (!ref) return SRC_NONE;
  for (const [re, nm] of SRC_GROUPS) if (re.test(ref)) return nm;
  return ref;
}
/* 대표가 단 링크 꼬리표(?src=) 이름 — 모르는 것은 «?src=이름» 그대로 보인다 */
const TAG_NAMES = { insta: '인스타그램 프로필 링크', youtube: '유튜브 영상 설명 링크' };
const HOME_SECTIONS = { about: '소개 · 이야기', gallery: '갤러리', pricing: '상품 가격', event: '이벤트', contact: '문의하기', booking: '예약신청', 'booking-start': '예약신청 시작 버튼 ⭐',
  // 2026-10-05 부터 센다 — 카톡 단추를 키운 뒤 손님이 어느 쪽으로 가는지 (대표 «다 메일로 보내네...»)
  'kakao-chat': '카톡 상담 누름 💬', 'inquiry-sent': '메일 문의 보냄 ✉️',
  // 2026-12-12 부터 — 가격 칸을 /price 로 옮기고 홈에는 맛보기만. 그 앞의 「상품 가격」은 폰에서 거의 안 세졌다(칸이 너무 길어서)
  'price-peek': '가격 맛보기',
  // 2026-12-14 부터 — 갤러리를 /gallery 로 옮기고 홈에는 사진 몇 장만. 그 앞의 「갤러리」(gallery)는 이날로 끝
  'gallery-peek': '갤러리 맛보기',
  // 2026-12-14 부터 — 이벤트를 /event 로 옮기고 홈에는 두 줄만. 그 앞의 「이벤트」(event)는 폰에서 거의 안 세졌다(칸이 길어서)
  'event-peek': '이벤트 맛보기' };
function pathLabel(p) {
  if (p === '/' || p === '') return '홈 (첫 화면)';
  if (p.startsWith('/#')) { const k = p.slice(2); return '홈 · ' + (HOME_SECTIONS[k] || k); }
  // 가격 페이지 (2026-12-12 부터). 그 안의 반응(카톡 단추)은 '/price#kakao-chat' 로 온다
  if (p === '/price') return '가격 페이지';
  if (p.startsWith('/price#')) { const k = p.slice(7); return '가격 페이지 · ' + (HOME_SECTIONS[k] || k); }
  // 갤러리 페이지 (2026-12-14 부터)
  if (p === '/gallery') return '갤러리 페이지';
  // 예식장 페이지 (2026-12-16 부터) — 주소 글자(%EC…)로 적혀 온다
  if (p.startsWith('/gallery/')) { let v = p.slice(9); try { v = decodeURIComponent(v); } catch (_) {} return '예식장 사진 · ' + v; }
  // 이벤트 페이지 (2026-12-14 부터)
  if (p === '/event') return '이벤트 페이지';
  // 예약 가능 날짜 (2026-12-29 부터) — 고른 날짜는 안 적힌다 (주소의 ? 뒤는 안 센다)
  if (p === '/dates') return '예약 가능 날짜';
  if (p.startsWith('/dates#')) { const k = p.slice(7); return '예약 가능 날짜 · ' + (HOME_SECTIONS[k] || k); }
  // 자주 묻는 질문 (2026-12-28 부터). 그 안의 카톡 누름은 '/faq#kakao-chat' 로 온다
  if (p === '/faq') return '자주 묻는 질문';
  if (p.startsWith('/faq#')) { const k = p.slice(5); return '자주 묻는 질문 · ' + (HOME_SECTIONS[k] || k); }
  if (p === '/blog') return '블로그 목록';
  if (p.startsWith('/blog/posts/')) return '블로그 글 · ' + p.replace('/blog/posts/', '');
  if (p === '/rules') return '규정 안내';
  if (p === '/privacy') return '개인정보처리방침';
  return p;
}
const stNum = (n) => Number(n || 0).toLocaleString('ko-KR');

/* ── 홈의 「한눈에」 요약 (대표 요청 2026-08-23) ──────────────
   홈에 있던 예식 캘린더를 빼고 그 자리에 넣는다. 캘린더는 캘린더 탭에 같은 것이 있고,
   대표가 홈에서는 잘 안 보게 된다고 해서.
   여기서는 숫자만 훑고, 자세히 볼 일은 통계 탭에서 한다. */
let homeStatsAt = 0;
async function renderHomeStats(force) {
  const box = $('homeStatsBody');
  if (!box) return;
  // 새로고침을 눌러도 1분 안에는 다시 안 부른다 — 홈을 그릴 때마다 세 번씩 물을 이유가 없다
  if (!force && homeStatsAt && Date.now() - homeStatsAt < 60000) return;
  const [an, fb, pd] = await Promise.all([
    sb.rpc('admin_analytics', { p_days: 7 }),
    sb.rpc('admin_feedback', { p_days: 90 }),
    sb.rpc('admin_feedback_pending'),
  ]);
  if (an.error && fb.error) { box.innerHTML = '<p class="empty sm">통계를 불러오지 못했습니다.</p>'; return; }
  homeStatsAt = Date.now();
  const a = an.data || {}, f = fb.data || {};
  const pend = Array.isArray(pd.data) ? pd.data.filter((x) => !x.done) : [];
  const tile = (k, v, sub, warn) =>
    '<div class="st-mini-t' + (warn ? ' warn' : '') + '"><span class="st-k">' + esc(k) + '</span>'
    + '<strong>' + v + '</strong><span class="st-sub">' + esc(sub) + '</span></div>';
  box.innerHTML =
    tile('오늘 방문', stNum(a.today && a.today.visits), '페이지뷰 ' + stNum(a.today && a.today.views))
    + tile('최근 7일', stNum(a.week && a.week.visits), '페이지뷰 ' + stNum(a.week && a.week.views))
    + tile('모바일', stNum(a.mobile_pct) + '%', '휴대폰으로 본 비율')
    + tile('작가 평가', (f.avg_score == null ? '-' : f.avg_score), '100점 만점 · ' + (f.count || 0) + '건')
    + tile('설문 미응답', pend.length, '최근 60일 예식', pend.length > 0);

  renderHomeReviews(Array.isArray(f.items) ? f.items : []);
  // 많이 간 예식장 — 한 번만 받아 두면 된다 (2026-08-25 통계에서 홈으로 옮김)
  if (!staffShots) await loadStaffShots();
  renderHomeVenues();
}

/* 신부님들이 설문에 남긴 글 세 개. 위에서 이미 받아온 것을 나눠 쓴다 — 따로 안 부른다 */
const HOME_REV_N = 5;                 // 대표 요청 2026-08-24: 셋 → 다섯
function renderHomeReviews(items) {
  const box = $('homeReviewsBody');
  if (!box) return;
  const said = items.filter((x) => x.next_req || x.message).slice(0, HOME_REV_N);
  if (!said.length) { box.innerHTML = '<p class="empty sm">아직 남겨주신 글이 없습니다.</p>'; return; }
  box.innerHTML = said.map((x) => {
    const wd = x.wedding_date ? ymdDot(x.wedding_date) : '';
    const who = x.bride_name || x.contractor_name || '';
    return '<div class="hr-item" data-id="' + esc(x.booking_id) + '">'
      + '<div class="hr-head">'
        + '<span class="hr-who">' + esc(who) + '</span>'
        + '<span class="hr-staff">' + esc(x.staff_name || '') + (wd ? ' · ' + esc(wd) : '') + '</span>'
        + (x.score == null ? '' : '<span class="hr-score">' + x.score + '점</span>')
      + '</div>'
      // 「다음에 부탁」이 있으면 그걸 먼저 — 고칠 거리라서
      + (x.next_req ? '<p class="hr-next">📝 ' + esc(x.next_req) + '</p>' : '')
      + (x.message ? '<p class="hr-msg">' + esc(x.message) + '</p>' : '')
      + '</div>';
  }).join('');
}

// 홈에서 통계 탭으로
function goStats(sub) {
  const t = document.querySelector('.dtab[data-tab="stats"]');
  if (t) t.click();
  if (sub) stSub(sub);
}
/* 「작가 평가」는 2026-08-28 부터 통계가 아니라 「작가」 메뉴에 있다.
   홈에서 눌렀을 때 옛 자리로 보내면 아무것도 안 뜬다 */
function goPeople(sub) {
  const t = document.querySelector('.dtab[data-tab="people"]');
  if (t) t.click();
  if (sub) peSub(sub);
}
if ($('homeStatsMore')) $('homeStatsMore').addEventListener('click', () => goStats());
if ($('homeReviewsMore')) $('homeReviewsMore').addEventListener('click', () => goPeople('eval'));

async function renderStats() {
  const wrap = $('statsBody');
  if (!wrap) return;
  if (!statsLoaded) wrap.innerHTML = '<p class="empty">불러오는 중…</p>';
  /* 30일·90일은 오늘을 빼고 센다 (대표 2026-09-05 «30일 90일은 오늘 수치 빼도 될꺼같은데»).
     오늘은 아직 안 끝난 날이라 막대 하나가 늘 짧게 서 있고, 그 반쪽이 합계에도 섞인다.
     ⚠ 7일은 그대로 둔다 — 짧게 보는 자리는 «오늘 어떤가»가 궁금한 자리다.
     ⚠ 막대만 빼면 안 된다. 합계도 같이 빠져야 그림과 숫자가 안 어긋난다 (서버가 창을 당긴다) */
  const skipToday = statsDays >= 30;
  const { data, error } = await sb.rpc('admin_analytics',
    { p_days: statsDays, p_skip_today: skipToday });
  if (error || !data) {
    wrap.innerHTML = '<p class="empty">통계를 불러오지 못했습니다. (' + esc(error ? error.message : '응답 없음') + ')</p>';
    return;
  }
  statsLoaded = true;
  const d = data;
  const daily = Array.isArray(d.daily) ? d.daily : [];
  const max = daily.reduce((m, x) => Math.max(m, Number(x.views) || 0), 0) || 1;
  // 날짜 라벨은 최대 10개만 (30·90일에서 글자가 겹치지 않게). 오늘이 항상 표시되도록 뒤에서부터 센다.
  const step = Math.max(1, Math.ceil(daily.length / 10));
  let lblSeq = 0;  // 표시되는 라벨의 순번 — 짝수번째만 모바일에 남긴다
  const bars = daily.map((x, i) => {
    const v = Number(x.views) || 0;
    const md = String(x.d).slice(0, 10).slice(5).replace('-', '.');  // 'YYYY-MM-DD...' → 'MM.DD'
    const showLbl = (daily.length - 1 - i) % step === 0;
    return '<div class="st-bar-col">'
      + '<span class="st-tip"><b>' + esc(md) + '</b>'
        + '<span>페이지뷰 ' + esc(stNum(v)) + '</span>'
        + '<span>방문 ' + esc(stNum(x.visits)) + '</span></span>'
      + '<div class="st-bar-fill" style="height:' + Math.round((v / max) * 100) + '%"></div>'
      + (showLbl ? '<span class="st-bar-lbl' + (lblSeq++ % 2 ? ' alt' : '') + '">' + esc(md) + '</span>' : '') + '</div>';
  }).join('');

  const list = (rows, keyFn, valFn, empty) => rows && rows.length
    ? rows.map((r) => {
        const val = Number(valFn(r)) || 0;
        const top = Number(valFn(rows[0])) || 1;
        return '<div class="st-row"><span class="st-row-bar" style="width:' + Math.round((val / top) * 100) + '%"></span>'
          + '<span class="st-row-k">' + esc(keyFn(r)) + '</span><span class="st-row-v">' + stNum(val) + '</span></div>';
      }).join('')
    : '<p class="empty">' + empty + '</p>';

  wrap.innerHTML =
    '<div class="st-cards">'
    /* ⚠ 오늘을 빼고 보는 중이면 「오늘」 칸을 아예 안 그린다.
         대표 2026-09-05 «오늘 안빠졌는뎅» — 30일을 골랐는데 「오늘 34」 가 서 있으면
         뺐다는 말과 어긋나 보인다. 오늘이 궁금하시면 7일로 바꾸시면 된다.
       ⚠ 「7일」 칸도 같이 어제까지로 당긴다 (서버가 창을 따라 센다).
         한 화면에 반쪽짜리 하루가 섞인 숫자와 안 섞인 숫자가 같이 있으면 안 된다 */
    + (d.skip_today ? ''
      : '<div class="st-card"><span class="st-k">오늘</span><strong>' + stNum(d.today.visits) + '</strong><span class="st-sub">방문 · 페이지뷰 ' + stNum(d.today.views) + '</span></div>')
    + '<div class="st-card"><span class="st-k">' + (d.skip_today ? '직전 7일' : '최근 7일') + '</span><strong>' + stNum(d.week.visits) + '</strong><span class="st-sub">방문 · 페이지뷰 ' + stNum(d.week.views)
      + (d.skip_today ? '<em class="st-note-in">오늘 빼고</em>' : '') + '</span></div>'
    // 기간이 7일이면 바로 위 칸과 똑같은 숫자가 두 번 나온다 — 그때는 뺀다 (대표 요청 2026-08-24)
    // ⚠ 오늘을 뺀 기간이면 그렇게 적는다. 안 적으면 「30일인데 왜 오늘 게 없지」 가 된다
    + (Number(d.days) === 7 ? ''
      : '<div class="st-card"><span class="st-k">최근 ' + d.days + '일</span><strong>' + stNum(d.range.visits)
        + '</strong><span class="st-sub">방문 · 페이지뷰 ' + stNum(d.range.views)
        + (d.skip_today ? '<em class="st-note-in">오늘 빼고 ' + esc(String(d.last_day || '').slice(5).replace('-', '.')) + '까지</em>' : '')
        + '</span></div>')
    + '<div class="st-card"><span class="st-k">모바일</span><strong>' + stNum(d.mobile_pct) + '%</strong><span class="st-sub">휴대폰으로 본 비율</span></div>'
    // 한 번 들어와서 몇 쪽이나 보고 가나. 새로 받아올 것 없이 이미 있는 두 숫자를 나눈다.
    // 1쪽에 가까우면 첫 화면만 보고 나간 것, 커질수록 이것저것 눌러본 것이다.
    // (재방문율은 못 센다 — 방문 번호가 창을 닫으면 없어져서 같은 사람인지 알 수 없다)
    + '<div class="st-card"><span class="st-k">한 번에</span><strong>'
    + (Number(d.range.visits) ? (Math.round((Number(d.range.views) / Number(d.range.visits)) * 10) / 10) : '-')
    + '</strong><span class="st-sub">쪽 · 한 번 들어와서 본 쪽수</span></div>'
    + '</div>'
    + '<div class="dash-card st-chart-card"><div class="dash-card-head"><h3>일자별 <small>(막대 = 페이지뷰)</small></h3></div>'
    + '<div class="st-chart" style="gap:' + (daily.length > 45 ? 1 : 3) + 'px">' + bars + '</div></div>'
    + '<div class="dash-cards st-two">'
    + '<div class="dash-card"><div class="dash-card-head"><h3>많이 본 페이지</h3></div>'
    + list(d.pages, (r) => pathLabel(r.path), (r) => r.views, '아직 기록이 없습니다.') + '</div>'
    /* 「어디서 들어왔나」 는 따로 받아 채운다 (admin_sources) — 방문 하나를 한 칸에만 넣고,
       출처마다 예약 페이지·카톡까지 갔는지를 같이 센다. 여기선 자리만 잡는다 */
    + '<div class="dash-card st-src-card"><div class="dash-card-head"><h3>어디서 들어왔나 <small>(방문 · 예약 · 카톡)</small></h3></div>'
    + '<div id="srcBody"><p class="empty">불러오는 중…</p></div></div>'
    + '</div>'
    + '<div id="clarityBox"></div>'
    + '<p class="st-note">방문 = 브라우저 한 번 열어 둘러본 단위. 구글 애널리틱스 숫자와 몇 % 다를 수 있습니다(광고 차단 사용 등). 기록은 180일 후 자동 삭제됩니다.</p>';
  renderClarity();
  renderSources(Number(d.days), skipToday);
}

/* 출처별 묶음 — 도메인 줄들(admin_sources.refs)을 묶음 이름으로 합친다.
   방문은 한 도메인에만 들어 있으므로 더해도 겹쳐 세지 않는다. */
function srcRollup(refs) {
  const g = {};
  (Array.isArray(refs) ? refs : []).forEach((r) => {
    const nm = srcGroupOf(r.ref);
    const o = g[nm] || (g[nm] = { name: nm, visits: 0, booking: 0, kakao: 0, doms: [] });
    const v = Number(r.visits) || 0;
    o.visits += v; o.booking += Number(r.booking) || 0; o.kakao += Number(r.kakao) || 0;
    if (r.ref && r.ref !== nm) o.doms.push({ ref: r.ref, visits: v });
  });
  return Object.keys(g).map((k) => g[k]).sort((a, b) => b.visits - a.visits);
}

/* 「어디서 들어왔나」 — 대표 2026-11-29 «어디서 들어온거 본 통계 더 디테일하게 · 바로직전 싸이트»
   · 묶음마다 방문 · 예약 페이지까지 간 방문 · 카톡 단추를 누른 방문
   · 로봇으로 보여 뺀 방문 수를 밝힌다 — 조용히 빼지 않는다
   · 아래에 대표가 단 링크 꼬리표(?src=) 별 표가 따로 있다
   ⚠ 기간을 연달아 바꾸면 늦게 온 옛 답이 새 답을 덮을 수 있다 — srcSeq 로 마지막 것만 그린다 */
let srcSeq = 0;
async function renderSources(days, skipToday) {
  const my = ++srcSeq;
  let got;
  try { got = await sb.rpc('admin_sources', { p_days: days, p_skip_today: !!skipToday }); }
  catch (e) { got = { error: { message: String((e && e.message) || e) } }; }
  if (my !== srcSeq) return;
  const box = $('srcBody');
  if (!box) return;
  if (!got || got.error || !got.data) {
    box.innerHTML = '<p class="empty">불러오지 못했습니다. (' + esc(got && got.error ? got.error.message : '응답 없음') + ')</p>';
    return;
  }
  const s = got.data;
  const n = (x) => stNum(x);
  const num = (x) => '<span class="st-src-v' + (Number(x) ? '' : ' zero') + '">' + n(x) + '</span>';
  const row = (name, sub, o, top) =>
    '<div class="st-src-row"><span class="st-row-bar" style="width:' + Math.round(((Number(o.visits) || 0) / (top || 1)) * 100) + '%"></span>'
    + '<span class="st-src-k"><span class="st-src-name">' + esc(name) + '</span>'
    + (sub ? '<span class="st-src-sub">' + esc(sub) + '</span>' : '') + '</span>'
    + num(o.visits) + num(o.booking) + num(o.kakao) + '</div>';
  const head = '<div class="st-src-head"><span></span><span>방문</span><span>예약</span><span>카톡</span></div>';

  const groups = srcRollup(s.refs);
  const topG = groups.length ? groups[0].visits : 1;
  const gHtml = groups.length
    ? head + groups.map((g) => {
        let sub = '';
        if (g.name === SRC_NONE) sub = '카톡·문자 링크 · 앱 안에서 연 것 · 주소 직접 입력이 섞여 있어요';
        else if (g.doms.length) {
          g.doms.sort((a, b) => b.visits - a.visits);
          sub = g.doms.length === 1 ? g.doms[0].ref
            : g.doms.slice(0, 3).map((x) => x.ref + ' ' + n(x.visits)).join(' · ') + (g.doms.length > 3 ? ' 외 ' + (g.doms.length - 3) : '');
        }
        return row(g.name, sub, g, topG);
      }).join('')
    : '<p class="empty">아직 기록이 없습니다.</p>';

  const tags = (Array.isArray(s.tags) ? s.tags : []).slice().sort((a, b) => (Number(b.visits) || 0) - (Number(a.visits) || 0));
  const topT = tags.length ? Number(tags[0].visits) || 1 : 1;
  const tHtml = '<h4 class="st-src-h">내가 단 링크 이름표</h4>'
    + (tags.length
      ? head + tags.map((t) => TAG_NAMES[t.tag]
          ? row(TAG_NAMES[t.tag], '?src=' + t.tag, t, topT)
          : row('?src=' + t.tag, '', t, topT)).join('')
      : '<p class="empty sm">아직 이 이름표로 들어온 방문이 없습니다.</p>')
    + '<p class="st-note">링크 끝에 <b>?src=이름</b> 을 붙이면 여기에 나옵니다. 인스타 프로필 <b>https://onthebride.com/?src=insta</b> · 유튜브 설명 <b>https://onthebride.com/?src=youtube</b></p>';

  const bots = Number(s.bots) || 0;
  box.innerHTML = gHtml
    + '<p class="st-note">예약 = 예약 페이지까지 간 방문 · 카톡 = 카톡 상담 단추를 누른 방문. 방문 하나는 한 칸에만 들어갑니다(처음 연 쪽 기준).'
    + (bots ? ' 로봇으로 보이는 방문 ' + n(bots) + '건은 뺐어요(컴퓨터 · 출처 없음 · 한 쪽만 보고 나간 것).' : '') + '</p>'
    + tHtml;
}

/* ===== 셀렉 매칭 — 신부가 고른 40장의 RAW 찾아 복사 =====
   파일은 올리지 않는다. 브라우저에서 이름만 읽어 쓴다. */
// 맥에서 온 이름은 한글 자모가 풀려 있다(NFD). 드롭박스 쪽은 붙어 있다(NFC).
// 눈에는 같아 보여도 글자로는 달라서, 맞춰보기 전에 한 모양으로 통일한다.
const nfc = (s) => { try { return String(s == null ? '' : s).normalize('NFC'); } catch (e) { return String(s == null ? '' : s); } };
const selBase = (n) => nfc(n).replace(/\.[^.]+$/, '').trim();   // 확장자 뺀 이름

// 신부가 고른 이름들(want) 과 RAW 파일들(files) 을 맞춰본다.
// 확장자는 무시하고 이름만 본다(M4200526.JPG ↔ M4200526.ARW). 대소문자도 무시.
/* 같은 사진인가 — 파일 앞부분의 촬영 정보로 본다 (대표 2026-12-23 4123·4127
   «올린jpg와 raw파일이 같은 사진인지 자체적으로 확인할 수 있는 방법이 있나?» «그냥 바로 넣어줘»)

   파일 이름만 보고 짝지으면 2인 촬영에서 메인·서브 카메라 번호가 같을 때(DSC_1234 가 둘)
   다른 작가의 RAW 가 들어갈 수 있다. 그래서 JPG 와 RAW 양쪽의
   찍은 시각(초까지 + 1/100초) · 카메라 모델 · 카메라 일련번호를 견준다.
   읽는 것: JPG · TIFF 꼴 RAW(ARW·NEF·CR2·DNG·ORF·RW2·PEF·SRW) · CR3 · RAF — 앞부분(256KB)만 */
function exifPick(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf || 0);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = {};
  const len = u8.length;
  const txt = (o, n) => {
    let s = '';
    for (let i = 0; i < n && o + i < len; i++) { const ch = u8[o + i]; if (!ch) break; s += String.fromCharCode(ch); }
    return s.trim();
  };
  const tag4 = (o) => (o + 4 <= len ? String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]) : '');
  // TIFF 한 덩어리 — base 에 'II' 또는 'MM'
  const tiff = (base) => {
    if (base < 0 || base + 8 > len) return;
    const le = u8[base] === 0x49 && u8[base + 1] === 0x49;
    if (!le && !(u8[base] === 0x4d && u8[base + 1] === 0x4d)) return;
    const u16 = (o) => (base + o + 2 <= len ? dv.getUint16(base + o, le) : 0);
    const u32 = (o) => (base + o + 4 <= len ? dv.getUint32(base + o, le) : 0);
    const seen = {};
    const ifd = (off, depth) => {
      if (depth > 4 || !off || seen[off] || base + off + 2 > len) return;
      seen[off] = 1;
      const n = u16(off);
      if (!n || n > 400) return;
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        if (base + e + 12 > len) return;
        const tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
        if (type === 2) {
          const s = txt(base + (cnt > 4 ? u32(e + 8) : e + 8), Math.min(cnt, 64));
          if (!s) continue;
          if (tag === 0x9003) out.dt = out.dt || s;                         // 찍은 시각
          else if (tag === 0x9291) out.sub = out.sub || s;                  // 1/100초
          else if (tag === 0x0110) out.model = out.model || s;              // 모델
          else if (tag === 0xa431 || tag === 0xc62f) out.serial = out.serial || s;   // 일련번호 (Exif · DNG)
        } else if ((tag === 0x8769) && (type === 4 || type === 13)) ifd(u32(e + 8), depth + 1);   // Exif 칸
      }
    };
    ifd(u32(4), 0);
  };
  // JPG — APP1 Exif
  const jpeg = (p0) => {
    if (u8[p0] !== 0xff || u8[p0 + 1] !== 0xd8) return false;
    let p = p0 + 2;
    while (p + 4 <= len && u8[p] === 0xff) {
      const mk = u8[p + 1];
      if (mk === 0xda || mk === 0xd9) break;
      const sl = (u8[p + 2] << 8) | u8[p + 3];
      if (mk === 0xe1 && txt(p + 4, 4) === 'Exif') { tiff(p + 10); if (out.dt) break; }
      p += 2 + sl;
    }
    return true;
  };
  // CR3 — ISO 상자 moov › uuid(캐논) › CMT1~CMT4 (안에 TIFF)
  const boxes = (s, e, fn) => {
    let p = s;
    while (p + 8 <= e) {
      let sz = dv.getUint32(p), hd = 8;
      const ty = tag4(p + 4);
      if (sz === 1) { if (p + 16 > e) return; sz = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12); hd = 16; }
      else if (sz === 0) sz = e - p;
      if (sz < hd) return;
      fn(ty, p + hd, Math.min(p + sz, e));
      p += sz;
    }
  };
  if (len < 16) return out;
  if (jpeg(0)) return out;
  if (tag4(4) === 'ftyp') {
    boxes(0, len, (ty, s, e) => {
      if (ty !== 'moov') return;
      boxes(s, e, (ty2, s2, e2) => {
        if (ty2 !== 'uuid') return;
        boxes(s2 + 16, e2, (ty3, s3) => { if (/^CMT[1-4]$/.test(ty3)) tiff(s3); });
      });
    });
    return out;
  }
  if (txt(0, 15) === 'FUJIFILMCCD-RAW') {   // RAF — 머리에 든 JPG 자리
    const jo = len >= 92 ? dv.getUint32(84) : 0;
    if (jo && jo < len) jpeg(jo);
    return out;
  }
  tiff(0);   // ARW·NEF·CR2·DNG·ORF·RW2·PEF·SRW
  return out;
}

// true = 같은 사진 · false = 다른 사진 · null = 모름 (한쪽에 찍은 시각이 없음)
function exifSame(a, b) {
  if (!a || !b || !a.dt || !b.dt) return null;
  if (a.dt !== b.dt) return false;
  // 1/100초는 소수점 아래 숫자다 — 「4」 = 「40」 = 0.4 초 · 「45」 = 0.45 초
  const frac = (s) => Number('0.' + (String(s || '').replace(/\D/g, '') || '0'));
  if (a.sub && b.sub && Math.abs(frac(a.sub) - frac(b.sub)) > 1e-9) return false;
  if (a.model && b.model && a.model.replace(/\s+/g, ' ').toLowerCase() !== b.model.replace(/\s+/g, ' ').toLowerCase()) return false;
  if (a.serial && b.serial && a.serial.replace(/^0+/, '') !== b.serial.replace(/^0+/, '')) return false;
  return true;
}

function selMatch(want, files) {
  const byBase = {};
  /* 이름이 같은 RAW 가 여럿(2인 촬영 · 두 폴더를 같이 고름) — 예전처럼 뒤엣것을 고르되, 다 alt 에 모아 둔다.
     같은 사진 확인(selVerify)이 찍은 시각으로 맞는 쪽을 고른다 (대표 12/23 4127) */
  const alt = {};
  (files || []).forEach((f) => {
    const k = selBase(f.name).toLowerCase();
    if (byBase[k] && byBase[k].path !== f.path) (alt[k] = alt[k] || [byBase[k]]).push(f);
    byBase[k] = f;
  });
  const seen = {}, hit = [], miss = [], dup = [];
  (want || []).forEach((n) => {
    const k = selBase(n).toLowerCase();
    if (!k) return;
    if (seen[k]) { dup.push(selBase(n)); return; }   // 같은 걸 두 번 고른 경우 — 한 번만 복사
    seen[k] = true;
    if (byBase[k]) hit.push(byBase[k]); else miss.push(selBase(n));
  });
  return { hit, miss, dup, alt };
}

/* 예식 폴더 안에서 RAW 폴더를 찾고, 그 안 파일 이름을 전부 모은다(이어보기 포함)

   ⚠ 2026-09-09 대표 «드롭박스 셀렉폴더 고르는거 신부 이름 폴더 안에 폴더 있으니까
     로우파일을 못찾네». 2인 촬영이면 서브 작가 폴더가 **신부 폴더 안에** 들어 있고
     그 안에 또 jpg·raw 가 있다. 실제로 이렇게 생겼다:

       260829 ○○○ ○○○/
         ├ jpg/
         ├ raw/                                   ← 메인
         └ 260829-○○○-○○○-jk아트컨벤션-○○○/
              ├ jpg/
              └ raw/                              ← 서브 (여기를 못 찾고 있었다)

     첫 겹의 raw 하나만 보고 끝냈으니 서브가 찍은 것은 영영 안 나왔다.
     이제 **첫 겹의 raw 들 + 한 겹 안쪽의 raw 들**을 다 모은다.
   ⚠ 마구 파고들지 않는다. 안쪽은 한 겹까지, 들여다볼 폴더는 넷까지.
     드롭박스에 물을 때마다 왕복이 있어 깊이 파면 하염없이 느려진다.

   ⚠ 2026-11-06 대표 «이거 안에 로우파일 있는데 검색이 안되는거여».
     니콘으로 찍은 작가 폴더는 이름이 raw 가 아니라 nef 였다 (jpg/ + nef/).
     이름에 raw 가 든 폴더만 찾으니 「RAW 폴더가 없습니다」 가 떴다. 이제 둘로 본다:
     ① 이름 — raw 말고 원본 형식 이름(nef·cr3·arw…)이 낱말로 들었으면 RAW 폴더다
        (benefit·draft·darwin 은 아니다)
     ② 안에 든 파일 — 이름으로 안 잡히는 폴더(원본·로우·메인…)는 어차피 열어 보므로,
        그 안에 RAW 파일이 있으면 그 폴더의 **RAW 파일만** 쓴다 (JPG 가 섞여 있어도 안 가져간다).
     백업 802개를 훑어 보니 못 찾던 것은 셋, 모두 이름이 nef 였다 (_dbx_raw_scan.mjs). */
async function dbxRawFiles(folderPath, say) {
  const RAW_FMT = 'arw|cr[23]|nef|raf|dng|orf|rw2|srw|pef';
  const RAW_NAME = new RegExp('raw|(^|[^a-z])(' + RAW_FMT + ')(?![a-z])', 'i');
  const RAW_FILE = new RegExp('\\.(' + RAW_FMT + ')$', 'i');
  const listAll = async (path) => {
    const rr = await sb.rpc('admin_dbx_ls_req', { p_path: path, p_cursor: null });
    if (rr.error) return { error: rr.error.message };
    if (rr.data && rr.data.error) return { error: rr.data.error };
    const rs = await dbxWait('admin_dbx_ls_res', { p_req: rr.data.req });
    if (rs.error || rs.missing) return { error: rs.error || '폴더를 찾지 못했습니다.' };
    return rs;
  };

  say('예식 폴더를 여는 중…');
  const top = await listAll(folderPath);
  if (top.error) return { error: top.error };

  const isRaw = (e) => e.dir && RAW_NAME.test(e.name);
  const isJpg = (e) => e.dir && /jpe?g/i.test(e.name);
  const raws = (top.entries || []).filter(isRaw);

  // 안쪽 폴더(서브 작가 폴더)에 든 raw 도 찾는다. jpg·raw 자신은 들어갈 것 없다
  const inner = (top.entries || []).filter((e) => e.dir && !isRaw(e) && !isJpg(e)).slice(0, 4);
  for (const d of inner) {
    say('안쪽 폴더를 여는 중… ' + d.name);
    const sub = await listAll(d.path);
    if (sub.error) continue;                     // 못 열면 그냥 건너뛴다
    (sub.entries || []).filter(isRaw).forEach((e) => raws.push(e));
    if ((sub.entries || []).some((e) => !e.dir && RAW_FILE.test(e.name))) raws.push({ name: d.name, path: d.path, onlyRaw: true });
  }

  if (!raws.length) return { error: '이 예식 폴더 안에 RAW 폴더가 없습니다.' };

  const files = [];
  const seen = {};                               // 같은 파일이 두 번 들어가지 않게
  for (const raw of raws) {
    let cursor = null;
    for (let page = 0; page < 12; page++) {
      say('RAW 목록을 읽는 중… ' + (files.length ? files.length + '장' : ''));
      const rr = await sb.rpc('admin_dbx_ls_req',
        cursor ? { p_path: null, p_cursor: cursor } : { p_path: raw.path, p_cursor: null });
      if (rr.error) return { error: rr.error.message };
      const rs = await dbxWait('admin_dbx_ls_res', { p_req: rr.data.req });
      if (rs.error) return { error: rs.error };
      (rs.entries || []).forEach((e) => {
        if (e.dir || seen[e.path]) return;
        if (raw.onlyRaw && !RAW_FILE.test(e.name)) return;
        seen[e.path] = 1;
        files.push(e);
      });
      if (!rs.more) break;
      cursor = rs.cursor;
    }
  }
  // 어디서 찾았는지 적어둔다 — 둘 이상이면 그렇게 보여야 대표가 알아보신다
  return { rawName: raws.map((x) => x.name).join(' + '), rawN: raws.length, files };
}

/* ── 폴더 이름에서 예식일과 사람 이름 뽑기 ────────────────────────
   신부가 보내는 폴더 이름은 제각각이다. 실제로 쌓여 있는 것들:
     "2025.01.11 ○○○&○○○"  "24년3월17일 일요일 (…) 신부 ○○○"
     "25.08.30 ○○○"  "20251228_○○○"  "○○○ ○○○ 본식 셀렉_40장"
   날짜가 있으면 날짜로, 없으면 이름으로 찾는다. */
const SEL_STOP = ['셀렉', '원본', '사진', '파일', '최종', '보정', '완료', '신부', '신랑', '본식',
  '예식', '앨범', '다운', '폴더', '선택', '선별', '확정', '스냅', '결혼식', '웨딩', '호텔', '컨벤션',
  '일요일', '토요일', '금요일', '목요일', '수요일', '화요일', '월요일', '새폴더'];
const selPad = (n) => String(n).padStart(2, '0');

function selParse(name) {
  const s = nfc(name).replace(/[\\/]+/g, ' ');
  let y = null, m = null, d = null, t;
  if ((t = s.match(/(20\d{2})\s*[.\-_/년]\s*(\d{1,2})\s*[.\-_/월]\s*(\d{1,2})/))) { y = +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/))) { y = +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/(?:^|\D)(\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/))) { y = 2000 + +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/(?:^|\D)(\d{2})\s*[.\-_/]\s*(\d{1,2})\s*[.\-_/]\s*(\d{1,2})(?:\D|$)/))) { y = 2000 + +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/(?:^|\D)(\d{2})(\d{2})(\d{2})(?:\D|$)/))) { y = 2000 + +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/))) { m = +t[1]; d = +t[2]; }
  const okd = m >= 1 && m <= 12 && d >= 1 && d <= 31;
  const names = (s.match(/[가-힣]{2,4}/g) || []).filter((w) => SEL_STOP.indexOf(w) < 0);
  return {
    date: okd && y ? y + '-' + selPad(m) + '-' + selPad(d) : null,
    md: okd ? selPad(m) + '-' + selPad(d) : null,
    names: names,
  };
}

// 뽑아낸 것으로 우리 예약을 찾는다. 날짜가 맞으면 크게, 이름이 맞으면 그 다음으로 친다.
function selCandidates(p, bookings) {
  const out = [];
  (bookings || []).forEach((b) => {
    const wd = String(b.wedding_date || '').slice(0, 10);
    if (!wd) return;
    let sc = 0;
    if (p.date) {
      if (wd !== p.date) return;            // 연도까지 알면 그 날짜만 본다
      sc += 5;
    } else if (p.md && wd.slice(5) === p.md) {
      sc += 3;                              // 연도를 못 읽었을 때만 월·일로 좁힌다
    }
    const who = [b.contractor_name, b.bride_name, b.groom_name].filter(Boolean);
    if (p.names.some((n) => who.indexOf(n) >= 0)) sc += 4;
    else if (p.names.some((n) => who.some((w) => w.indexOf(n) >= 0 || n.indexOf(w) >= 0))) sc += 2;
    if (sc > 0) out.push({ b: b, score: sc });
  });
  out.sort((x, z) => z.score - x.score || String(x.b.wedding_date).localeCompare(String(z.b.wedding_date)));
  return out;
}

// 대표가 쓰는 규칙 그대로: 예식일 여섯 자리를 앞에 붙이고 신부가 준 폴더 이름을 그대로 둔다
function selDestName(dateStr, folder, who) {
  const ymd = String(dateStr || '').slice(2, 10).replace(/-/g, '');
  const tail = String(folder || '').trim();
  return tail ? ymd + '-' + tail : (ymd + ' ' + (who || '')).trim();
}

/* 넣을 폴더에 번호를 붙인다 (대표 2026-09-02
   «자동셀렉 올리는거 업로드되는거 폴더 앞에 넘버링 해줄 수 있어? / 가 하자 근데 4자리로 하자»)

   0001. 부터. 네 자리로 채우는 까닭은 차례가 어긋나지 않게 하기 위해서다 —
   0 을 안 채우면 드롭박스가 1, 10, 100, 2 순으로 늘어놓는다.

   ⚠ 다음 번호는 **그 폴더 안을 실제로 세어** 정한다. 우리 기록(dropbox_copy_log)으로
     세면 안 된다 — 대표가 드롭박스에서 손으로 지우거나 옮기신 것이 반영되지 않는다.
   ⚠ 이미 붙은 번호 중 제일 큰 것과 폴더 수 중 **큰 쪽** 다음을 쓴다.
     번호 붙은 게 하나도 없으면(지금이 그렇다) 폴더 수 다음부터 이어 붙는다. */
/* ⚠ 대표가 이미 손으로 0001~0021 을 붙여두셨는데 형식이 두 가지였다.
     19개는 «0003. 251129» (점 뒤 빈칸), 2개는 «0001.260221» (빈칸 없음).
     둘 다 번호로 알아봐야 한다 — 안 그러면 그 둘에 번호가 또 붙는다.
     새로 만드는 것은 빈칸 있는 쪽으로 통일한다 (많은 쪽) */
const SEL_NUM_RE = /^(\d{4})\s*\.\s*/;
const selNextNum = (entries) => {
  const dirs = (entries || []).filter((e) => e.dir);
  let top = 0;
  dirs.forEach((e) => {
    const m = SEL_NUM_RE.exec(String(e.name || ''));
    if (m) top = Math.max(top, Number(m[1]) || 0);
  });
  return String(Math.max(top, dirs.length) + 1).padStart(4, '0');
};
// 이미 번호가 붙어 있으면 또 붙이지 않는다 (다시 올릴 때 0002. 0001. 이 되면 안 된다)
const selWithNum = (num, name) => (SEL_NUM_RE.test(name) ? name : num + '. ' + name);

/* 그 해 폴더 안을 세어 다음 번호를 돌려준다. 못 세면 '' — 그러면 번호 없이 간다.
   ⚠ 번호를 못 붙인다고 셀렉 자체가 막히면 안 된다. 번호는 편하자고 붙이는 것이다.
   ⚠ 한 화면에서 여러 번 부르므로 한 번 센 것은 기억해 둔다 (드롭박스를 자꾸 두드리지 않게) */
const selNumCache = {};
/* 한 건 넣고 나면 기억해 둔 것을 버린다.
   ⚠ 안 버리면 연달아 두 건 넣을 때 둘 다 같은 번호가 붙는다.
     드롭박스는 같은 이름이면 «(1)» 을 붙여 딴 폴더를 만든다 — 그러면 짝이 어긋난다 */
const selNumBump = () => { Object.keys(selNumCache).forEach((k) => delete selNumCache[k]); };

async function selNumFor(root) {
  if (selNumCache[root]) return selNumCache[root];
  try {
    /* ⚠ admin_dbx_ls_req 는 **백업 폴더만** 읽는다. 자동셀렉 폴더는 거기서 막힌다 —
         2026-09-02 에 번호를 붙이기 시작했는데 이것 때문에 한 번도 안 붙었다.
       그 빗장은 일부러 걸어둔 것이라 넓히지 않고, 자동셀렉만 읽는 길을 따로 냈다
       (admin_dbx_sel_ls_req · 「/YYYY 자동셀렉」 꼴만 받는다) */
    const r = await sb.rpc('admin_dbx_sel_ls_req', { p_path: root });
    if (r.error || (r.data && r.data.error) || !r.data) return '';
    const res = await dbxWait('admin_dbx_ls_res', { p_req: r.data.req });
    if (res.error) return '';
    /* ⚠ 해가 바뀌면 「2027 자동셀렉」이 아직 없다. 그때 «못 찾음» 을 빈손으로 돌려주면
         그 해 **첫 건이 번호를 못 받고**, 다음 건이 0002 가 되어 0001 이 빈다.
         폴더가 없다 = 그 해 첫 건이다 → 0001 (대표 2026-09-02
         «해가 바뀌면 2027 폴더생기면서 다시 0001 부터 되는거지») */
    if (res.missing) { selNumCache[root] = '0001'; return '0001'; }
    const n = selNextNum(res.entries);
    selNumCache[root] = n;
    return n;
  } catch (_) { return ''; }
}

const selDayPath = (dateStr) => {
  const s = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return '/온더브라이드 백업/' + s.slice(0, 4) + '년/' + s.slice(5, 7) + '월/'
    + s.slice(2, 4) + '.' + s.slice(5, 7) + '.' + s.slice(8, 10);
};
// 드롭박스 웹에서 그 폴더 열기.
// 우리는 팀 계정이라 보는 자리가 두 군데다 —
//   API 가 보는 곳 : /2026 셀렉파일/…
//   웹에서 보는 곳 : /○○○/2026 셀렉파일/…  (팀 공간 아래 내 폴더 — ○○○ = 대표 드롭박스 내 폴더 이름)
// 그래서 웹 링크에는 내 폴더 이름을 앞에 붙여야 한다(admin_dbx_home 이 알려준다).
let selHome = '';                       // 예: '/○○○' (대표 드롭박스 내 폴더 이름 — 주석에 진짜 이름을 쓰지 않는다)
const selDbxUrl = (p) =>
  'https://www.dropbox.com/home?path=' + encodeURIComponent(selHome + String(p || ''));

/* ── 탭 그리기 ───────────────────────────────────────────────── */
function selDayLabel(s) {
  const d = new Date(String(s).slice(0, 10) + 'T00:00:00');
  if (isNaN(d)) return String(s || '');
  return String(d.getFullYear() % 100).padStart(2, '0') + '.' + selPad(d.getMonth() + 1) + '.'
    + selPad(d.getDate()) + '(' + WD[d.getDay()] + ')';
}

let selRoots = null;   // 셀렉파일 폴더 목록 — 한 번만 읽어 둔다

function renderSelect() {
  const el = $('tab-select');
  if (!el || el.dataset.ready) { selRecent(); selWeb(); rtLoad(); rvLoad(); albLoad(); return; }
  el.dataset.ready = '1';
  el.innerHTML =
    // 대표 3616 «셀렉 메뉴 아래 보정작업과 셀렉 로우찾기로 서브메뉴» — 보정 작업이 먼저
    '<div class="dash-subtabs" id="selSubtabs">'
    + '<button type="button" class="sub-tab active" data-ssub="work">보정 작업</button>'
    // 대표 3669 «관리자에 수정요청도따로 목록으로 빼줘» — 수정 요청 · 사진 추가·교체가 들어온 차례대로
    + '<button type="button" class="sub-tab" data-ssub="rev">수정 요청<span class="rv-n" id="rvN" hidden></span></button>'
    // 대표 4494 «앨범은 따로 만들어줘야겠네 수정요청 옆에 탭을 하나 더» — 최종 승인한 분 중 앨범이 있는 분
    + '<button type="button" class="sub-tab" data-ssub="alb">앨범<span class="rv-n" id="albN" hidden></span></button>'
    + '<button type="button" class="sub-tab" data-ssub="raw">RAW 찾기</button>'
    + '</div>'
    + '<div id="selPaneWork"><div id="rtBox"></div><div id="selWeb"></div></div>'
    + '<div id="selPaneRev" hidden><div id="rvBox"></div></div>'
    + '<div id="selPaneAlb" hidden><div id="albBox"></div></div>'
    + '<div id="selPaneRaw" hidden>'
    + '<div class="sel-head">'
    + '<h2>RAW 찾기</h2>'
    + '<p class="sel-lead">신부가 보낸 <b>셀렉 폴더를 여기 끌어다 놓으면</b> 폴더 이름으로 예식을 찾아,'
    + ' 그 예식 RAW 중에서 같은 사진을 골라 줍니다.<br />'
    + '셀렉 폴더를 새로 만들어 <b>신부가 보낸 JPG 와 찾은 RAW 를 함께</b> 넣습니다.</p>'
    + '</div>'
    + '<div class="sel-drop" id="selDrop">'
    + '<b class="sel-drop-t">셀렉 폴더를 끌어다 놓으세요</b>'
    + '<span class="sel-drop-s">또는</span>'
    + '<span class="sel-drop-b">'
    + '<label class="btn-sm sel-pick-lbl">폴더 고르기<input type="file" id="selDir" multiple webkitdirectory hidden /></label>'
    + '<label class="btn-sm sel-pick-lbl">파일 고르기<input type="file" id="selFiles" multiple hidden /></label>'
    + '</span></div>'
    + '<details class="sel-manual"><summary>이름 목록만 왔을 때 (메일로 목록만 온 경우)</summary>'
    + '<textarea id="selText" rows="4" class="sel-text" placeholder="M4200526.JPG&#10;M4200529.JPG"></textarea>'
    + '<input type="text" id="selWho" class="sel-dest" placeholder="예식 찾기 — 이름이나 날짜 (예: 홍길동 / 260822)" />'
    + '<button type="button" class="btn-sm primary" id="selTextGo">이 목록으로 찾기</button>'
    + '</details>'
    + '<div id="selWork"></div>'
    + '<div id="selLog"></div>'
    + '</div>';
  // ⚠ 다른 탭에도 .sub-tab 이 있다 — 셀렉 탭 안에서만 찾는다
  const subBar = $('selSubtabs');
  if (subBar) subBar.addEventListener('click', (e) => {
    const b = e.target.closest('.sub-tab');
    if (!b) return;
    el.querySelectorAll('#selSubtabs .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
    $('selPaneWork').hidden = b.dataset.ssub !== 'work';
    $('selPaneRev').hidden = b.dataset.ssub !== 'rev';
    $('selPaneAlb').hidden = b.dataset.ssub !== 'alb';
    $('selPaneRaw').hidden = b.dataset.ssub !== 'raw';
    // RAW 찾기로 넣고 「보정 작업」 으로 돌아오면 목록을 새로 (대표 4143 — 예전엔 탭을 다시 열어야 했다)
    if (b.dataset.ssub === 'work') rtLoad();
    if (b.dataset.ssub === 'rev') rvThLoad();
    if (b.dataset.ssub === 'alb') albLoad();   // 막 최종 승인한 분도 보이게
  });

  const dz = $('selDrop');
  ['dragenter', 'dragover'].forEach((n) => dz.addEventListener(n, (e) => {
    e.preventDefault(); dz.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((n) => dz.addEventListener(n, (e) => {
    e.preventDefault(); if (n === 'dragleave' && dz.contains(e.relatedTarget)) return;
    dz.classList.remove('over');
  }));
  dz.addEventListener('drop', async (e) => {
    const got = await selFromDrop(e.dataTransfer);
    selStart(got.folder, got.items);
  });

  $('selDir').addEventListener('change', (e) => {
    const fs2 = Array.from(e.target.files || []);
    const rel = (fs2[0] && fs2[0].webkitRelativePath) || '';
    selStart(rel.split('/')[0] || '', fs2.map((f) => ({ name: f.name, file: f })));
    e.target.value = '';
  });
  $('selFiles').addEventListener('change', (e) => {
    selStart('', Array.from(e.target.files || []).map((f) => ({ name: f.name, file: f })));
    e.target.value = '';
  });
  $('selTextGo').addEventListener('click', () => {
    const want = $('selText').value.split(/[\r\n,\t]+/).map((s) => s.trim()).filter(Boolean);
    if (!want.length) { toast('파일 이름을 붙여넣어 주세요'); return; }
    // 이름만 왔으면 올릴 파일은 없다 — RAW 만 찾아 넣는다
    selStart($('selWho').value.trim(), want.map((n) => ({ name: n, file: null })));
  });
  selRecent();
  selWeb();
  rtLoad();
  rvLoad();
  albLoad();
  if (!selHome) {
    sb.rpc('admin_dbx_home').then((r) => { if (r && r.data) selHome = r.data; });
  }
}

/* ===== 웹 셀렉 — 신부가 「사진 셀렉하기」 에서 고르고 접수한 것 (2026-12-17 대표 3535·3561) =====
   접수하면 서버(select-photos)가 「/YYYY 자동셀렉/NNNN. YYMMDD-이름 웹셀렉」 으로 JPG·RAW 를 저절로 복사한다.
   여기서는 상태를 보고, 안 됐으면 「다시 복사」, 신부가 고치게 해 달라면 「접수 되돌리기」.
   「고른 사진 보기」 는 신부 화면을 관리자 보기(adm=1)로 연다 — 거기서 눌러도 신부 셀렉이 바뀌지 않는다 */
const SELWEB_COPY = { queued: '복사 기다리는 중', running: '복사하는 중', done: '복사 끝', failed: '⚠ 복사 안 됨' };
async function selWeb() {
  const el = $('selWeb');
  if (!el) return;
  const { data, error } = await sb.rpc('admin_select_list');
  if (error) { el.innerHTML = ''; return; }
  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) { el.innerHTML = ''; return; }
  // 접수된 것은 위 보정 작업 목록에 있다 (12/17 대표 3616) — 여기는 아직 고르는 중인 것만
  const sent = [];
  const going = rows.filter((x) => !x.submitted_at && !(x.submit_n > 0));
  if (!going.length) { el.innerHTML = ''; return; }
  const row = (x) => {
    const st = x.submitted_at ? (SELWEB_COPY[x.copy_status] || '') : (x.submit_n > 0 ? '신부가 고치는 중' : '고르는 중');
    const bad = x.copy_status === 'failed' || (x.copy_missing && x.copy_missing.length);
    const extra = Math.max(0, (x.n || 0) - 40);
    return '<div class="selweb-row' + (bad ? ' bad' : '') + '">'
      + '<div class="selweb-top">' + (x.demo ? '<i class="selweb-demo">시험</i>' : '') + '<b>' + esc(x.name || '') + '</b><span>' + esc(ymdDot(x.day)) + ' 예식</span>'
      + '<em class="selweb-st' + (bad ? ' bad' : (x.copy_status === 'done' ? ' ok' : '')) + '">' + esc(st) + '</em></div>'
      // 장바구니가 곧 셀렉 (12/17 대표 3598) — 접수했으면 접수한 장수, 아직이면 담은 장수
      + '<div class="selweb-mid">' + (x.submitted_at ? '사진 <b>' + (x.n || 0) + '장</b>' + (extra ? ' (추가 ' + extra + ')' : '') : '담은 사진 <b>' + (x.cart || 0) + '장</b>')
      + (x.strength ? ' · 보정 <b>' + esc(x.strength) + '</b>' : '')
      + (x.submitted_at ? ' · 접수 ' + esc(fmtDateTime(x.submitted_at)) + (x.submit_n > 1 ? ' (수정 ' + (x.submit_n - 1) + ')' : '') : '')
      + '</div>'
      + (x.memo ? '<div class="selweb-memo">' + esc(x.memo) + '</div>' : '')
      + (x.copy_dest ? '<a class="selweb-dest" href="' + esc(selDbxUrl(x.copy_dest)) + '" target="_blank" rel="noopener">' + esc(x.copy_dest)
        + (x.copy_jpg != null ? ' · JPG ' + x.copy_jpg + ' + RAW ' + x.copy_raw : '') + (x.copy_moved ? ' · 빠진 사진 ' + x.copy_moved : '') + '</a>' : '')
      + (x.copy_missing && x.copy_missing.length ? '<div class="selweb-miss">못 찾은 파일: ' + x.copy_missing.map(esc).join(', ') + '</div>' : '')
      + (x.copy_err && x.copy_status !== 'done' ? '<div class="selweb-miss">' + esc(x.copy_err) + '</div>' : '')
      + '<div class="selweb-btns">'
      + '<a class="btn-sm" href="select?b=' + encodeURIComponent(x.id) + '&adm=1" target="_blank" rel="noopener">고른 사진 보기</a>'
      + (x.submitted_at ? '<button type="button" class="btn-sm" data-selweb-recopy="' + esc(x.id) + '">다시 복사</button>'
        + '<button type="button" class="btn-sm muted" data-selweb-reopen="' + esc(x.id) + '">접수 되돌리기</button>' : '')
      + '</div></div>';
  };
  el.innerHTML = '<div class="sel-log selweb">'
    + (sent.length ? sent.map(row).join('') : '')
    + (going.length ? '<details class="selweb-going"><summary>고르는 중 ' + going.length + '명</summary>' + going.map(row).join('') + '</details>' : '')
    + '</div>';
  el.querySelectorAll('[data-selweb-recopy]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_select_recopy', { p_booking_id: b.dataset.selwebRecopy });
    toast(r.error ? '다시 복사를 못 넣었어요' : '다시 복사를 넣었어요 — 1~2분 뒤 새로고침해 보세요');
    selWeb();
  }));
  el.querySelectorAll('[data-selweb-reopen]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 되돌려요'; return; }
    b.disabled = true;
    const r = await sb.rpc('admin_select_reopen', { p_booking_id: b.dataset.selwebReopen });
    toast(r.error ? '되돌리지 못했어요' : '신부님이 다시 고를 수 있게 열었어요 (복사된 폴더는 그대로)');
    selWeb();
  }));
}

/* ===== 홈 「보정 작업」 (2026-12-23 대표 4018 «셀렉이 올라오면 이제 내가 작업해야할게 있잖아? 그걸 홈에 띄워줘 /
   작업기간은 130일 이니까 임박하면 강조해줘») =====
   아직 신부에게 안 보낸 것(기다림 · 작업 중)만, 마감이 가까운 순 (지난 것이 맨 위).
   마감 = 마지막으로 접수한 날(submitted_at) + 130일, 빠른 작업은 7일
   (대표 4027 «보정접수는 수정까지 된것까지 기준으로» — 신부가 고쳐서 다시 접수하면 그날부터 다시 센다.
    셀렉 화면이 신부에게 「보정 마무리 예상」 을 말할 때도 submitted_at 이라 둘이 같다).
   고치는 중(접수를 되돌려 submitted_at 이 비었다)이면 마감이 아직 없다 — 「고치는 중」 으로 맨 아래.
   남은 날이 14일 이하(빠른 작업 2일 이하)거나 지나면 빨강 — 왼쪽 세로줄과 남은 날 글자.
   할 것이 없으면 칸째 접는다. 줄을 누르면 보정 탭 「보정 작업」 에서 그 줄을 펼쳐 보여준다.
   자료는 보정 탭과 같은 admin_retouch_list — 보정 탭에서 상태를 바꾸면 rtLoad 가 여기도 다시 그린다.
   ⚠ 줄 이름에 .dl-main·.dl-item 을 쓰지 않는다 — renderDashboard 가 #tab-dashboard .dl-main 을
     전부 「예약 상세 열기」 로 묶어서, 누르면 엉뚱한 창이 같이 뜬다 */
const RTW_DAYS = 130, RTW_FAST_DAYS = 7, RTW_SOON = 14, RTW_FAST_SOON = 2;
const RTW_HOME_DAYS = 3;   // 홈엔 마감 3일 안(지난 것 포함)만 (대표 4110 «홈에는 3일 안에 해야하는것만 띄워줘») — 나머지는 보정 탭에
let homeRtRows = [];
let rtScrollTo = null;   // 홈에서 누른 줄 — 보정 탭이 그려지면 그 줄로 내려간다
function rtwDue(x, today) {
  if (!x.submitted_at) return null;   // 고치는 중 — 다시 접수해야 마감이 정해진다
  const from = new Date(x.submitted_at);
  if (isNaN(from)) return null;
  const due = new Date(from.getFullYear(), from.getMonth(), from.getDate() + (x.fast ? RTW_FAST_DAYS : RTW_DAYS));
  const left = Math.round((due - (today || startOfToday())) / 86400000);
  return { due, left, hot: left <= (x.fast ? RTW_FAST_SOON : RTW_SOON) };
}
function renderHomeRt() {
  renderHomePurge();   // 같은 목록으로 「원본·보정본 삭제」 칸도 (대표 4275)
  const box = $('listRtWork'), card = $('card-rtwork');
  if (!box || !card) return;
  const today = startOfToday();
  const list = (homeRtRows || []).filter((x) => x.status === 'wait' || x.status === 'working')
    .map((x) => ({ x, d: rtwDue(x, today) }))
    .filter((r) => r.d && r.d.left <= RTW_HOME_DAYS)   // 마감을 모르는 것(고치는 중 · 올린 날 확인 중)도 홈엔 안 띄운다
    .sort((a, b) => (a.d ? a.d.left : 1e9) - (b.d ? b.d.left : 1e9));
  card.hidden = list.length === 0;
  const cnt = $('dcRtWork');
  if (cnt) { cnt.textContent = list.length; cnt.classList.toggle('late', list.some((r) => r.d && r.d.hot)); }
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = list.map(({ x, d }) => {
    const left = !d ? (x.editing ? '고치는 중' : '-') : d.left < 0 ? (-d.left) + '일 지남' : d.left === 0 ? '오늘 마감' : 'D-' + d.left;
    // 고치는 중이면 오른쪽에 「고치는 중」 이 서므로 딱지는 안 단다
    const badges = (x.fast ? '<i class="rtw-b fast">빠른 작업</i>' : '')
      // 예약 없는 RAW 찾기 셀렉 — 알림톡이 못 가서 대표가 링크를 직접 (대표 4048)
      + (x.raw && !x.booking_id && !x.phone ? '<i class="rtw-b manual">직접 링크</i>' : '')
      + (x.demo ? '<i class="rtw-b">시험</i>' : '');
    // 접수 날 — 고쳐서 다시 접수했으면 「다시 접수」, 고치는 중이면 처음 접수한 날
    // RAW 찾기로 올린 날 (대표 4036 «올라간 날짜 기준») · 기록이 없어 앞 번호로 친 날이면 「쯤」 (대표 4068)
    const when = x.raw ? (x.submitted_at ? ymdDot(x.submitted_at) + (x.est ? '쯤 올림' : ' 올림') : '올린 날 확인 중')
      : x.submitted_at ? ymdDot(x.submitted_at) + (x.submit_n > 1 ? ' 다시 접수' : ' 접수') : ymdDot(x.queued_at) + ' 처음 접수';
    return '<button type="button" class="rtw-item' + (d && d.hot ? ' hot' : '') + '" data-rtw="' + esc(x.id) + '">'
      + '<span class="rtw-main"><span class="rtw-name">' + esc(x.name || '-') + badges + '</span>'
      + '<span class="rtw-meta">' + esc(ymdDot(x.day)) + ' 예식 · ' + esc(when) + ' · '
      + esc(RT_ST[x.status] || x.status) + '</span></span>'
      + '<span class="rtw-due"><b>' + esc(left) + '</b>' + (d ? '<em>' + esc(ymdDot(d.due)) + '까지</em>' : '') + '</span>'
      + '</button>';
  }).join('');
  box.querySelectorAll('[data-rtw]').forEach((b) => b.addEventListener('click', () => goRetouch(b.dataset.rtw)));
}
/* RAW 목록 읽기 — 먼저 와 있는 드롭박스 답을 거둔다 (대표 12/23 4143 «로우찾기해서 올렸는데 보정목록에 너무 늦게뜨던데»).
   늦던 까닭: 10분마다 묻고 답은 다음 10분에 거둬 넣은 직후면 최대 20분 (0152·0153 은 15~20분).
   이제 RAW 찾기로 넣으면 DB 가 그 자리에서 드롭박스에 묻고(trg_raw_copy_sync, 20261223f), 그 답을 여기서 거둔다.
   ⚠ 거두기가 안 돼도 목록은 읽는다 (그때는 예전처럼 10분 cron 이 거둔다) */
async function rtRawList() {
  try { await sb.rpc('admin_retouch_raw_collect'); } catch (_) { /* 목록은 그대로 읽는다 */ }
  return sb.rpc('admin_retouch_raw_list');
}
async function loadHomeRt() {
  // 웹 셀렉 + RAW 찾기로 올린 셀렉 (대표 4036) — RAW 쪽을 못 읽으면 웹 셀렉만
  const [{ data, error }, rawRes] = await Promise.all([sb.rpc('admin_retouch_list'), rtRawList()]);
  if (error) return;   // 못 읽으면 칸을 그대로 둔다 (처음엔 접혀 있다)
  homeRtRows = (Array.isArray(data) ? data : []).concat(rtRawRows(rawRes));
  renderHomeRt();
}
/* RAW 찾기로 올린 셀렉 (대표 4036) — 폴더 하나 = 한 줄. 웹 셀렉 줄과 같은 모양으로 바꿔 같은 목록에 섞는다.
   마감은 올린 날(first_at) + 130일 — submitted_at 자리에 넣어 rtwDue 가 그대로 잰다. 빠른 작업 · 고치는 중은 없다.
   id 는 드롭박스 폴더 id 의 짧은 표식 (고르개가 안 깨지게) — 폴더 id 는 rtRawFolder 에서 찾는다.
   (12/23 대표 4059 — 폴더 길로 붙잡았더니 이름을 바꾼 폴더는 받기가 안 됐다. 20261223b 부터 줄 = 지금 드롭박스 「YYYY 자동셀렉」 폴더,
    폴더 id 로 붙잡아 이름을 바꾸거나 옮겨도 같은 줄 · 상태·받기도 id 로) */
const rtRawFolder = new Map();
function rtRawKey(folder) {
  let h = 5381;
  for (const ch of String(folder)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return 'raw-' + h.toString(36);
}
function rtRawRows(res) {
  if (!res || res.error || !Array.isArray(res.data)) return [];
  return res.data.map((r) => {
    const id = rtRawKey(r.id || r.folder);
    rtRawFolder.set(id, r.id || r.folder);
    // 차례(queued_at)는 폴더 앞 번호 순서(order_at — 드롭박스와 같은 순서), 마감(submitted_at)은 그 폴더가 올라간 날 (대표 4068)
    return { raw: true, id, folder: r.folder, booking_id: r.booking_id, name: r.name, day: r.day, status: r.status, no: r.no || null,
      yy: (/^\/\d{2}(\d{2}) 자동셀렉\//.exec(r.folder || '') || [])[1] || null,   // 폴더 해 끝 두 자리 (딱지 「RAW 26-0152」)
      queued_at: r.order_at || r.first_at, submitted_at: r.first_at, est: !!r.first_est, est_from: r.est_from || null,
      jpg: r.jpg, rawn: r.raw, started_at: r.started_at, done_at: r.done_at,
      // 보정본 보내기 · 수정 요청 · 최종 승인 (대표 4083, DB 20261223d) — key = 신부 열쇠(rt_key). 보정본 올리기·세기·보내기는 웹 셀렉 손잡이에 key 를 넘긴다
      key: r.key || null, sent_n: r.sent_n || 0, sent_at: r.sent_at || null, approved_at: r.approved_at || null,
      files_n: r.files_n || 0, rounds_open: r.rounds_open || 0, ship: r.ship || null,
      // 예약 없는 분 번호 (대표 4330) — 있으면 알림톡이 간다 · talk = 그 번호로 나간 마지막 알림톡 {at,status,tpl} · talk_due = 보내면 이번에 보정완료가 가는지
      phone: r.phone || null, talk: r.talk || null, talk_due: !!r.talk_due,
      // 앨범 있음·없음 (대표 4099) — album 은 대표가 고른 것(null = 안 고름), album_auto 는 예약의 앨범 권수(예약 없으면 null)
      // album_n = 대표가 적은 권수 (대표 4383, 없으면 null)
      album: r.album == null ? null : !!r.album, album_n: r.album_n == null ? null : Number(r.album_n), album_auto: r.album_auto == null ? null : Number(r.album_auto),
      done: r.status === 'done' || r.status === 'approved', end_at: r.approved_at || r.done_at, fast: false };
  });
}
function goRetouch(id) {
  if (id) { rtOpen.clear(); rtOpen.add(id); rtScrollTo = id; rtQ = ''; }   // 찾기를 비운다 — 누른 줄이 가려지지 않게 (대표 4157)
  const t = document.querySelector('.dtab[data-tab="select"]');
  if (t) t.click();
  const sub = document.querySelector('#selSubtabs .sub-tab[data-ssub="work"]');
  if (sub) sub.click();
}
if ($('rtWorkMore')) $('rtWorkMore').addEventListener('click', () => goRetouch(null));

/* ===== 홈 「원본·보정본 삭제」 (2026-12-27 대표 4275 «2주뒤 자동삭제는 말고 관리자에서 승인 2주 되었고 삭제할지 알림을 띄워줘») =====
   최종 승인 2주가 된 웹 셀렉만 한 줄씩. 저절로 지우는 것은 없다 — 여기서 눌러야 지워진다.
   보정본 보낸 지 4주가 되면 최종 승인 전이라도 「원본만」 (2027-01-01 대표 4871, 20270101b purge_kind 'src') — 보정본·셀렉 폴더는 남아 수정·앨범을 이어서 한다.
   「삭제」 → 지울 폴더 이름을 보여 주고 「지우기」 를 한 번 더 → 드롭박스 휴지통으로. 「일주일 뒤 다시」 는 그날부터 다시 뜬다.
   무엇을 지울지는 서버가 정한다 (20261227b rt_purge_paths). 화면은 보여 준 폴더를 그대로 돌려보낼 뿐이다.
   같은 단추가 보정 탭 「끝난 작업」 줄에도 있다 (rtpHtml · rtpBind) */
const rtpAsk = new Map();    // 「삭제」 를 한 번 누른 줄 → 지울 폴더들
const rtpBusy = new Set();   // 끝났는지 묻고 있는 줄
const rtpSeen = new Set();   // 이 화면에서 한 번 물어본 줄 — 안 끝났다고 끝없이 되묻지 않게
const rtpRunning = (x) => rtpBusy.has(x.id) || !!(x.purge && ['launch', 'check', 'verify'].includes(x.purge.state));
const rtpAlbums = (x) => (x.albums || 0) + (x.albums_add || 0);
const rtpKind = (x) => x.purge_kind || (x.purge_due ? 'all' : null);   // all 원본·보정본 · src 원본만
const rtpDay = (x) => (rtpKind(x) === 'src' ? Date.parse(x.src_at) : Date.parse(x.delete_at)) || 0;
function rtpHtml(x) {
  const id = esc(x.id);
  if (rtpRunning(x)) return '<div class="rtp-acts"><p class="rtp-msg">지우는 중이에요… 창을 닫아도 이어서 지워져요</p></div>';
  const ask = rtpAsk.get(x.id), src = rtpKind(x) === 'src';
  if (ask) {
    return '<div class="rtp-acts rtp-ask"><p class="rtp-t">이 폴더를 지울까요?</p><ul>'
      + ask.map((p) => '<li><b>' + (/ 자동셀렉\//.test(p) ? '셀렉·보정본' : '원본') + '</b> ' + esc(String(p).split('/').pop()) + '</li>').join('') + '</ul>'
      + (!src && rtpAlbums(x) > 0 ? '<p class="rtp-msg warn">앨범 ' + rtpAlbums(x) + '권이 있어요. 발주를 마치셨는지 먼저 봐 주세요</p>' : '')
      + '<p class="rtp-msg">' + (src ? '원본만 드롭박스 휴지통으로 가고, 신부님은 원본을 더 받을 수 없어요.<br />보정본과 셀렉 폴더는 남아서 수정·앨범은 그대로 하실 수 있어요' : '드롭박스 휴지통으로 가고, 신부님은 더 받을 수 없어요') + '</p>'
      + '<div class="rtp-btns"><button type="button" class="btn-sm rtp-go" data-rtp-go="' + id + '">지우기</button>'
      + '<button type="button" class="btn-sm" data-rtp-no="' + id + '">그만두기</button></div></div>';
  }
  return '<div class="rtp-acts">'
    + (x.purge && x.purge.state === 'failed' ? '<p class="rtp-msg warn">다 못 지웠어요 — ' + esc(x.purge.err || '') + '</p>' : '')
    + '<div class="rtp-btns"><button type="button" class="btn-sm" data-rtp-del="' + id + '">' + (src ? '원본 삭제' : '삭제') + '</button>'
    + '<button type="button" class="btn-sm" data-rtp-later="' + id + '">일주일 뒤 다시</button></div></div>';
}
function renderHomePurge() {
  const box = $('listRtPurge'), card = $('card-rtpurge');
  if (!box || !card) return;
  const list = (homeRtRows || []).filter((x) => !x.raw && x.purge_due && (x.purge_ask || rtpRunning(x)))
    .sort((a, b) => rtpDay(a) - rtpDay(b));   // 지울 날이 먼저 된 것부터
  card.hidden = list.length === 0;
  const cnt = $('dcRtPurge');
  if (cnt) cnt.textContent = list.length;
  if (!list.length) { box.innerHTML = ''; return; }
  const today = startOfToday();
  box.innerHTML = list.map((x) => {
    const src = rtpKind(x) === 'src', a = new Date(x.approved_at);
    const days = Math.round((today - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
    const badges = (rtpAlbums(x) > 0 ? '<i class="rtw-b">앨범 ' + rtpAlbums(x) + '권</i>' : '') + (x.demo ? '<i class="rtw-b">시험</i>' : '');
    return '<div class="rtp-item"><button type="button" class="rtp-row" data-rtp-open="' + esc(x.id) + '">'
      + '<span class="rtw-main"><span class="rtw-name">' + esc(x.name || '-') + badges + '</span>'
      + '<span class="rtw-meta">' + esc(ymdDot(x.day)) + ' 예식 · ' + (src ? '보정본 보낸 지 4주 지남' + (x.approved_at ? '' : ' · 최종 승인 전') : esc(ymdDot(x.approved_at)) + ' 최종 승인') + '</span></span>'
      + '<span class="rtw-due"><b>' + (src ? '원본만' : days + '일 지남') + '</b></span></button>' + rtpHtml(x) + '</div>';
  }).join('');
  box.querySelectorAll('[data-rtp-open]').forEach((b) => b.addEventListener('click', () => { rtFinOpen = true; goRetouch(b.dataset.rtpOpen); }));
  rtpBind(box);
  // 지우다가 창을 닫았던 것 — 이어서 끝났는지 본다
  list.filter((x) => rtpRunning(x) && !rtpSeen.has(x.id)).forEach((x) => rtpWait(x.id));
}
const rtpPaint = () => { renderHomePurge(); if (rtLast) rtLoad(true); };             // 서버에 안 묻고 다시 그린다
const rtpReload = () => (rtLast ? rtLoad() : loadHomeRt());                        // 새로 받아 그린다
async function rtpWait(id) {
  if (rtpBusy.has(id)) return;
  rtpBusy.add(id); rtpSeen.add(id);
  const d = await dbxWait('admin_rt_purge_step', { p_booking_id: id }, 240000);
  rtpBusy.delete(id);
  if (d.done) toast(d.missing && d.missing.length ? '지웠어요 — ' + d.missing.length + '개 폴더는 이미 그 자리에 없었어요' : d.kind === 'src' ? '원본을 지웠어요' : '지웠어요');
  else toast('다 못 지웠어요: ' + (d.error || ''));
  rtpReload();
}
function rtpBind(el) {
  el.querySelectorAll('[data-rtp-del]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_rt_purge_plan', { p_booking_id: b.dataset.rtpDel });
    b.disabled = false;
    if (r.error) { toast('지울 수 없어요: ' + r.error.message); return; }
    rtpAsk.set(b.dataset.rtpDel, r.data.paths);
    rtpPaint();
  }));
  el.querySelectorAll('[data-rtp-no]').forEach((b) => b.addEventListener('click', () => { rtpAsk.delete(b.dataset.rtpNo); rtpPaint(); }));
  el.querySelectorAll('[data-rtp-go]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.rtpGo, paths = rtpAsk.get(id);
    b.disabled = true;
    const r = await sb.rpc('admin_rt_purge_start', { p_booking_id: id, p_paths: paths });
    rtpAsk.delete(id);
    const err = r.error ? r.error.message : r.data && r.data.error;
    if (err) { toast('못 지웠어요: ' + err); rtpReload(); return; }
    rtpWait(id);
    rtpPaint();
  }));
  el.querySelectorAll('[data-rtp-later]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_rt_purge_snooze', { p_booking_id: b.dataset.rtpLater, p_days: 7 });
    toast(r.error ? '못 미뤘어요: ' + r.error.message : ymdDot(r.data.until) + ' 에 다시 알려 드려요');
    rtpReload();
  }));
}

/* ===== 보정 작업 (2026-12-17 대표 3616·3619) =====
   «접수되면 순서대로 보정작업 탭에 작업 스케줄 / 작업 할 순서가 되면 바로 다운로드 버튼으로 다운로드 하고 작업하고
    보정파일 올리는것도 거기로» · «빠른작업 … 체크 하면 순서를 앞으로 자동으로»
   차례 = 끝나지 않은 것을 「빠른 작업」·「일반」 두 칸으로 나눠, 칸마다 처음 접수한 때 순서. 빠른 작업 칸이 위.
   (12/20 대표 «보정작업들은 접수되는 대로 쌓이면되는거고 빠른작업이 들어오면 별도의 구분을 해서 그것만 도 순서대로 쌓이면 돼»
    — 예전 ↑↓ 단추는 뺐다. 다시 접수해도 처음 접수한 때(queued_at)가 그대로라 자리가 안 밀린다)
   셀렉 파일 받기 — 셀렉 폴더(JPG·RAW·셀렉정보.txt)를 드롭박스가 통째로 묶어 내려준다.
   보정본 올리기 — 그 셀렉 폴더 안 「보정본」 으로 (같은 이름이면 덮어씀 — 고친 사진을 다시 올릴 때).
   1단계: 대기 ⇄ 작업 중. 2단계(12/18): 「신부에게 보내기」 → 신부가 보정본 확인 · 사진마다 수정 요청 · 추가·교체 · 최종 승인.
   수정 요청은 따로 「수정 요청」 탭에서 (rvLoad). 최종 승인 2주 뒤 삭제는 홈 「원본·보정본 삭제」 에서 여쭤본다 (rtpHtml) */
const RT_ST = { wait: '기다림', working: '작업 중', sent: '신부 확인 중', revise: '수정 요청', approved: '최종 승인', shipped: '앨범 발송', deleted: '삭제됨' };
const rtCount = {};      // 예약 → 보정본 폴더 안 사진 수
const rtOpen = new Set(); // 펼쳐 둔 줄 (다시 그려도 그대로)
let rtLast = null;        // 마지막으로 받은 두 목록 — 쪽만 넘길 때(rtLoad(true))는 다시 안 받는다
async function rtLoad(cached) {
  const el = $('rtBox');
  if (!el) return;
  let data, error, rawRes;
  if (cached === true && rtLast) ({ data, error, rawRes } = rtLast);
  else {
    const [a, b] = await Promise.all([sb.rpc('admin_retouch_list'), rtRawList(), rtMyLoad()]);
    ({ data, error } = a);
    rawRes = b;
    rtLast = { data, error, rawRes };
  }
  if (error) { el.innerHTML = '<p class="dbx-msg">보정 작업 목록을 못 읽었어요: ' + esc(error.message) + '</p>'; return; }
  // RAW 찾기로 올린 셀렉도 같은 차례에 (대표 4036) — 「일반」 칸에서 올린 날 순서로 섞인다
  const rows = (Array.isArray(data) ? data : []).concat(rtRawRows(rawRes));
  homeRtRows = rows; renderHomeRt();   // 여기서 상태를 바꾸면 홈 「보정 작업」 도 같이 (대표 4018)
  rtRowsNow = rows;   // 찾기(대표 4157)는 이걸로 목록만 다시 그린다
  const head = '<div class="rt-head"><h3>보정 작업</h3><p>접수한 순서대로 쌓여요 · <b>빠른 작업</b>은 따로 위 칸에 · RAW 찾기로 올린 셀렉은 올린 날 순서로 같이</p></div>';
  const { fastQ, normQ } = rtQueues(rows);
  const now = fastQ[0] || normQ[0];
  if (now && !rtOpen.size) rtOpen.add(now.id);   // 처음엔 지금 차례를 펼쳐 둔다 — 빠른 작업이 있으면 그 칸 첫째
  const list = rtListHtml(rows);
  const on = document.activeElement, myK = on && on.dataset && on.dataset.rtMy, myAt = myK ? on.selectionStart : 0;
  el.innerHTML = head + rtFindHtml(list.hits) + '<div class="rt-list">' + list.html + '</div>';
  rtBind(el);
  // 메모를 적는 중에 다시 그려졌으면 (보정본 올리기가 끝났을 때) 적던 자리로
  const back = myK && el.querySelector('[data-rt-my="' + myK + '"]');
  if (back) { back.focus({ preventScroll: true }); back.setSelectionRange(myAt, myAt); }
  // 홈 「보정 작업」 에서 누른 줄 — 그 줄로 내려간다 (위에 붙는 탭 띠 높이만큼 덜)
  if (rtScrollTo) {
    const go = el.querySelector('[data-rt="' + rtScrollTo + '"]');
    rtScrollTo = null;
    if (go) {
      const bar = document.querySelector('.dash-tabwrap');
      window.scrollTo(0, go.getBoundingClientRect().top + window.scrollY - (bar ? bar.getBoundingClientRect().bottom : 0) - 8);
    }
  }
  // 펼쳐 둔 줄은 보정본이 몇 장 올라갔나 본다
  rows.filter((x) => rtOpen.has(x.id) && (x.copy_dest || (x.raw && x.key && ['wait', 'working', 'sent'].includes(x.status))))
    .forEach((x) => rtCountLoad(x.raw ? x.key : x.id));
}
/* 10줄씩 쪽 (대표 4110 «이거 페이지 네이션 해줘 10개씩» → 12/25 4179 «15개씩 해주고 제일 뒤로 가는 버튼 하나» → 12/28 4512 «다시 10개로») — 칸(key)마다 따로 · 다시 그려도 그 쪽 그대로(rtPages).
   「끝 »」 = 마지막 쪽 (새로 올라온 줄이 맨 뒤라 거기로 바로) · 마지막 쪽이면 막힘.
   홈에서 누른 줄(rtScrollTo)이 다른 쪽에 있으면 그 쪽으로. 첫 쪽이 아니면 맨 앞에 숨은 줄을 하나 두어
   「첫 줄 = 지금 차례」 검은 번호(.rt-row:first-of-type)가 그 쪽 첫 줄에 붙지 않게 한다 */
const RT_PAGE = 10;
const rtPages = {};
let rtFinOpen = false;    // 「끝난 작업」 을 펴 둔 채 쪽을 넘기면 그대로 펴 둔다
/* 보정 작업 찾기 (대표 12/24 4157 «저 보정 목록 검색할 수 있게 해줘») — 이름 · RAW 번호(0152 · 26-0152) · 예식일(12.25 · 1225 · 12/25)
   네 칸(빠른 작업 · 일반 · 신부 확인 중 · 끝난 작업) 모두에서. 띄어 쓰면 다 맞는 줄만. 번호는 찾아도 원래 차례 그대로.
   글자를 칠 때마다 목록(.rt-list)만 다시 그린다 — 글자칸은 안 바꾼다 (한글 조합이 안 끊기게) · 서버에 다시 안 묻는다 */
let rtQ = '';
let rtRowsNow = [];
/* ===== 내 메모 (2026-12-28 대표 4525 «보정목록에 내가 메모할 수 있게») — DB 20261228d =====
   줄마다 하나, 신부님 화면에는 안 실린다. 줄을 접어 두면 목록에 두 줄까지 보이고, 펴면 적는 칸.
   적는 대로 저장(0.8초 쉬면 · 칸을 벗어나면 바로). 저장 전이거나 목록을 받는 사이에 적은 것은 받은 것으로 안 덮는다 */
let rtMy = null;              // 열쇠 → 글. null = 못 읽음 → 칸을 안 보인다 (빈칸으로 보이면 있던 메모를 덮어쓰시게 된다)
const rtMyWait = new Map();   // 아직 저장 안 된 것: 열쇠 → 타이머
const rtMyAt = new Map();     // 마지막으로 적었거나 저장한 때
let rtMyChain = Promise.resolve();
const rtMyKey = (x) => (x.raw ? x.key : x.id) || '';
async function rtMyLoad() {
  const t0 = Date.now(), r = await sb.rpc('admin_rt_memos');
  if (r.error || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) return;
  const got = { ...r.data };
  rtMyAt.forEach((at, k) => { if (rtMyWait.has(k) || at >= t0) { if (rtMy && rtMy[k]) got[k] = rtMy[k]; else delete got[k]; } });
  rtMy = got;
}
const rtMySum = (x) => { const v = rtMy && String(rtMy[rtMyKey(x)] || '').trim(); return v ? '<span class="rt-my"><i>메모</i>' + esc(v) + '</span>' : ''; };
function rtMyHtml(x) {
  const k = rtMyKey(x);
  if (!rtMy || !k) return '';
  return '<label class="rt-mybox"><span>내 메모 <small>신부님께는 안 보여요</small><small class="rt-mynote" aria-live="polite"></small></span>'
    + '<textarea data-rt-my="' + esc(k) + '" rows="1" maxlength="1000" placeholder="이 줄에 기억할 것을 적어 두세요">' + esc(rtMy[k] || '') + '</textarea></label>';
}
function rtMyFlush(k) {   // 한 줄로 세워 저장 — 늦게 떠난 옛 글이 새 글을 덮지 않게, 떠날 때의 글을 읽는다
  clearTimeout(rtMyWait.get(k));
  rtMyChain = rtMyChain.then(async () => {
    if (!rtMyWait.has(k)) return;
    const v = rtMy[k] || '', r = await sb.rpc('admin_rt_memo_save', { p_key: k, p_body: v });
    rtMyAt.set(k, Date.now());
    if (!r.error && (rtMy[k] || '') === v) rtMyWait.delete(k);
    document.querySelectorAll('[data-rt-my="' + k + '"]').forEach((t) => { t.closest('.rt-mybox').querySelector('.rt-mynote').textContent = r.error ? '저장이 안 됐어요' : rtMyWait.has(k) ? '' : '저장됨'; });
    if (r.error) toast('메모를 저장하지 못했어요: ' + r.error.message);
  });
  return rtMyChain;
}
function rtMyBind(el) {
  el.querySelectorAll('[data-rt-my]').forEach((t) => {
    const k = t.dataset.rtMy, fit = () => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 260) + 'px'; };
    fit();
    t.addEventListener('input', () => {
      rtMy[k] = t.value;
      rtMyAt.set(k, Date.now());
      t.closest('.rt-mybox').querySelector('.rt-mynote').textContent = '';
      clearTimeout(rtMyWait.get(k));
      rtMyWait.set(k, setTimeout(() => rtMyFlush(k), 800));
      fit();
    });
    t.addEventListener('blur', () => { if (rtMyWait.has(k)) rtMyFlush(k); });
  });
}
// 칸마다 처음 접수한 때 순서 (번호도 칸마다 1부터)
function rtQueues(rows) {
  const byQueued = (a, b) => (Date.parse(a.queued_at) || 0) - (Date.parse(b.queued_at) || 0);
  const act = rows.filter((x) => x.status === 'wait' || x.status === 'working');
  return { act, fastQ: act.filter((x) => x.fast).sort(byQueued), normQ: act.filter((x) => !x.fast).sort(byQueued),
    chk: rows.filter((x) => x.status === 'sent' || x.status === 'revise'), fin: rows.filter((x) => x.done) };
}
function rtHay(x) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x.day || ''));
  const days = m ? [m[1] + '.' + m[2] + '.' + m[3], m[1].slice(2) + '.' + m[2] + '.' + m[3], m[2] + '.' + m[3], (+m[2]) + '.' + (+m[3]),
    m[1] + m[2] + m[3], m[1].slice(2) + m[2] + m[3], m[2] + m[3], (+m[2]) + '월' + (+m[3]) + '일'] : [];
  return [x.name, x.folder ? String(x.folder).split('/').pop() : '', x.no, x.yy && x.no ? x.yy + '-' + x.no : '',
    x.raw ? 'raw' : '', x.raw && !x.booking_id && !x.phone ? '직접 링크' : '', x.phone, x.fast ? '빠른 작업' : ''].concat(days).filter(Boolean).join(' ').toLowerCase();
}
function rtHit(x, q) {
  const hay = rtHay(x);
  // 12/25 · 12-25 → 12.25 (날짜일 때만 — 「26-0152」 는 그대로)
  return q.toLowerCase().split(/\s+/).filter(Boolean)
    .every((w) => hay.includes(/^\d{1,4}[./-]\d{1,2}(?:[./-]\d{1,2})?$/.test(w) ? w.replace(/[/-]/g, '.') : w));
}
const rtNo = (nos, x, i) => (!nos ? 0 : nos instanceof Map ? nos.get(x.id) || i + 1 : i + 1);
const rtFindNote = (hits) => (rtQ.trim() ? '<b>' + hits + '</b>줄 찾음' : '');
function rtFindHtml(hits) {
  return '<div class="rt-find"><input type="search" id="rtQ" placeholder="🔍 이름 · RAW 번호 · 예식일 검색" autocomplete="off" enterkeyhint="search" aria-label="보정 작업 검색" value="' + esc(rtQ) + '" />'
    + '<span class="rt-find-n" aria-live="polite">' + rtFindNote(hits) + '</span>'
    + '<button type="button" class="btn-sm rt-find-x"' + (rtQ.trim() ? '' : ' hidden') + '>지우기</button></div>';
}
function rtListHtml(rows) {
  const { act, fastQ, normQ, chk, fin } = rtQueues(rows);
  const q = rtQ.trim();
  const keep = (l) => (q ? l.filter((x) => rtHit(x, q)) : l);
  const nos = new Map();   // 찾아도 번호는 원래 차례
  fastQ.forEach((x, i) => nos.set(x.id, i + 1));
  normQ.forEach((x, i) => nos.set(x.id, i + 1));
  const f = keep(fastQ), n = keep(normQ), c = keep(chk), e = keep(fin);
  const hits = f.length + n.length + c.length + e.length;
  if (q && !hits) return { hits, html: '<p class="dbx-msg">「' + esc(q) + '」 에 맞는 줄이 없어요 — 이름 · RAW 번호(0152) · 예식일(12.25)로 찾아요</p>' };
  // 칸마다 10줄씩 쪽 (대표 4110 · 4512) — 번호는 쪽을 넘어 이어진다 (11·12…)
  const qBox = (cls, key, title, list) => list.length
    ? '<h4 class="rt-q' + cls + '" data-rt-sec="' + key + '">' + title + ' <span>' + list.length + '</span></h4>' + rtPaged(key, list, nos)
    : '';
  // 찾은 첫 줄이 지금 차례가 아니면 맨 앞에 숨은 줄 — 「지금 차례」 검은 번호(.rt-row:first-of-type)가 그 줄에 안 붙게
  const now = fastQ[0] || normQ[0], lead = f[0] || n[0];
  const html = (q && now && lead && lead.id !== now.id ? '<details class="rt-row" hidden aria-hidden="true"></details>' : '')
    + (act.length ? qBox(' fast', 'fast', '빠른 작업', f) + qBox('', 'norm', '일반', n) : '<p class="dbx-msg">작업할 셀렉이 없어요.</p>')
    + (c.length ? '<h4 class="rt-sub" data-rt-sec="chk">신부 확인 중 ' + c.length + '</h4>' + rtPaged('chk', c, null) : '')
    + (e.length ? '<details class="rt-fin"' + (rtFinOpen || q ? ' open' : '') + '><summary data-rt-sec="fin">끝난 작업 ' + e.length + '</summary>' + rtPaged('fin', e, null) + '</details>' : '');
  return { hits, html };
}
function rtPaged(key, list, numbered) {
  if (list.length <= RT_PAGE) return list.map((x, i) => rtRow(x, rtNo(numbered, x, i))).join('');
  const pages = Math.ceil(list.length / RT_PAGE);
  let p = Math.min(Math.max(rtPages[key] || 0, 0), pages - 1);
  if (rtScrollTo) { const at = list.findIndex((x) => x.id === rtScrollTo); if (at >= 0) p = Math.floor(at / RT_PAGE); }
  rtPages[key] = p;
  const part = list.slice(p * RT_PAGE, (p + 1) * RT_PAGE);
  return (p > 0 ? '<details class="rt-row" hidden aria-hidden="true"></details>' : '')
    + part.map((x, i) => rtRow(x, rtNo(numbered, x, p * RT_PAGE + i))).join('')
    + '<div class="rt-pager" data-rt-pager="' + key + '">'
    + '<button type="button" class="btn-sm" data-rt-pg="' + (p - 1) + '"' + (p === 0 ? ' disabled' : '') + '>‹ 이전</button>'
    + '<span class="rt-pg-n">' + (p + 1) + ' / ' + pages + ' <small>(' + list.length + '줄)</small></span>'
    + '<button type="button" class="btn-sm" data-rt-pg="' + (p + 1) + '"' + (p >= pages - 1 ? ' disabled' : '') + '>다음 ›</button>'
    + '<button type="button" class="btn-sm rt-pg-end" data-rt-pg="' + (pages - 1) + '"' + (p >= pages - 1 ? ' disabled' : '') + ' aria-label="마지막 쪽으로">끝 »</button>'
    + '</div>';
}
function rtRow(x, no) {
  if (x.raw) return rtRawRow(x, no);
  const extra = Math.max(0, (x.n || 0) - 40);
  const open = rtOpen.has(x.id);
  const gone = x.status === 'deleted';   // 원본·보정본을 지운 것 — 받기·보기 단추가 다 빈 폴더를 가리킨다
  const copyBad = x.copy_status === 'failed';
  const copyNote = x.copy_status === 'done' ? '' : (copyBad ? '⚠ 복사 안 됨' : (x.copy_status === 'running' || x.copy_status === 'queued' ? '폴더로 복사하는 중' : ''));
  const badges = (x.demo ? '<i class="rt-b demo">시험</i>' : '')
    + (x.fast ? '<i class="rt-b fast">빠른 작업' + (x.fast_paid_at ? ' · 입금됨' : ' · 입금 전') + '</i>' : '')
    // 앨범 몇 권 (대표 4383 «앨범 있으면 앨범 몇권인지도 좀 적어줘») — 괄호는 신부가 셀렉 때 추가한 권수
    + (rtpAlbums(x) > 0 ? '<i class="rt-b">앨범 ' + rtpAlbums(x) + '권' + (x.albums_add > 0 ? ' (추가 ' + x.albums_add + ')' : '') + '</i>' : '')
    + (x.editing ? '<i class="rt-b warn">신부가 고치는 중</i>' : '');
  const sum = '<summary>'
    + (no ? '<span class="rt-no">' + no + '</span>' : '')
    + '<span class="rt-main"><b>' + esc(x.name || '') + '</b><span class="rt-day">' + esc(ymdDot(x.day)) + ' 예식</span>' + badges + (open ? '' : rtMySum(x)) + '</span>'
    + '<span class="rt-st rt-st-' + esc(x.status) + '">' + esc(RT_ST[x.status] || x.status) + '</span>'
    + '</summary>';
  if (!open) {
    return '<details class="rt-row" data-rt="' + esc(x.id) + '">' + sum + '</details>';
  }
  const cnt = rtCount[x.id];
  const body = '<div class="rt-body">' + rtMyHtml(x)
    + '<p class="rt-info">사진 <b>' + (x.n || 0) + '장</b>' + (extra ? ' (40 + 추가 ' + extra + ')' : '')
    + ' · 보정 <b>' + esc(x.strength || '-') + '</b>'
    + ' · 앨범 ' + ((x.albums || 0) + (x.albums_add || 0)) + '권' + (extra && (x.albums || 0) + (x.albums_add || 0) > 0 ? (x.album_pages ? ' (추가 사진도 앨범에)' : ' (추가 사진은 앨범 빼고)') : '')
    + ' · 접수 ' + esc(fmtDateTime(x.submitted_at || x.queued_at)) + (x.submit_n > 1 ? ' (수정 ' + (x.submit_n - 1) + ')' : '') + '</p>'
    + (x.memo ? '<p class="rt-memo">' + esc(x.memo) + '</p>' : '')
    + (copyNote ? '<p class="rt-warn">' + esc(copyNote) + '</p>' : '')
    + (x.sent_n > 0 ? '<p class="rt-info">신부에게 보낸 보정본 <b>' + (x.files_n || 0) + '장</b> · ' + esc(fmtDateTime(x.sent_at)) + (x.sent_n > 1 ? ' (' + x.sent_n + '번째)' : '')
      + (x.rounds_open > 0 ? ' · <b class="rt-red">열린 수정 요청 ' + x.rounds_open + '</b>' : '') + '</p>' : '')
    // 사진 추가·교체는 처음 보낸 날부터 2주까지 (대표 1/1 4854) — 수정 요청·최종 승인은 기한이 없다
    + (x.status === 'sent' && x.swap_until ? '<p class="rt-info">사진 추가·교체 ' + (x.swap_open ? '<b>' + esc(ymdDot(x.swap_until)) + '</b> 까지' : '<b>마감</b> (' + esc(ymdDot(x.swap_until)) + ')')
      + (x.src_deleted_at ? '' : ' <button type="button" class="btn-sm muted" data-rt-swmore="' + esc(x.id) + '">2주 더 열기</button>') + '</p>' : '')
    // 원본은 보정본 보낸 지 4주가 되면 최종 승인 전이라도 지울지 여쭤본다 (대표 4871). 승인 2주가 먼저면 아래 줄 하나로
    + (!gone && !x.demo && (x.src_deleted_at || (x.src_at && (x.status === 'sent' || ymdDot(x.src_at) !== ymdDot(x.delete_at))))
      ? '<p class="rt-info">원본 ' + (x.src_deleted_at ? '<b>' + esc(ymdDot(x.src_deleted_at)) + '</b> 지움 (보정본·셀렉 폴더는 그대로)'
        : rtpKind(x) !== 'src' ? '<b>' + esc(ymdDot(x.src_at)) + '</b> 에 지울지 알림'
        : !x.purge_ask && x.purge && x.purge.snooze ? '<b>' + esc(ymdDot(x.purge.snooze)) + '</b> 에 지울지 다시 알림' : '보정본 보낸 지 4주 지남') + '</p>' : '')
    // 2주가 되면 홈에서 지울지 여쭤본다 — 저절로 지워지지 않는다 (대표 4275)
    + (x.approved_at ? '<p class="rt-info">✓ 최종 승인 ' + esc(fmtDateTime(x.approved_at)) + (gone ? ' · <b>' + esc(ymdDot(x.deleted_at)) + '</b> 원본·보정본 지움'
      : rtpKind(x) === 'all' && !x.purge_ask && x.purge && x.purge.snooze ? ' · <b>' + esc(ymdDot(x.purge.snooze)) + '</b> 에 지울지 다시 알림'
      : rtpKind(x) === 'all' ? ' · 2주 지남' : ' · 2주 되는 <b>' + esc(ymdDot(x.delete_at)) + '</b> 에 지울지 알림') + '</p>' : '')
    + (x.purge_due ? rtpHtml(x) : '')
    + (x.ship ? '<p class="rt-memo">주소 : ' + esc(x.ship.addr) + '<br />연락처 : ' + esc(x.ship.phone) + '<br />성함 : ' + esc(x.ship.name) + '</p>' : '')
    + (x.fast ? '<label class="rt-paid"><input type="checkbox" data-rt-paid="' + esc(x.id) + '"' + (x.fast_paid_at ? ' checked' : '') + ' /> 빠른 작업 입금 확인</label>' : '')
    + (gone ? '' : '<div class="rt-btns">'
    + (x.copy_dest ? '<button type="button" class="btn-sm btn-primary-sm" data-rt-dl="' + esc(x.id) + '">셀렉 파일 받기</button>'
      + '<a class="btn-sm" href="' + esc(selDbxUrl(x.copy_dest)) + '" target="_blank" rel="noopener">드롭박스에서 열기</a>' : '')
    + (x.status === 'wait' ? '<button type="button" class="btn-sm" data-rt-st="working" data-id="' + esc(x.id) + '">작업 시작</button>' : '')
    + (x.status === 'working' ? '<button type="button" class="btn-sm muted" data-rt-st="wait" data-id="' + esc(x.id) + '">작업 멈춤 (기다림으로)</button>' : '')
    // 보정본 폴더에 있는 사진을 신부 화면에 연다 (처음이면 알림톡 H — 템플릿이 들어온 뒤부터)
    + (x.copy_dest && ['wait', 'working', 'sent'].includes(x.status) ? '<button type="button" class="btn-sm btn-primary-sm" data-rt-send="' + esc(x.id) + '">' + (x.status === 'sent' ? '보정본 다시 보내기' : '신부에게 보내기') + '</button>' : '')
    + (x.sent_n > 0 ? '<a class="btn-sm" href="retouch?b=' + encodeURIComponent(x.id) + '&adm=1" target="_blank" rel="noopener">신부 화면 보기</a>'
      + '<button type="button" class="btn-sm" data-rt-copylink="' + esc(x.id) + '">신부 링크 복사</button>' : '')
    // 이 둘은 원본 폴더를 읽는다 — 원본을 지웠으면 뺀다
    + (x.src_deleted_at ? '' : '<a class="btn-sm" href="select?b=' + encodeURIComponent(x.id) + '&adm=1" target="_blank" rel="noopener">고른 사진 보기</a>')
    + (!x.src_deleted_at && (copyBad || x.copy_status === 'done') ? '<button type="button" class="btn-sm" data-selweb-recopy="' + esc(x.id) + '">다시 복사</button>' : '')
    + (x.submitted_at && (x.status === 'wait' || x.status === 'working') ? '<button type="button" class="btn-sm muted" data-selweb-reopen="' + esc(x.id) + '">접수 되돌리기</button>' : '')
    + '</div>')
    + (x.copy_dest && ['wait', 'working', 'sent'].includes(x.status)
      ? '<div class="rt-up" data-rt-up="' + esc(x.id) + '">'
        + '<p class="rt-up-t">보정본 올리기 <span class="rt-cnt">' + (cnt == null ? '' : '— 지금 <b>' + cnt + '장</b> / ' + (x.n || 0) + '장') + '</span></p>'
        + '<p class="rt-up-s">보정한 JPG 를 여기에 끌어다 놓거나 고르세요. 셀렉 폴더 안 「보정본」 으로 들어가요. 같은 이름이면 새 것으로 바뀌어요.</p>'
        + '<label class="btn-sm">파일 고르기<input type="file" multiple accept=".jpg,.jpeg,image/jpeg" hidden data-rt-files="' + esc(x.id) + '" /></label>'
        + '<p class="rt-up-msg" data-rt-msg="' + esc(x.id) + '"></p>' + rtThHtml(x.id)
        + '</div>'
      : '')
    + '</div>';
  return '<details class="rt-row" open data-rt="' + esc(x.id) + '">' + sum + body + '</details>';
}
/* RAW 찾기로 올린 셀렉 한 줄 (대표 4036) — 작업 시작 · 작업 멈춤 · 작업 끝(두 번 눌러) · 되돌리기 · 셀렉 파일 받기 · 드롭박스에서 열기.
   12/23 대표 4083 «수정 요청 최종승인까지» — 신부에게 보내기 · 사진마다 수정 요청 · 최종 승인도 (열쇠 key 로 웹 셀렉 손잡이를 쓴다). 사진 추가·교체만 없다 */
function rtRawRow(x, no) {
  const open = rtOpen.has(x.id);
  const done = x.status === 'done', alb = rtRawAlb(x);
  const sum = '<summary>'
    + (no ? '<span class="rt-no">' + no + '</span>' : '')
    // 딱지에 드롭박스 폴더 앞 번호 — 목록 차례 번호와 갈려 보이게 (대표 4069 «149번 ○○○도» — 드롭박스 번호로 찾으신다)
    + '<span class="rt-main"><b>' + esc(x.name || '') + '</b><span class="rt-day">' + esc(ymdDot(x.day)) + ' 예식</span><i class="rt-b">RAW' + (x.no ? ' ' + (x.yy ? esc(x.yy) + '-' : '') + esc(x.no) : ' 찾기') + '</i>'
    + (alb.has ? '<i class="rt-b">앨범 ' + (alb.n ? alb.n + '권' : '있음') + '</i>' : '')
    + (x.booking_id || x.phone ? '' : '<i class="rt-b manual">직접 링크</i>') + (open ? '' : rtMySum(x)) + '</span>'
    + '<span class="rt-st rt-st-' + esc(x.status === 'done' ? 'approved' : x.status) + '">' + esc(x.status === 'done' ? '작업 끝' : (RT_ST[x.status] || x.status)) + '</span>'
    + '</summary>';
  if (!open) return '<details class="rt-row rt-raw" data-rt="' + esc(x.id) + '">' + sum + '</details>';
  const d = rtwDue(x, startOfToday());
  const left = !d ? '' : d.left < 0 ? (-d.left) + '일 지남' : d.left === 0 ? '오늘 마감' : 'D-' + d.left;
  const btn = (st, label, cls) => '<button type="button" class="btn-sm' + (cls ? ' ' + cls : '') + '" data-rtr-st="' + st + '" data-rtr="' + esc(x.id) + '">' + label + '</button>';
  const body = '<div class="rt-body">' + rtMyHtml(x)
    // JPG·RAW 수는 RAW 찾기 기록과 짝이 맞을 때만 안다 · 올린 날을 아직 모르면(파일 목록 확인 중) 「확인 중」
    + '<p class="rt-info">' + (x.jpg != null ? 'JPG <b>' + (Number(x.jpg) || 0) + '장</b> · RAW ' + (Number(x.rawn) || 0) + '장 · ' : '')
    + '올린 날 ' + (!x.submitted_at ? '확인 중'
      : x.est ? esc(ymdDot(x.submitted_at)) + '쯤 (기록이 없어 앞 번호 ' + esc(x.est_from || '') + ' 기준)' : esc(fmtDateTime(x.submitted_at)))
    + ((x.status === 'wait' || x.status === 'working') && d ? ' · 마감 <b' + (d.hot ? ' class="rt-red"' : '') + '>' + esc(ymdDot(d.due)) + ' (' + esc(left) + ')</b>' : '')
    + (done && x.done_at ? ' · 끝낸 날 ' + esc(fmtDateTime(x.done_at)) : '') + '</p>'
    + (x.sent_n > 0 ? '<p class="rt-info">신부에게 보낸 보정본 <b>' + (x.files_n || 0) + '장</b> · ' + esc(fmtDateTime(x.sent_at)) + (x.sent_n > 1 ? ' (' + x.sent_n + '번째)' : '')
      + (x.rounds_open > 0 ? ' · <b class="rt-red">열린 수정 요청 ' + x.rounds_open + '</b>' : '') + '</p>' : '')
    + (x.approved_at ? '<p class="rt-info">✓ 최종 승인 ' + esc(fmtDateTime(x.approved_at)) + ' · 예전 신부님이라 삭제 알림은 없어요</p>' : '')
    + (x.ship ? '<p class="rt-memo">주소 : ' + esc(x.ship.addr) + '<br />연락처 : ' + esc(x.ship.phone) + '<br />성함 : ' + esc(x.ship.name) + '</p>' : '')
    + rtRawPhoneHtml(x)
    + rtRawAlbumHtml(x)
    + '<div class="rt-btns">'
    + '<button type="button" class="btn-sm btn-primary-sm" data-rtr-dl="' + esc(x.id) + '">셀렉 파일 받기</button>'
    + '<a class="btn-sm" href="' + esc(selDbxUrl(x.folder)) + '" target="_blank" rel="noopener">드롭박스에서 열기</a>'
    + (x.status === 'wait' ? btn('working', '작업 시작') : '')
    + (x.status === 'working' ? btn('wait', '작업 멈춤 (기다림으로)', 'muted') : '')
    // 보정본을 신부님 화면으로 (대표 4083) — 웹 셀렉의 「신부에게 보내기」 를 열쇠로 (처음이면 예약 있는 분께 알림톡 H)
    + (x.key && ['wait', 'working', 'sent'].includes(x.status)
      ? '<button type="button" class="btn-sm btn-primary-sm" data-rt-send="' + esc(x.key) + '">' + (x.sent_n > 0 ? '보정본 다시 보내기' : '신부에게 보내기') + '</button>' : '')
    + (x.key && x.sent_n > 0 ? '<button type="button" class="btn-sm" data-rtr-copylink="' + esc(x.key) + '">신부 링크 복사</button>'
      + '<a class="btn-sm" href="retouch?r=' + encodeURIComponent(x.key) + '&adm=1" target="_blank" rel="noopener">신부 화면 보기</a>' : '')
    // 작업 끝 — 화면 없이 따로 마무리할 때 (보정본을 보낸 줄은 신부님 승인으로 끝난다)
    + (x.status === 'wait' || x.status === 'working' ? btn('done', '작업 끝 (따로 마무리)') : x.status === 'done' ? btn('wait', '되돌리기 (기다림으로)', 'muted') : '')
    + '</div>'
    + (x.key && ['wait', 'working', 'sent'].includes(x.status)
      ? '<div class="rt-up" data-rt-up="' + esc(x.key) + '">'
        + '<p class="rt-up-t">보정본 올리기 <span class="rt-cnt">' + (rtCount[x.key] == null ? '' : '— 지금 <b>' + rtCount[x.key] + '장</b>') + '</span></p>'
        + '<p class="rt-up-s">보정한 JPG 를 여기에 끌어다 놓거나 고르세요. 그 셀렉 폴더 안 「보정본」 으로 들어가요. 같은 이름이면 새 것으로 바뀌어요.</p>'
        + '<label class="btn-sm">파일 고르기<input type="file" multiple accept=".jpg,.jpeg,image/jpeg" hidden data-rt-files="' + esc(x.key) + '" /></label>'
        + '<p class="rt-up-msg" data-rt-msg="' + esc(x.key) + '"></p>' + rtThHtml(x.key)
        + '</div>'
      : '')
    + '</div>';
  return '<details class="rt-row rt-raw" open data-rt="' + esc(x.id) + '">' + sum + body + '</details>';
}
/* 예약 없는 신부님 번호 (대표 4330 «예약이 없으면 번호를 입력하면 알림톡 가게») — DB 20261227d
   적어 두면 「신부에게 보내기」 때 보정완료 · 「수정 완료」 때 수정완료 알림톡이 간다. 안 적으면 예전처럼 링크를 직접.
   번호가 틀리면 모르는 분께 사진이 가므로 저장한 번호를 크게 보이고, 보내기 단추에서도 한 번 더 보여 준다 (rtSend) */
const telDash = (p) => String(p || '').replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
const rtTelEdit = new Set();   // 「바꾸기」 를 누른 줄
function rtRawPhoneHtml(x) {
  if (x.booking_id || !x.key) return '';
  const end = x.status === 'approved' || x.status === 'done';
  if (x.phone && !rtTelEdit.has(x.id)) {
    const tk = x.talk, bad = tk && (tk.status === 'failed' || tk.status === 'gaveup');
    const note = bad ? '<span class="rt-red">⚠ 알림톡이 못 갔어요 — 번호를 확인해 주세요</span>'
      : tk ? '<span>' + (tk.tpl === 'I' ? '수정완료' : '보정완료') + ' 알림톡 보냄 · ' + esc(fmtDateTime(tk.at)) + '</span>'
      : x.sent_n > 0 && x.talk_due && !end ? '<span class="rt-red">아직 안 갔어요 — 「보정본 다시 보내기」 를 누르면 가요</span>' : '';
    return '<div class="rt-btns rtr-tel"><span class="rt-info">알림톡 받는 번호 <b>' + esc(telDash(x.phone)) + '</b></span>'
      + (end ? '' : '<button type="button" class="btn-sm" data-rtr-teledit="' + esc(x.id) + '">바꾸기</button>') + '</div>'
      + (note ? '<p class="rt-info">' + note + '</p>' : '');
  }
  if (end) return '';
  return '<div class="rt-btns rtr-tel"><label class="rt-info" for="tel-' + esc(x.id) + '">신부님 번호</label>'
    + '<input type="tel" inputmode="tel" autocomplete="off" id="tel-' + esc(x.id) + '" placeholder="010-0000-0000" maxlength="20" value="' + esc(telDash(x.phone)) + '" data-rtr-tel="' + esc(x.id) + '" />'
    + '<button type="button" class="btn-sm btn-primary-sm" data-rtr-telsave="' + esc(x.id) + '">저장</button></div>'
    + '<p class="rt-info">' + (x.phone ? '비우고 저장하면 번호를 지워요' : '<b>예약이 없는 신부님</b>이에요. 번호를 저장하면 알림톡이 가고, 안 적으면 「신부 링크 복사」로 직접 보내 주세요') + '</p>';
}
// 앨범 — has: 있나(null = 모름) · n: 몇 권(null = 있음만 고르고 권수는 안 적음) · auto: 예약에서 가져온 것
const rtAlbMore = new Set();   // 「더 ∨」 를 누른 줄
function rtRawAlb(x) {
  if (x.album === false) return { has: false, n: 0, auto: false };
  if (x.album) return { has: true, n: x.album_n || (x.album_auto > 0 ? x.album_auto : null), auto: false };
  return x.album_auto == null ? { has: null, n: null, auto: false } : { has: x.album_auto > 0, n: x.album_auto, auto: true };
}
/* 앨범 있음 · 없음 (대표 4099 «당분간 보정파일 올릴때 앨범이 있는지 없는지를 내가 적을께 / 앨범이 있으면 주소 나오게 해주고 아니면 빼주고»)
   + 몇 권 (대표 4383 «직접링크는 앨범 몇권인지 기재할 수 있게», DB 20261227g) — 「없음 · 1권 · 2권 …」 한 번에 고른다. 더 많으면 「더 ∨」
   권수가 있으면 → 신부님 최종 승인 때 받는 분·연락처·주소 필수 · 없음 → 그 칸이 안 나온다. 안 골랐고 예약으로도 모르면 「신부에게 보내기」 가 막힌다(album_unset).
   예약이 있으면 그 예약의 권수로 미리 골라져 있다(예약 기준) — 눌러서 바꿀 수 있다. 승인 뒤엔 글자만 (권수를 안 적은 옛 줄은 그때도 권수만 고를 수 있다) */
function rtRawAlbumHtml(x) {
  if (!x.key) return '';
  const a = rtRawAlb(x), end = x.status === 'approved' || x.status === 'done';
  if (end && !(a.has && !a.n)) return a.has == null ? '' : '<p class="rt-info">앨범 <b>' + (a.has ? a.n + '권' : '없음') + '</b></p>';
  const more = rtAlbMore.has(x.id) || a.n > 4;
  const b = (v) => { const on = a.has != null && (v ? a.n === v : !a.has);
    return '<button type="button" class="btn-sm' + (on ? ' btn-primary-sm' : '') + '" data-rtr-alb="' + v + '" data-rtr="' + esc(x.id) + '" aria-pressed="' + on + '">' + (v ? v + '권' : '없음') + '</button>'; };
  const nums = Array.from({ length: more ? Math.max(10, a.n || 0) : 4 }, (_, i) => i + 1);
  return '<div class="rt-btns rtr-alb"><span class="rt-info">앨범' + (a.auto ? ' <small>(예약 기준)</small>' : '')
    + (a.has == null ? ' <span class="rt-red">— 보내기 전에 골라 주세요</span>' : a.has && !a.n ? ' <span class="rt-red">— 있음 · 몇 권인지 골라 주세요</span>' : '') + '</span>'
    + (end ? '' : b(0)) + nums.map(b).join('')
    + (more ? '' : '<button type="button" class="btn-sm" data-rtr-albmore="' + esc(x.id) + '" aria-label="5권부터 더 보기">더 ∨</button>') + '</div>';
}
// up = 막 올린 이름들 · rv = 「수정 요청」 줄에서 올렸으면 그 요청 번호 (rtUpload 가 넘긴다)
async function rtCountLoad(id, up, rv) {
  const r = await sb.rpc('admin_retouch_ls_req', { p_booking_id: id });
  if (r.error || !r.data || !r.data.req) return;
  const res = await dbxWait('admin_dbx_ls_res', { p_req: r.data.req });
  if (!res || !(res.missing || res.entries)) return;
  const files = rtPics(res.entries);
  rtCount[id] = files.length;
  document.querySelectorAll('[data-rt-up="' + CSS.escape(id) + '"] .rt-cnt').forEach((box) => { box.innerHTML = '— 지금 <b>' + files.length + '장</b>'; });
  rtThFiles(id, files, up, rv);
}
/* ===== 올린 보정본 썸네일 (2026-12-27 대표 4353 «이거 보정파일 올린거 썸네일 보여줄 수 있나?», DB 20261227e) =====
   「보정본 올리기」(보정 작업) · 「고친 사진 올리기」(수정 요청) 칸 안. 폴더에 있는 사진 그대로 — 신부에게 보내기 전에도 보인다.
   「올린 사진 44장 보기 ∨」 를 눌러 펴고, 막 올렸으면 저절로 펴진다 · 막 올린(바뀐) 사진이 맨 앞 + 「방금」 딱지 · 누르면 크게.
   그림은 이름+판(rev)으로 들고 있어서 다시 그려도 또 안 받고, 같은 이름으로 다시 올리면 새로 받는다.
   ★ 「수정 요청」 줄은 「수정 시작」 뒤에 올린 사진만, 단추 없이 바로 보인다 (12/28 대표 4453 «수정해서 올린사진만 보이게 해줘 전체 다 보이니까 뭐가뭔지 복잡함», DB 20261228a).
   드롭박스에 올라간 시각으로 가려서 새로고침해도 그대로다. 내용이 똑같은 파일은 드롭박스가 새로 안 적으니 「전과 같은 사진」 이라고 알린다 */
const rtTh = {};   // 예약(또는 폴더 열쇠) → { files:[{name,rev,at}], img:Map, big:Map, ratio:Map, fresh:Set, open, busy, again, bad }
const rvUp = {};   // 수정 요청 번호 → 이 화면에서 올린 이름들 (Set)
const rtThKey = (f) => f.name + '|' + (f.rev || '');
const rtThNm = (s) => String(s || '').normalize('NFC').toLowerCase();
const rtThOrder = (t) => t.files.filter((f) => t.fresh.has(f.name)).concat(t.files.filter((f) => !t.fresh.has(f.name)));
// v = 수정 요청 줄 { id: 요청 번호, since: 「수정 시작」 누른 때 }. 없으면 보정 작업 줄(전부)
const rtThV = (box) => (box.dataset.rv ? { id: box.dataset.rv, since: box.dataset.since } : null);
const rtThNew = (f, v) => Date.parse(f.at) >= Math.floor(Date.parse(v.since) / 1000) * 1000;   // 드롭박스는 초까지만 준다
const rtThSee = (t, v) => (v ? t.files.filter((f) => rtThNew(f, v) || (rvUp[v.id] && rvUp[v.id].has(rtThNm(f.name)))) : rtThOrder(t));
function rtThHtml(id, v) {
  return '<div class="rt-th" data-rt-th="' + esc(id) + '"' + (v ? ' data-rv="' + esc(v.id) + '" data-since="' + esc(v.since) + '"' : '') + '>' + rtThIn(id, v) + '</div>';
}
function rtThIn(id, v) {
  const t = rtTh[id], list = t ? rtThSee(t, v) : [], n = list.length;
  if (!n) return '';
  const btn = v ? '<b class="rt-th-t">올린 사진 ' + n + '장</b>' : '<button type="button" class="btn-sm" data-rt-th-t aria-expanded="' + !!t.open + '">' + (t.open ? '올린 사진 접기 ∧' : '올린 사진 ' + n + '장 보기 ∨') + '</button>';
  if (!v && !t.open) return btn;
  const got = list.filter((f) => t.img.has(rtThKey(f))).length;
  return btn
    + (t.busy && got < n ? '<span class="rt-th-m">불러오는 중… ' + got + ' / ' + n + '</span>' : '')
    + (!t.busy && t.bad && got < n ? '<span class="rt-th-m rt-red">' + (n - got) + '장을 못 불러왔어요 — ' + (v ? '새로고침하면' : '접었다 펴면') + ' 다시 받아요</span>' : '')
    + '<div class="rt-th-g">' + list.map((f) => {
      const k = rtThKey(f), im = t.img.get(k), r = t.ratio.get(k);
      return '<div class="rt-th-c" role="button" tabindex="0" data-n="' + esc(f.name) + '" title="' + esc(f.name) + '"' + (r ? ' style="--r:' + r + '"' : '') + '>'
        + (im ? '<img alt="" src="data:image/jpeg;base64,' + im + '" />' : '')
        + (v ? (rtThNew(f, v) ? '' : '<i>전과 같은 사진</i>') : t.fresh.has(f.name) ? '<i>방금</i>' : '') + '<span>' + esc(f.name.replace(/\.[^.]+$/, '')) + '</span></div>';
    }).join('') + '</div>';
}
function rtThPaint(id) { document.querySelectorAll('[data-rt-th="' + CSS.escape(id) + '"]').forEach((b) => { b.innerHTML = rtThIn(id, rtThV(b)); }); }
// 폴더 목록을 새로 읽었다 — up 이 있으면 막 올린 이름들. 판이 바뀐 것만 「방금」
function rtThFiles(id, files, up, rv) {
  const t = rtTh[id] || (rtTh[id] = { files: [], img: new Map(), big: new Map(), ratio: new Map(), fresh: new Set(), open: false, busy: false, again: false, bad: 0 });
  const old = new Map(t.files.map((f) => [f.name, f.rev]));
  t.files = files;
  if (up) {
    const names = new Set(up.map(rtThNm));
    t.fresh = new Set(files.filter((f) => names.has(rtThNm(f.name)) && (!old.has(f.name) || old.get(f.name) !== f.rev)).map((f) => f.name));
    if (up.length && !rv) t.open = true;   // 고친 사진은 제 줄에 보이니 보정 작업 쪽 전부는 안 편다
  }
  rtThPaint(id);
  rtThLoad(id);
}
async function rtThGet(id, names, big) {
  const r = await sb.rpc('admin_retouch_thumb_req', { p_booking_id: id, p_names: names, p_big: !!big });
  if (r.error || !r.data || !r.data.req) return null;
  const res = await dbxWait('admin_retouch_thumb_res', { p_req: r.data.req }, 40000);
  return res && Array.isArray(res.items) ? res.items : null;
}
// 지금 화면에 보이는 것 — 펴 놓았으면 전부, 아니면 수정 요청 줄에 뜬 것만
function rtThWant(id, t) {
  if (t.open) return rtThOrder(t);
  const on = new Set();
  document.querySelectorAll('[data-rt-th="' + CSS.escape(id) + '"][data-rv]').forEach((b) => rtThSee(t, rtThV(b)).forEach((f) => on.add(f)));
  return [...on];
}
// 25장씩 둘을 같이 받는다. 막 올린 사진은 드롭박스가 그림을 아직 못 만들었을 수 있어 못 받은 것만 두 번 더
async function rtThLoad(id) {
  const t = rtTh[id];
  if (!t) return;
  if (t.busy) { t.again = true; return; }   // 받는 중에 목록이 바뀌었거나 폈으면 끝나고 한 번 더
  t.busy = true;
  t.bad = 0;
  rtThPaint(id);
  const miss = () => rtThWant(id, t).filter((f) => !t.img.has(rtThKey(f)));
  try {
    for (let round = 0; round < 3 && miss().length; round++) {
      if (round) await new Promise((r) => setTimeout(r, 2500));
      const need = miss(), parts = [];
      for (let i = 0; i < need.length; i += 25) parts.push(need.slice(i, i + 25));
      let next = 0;
      const worker = async () => {
        while (next < parts.length) {
          const part = parts[next++];
          const items = await rtThGet(id, part.map((f) => f.name));
          await Promise.all(part.map(async (f, m) => {
            const b = items && items[m];
            if (!b) return;
            const im = new Image();
            im.src = 'data:image/jpeg;base64,' + b;
            try { await im.decode(); t.ratio.set(rtThKey(f), (im.naturalWidth / im.naturalHeight).toFixed(4)); } catch { /* 크기를 몰라도 그림은 보인다 */ }
            t.img.set(rtThKey(f), b);
          }));
          rtThPaint(id);
        }
      };
      await Promise.all([worker(), worker()]);
    }
  } finally { t.busy = false; }
  if (t.again) { t.again = false; return rtThLoad(id); }
  t.bad = miss().length;
  rtThPaint(id);
}
function rtThBind(el) {
  el.querySelectorAll('[data-rt-th]').forEach((box) => {
    const id = box.dataset.rtTh;
    const hit = (e) => {
      const t = rtTh[id];
      if (!t) return;
      if (e.target.closest('[data-rt-th-t]')) {
        t.open = !t.open;
        rtThPaint(id);
        if (t.open) rtThLoad(id);
        return;
      }
      const c = e.target.closest('.rt-th-c');
      if (!c) return;
      // 크게 — 작은 그림을 먼저 띄우고 큰 그림(2048)이 오면 바꾼다
      const list = rtThSee(t, rtThV(box)).filter((f) => t.img.has(rtThKey(f)));
      const at = list.findIndex((f) => f.name === c.dataset.n);
      if (at < 0) return;
      openRefLightbox(list.map((f) => 'data:image/jpeg;base64,' + t.img.get(rtThKey(f))), at, async (i) => {
        const k = rtThKey(list[i]);
        if (!t.big.has(k)) { const g = await rtThGet(id, [list[i].name], true); if (g && g[0]) t.big.set(k, 'data:image/jpeg;base64,' + g[0]); }
        return t.big.get(k);
      });
    };
    box.addEventListener('click', hit);
    box.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('rt-th-c')) { e.preventDefault(); hit(e); } });
  });
}
function rtBind(el) {
  // 찾기 (대표 4157) — 칠 때마다 목록만 · 첫 쪽부터 · 폰 「검색」 키는 자판을 내린다
  const qIn = el.querySelector('#rtQ');
  if (qIn) {
    const go = () => {
      if (qIn.value === rtQ) return;
      rtQ = qIn.value;
      Object.keys(rtPages).forEach((k) => { rtPages[k] = 0; });
      const box = el.querySelector('.rt-list');
      if (!box) return;
      const list = rtListHtml(rtRowsNow);
      box.innerHTML = list.html;
      const n = el.querySelector('.rt-find-n');
      if (n) n.innerHTML = rtFindNote(list.hits);
      if (qX) qX.hidden = !rtQ.trim();
      rtBind(box);
    };
    const qX = el.querySelector('.rt-find-x');
    qIn.addEventListener('input', go);
    qIn.addEventListener('search', go);
    qIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') qIn.blur(); });
    if (qX) qX.addEventListener('click', () => { qIn.value = ''; go(); });   // 지우기 — 전부 다시 (자판은 안 올림)
  }
  // 쪽 넘기기 — 다시 받지 않고 다시 그린 뒤 그 칸 머리로
  el.querySelectorAll('[data-rt-pager] [data-rt-pg]').forEach((b) => b.addEventListener('click', async () => {
    const key = b.closest('[data-rt-pager]').dataset.rtPager;
    rtPages[key] = Number(b.dataset.rtPg);
    await rtLoad(true);
    const h = el.querySelector('[data-rt-sec="' + key + '"]');
    const bar = document.querySelector('.dash-tabwrap');
    if (h) window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - (bar ? bar.getBoundingClientRect().bottom : 0) - 8);
  }));
  rtpBind(el);   // 끝난 작업 줄의 「삭제」 (대표 4275)
  rtMyBind(el);
  const fin = el.querySelector('details.rt-fin');
  if (fin) fin.addEventListener('toggle', () => { rtFinOpen = fin.open; });
  el.querySelectorAll('details.rt-row').forEach((d) => d.addEventListener('toggle', () => {
    const id = d.dataset.rt;
    if (d.open === rtOpen.has(id)) return;
    if (d.open) rtOpen.add(id); else rtOpen.delete(id);
    rtLoad();
  }));
  el.querySelectorAll('[data-rt-st]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_retouch_status', { p_booking_id: b.dataset.id, p_status: b.dataset.rtSt });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (b.dataset.rtSt === 'working' ? '작업 중으로 바꿨어요' : '기다림으로 돌렸어요'));
    rtLoad();
  }));
  el.querySelectorAll('[data-rt-paid]').forEach((c) => c.addEventListener('change', async () => {
    const r = await sb.rpc('admin_retouch_fast_paid', { p_booking_id: c.dataset.rtPaid, p_paid: c.checked });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (c.checked ? '빠른 작업 입금 확인했어요' : '입금 확인을 풀었어요'));
    rtLoad();
  }));
  el.querySelectorAll('[data-rt-dl]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '링크 만드는 중…';
    const r = await sb.rpc('admin_retouch_link_req', { p_booking_id: b.dataset.rtDl });
    const res = r.error ? { error: r.error.message } : (r.data && r.data.error ? r.data : await dbxWait('admin_retouch_link_res', { p_req: r.data.req }));
    if (res && res.url) await dbxZipGo(res.url, '셀렉 파일을 받기 시작해요 (zip)');
    else toast('받기 링크를 못 만들었어요: ' + ((res && res.error) || ''));
    b.disabled = false;
    b.textContent = old;
  }));
  el.querySelectorAll('[data-rt-send]').forEach((b) => b.addEventListener('click', () => rtSend(b)));
  // RAW 찾기로 올린 셀렉 (대표 4036) — 작업 끝은 두 번 눌러야 (잘못 눌러 목록에서 빠지지 않게. 빠져도 「끝난 작업」 에서 되돌리기)
  el.querySelectorAll('[data-rtr-st]').forEach((b) => b.addEventListener('click', async () => {
    const st = b.dataset.rtrSt;
    if (st === 'done' && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 작업 끝'; return; }
    b.disabled = true;
    const r = await sb.rpc('admin_retouch_raw_status', { p_id: rtRawFolder.get(b.dataset.rtr), p_status: st });
    toast(r.error ? '못 바꿨어요: ' + r.error.message
      : st === 'working' ? '작업 중으로 바꿨어요' : st === 'done' ? '작업 끝 — 「끝난 작업」 으로 옮겼어요' : '기다림으로 돌렸어요');
    rtLoad();
  }));
  // 예약 없는 신부님 번호 (대표 4330) — 저장만으로는 아무것도 안 나간다
  el.querySelectorAll('[data-rtr-teledit]').forEach((b) => b.addEventListener('click', () => { rtTelEdit.add(b.dataset.rtrTeledit); rtLoad(true); }));
  const telSave = async (id) => {
    const inp = el.querySelector('[data-rtr-tel="' + id + '"]'), b = el.querySelector('[data-rtr-telsave="' + id + '"]');
    if (!inp || !b || b.disabled) return;
    const v = inp.value.replace(/[^0-9]/g, '').replace(/^8210/, '010');
    if (v && !/^(010\d{8}|01[16789]\d{7,8})$/.test(v)) { toast('휴대폰 번호를 확인해 주세요'); inp.focus(); return; }
    b.disabled = true;
    const r = await sb.rpc('admin_retouch_raw_phone', { p_id: rtRawFolder.get(id), p_phone: v });
    if (r.error) { b.disabled = false; toast('번호를 저장하지 못했어요: ' + r.error.message); return; }
    rtTelEdit.delete(id);
    toast(v ? telDash(v) + ' 저장했어요 — 보정본을 보낼 때 알림톡이 가요' : '번호를 지웠어요 — 링크를 직접 보내 주세요');
    rtLoad();
  };
  el.querySelectorAll('[data-rtr-telsave]').forEach((b) => b.addEventListener('click', () => telSave(b.dataset.rtrTelsave)));
  el.querySelectorAll('[data-rtr-tel]').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); telSave(i.dataset.rtrTel); } }));
  // 앨범 있음 · 없음 (대표 4099)
  el.querySelectorAll('[data-rtr-alb]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const n = Number(b.dataset.rtrAlb);
    const r = await sb.rpc('admin_retouch_raw_album', { p_id: rtRawFolder.get(b.dataset.rtr), p_album: n > 0, p_n: n || null });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (n ? '앨범 ' + n + '권 — 신부님 승인 때 받는 곳을 받아요' : '앨범 없음 — 받는 곳 칸이 안 나와요'));
    rtLoad();
  }));
  el.querySelectorAll('[data-rtr-albmore]').forEach((b) => b.addEventListener('click', () => { rtAlbMore.add(b.dataset.rtrAlbmore); rtLoad(true); }));
  el.querySelectorAll('[data-rtr-dl]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '링크 만드는 중…';
    const r = await sb.rpc('admin_retouch_raw_link_req', { p_id: rtRawFolder.get(b.dataset.rtrDl) });
    const res = r.error ? { error: r.error.message } : (r.data && r.data.error ? r.data : await dbxWait('admin_retouch_link_res', { p_req: r.data.req }));
    if (res && res.url) await dbxZipGo(res.url, '셀렉 파일을 받기 시작해요 (zip)');
    else toast('받기 링크를 못 만들었어요: ' + ((res && res.error) || ''));
    b.disabled = false;
    b.textContent = old;
  }));
  el.querySelectorAll('[data-rt-copylink]').forEach((b) => b.addEventListener('click', () => rtCopyLink(b.dataset.rtCopylink)));
  // RAW 찾기 셀렉 신부 링크 — /retouch?r=<열쇠> (예약 없는 분은 이걸 카톡으로 · 대표 4048)
  el.querySelectorAll('[data-rtr-copylink]').forEach((b) => b.addEventListener('click', () => {
    const u = location.origin + '/retouch?r=' + encodeURIComponent(b.dataset.rtrCopylink);
    try { navigator.clipboard.writeText(u); toast('신부 링크를 복사했어요 — 카톡으로 보내 주세요'); } catch { toast(u); }
  }));
  rtThBind(el);
  // 보정본 올리기
  el.querySelectorAll('[data-rt-up]').forEach((zone) => {
    const id = zone.dataset.rtUp;
    ['dragenter', 'dragover'].forEach((n) => zone.addEventListener(n, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((n) => zone.addEventListener(n, () => zone.classList.remove('over')));
    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      const got = await selFromDrop(e.dataTransfer);
      rtUpload(id, got.items, zone);
    });
  });
  el.querySelectorAll('[data-rt-files]').forEach((inp) => inp.addEventListener('change', () => {
    rtUpload(inp.dataset.rtFiles, Array.from(inp.files || []).map((f2) => ({ name: f2.name, file: f2 })), inp.closest('[data-rt-up]'));
    inp.value = '';
  }));
  // 다시 복사 · 접수 되돌리기 — 웹 셀렉 목록에 있던 손잡이를 그대로 쓴다
  el.querySelectorAll('[data-selweb-recopy]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_select_recopy', { p_booking_id: b.dataset.selwebRecopy });
    toast(r.error ? '다시 복사를 못 넣었어요' : '다시 복사를 넣었어요 — 1~2분 뒤 새로고침해 보세요');
    rtLoad();
  }));
  el.querySelectorAll('[data-selweb-reopen]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 되돌려요'; return; }
    b.disabled = true;
    const r = await sb.rpc('admin_select_reopen', { p_booking_id: b.dataset.selwebReopen });
    toast(r.error ? '되돌리지 못했어요' : '신부님이 다시 고를 수 있게 열었어요 (복사된 폴더는 그대로)');
    rtLoad();
  }));
  // 사진 추가·교체 기한 2주 더 (DB 20270101a)
  el.querySelectorAll('[data-rt-swmore]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 2주 늘려요'; return; }
    b.disabled = true;
    const r = await sb.rpc('admin_rt_swap_more', { p_booking_id: b.dataset.rtSwmore });
    toast(r.error ? '늘리지 못했어요: ' + r.error.message : '사진 추가·교체를 ' + ymdDot(r.data.until) + '까지 열었어요');
    rtLoad();
  }));
}
// 폴더 목록에서 사진만 (맥 찌꺼기 ._ 빼고) 번호 순 — 세기·썸네일·보내기가 같은 것을 본다
function rtPics(entries) {
  const col = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return (entries || []).filter((e) => !e.dir && /\.(jpe?g|png)$/i.test(e.name) && !String(e.name).startsWith('._'))
    .map((e) => ({ name: e.name, rev: e.rev || '', at: e.at || '' })).sort((a, b) => col.compare(a.name, b.name));
}
/* 보정본 폴더 목록 — JPG·PNG 이름만, 번호 순 (신부 화면 차례) */
async function rtListNames(id) {
  const r = await sb.rpc('admin_retouch_ls_req', { p_booking_id: id });
  if (r.error) throw new Error(r.error.message);
  if (r.data && r.data.error) throw new Error(r.data.error);
  const res = await dbxWait('admin_dbx_ls_res', { p_req: r.data.req });
  if (!res || res.missing) return [];
  if (res.error) throw new Error(res.error);
  return rtPics(res.entries).map((f) => f.name);
}
/* 드롭박스 폴더를 zip 하나로 받기 — 이 화면을 둔 채 (2026-12-28 대표 4459 «드롭박스로 연결되면서 화면이 나가져 버리는데»)
   폴더 링크(dl=1)를 브라우저로 열면 드롭박스가 안내 페이지를 먼저 줘서 화면이 넘어간다 → 엣지 함수가 zip 으로 바로 가는 주소로 바꿔 준다.
   못 바꾸면 예전처럼 링크로. 아이폰 홈 화면 앱은 드롭박스가 따로 뜨는 창으로 열려 화면이 안 넘어가니 그대로 둔다 */
async function dbxZipGo(url, msg) {
  const u0 = url.replace(/([?&])dl=0/, '$1dl=1');
  const u = /[?&]dl=1/.test(u0) ? u0 : u0 + (u0.includes('?') ? '&dl=1' : '?dl=1');
  let to = '';
  if (!navigator.standalone) {
    try {
      const r = await fetch(window.OTB_CONFIG.SUPABASE_URL + '/functions/v1/select-photos?direct=1', { method: 'POST', body: u });
      if (r.ok) to = (await r.json()).url || '';
    } catch { /* 예전 링크로 */ }
  }
  toast(msg);
  window.location.href = to || u;
}
// 신부 링크 — 내 예약 확인을 거치지 않고 바로 보정본 화면 (adm 없이 — 관리자 표시가 붙으면 안 된다)
function rtCopyLink(id) {
  const u = location.origin + '/retouch?b=' + encodeURIComponent(id);
  try { navigator.clipboard.writeText(u); toast('신부 링크를 복사했어요'); } catch { toast(u); }
}
// 📨 신부에게 보내기 — 두 번 눌러야 (몇 장인지 보고)
async function rtSend(b) {
  const id = b.dataset.rtSend;
  // 번호를 적기만 하고 저장을 안 눌렀으면 — 그대로 보내면 알림톡이 안 간다 (대표 4330)
  const typed = b.closest('.rt-row') && b.closest('.rt-row').querySelector('[data-rtr-tel]');
  if (typed && typed.value.trim() !== typed.defaultValue.trim()) { toast('신부님 번호 「저장」 을 먼저 눌러 주세요'); typed.focus(); return; }
  if (b.dataset.sure !== '1') {
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '보정본 세는 중…';
    let names = [];
    try { names = await rtListNames(id); } catch (e) { toast('보정본 폴더를 못 읽었어요: ' + e.message); b.disabled = false; b.textContent = old; return; }
    b.disabled = false;
    if (!names.length) { toast('보정본 폴더에 사진이 없어요. 먼저 올려 주세요'); b.textContent = old; return; }
    b.dataset.sure = '1';
    b.dataset.names = JSON.stringify(names);
    // 적어 둔 번호로 이번에 알림톡이 가면 그 번호를 한 번 더 보여 준다 (대표 4330 — 틀린 번호면 모르는 분께 사진이 간다)
    const row = rtRowsNow.find((x) => x.raw && x.key === id && x.phone && x.talk_due);
    const tel = row ? telDash(row.phone) : '';
    b.textContent = tel ? names.length + '장 · 알림톡 ' + tel + ' — 한 번 더' : names.length + '장 보내요 — 한 번 더 누르세요';   // 360px 에 한 줄로 들어가게 짧게
    return;
  }
  b.disabled = true;
  const names = JSON.parse(b.dataset.names || '[]');
  const r = await sb.rpc('admin_retouch_send', { p_booking_id: id, p_files: names });
  if (r.error) { toast(/album_unset/.test(r.error.message) ? '앨범 있음 · 없음을 먼저 골라 주세요' : '못 보냈어요: ' + r.error.message); rtLoad(); return; }
  const d = r.data || {};
  toast(d.alimtalk ? '보냈어요 — 신부님께 알림톡(보정완료)이 나갔어요'
    : d.raw && d.manual && d.first ? '보냈어요 — 예약이 없는 신부님이라 「신부 링크 복사」로 카톡 보내 주세요'
    : (d.first ? '보냈어요 — 알림톡은 아직(템플릿 승인 전·시험 예약) · 「신부 링크 복사」로 보내 주세요' : '보정본 목록을 새로 보냈어요'));
  rtLoad();
}

/* ===== 수정 요청 (2026-12-18 대표 3669) =====
   «추가는 수정처럼 / 입금 후 작업시작 / 추가 교체 횟수 제한 없음 / 수정 시작 버튼 누르면 작업중으로 뜨게 / 관리자에 수정요청도따로 목록으로»
   신부의 ✏️ 수정 요청(사진마다 글) · ➕ 사진 추가·교체(새로 고른 원본 — 셀렉 폴더/추가N 으로 복사됨)가 들어온 차례대로.
   추가는 입금 확인을 해야 「수정 시작」. 「수정 시작」을 누르면 신부 화면에 「수정 작업 중」.
   고친 사진은 보정본 폴더에 같은 이름으로 올리면 바뀐다 → 「수정 완료」 가 보정본 목록을 다시 적는다 */
const RV_ST = { unpaid: '입금 전', wait: '기다림', working: '수정 중', done: '완료', cancel: '거둠' };
const RV_MODE = { pages: '앨범 페이지도 추가', swap: '앨범 사진과 바꾸기', none: '앨범엔 안 넣음' };
async function rvLoad() {
  const el = $('rvBox');
  if (!el) return;
  const { data, error } = await sb.rpc('admin_rt_rounds');
  if (error) { el.innerHTML = '<p class="dbx-msg">수정 요청 목록을 못 읽었어요: ' + esc(error.message) + '</p>'; return; }
  const rows = Array.isArray(data) ? data : [];
  const open = rows.filter((x) => !x.closed);
  const fin = rows.filter((x) => x.closed);
  const badge = $('rvN');
  if (badge) { badge.hidden = !open.length; badge.textContent = open.length; }
  el.innerHTML = '<div class="rt-head"><h3>수정 요청</h3><p>들어온 차례대로 · <b>추가·교체</b>는 입금 확인을 해야 시작할 수 있어요 · <b>앨범 추가</b>는 입금 확인만 하면 끝나요</p></div>'
    + (open.length ? open.map(rtRvRow).join('') : '<p class="dbx-msg">들어온 수정 요청이 없어요.</p>')
    + (fin.length ? '<details class="rt-fin"><summary>끝난 것 ' + fin.length + '</summary>' + fin.map(rtRvRow).join('') + '</details>' : '');
  rvBind(el);
  rvThLoad();
  // 고치는 중인 줄은 보정본 폴더에 지금 있는 사진도 (썸네일 — 대표 4353)
  [...new Set(open.filter((x) => x.status === 'working').map((x) => x.booking_id))].forEach((id) => rtCountLoad(id));
}
/* ⚠ 이름이 rvRow 였을 때 통계 「이벤트 후기」 의 rvRow(r) 에 덮여 수정 요청 칸이 후기 줄로 나왔다 (12/19 찾음) — 이름을 갈라 둔다 */
function rtRvRow(x) {
  if (x.kind === 'album') return rvAlbRow(x);
  const add = x.kind === 'add';
  const what = add ? (x.album_mode === 'swap' ? '앨범 사진 교체 ' : '사진 추가 ') + x.n + '장 · ' + Number(x.cost || 0).toLocaleString('ko-KR') + '원' : '수정 요청 ' + x.n + '장';
  const copy = add ? (x.copy_status === 'done' ? '' : (x.copy_status === 'failed' ? '⚠ 추가 사진 복사 안 됨' : '추가 사진 폴더로 복사하는 중')) : '';
  let body = '<div class="rt-body">';
  if (add) {
    body += '<p class="rt-info">' + (x.album_mode === 'swap' ? '' : esc(RV_MODE[x.album_mode] || '')) + (x.swap_out && x.swap_out.length ? '앨범에서 뺄 사진 <b>' + x.swap_out.map(esc).join(', ') + '</b>' : '') + '</p>'
      + '<p class="rt-memo">' + (x.files || []).map(esc).join(', ') + '</p>'
      + (copy ? '<p class="rt-warn">' + esc(copy) + (x.copy_err ? ' (' + esc(x.copy_err) + ')' : '') + '</p>' : '')
      + (x.copy_missing && x.copy_missing.length ? '<p class="rt-warn">못 찾은 파일: ' + x.copy_missing.map(esc).join(', ') + '</p>' : '');
    if (x.status === 'unpaid' || x.status === 'wait') {
      body += '<label class="rt-paid"><input type="checkbox" data-rv-paid="' + x.id + '"' + (x.status === 'wait' ? ' checked' : '') + ' /> 입금 확인 (' + Number(x.cost || 0).toLocaleString('ko-KR') + '원)</label>';
    }
  } else {
    body += '<ul class="rv-notes">' + (x.notes || []).map((n) => '<li>' + rvThHtml(x.booking_id, n.file) + '<div><b>' + esc(n.file) + '</b><p>' + esc(n.body) + '</p></div></li>').join('') + '</ul>';
  }
  body += '<div class="rt-btns">'
    + (x.status === 'wait' ? '<button type="button" class="btn-sm btn-primary-sm" data-rv-st="working" data-id="' + x.id + '">수정 시작</button>' : '')
    + (x.status === 'unpaid' ? '<button type="button" class="btn-sm" disabled>수정 시작 (입금 확인 뒤)</button>' : '')
    + (x.status === 'working' ? '<button type="button" class="btn-sm btn-primary-sm" data-rv-done="' + x.id + '" data-b="' + esc(x.booking_id) + '">✓ 수정 완료</button>'
      + '<button type="button" class="btn-sm muted" data-rv-st="wait" data-id="' + x.id + '">수정 멈춤</button>' : '')
    + (add && x.copy_status === 'done' ? '<button type="button" class="btn-sm" data-rv-dl="' + x.id + '">추가 사진 받기</button>'
      + '<a class="btn-sm" href="' + esc(selDbxUrl(x.copy_dest)) + '" target="_blank" rel="noopener">드롭박스에서 열기</a>' : '')
    + (add && x.copy_status === 'failed' && !x.closed ? '<button type="button" class="btn-sm" data-rv-recopy="' + x.id + '">다시 복사</button>' : '')
    + '<a class="btn-sm" href="retouch?' + (x.raw ? 'r=' : 'b=') + encodeURIComponent(x.booking_id) + '&adm=1" target="_blank" rel="noopener">신부 화면 보기</a>'
    + (x.status === 'unpaid' ? '<button type="button" class="btn-sm muted" data-rv-cancel="' + x.id + '">거두기 (입금 안 함)</button>' : '')
    + '</div>';
  if (x.status === 'working') {
    body += '<div class="rt-up" data-rt-up="' + esc(x.booking_id) + '" data-rv-up="' + esc(x.id) + '">'
      + '<p class="rt-up-t">고친 사진 올리기</p>'
      + '<p class="rt-up-s">보정본 폴더로 들어가요. 같은 이름이면 새 것으로 바뀌어요. 다 올리면 「수정 완료」를 눌러 주세요.</p>'
      + '<label class="btn-sm">파일 고르기<input type="file" multiple accept=".jpg,.jpeg,image/jpeg" hidden data-rt-files="' + esc(x.booking_id) + '" /></label>'
      + '<p class="rt-up-msg" data-rt-msg="' + esc(x.booking_id) + '"></p>' + rtThHtml(x.booking_id, { id: x.id, since: x.started_at }) + '</div>';
  }
  body += '</div>';
  return '<div class="rt-row rv-row' + (x.closed ? ' closed' : '') + '">'
    + '<div class="rv-sum"><span class="rt-main">' + (x.demo ? '<i class="rt-b demo">시험</i>' : '') + (x.raw ? '<i class="rt-b">RAW 찾기</i>' : '') + '<b>' + esc(x.name || '') + '</b><span class="rt-day">' + esc(ymdDot(x.day)) + ' 예식 · ' + esc(fmtDateTime(x.created_at)) + '</span></span>'
    + '<span class="rt-st rv-st-' + esc(x.status) + '">' + esc(RV_ST[x.status] || x.status) + '</span></div>'
    + '<p class="rv-what">' + what + '</p>'
    + (x.closed ? '' : body) + '</div>';
}
/* 신부님이 보정본 확인 화면에서 신청한 앨범 추가 (2026-12-28 대표 4524, DB 20261228c) — 작업할 사진이 없어 입금 확인이 곧 접수.
   누르면 앨범 권수가 올라가고 「끝난 것」 으로. 잘못 눌렀으면 최종 승인 전까지 되돌린다 */
function rvAlbRow(x) {
  const all = Number(x.albums) || 0, now = all ? '지금 앨범 <b>' + all + '권</b>' : '지금은 앨범 <b>없음</b>';
  return '<div class="rt-row rv-row' + (x.closed ? ' closed' : '') + '">'
    + '<div class="rv-sum"><span class="rt-main">' + (x.demo ? '<i class="rt-b demo">시험</i>' : '') + (x.raw ? '<i class="rt-b">RAW 찾기</i>' : '') + '<b>' + esc(x.name || '') + '</b><span class="rt-day">' + esc(ymdDot(x.day)) + ' 예식 · ' + esc(fmtDateTime(x.created_at)) + '</span></span>'
    + '<span class="rt-st rv-st-' + esc(x.status) + '">' + esc(x.status === 'done' ? '접수' : (RV_ST[x.status] || x.status)) + '</span></div>'
    + '<p class="rv-what">앨범 추가 ' + x.n + '권 · ' + Number(x.cost || 0).toLocaleString('ko-KR') + '원</p>'
    + (x.closed && !x.undo ? '' : '<div class="rt-body">' + (x.closed ? '' : '<p class="rt-info">' + now + ' → 입금을 확인하면 <b>' + (all + x.n) + '권</b>이 돼요</p>') + '<div class="rt-btns">'
      + (x.closed ? '<button type="button" class="btn-sm muted" data-rv-albpaid="' + x.id + '" data-on="0">입금 확인 되돌리기</button>'
        : '<button type="button" class="btn-sm btn-primary-sm" data-rv-albpaid="' + x.id + '" data-on="1">입금 확인했음</button>'
          + '<a class="btn-sm" href="retouch?' + (x.raw ? 'r=' : 'b=') + encodeURIComponent(x.booking_id) + '&adm=1" target="_blank" rel="noopener">신부 화면 보기</a>'
          + '<button type="button" class="btn-sm muted" data-rv-cancel="' + x.id + '">거두기 (입금 안 함)</button>') + '</div></div>')
    + '</div>';
}
/* ===== 앨범 (2026-12-28 대표 4491 «주소랑 어디서 확인해?» · 4494 «앨범은 따로 … 수정요청 옆에 탭을 하나 더») — DB 20261228b =====
   최종 승인한 분 중 앨범이 있는 분만 승인한 순서대로. 받는 곳이 펼치지 않아도 보인다.
   보정본을 받은 뒤 추가·교체한 것이 있으면 앨범에서 뺄 사진·넣을 사진도 — 앨범을 만들 때 필요하다.
   「발주했음」 은 때만 적는다 (보정 작업 상태·신부님 화면·발주 탭은 그대로) · 「되돌리기」 로 풀린다 */
let albFinOpen = false;
/* 신부님이 정한 앨범 순서 (2026-12-29 대표 4601, DB 20261229c) — 페이지마다 사진 하나. 1페이지는 오른쪽에서 시작해 마지막은 왼쪽에서 끝난다.
   펼치면 그때 썸네일을 받는다 (수정 요청 칸과 같은 그림 상자 rvTh) */
const albPages = (x) => (x.layout && x.layout.pages) || null;
function albLayHtml(x) {
  const pg = albPages(x);
  if (!x.layout || !x.layout.n) return '';
  if (!pg) return '<p class="rt-info">앨범 순서 — 정하지 않으심 (시간 순서대로)</p>'
    + (x.over_out > 0 && !x.gone ? '<p class="rt-info">어느 사진을 앨범에서 뺄지 알 수 없어요. 「앨범 파일 받기」에는 <b>모두</b> 들어가요</p>' : '');
  const n = pg.length, k = pg.filter(Boolean).length, rest = x.layout.rest || [];
  const cell = (p) => p < 0 || p >= n ? '<div class="alb-pg none"></div>'
    : '<div class="alb-pg"' + (pg[p] ? ' role="button" tabindex="0" data-f="' + esc(pg[p]) + '"' : '') + '><i>' + (p + 1) + '</i></div>';
  let sp = '';
  for (let s = 0; s * 2 - 1 < n; s++) sp += '<div class="alb-sp">' + cell(s * 2 - 1) + cell(s * 2) + '</div>';
  return '<details class="alb-lay" data-alb-lay="' + esc(x.key) + '"><summary>신부님이 정한 앨범 순서 <b>' + (k < n ? n + '페이지 중 ' + k + '페이지' : n + '페이지') + '</b></summary>'
    + (k < n ? '<p class="rt-info">빈 페이지 ' + (n - k) + ' — 신부님께는 남은 사진을 시간 순서대로 넣는다고 안내했어요</p>' : '')
    + (rest.length ? '<p class="rt-info">안 넣은 사진 ' + rest.length + '장 — <b>' + rest.map(esc).join(', ') + '</b></p>' : '')
    + '<div class="alb-book">' + sp + '</div>'
    + '<button type="button" class="btn-sm" data-alb-names="' + esc(x.key) + '">순서대로 파일 이름 복사</button></details>';
}
const albNames = (x) => albPages(x).map((f, i) => (i + 1) + '\t' + (f || '(빈 페이지)')).join('\n');
async function albLayLoad(d) {
  const id = d.dataset.albLay, cells = [...d.querySelectorAll('.alb-pg[data-f]')];
  const put = (f) => { const b = rvTh.img.get(rvThKey(id, f)); if (b) cells.forEach((c) => { if (c.dataset.f === f && !c.querySelector('img')) c.insertAdjacentHTML('afterbegin', rvThPic(b)); }); return !!b; };
  const need = cells.map((c) => c.dataset.f).filter((f) => !put(f));
  for (let i = 0; i < need.length; i += 25) {
    const part = need.slice(i, i + 25), items = await rtThGet(id, part).catch(() => null);
    part.forEach((f, m) => { if (items && items[m]) { rvTh.img.set(rvThKey(id, f), items[m]); put(f); } });
  }
  if (cells.some((c) => !c.querySelector('img'))) toast('못 불러온 사진이 있어요 — 접었다 다시 펼치면 또 받아요');
}
function albLayOpen(c) {
  const d = c.closest('[data-alb-lay]'), id = d.dataset.albLay;
  const fs = [...d.querySelectorAll('.alb-pg[data-f]')].map((x) => x.dataset.f).filter((f) => rvTh.img.has(rvThKey(id, f))), at = fs.indexOf(c.dataset.f);
  if (at < 0) return;
  openRefLightbox(fs.map((f) => 'data:image/jpeg;base64,' + rvTh.img.get(rvThKey(id, f))), at, async (i) => {
    const k = rvThKey(id, fs[i]);
    if (!rvTh.big.has(k)) { const g = await rtThGet(id, [fs[i]], true); if (g && g[0]) rvTh.big.set(k, 'data:image/jpeg;base64,' + g[0]); }
    return rvTh.big.get(k);
  });
}
/* 앨범 파일 받기 (2026-12-29 대표 4613 «편집된 상태로 바로 받을 수 있을까 14x11인치 200dpi로») — 한 페이지가 JPG 하나(2800×2200). 화면처럼 흰 바탕에 비율대로, 이름은 페이지 번호. 받는 곳은 주소.txt 로 같이.
   보정본을 원본 크기로 한 장씩 받아 이 기기에서 만들고 압축 파일 하나로 내려 준다 (서버에 남는 것 없음) */
const ALB_DPI = 200, ALB_W = 14 * ALB_DPI, ALB_H = 11 * ALB_DPI;
/* 만드는 중인 것 { key, kind, text } · 다 됐는데 아직 저장 전이면 url·name 도 — 목록을 다시 그려도 단추에 남는다.
   폰은 한참 뒤에 저절로 받기를 막아서(아이폰) 다 되면 단추가 「저장하기」 로 바뀌고 한 번 더 누른다. 컴퓨터는 바로 받는다 */
let albMake = null;
const ALB_KIND = { files: '앨범 파일 받기', book: '디지털 앨범 받기' };
const albBtn = (key, kind) => { const m = albMake && albMake.key === key && albMake.kind === kind ? albMake : null; return { text: m ? m.text : ALB_KIND[kind], off: !!(m && !m.url) }; };
const albBtnHtml = (x, kind) => { const b = albBtn(x.key, kind); return '<button type="button" class="btn-sm" data-alb-' + kind + '="' + esc(x.key) + '"' + (b.off ? ' disabled' : '') + '>' + esc(b.text) + '</button>'; };
function albPaint(key, kind) {
  const el = document.querySelector('[data-alb-' + kind + '="' + CSS.escape(key) + '"]'), b = albBtn(key, kind);
  if (el) { el.disabled = b.off; el.textContent = b.text; }
}
function albSave(m) {
  const a = document.createElement('a');
  a.href = m.url; a.download = m.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(m.url), 120000);
  albMake = null;
  albPaint(m.key, m.kind);
  toast(m.said);
}
async function albRun(x, kind, work) {
  const m = albMake;
  if (m && !m.url) { toast('다른 앨범 파일을 만드는 중이에요. 끝난 뒤에 눌러 주세요'); return; }
  if (m && m.key === x.key && m.kind === kind) { albSave(m); return; }
  if (m) { URL.revokeObjectURL(m.url); albMake = null; albPaint(m.key, m.kind); }
  const me = { key: x.key, kind, text: '준비하는 중…' }, say = (s) => { me.text = s; albPaint(x.key, kind); };
  const stay = (e) => e.preventDefault();   // 만드는 중에 창을 닫으면 한 번 물어본다
  albMake = me;
  say(me.text);
  window.addEventListener('beforeunload', stay);
  try {
    const u = window.OTB_CONFIG.SUPABASE_URL + '/functions/v1/select-photos?' + (x.raw ? 'r=' : 'b=') + encodeURIComponent(x.key);
    const L = await albGet(u + '&rt=list', 'json'), all = L.files || [], pg = window.OTB_ALBUM.plan(x.layout, all);
    if (!pg.length || pg.some((f) => !all.includes(f))) throw new Error('list');
    const r = await work({ u, all, v: L.v, pg, say });
    me.url = URL.createObjectURL(r.blob); me.name = r.name; me.said = r.said;
    if (window.matchMedia('(pointer: coarse)').matches) { say(ALB_KIND[kind].replace('받기', '저장하기')); toast('다 만들었어요. 「' + me.text + '」 를 눌러 주세요'); } else albSave(me);
  } catch (e) {
    albMake = null;
    albPaint(x.key, kind);
    const why = String((e && e.message) || e);
    toast(ALB_KIND[kind].replace(' 받기', '') + '을 못 만들었어요: ' + ({ list: '보정본 목록이 앨범 순서와 달라요. 새로고침하고 다시 눌러 주세요', changed: '그 사이 보정본이 바뀌었어요. 새로고침하고 다시 눌러 주세요', closed: '보정본을 읽을 수 없어요', net: '사진을 못 받았어요' }[why] || why));
  }
  window.removeEventListener('beforeunload', stay);
}
// 못 받으면 세 번 더 — 드롭박스가 잠깐 바쁠 때가 있다
async function albGet(u, as) {
  for (let k = 0; ; k++) {
    let st = 0;
    try { const r = await fetch(u); st = r.status; if (r.ok) return await r[as](); } catch { /* 다시 */ }
    if (st === 409) throw new Error('changed');
    if (st === 403) throw new Error('closed');
    if (k === 3) throw new Error('net');
    await new Promise((r) => setTimeout(r, 1500 * (k + 1)));
  }
}
// JPG 앞머리 조각들 [표시, 시작, 끝] 과 그림이 시작하는 자리
function albSegs(b) {
  const r = []; let p = 2;
  while (p + 4 < b.length && b[p] === 0xff && b[p + 1] !== 0xda) { const e = p + 2 + (b[p + 2] << 8 | b[p + 3]); r.push([b[p + 1], p, e]); p = e; }
  return [r, p];
}
// 브라우저가 만든 JPG 에는 인치 정보가 없다(72) → 200dpi 를 적고, 원본의 sRGB 색 정보도 옮긴다 (없으면 인화소마다 색이 달라질 수 있다)
function albStamp(out, src) {
  const [so, po] = albSegs(out), icc = (b, l) => l.filter(([m, a]) => m === 0xe2 && String.fromCharCode(...b.subarray(a + 4, a + 15)) === 'ICC_PROFILE');
  let c = icc(src, albSegs(src)[0]).map(([, a, e]) => src.subarray(a, e));
  if (icc(out, so).length || !/sRGB/.test(c.map((s) => String.fromCharCode(...s.subarray(0, 4000)).replace(/\0/g, '')).join(''))) c = [];
  const app0 = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, ALB_DPI >> 8, ALB_DPI & 255, ALB_DPI >> 8, ALB_DPI & 255, 0, 0];
  const parts = [Uint8Array.from(app0), ...c, ...so.filter(([m]) => m !== 0xe0 && m !== 0xe1).map(([, a, e]) => out.subarray(a, e)), out.subarray(po)];
  const all = new Uint8Array(parts.reduce((n, s) => n + s.length, 0));
  parts.reduce((at, s) => { all.set(s, at); return at + s.length; }, 0);
  return all;
}
async function albPage(blob) {
  const im = await createImageBitmap(blob), k = Math.min(ALB_W / im.width, ALB_H / im.height), w = Math.round(im.width * k), h = Math.round(im.height * k);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = ALB_W; c.height = ALB_H;
  g.fillStyle = '#fff'; g.fillRect(0, 0, ALB_W, ALB_H);
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, Math.round((ALB_W - w) / 2), Math.round((ALB_H - h) / 2), w, h);
  im.close();
  const j = await new Promise((r) => c.toBlob(r, 'image/jpeg', 1));   // 인화할 것이라 가장 좋은 화질로
  c.width = c.height = 0;
  if (!j) throw new Error('이 기기에서 사진을 못 만들었어요. 컴퓨터에서 받아 주세요');
  return { jpg: albStamp(new Uint8Array(await j.arrayBuffer()), new Uint8Array(await blob.slice(0, 300000).arrayBuffer())), small: k > 1 };
}
let albCrcT = null;
function albCrc(b) {
  if (!albCrcT) albCrcT = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = albCrcT[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// 압축은 안 하고 묶기만 (JPG 는 더 안 줄어든다). l = [{ name, crc, size, data }]
function albZip(l, now = new Date()) {
  const u16 = (n) => [n & 255, n >> 8 & 255], u32 = (n) => [...u16(n & 0xffff), ...u16(n >>> 16)];
  const when = [...u16(now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1), ...u16(now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate())];
  const body = [], dir = []; let at = 0, dn = 0;
  for (const f of l) {
    const nm = [...new TextEncoder().encode(f.name)], mid = [20, 0, 0, 8, 0, 0, ...when, ...u32(f.crc), ...u32(f.size), ...u32(f.size), ...u16(nm.length), 0, 0];
    const head = Uint8Array.from([0x50, 0x4b, 3, 4, ...mid, ...nm]), ent = Uint8Array.from([0x50, 0x4b, 1, 2, 20, 3, ...mid, 0, 0, 0, 0, 0, 0, 0, 0, 0xa4, 0x81, ...u32(at), ...nm]);   // 3 = 이름을 글자 그대로(한글이 안 깨진다) · 0x81a4 = 보통 파일 권한
    body.push(head, f.data); dir.push(ent);
    at += head.length + f.size; dn += ent.length;
  }
  return new Blob([...body, ...dir, Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0, ...u16(l.length), ...u16(l.length), ...u32(dn), ...u32(at), 0, 0])], { type: 'application/zip' });
}
// 받는 이름 — 예식날짜 성함 화보 몇p 몇권 (대표 4620). 권수를 모르는 분은 권만 빠진다
const albName = (...s) => s.filter(Boolean).join(' ').replace(/[\\/:*?"<>|]/g, '');
const albFileName = (x, n) => albName(ymdDot(x.day), x.name, '화보', n + 'p', x.albums > 0 ? x.albums + '권' : '');
const albFiles = (x) => albRun(x, 'files', async ({ u, all, v, pg, say }) => {
  toast('앨범 파일 ' + pg.length + '장을 만들어요 (14×11인치 · 200dpi). 끝날 때까지 이 화면을 켜 두세요');
  const out = [], small = []; let next = 0, done = 0;
  say('만드는 중 0/' + pg.length);
  const work = async () => {
    while (next < pg.length) {
      const i = next++, one = await albGet(u + '&rtone=' + all.indexOf(pg[i]) + '&v=' + encodeURIComponent(v), 'json');
      const p = await albPage(await albGet(one.url, 'blob'));
      if (p.small) small.push(i + 1);
      out[i] = { name: String(i + 1).padStart(Math.max(2, String(pg.length).length), '0') + '.jpg', crc: albCrc(p.jpg), size: p.jpg.length, data: new Blob([p.jpg]) };
      say('만드는 중 ' + (++done) + '/' + pg.length);
    }
  };
  await Promise.all([work(), work()]).catch((e) => { next = pg.length; throw e; });
  // 받는 곳 — 메모장에서 한글이 안 깨지게 앞에 표시(BOM)를 붙이고 줄은 CRLF
  const memo = new TextEncoder().encode(String.fromCharCode(0xfeff) + albShip(x).replace(/\r?\n/g, '\r\n') + '\r\n');
  out.push({ name: '주소.txt', crc: albCrc(memo), size: memo.length, data: memo });
  return { blob: albZip(out), name: albFileName(x, pg.length) + '.zip',
    said: '앨범 파일 ' + pg.length + '장과 주소를 받았어요' + (small.length ? ' — 원본이 작아 늘린 페이지 ' + (small.length > 8 ? small.length + '장' : small.sort((m, n) => m - n).join(', ')) : '') };
});
// 디지털 앨범 (대표 4631 · 4689) — 신부님이 받는 것과 같은, 책장을 넘겨 보는 HTML 파일 (digital-album.js). 표지에 성함이 같이 들어간다
const albBook = (x) => albRun(x, 'book', async ({ u, all, v, pg, say }) => {
  const name = albName(ymdDot(x.day), x.name, '디지털앨범');
  return { blob: await window.OTB_ALBUM.make({ u, files: all, v, pages: pg, title: name, name: x.name, date: String(x.day || '').split('-').join('. '), step: (a, n) => say('만드는 중 ' + a + '/' + n) }), name: name + '.html', said: '디지털 앨범 ' + pg.length + '쪽을 받았어요' };
});
const albShip = (x) => '주소 : ' + x.ship.addr + '\n연락처 : ' + telDash(x.ship.phone) + '\n성함 : ' + x.ship.name;
async function albLoad() {
  const el = $('albBox');
  if (!el) return;
  const { data, error } = await sb.rpc('admin_album_list');
  if (error) { el.innerHTML = '<p class="dbx-msg">앨범 목록을 못 읽었어요: ' + esc(error.message) + '</p>'; return; }
  const rows = Array.isArray(data) ? data : [];
  const todo = rows.filter((x) => !x.ordered_at), fin = rows.filter((x) => x.ordered_at);
  const badge = $('albN');
  if (badge) { badge.hidden = !todo.length; badge.textContent = todo.length; }
  el.innerHTML = '<div class="rt-head"><h3>앨범</h3><p>최종 승인한 신부님 중 앨범이 있는 분 · 승인한 순서대로 · 발주를 마치면 <b>발주했음</b>을 눌러 주세요 (발주 탭 「발주 예정」 에 올라가요)</p></div>'
    + (todo.length ? todo.map(albRow).join('') : '<p class="dbx-msg">발주할 앨범이 없어요.</p>')
    + (fin.length ? '<details class="rt-fin"' + (albFinOpen ? ' open' : '') + '><summary>발주한 것 ' + fin.length + '</summary>' + fin.map(albRow).join('') + '</details>' : '');
  albBind(el, rows);
}
function albRow(x) {
  const yy = (/^\/\d{2}(\d{2}) 자동셀렉\//.exec(x.folder || '') || [])[1];
  const names = (l) => '<b>' + (l || []).map(esc).join(', ') + '</b>';
  const adds = (x.adds || []).map((a) => '<p class="rt-info">' + (a.mode === 'swap' ? '앨범에서 뺄 사진 ' + names(a.out) + '<br />대신 넣을 사진 ' + names(a.files)
    : a.mode === 'pages' ? '페이지 추가 — ' + names(a.files) : '앨범에 안 넣는 사진 — ' + names(a.files)) + '</p>').join('');
  return '<div class="rt-row alb-row">'
    + '<div class="rv-sum"><span class="rt-main"><b>' + esc(x.name || '') + '</b><span class="rt-day">' + esc(ymdDot(x.day)) + ' 예식</span>'
    + '<i class="rt-b">앨범 ' + (x.albums > 0 ? x.albums + '권' : '있음') + '</i>'
    + (x.demo ? '<i class="rt-b demo">시험</i>' : '') + (x.raw ? '<i class="rt-b">RAW' + (x.no ? ' ' + (yy ? esc(yy) + '-' : '') + esc(x.no) : ' 찾기') + '</i>' : '') + '</span>'
    + '<span class="rt-st">' + (x.ordered_at ? esc(ymdDot(x.ordered_at)) + ' 발주' : esc(ymdDot(x.approved_at)) + ' 최종 승인') + '</span></div>'
    + '<p class="rt-memo alb-ship">' + esc(albShip(x)).replace(/\n/g, '<br />') + '</p>'
    + '<p class="rt-info">보정본 <b>' + (x.files_n || 0) + '장</b>' + (x.over_out > 0 ? ' · 셀렉 때 추가한 ' + x.over_out + '장은 앨범에 안 넣음' : '') + '</p>' + adds + albLayHtml(x)
    + '<div class="rt-btns">'
    + (x.ordered_at ? '<button type="button" class="btn-sm muted" data-alb-off="' + esc(x.key) + '">되돌리기</button>'
      : '<button type="button" class="btn-sm btn-primary-sm" data-alb-on="' + esc(x.key) + '">발주했음</button>')
    + (x.layout && x.layout.n && !x.gone ? albBtnHtml(x, 'files') + albBtnHtml(x, 'book') : '')
    + '<button type="button" class="btn-sm" data-alb-copy="' + esc(x.key) + '">주소 복사</button>'
    + (x.gone ? '' : '<a class="btn-sm" href="retouch?' + (x.raw ? 'r=' : 'b=') + encodeURIComponent(x.key) + '&adm=1" target="_blank" rel="noopener">신부 화면 보기</a>')
    + '</div></div>';
}
function albBind(el, rows) {
  const fin = el.querySelector('.rt-fin');
  if (fin) fin.addEventListener('toggle', () => { albFinOpen = fin.open; });
  el.querySelectorAll('[data-alb-lay]').forEach((d) => {
    const x = rows.find((r) => r.key === d.dataset.albLay);
    d.addEventListener('toggle', () => { if (d.open && !(x && x.gone)) albLayLoad(d); });
    const hit = (e) => { const c = e.target.closest('.alb-pg[data-f]'); if (c) albLayOpen(c); };
    d.addEventListener('click', hit);
    d.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('alb-pg')) { e.preventDefault(); hit(e); } });
  });
  el.querySelectorAll('[data-alb-names]').forEach((b) => b.addEventListener('click', () => {
    const x = rows.find((r) => r.key === b.dataset.albNames);
    if (x) copySchedText(albNames(x), '앨범 순서대로 파일 이름을 복사했어요');
  }));
  el.querySelectorAll('[data-alb-files], [data-alb-book]').forEach((b) => b.addEventListener('click', () => {
    const book = 'albBook' in b.dataset, x = rows.find((r) => r.key === (book ? b.dataset.albBook : b.dataset.albFiles));
    if (x) (book ? albBook : albFiles)(x);
  }));
  el.querySelectorAll('[data-alb-copy]').forEach((b) => b.addEventListener('click', () => {
    const x = rows.find((r) => r.key === b.dataset.albCopy);
    if (x) copySchedText(albShip(x), '주소를 복사했어요');
  }));
  el.querySelectorAll('[data-alb-on], [data-alb-off]').forEach((b) => b.addEventListener('click', async () => {
    const on = 'albOn' in b.dataset;
    b.disabled = true;
    const r = await sb.rpc('admin_album_ordered', { p_key: on ? b.dataset.albOn : b.dataset.albOff, p_on: on });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (on ? ((r.data || {}).registered ? '발주한 것으로 옮겼어요 — 발주 내역에는 이미 있어요' : '발주 탭 「발주 예정」 에 올렸어요 — 거기서 확인하면 등록돼요')
      : '다시 발주할 앨범으로 돌렸어요' + ((r.data || {}).registered ? ' — 발주 내역에 넣은 것은 그대로 있어요' : '')));
    if (r.error) b.disabled = false; else albLoad();
  }));
}

/* 수정 요청 사진 썸네일 (2026-12-28 대표 4443 «수정요청사진 썸네일도 같이 보였으면 해 작게라도 어떤사진인지 내가알 수 있게»)
   보정본 폴더에 지금 있는 사진을 이름으로 받는다 (DB 20261227e 그대로). 「수정 요청」 탭을 볼 때만 · 한 번 받은 것은 들고 있고, 고친 사진을 올리면 그 사진만 새로 */
const rvTh = { img: new Map(), big: new Map(), busy: new Set() };   // 열쇠 = 예약|파일
const rvThKey = (id, f) => id + '|' + f;
const rvThPic = (b) => '<img alt="" src="data:image/jpeg;base64,' + b + '" />';
function rvThHtml(id, f) {
  const im = rvTh.img.get(rvThKey(id, f));
  return '<div class="rv-th" role="button" tabindex="0" aria-label="사진 크게 보기" data-b="' + esc(id) + '" data-f="' + esc(f) + '">' + (im ? rvThPic(im) : '') + '</div>';
}
async function rvThLoad() {
  const el = $('rvBox'), pane = $('selPaneRev');
  if (!el || !pane || pane.hidden) return;
  const need = new Map();
  el.querySelectorAll('.rv-th').forEach((c) => {
    const id = c.dataset.b, f = c.dataset.f, k = rvThKey(id, f);
    if (rvTh.img.has(k) || rvTh.busy.has(k)) return;
    rvTh.busy.add(k);
    need.set(id, (need.get(id) || []).concat(f));
  });
  const parts = [];
  need.forEach((fs, id) => { for (let i = 0; i < fs.length; i += 25) parts.push([id, fs.slice(i, i + 25)]); });
  // 받는 사이 목록을 다시 그렸어도 지금 화면에 있는 칸에 넣는다
  const put = (id, f, html) => el.querySelectorAll('.rv-th').forEach((c) => { if (c.dataset.b === id && c.dataset.f === f) c.innerHTML = html; });
  let next = 0;
  const worker = async () => {
    while (next < parts.length) {
      const [id, fs] = parts[next++];
      let left = fs;
      for (let round = 0; round < 3 && left.length; round++) {   // 막 올린 사진은 드롭박스가 그림을 아직 못 만들었을 수 있다
        if (round) await new Promise((r) => setTimeout(r, 2500));
        const items = await rtThGet(id, left).catch(() => null);
        left = left.filter((f, m) => {
          const b = items && items[m];
          if (b) { rvTh.img.set(rvThKey(id, f), b); put(id, f, rvThPic(b)); }
          return !b;
        });
      }
      left.forEach((f) => put(id, f, '<small>사진을 못 불러왔어요</small>'));
      fs.forEach((f) => rvTh.busy.delete(rvThKey(id, f)));
    }
  };
  await Promise.all([worker(), worker()]);
}
// 고친 사진을 올렸다 — 그 이름의 그림만 버리고 새로 받는다
function rvThStale(id, names) {
  const up = new Set(names.map(rtThNm));
  [rvTh.img, rvTh.big].forEach((m) => [...m.keys()].forEach((k) => { if (k.startsWith(id + '|') && up.has(rtThNm(k.slice(id.length + 1)))) m.delete(k); }));
  rvThLoad();
}
// 누르면 크게 — 같은 요청 안의 사진끼리 넘긴다. 작은 그림 먼저, 큰 그림(2048)이 오면 바꾼다
function rvThOpen(c) {
  const id = c.dataset.b;
  const fs = [...c.closest('.rv-notes').querySelectorAll('.rv-th')].map((x) => x.dataset.f).filter((f) => rvTh.img.has(rvThKey(id, f)));
  const at = fs.indexOf(c.dataset.f);
  if (at < 0) return;
  openRefLightbox(fs.map((f) => 'data:image/jpeg;base64,' + rvTh.img.get(rvThKey(id, f))), at, async (i) => {
    const k = rvThKey(id, fs[i]);
    if (!rvTh.big.has(k)) { const g = await rtThGet(id, [fs[i]], true); if (g && g[0]) rvTh.big.set(k, 'data:image/jpeg;base64,' + g[0]); }
    return rvTh.big.get(k);
  });
}
function rvBind(el) {
  el.querySelectorAll('.rv-th').forEach((c) => {
    c.addEventListener('click', () => rvThOpen(c));
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rvThOpen(c); } });
  });
  el.querySelectorAll('[data-rv-paid]').forEach((c) => c.addEventListener('change', async () => {
    const r = await sb.rpc('admin_rt_round_paid', { p_id: Number(c.dataset.rvPaid), p_paid: c.checked });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (c.checked ? '입금 확인했어요 — 이제 수정 시작을 누를 수 있어요' : '입금 확인을 풀었어요'));
    rvLoad();
  }));
  el.querySelectorAll('[data-rv-albpaid]').forEach((b) => b.addEventListener('click', async () => {
    const on = b.dataset.on === '1';
    b.disabled = true;
    const r = await sb.rpc('admin_rt_round_paid', { p_id: Number(b.dataset.rvAlbpaid), p_paid: on });
    const n = r.data && r.data.albums;
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (on ? '접수했어요 — 앨범이 모두 ' + n + '권이 됐어요' : '되돌렸어요 — 앨범은 ' + (n ? n + '권' : '없음') + ', 다시 입금 전이에요'));
    rvLoad(); rtLoad();
  }));
  el.querySelectorAll('[data-rv-st]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_rt_round_status', { p_id: Number(b.dataset.id), p_status: b.dataset.rvSt });
    toast(r.error ? '못 바꿨어요: ' + r.error.message : (b.dataset.rvSt === 'working' ? '수정 중으로 — 신부 화면에 「수정 작업 중」으로 보여요' : '기다림으로 돌렸어요'));
    rvLoad(); rtLoad();
  }));
  el.querySelectorAll('[data-rv-done]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '고친 사진 다 올렸으면 한 번 더'; return; }
    b.disabled = true;
    b.textContent = '보정본 세는 중…';
    let names = [];
    try { names = await rtListNames(b.dataset.b); } catch (e) { toast('보정본 폴더를 못 읽었어요: ' + e.message); rvLoad(); return; }
    const r = await sb.rpc('admin_rt_round_done', { p_id: Number(b.dataset.rvDone), p_files: names });
    toast(r.error ? '못 끝냈어요: ' + r.error.message : (r.data && r.data.alimtalk ? '수정 완료 — 신부님께 알림톡(수정완료)이 나갔어요' : '수정 완료 — 신부 화면에 바로 보여요'));
    rvLoad(); rtLoad();
  }));
  el.querySelectorAll('[data-rv-cancel]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 거둬요'; return; }
    b.disabled = true;
    const r = await sb.rpc('admin_rt_round_cancel', { p_id: Number(b.dataset.rvCancel) });
    toast(r.error ? '못 거뒀어요: ' + r.error.message : '거뒀어요');
    rvLoad();
  }));
  el.querySelectorAll('[data-rv-recopy]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await sb.rpc('admin_rt_round_recopy', { p_id: Number(b.dataset.rvRecopy) });
    toast(r.error ? '다시 복사를 못 넣었어요' : '다시 복사를 넣었어요 — 1~2분 뒤 새로고침해 보세요');
    rvLoad();
  }));
  el.querySelectorAll('[data-rv-dl]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '링크 만드는 중…';
    const r = await sb.rpc('admin_rt_round_link_req', { p_id: Number(b.dataset.rvDl) });
    const res = r.error ? { error: r.error.message } : (r.data && r.data.error ? r.data : await dbxWait('admin_retouch_link_res', { p_req: r.data.req }));
    if (res && res.url) await dbxZipGo(res.url, '추가 사진을 받기 시작해요 (zip)');
    else toast('받기 링크를 못 만들었어요: ' + ((res && res.error) || ''));
    b.disabled = false;
    b.textContent = old;
  }));
  rtThBind(el);
  // 고친 사진 올리기 — 보정 작업 줄과 같은 손잡이
  el.querySelectorAll('[data-rt-up]').forEach((zone) => {
    const id = zone.dataset.rtUp;
    ['dragenter', 'dragover'].forEach((n) => zone.addEventListener(n, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((n) => zone.addEventListener(n, () => zone.classList.remove('over')));
    zone.addEventListener('drop', async (e) => { e.preventDefault(); const got = await selFromDrop(e.dataTransfer); rtUpload(id, got.items, zone); });
  });
  el.querySelectorAll('[data-rt-files]').forEach((inp) => inp.addEventListener('change', () => {
    rtUpload(inp.dataset.rtFiles, Array.from(inp.files || []).map((f2) => ({ name: f2.name, file: f2 })), inp.closest('[data-rt-up]'));
    inp.value = '';
  }));
}

// zone = 누른 칸. 같은 분이 「보정 작업」 과 「수정 요청」 두 탭에 다 있으면 id 로만 찾을 때 안 보이는 탭 쪽에 글이 적혔다
async function rtUpload(id, items, zone) {
  const msg = (zone && zone.querySelector('[data-rt-msg]')) || document.querySelector('[data-rt-msg="' + CSS.escape(id) + '"]');
  const jpg = (items || []).filter((it) => /\.jpe?g$/i.test(it.name) && !String(it.name).startsWith('._'));
  if (!jpg.length) { if (msg) msg.textContent = 'JPG 파일이 없어요.'; return; }
  if (msg) msg.textContent = '올리는 중… 0 / ' + jpg.length;
  const out = await selUpload(null, jpg, (d, bad) => { if (msg) msg.textContent = '올리는 중… ' + d + ' / ' + jpg.length + (bad ? ' (못 올린 것 ' + bad + ')' : ''); },
    (names) => sb.rpc('admin_retouch_up_req', { p_booking_id: id, p_names: names }));
  if (msg) msg.textContent = out.done + '장 올렸어요' + (out.failed.length ? ' · 못 올린 것 ' + out.failed.length + '장: ' + out.failed.slice(0, 5).map((x) => x.name).join(', ') : '') + (out.stopped ? ' · ' + out.stopped : '');
  const miss = new Set(out.failed.map((x) => x.name));
  const upped = jpg.map((x) => x.name).filter((n) => !miss.has(n));
  const rv = zone && zone.dataset.rvUp;
  if (rv) { rvUp[rv] = rvUp[rv] || new Set(); upped.forEach((n) => rvUp[rv].add(rtThNm(n))); }
  rtCountLoad(id, upped, rv);
  rvThStale(id, upped);
}

// 끌어다 놓은 것에서 폴더 이름과 파일들을 꺼낸다
function selFromDrop(dt) {
  const items = Array.from((dt && dt.items) || []);
  const ents = items.map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
  const dir = ents.find((e) => e.isDirectory);
  if (dir) return selReadDir(dir).then((items2) => ({ folder: dir.name, items: items2 }));
  const files = Array.from((dt && dt.files) || []);
  return Promise.resolve({ folder: '', items: files.map((f) => ({ name: f.name, file: f })) });
}

// 폴더 안을 훑는다(한 번에 100개씩 오므로 끝까지 돈다). 하위 폴더도 두 겹까지 들어간다.
function selReadDir(dir, depth) {
  return new Promise((done) => {
    const out = [];
    const rd = dir.createReader();
    const subs = [];
    const step = () => rd.readEntries((es) => {
      if (!es.length) {
        if (!subs.length || (depth || 0) >= 2) return done(out);
        return Promise.all(subs.map((s) => selReadDir(s, (depth || 0) + 1)))
          .then((rs) => done(out.concat.apply(out, rs)));
      }
      es.forEach((e) => {
        if (e.isFile) out.push({ name: e.name, entry: e });
        else subs.push(e);
      });
      step();
    }, () => done(out));
    step();
  });
}

// 끌어다 놓은 것은 알맹이를 따로 꺼내야 한다
const selFile = (it) => (it.file ? Promise.resolve(it.file)
  : it.entry ? new Promise((ok, no) => it.entry.file(ok, no)) : Promise.resolve(null));

/* 같은 사진 확인 (대표 12/23 4123·4127 «올린jpg와 raw파일이 같은 사진인지 자체적으로 확인» «그냥 바로 넣어줘»)
   신부 JPG(대표 PC 에 있는 파일)와 찾은 RAW(드롭박스 백업)의 찍은 시각 · 1/100초 · 모델 · 일련번호를 견준다.
   · RAW 는 임시 링크로 맨 앞 256KB 만 읽는다 (없으면 1MB 로 한 번 더). 링크는 8개씩 — 한꺼번에 많이 달라면 드롭박스가 429 로 막는다
   · 막힌 것은 5초 뒤 한 번 더 (드롭박스 retry_after 5)
   · 12/23 올라간 셀렉 폴더 30개에서 34쌍 재 봄 — 소니 ARW · 캐논 CR3 · 니콘 NEF 모두 읽힘, 34쌍 다 같음 · 엇갈린 짝 156 다 다름 */
const SEL_PEEK = 262144;
async function selPeekRaw(paths, onProg) {
  const out = {};
  let done = 0;
  const tick = () => { done++; if (onProg) onProg(done, paths.length); };
  const readOne = async (path, url) => {
    let x = null;
    for (const n of [SEL_PEEK, SEL_PEEK * 4]) {
      try {
        const r = await fetch(url, { headers: { Range: 'bytes=0-' + (n - 1) } });
        if (!r.ok) { x = null; break; }
        x = exifPick(await r.arrayBuffer());
      } catch (_) { x = null; break; }
      if (x.dt) break;
    }
    out[path] = x && x.dt ? x : null;
    tick();
  };
  const reads = [];
  let rest = paths.slice();
  for (let round = 0; round < 2 && rest.length; round++) {
    if (round) await new Promise((ok) => setTimeout(ok, 5000));
    const again = [];
    for (let i = 0; i < rest.length; i += 8) {
      const part = rest.slice(i, i + 8);
      const r = await sb.rpc('admin_dbx_peek_req', { p_paths: part });
      if (r.error || !r.data || r.data.error || !r.data.reqs) { again.push(...part); continue; }
      const res = await dbxWait('admin_dbx_up_res', { p_reqs: r.data.reqs }, 40000);
      const by = {};
      ((res && res.links) || []).forEach((l) => { if (l.url) by[l.name] = l.url; });
      part.forEach((p) => { if (by[p]) reads.push(readOne(p, by[p])); else again.push(p); });
    }
    rest = again;
  }
  await Promise.all(reads);
  rest.forEach((p) => { out[p] = null; tick(); });
  return out;
}

/* items 중 알맹이가 있는 JPG 마다 — same(같음) · swapped(이름이 같은 다른 RAW 가 맞아 바꿈) · diff(다름, 맞는 것 없음)
   · nojpg(JPG 에 찍은 시각이 없음 — 카톡으로 받은 사진 등) · noraw(RAW 를 못 읽음) · ambig(모르는데 이름이 같은 RAW 가 여럿) */
async function selVerify(items, hit, alt, onProg) {
  const byBase = {};
  hit.forEach((f) => { byBase[selBase(f.name).toLowerCase()] = f; });
  const rep = { same: [], swapped: [], diff: [], nojpg: [], noraw: [], ambig: 0, n: 0 };
  const jobs = [];
  const seen = {};
  for (const it of items || []) {
    const k = selBase(it.name).toLowerCase();
    if (!byBase[k] || seen[k] || !(it.file || it.entry)) continue;
    seen[k] = 1;
    let j = null;
    try { const f = await selFile(it); if (f) j = exifPick(await f.slice(0, SEL_PEEK).arrayBuffer()); } catch (_) { j = null; }
    jobs.push({ name: it.name, raw: byBase[k], j, cands: alt[k] || [byBase[k]] });
  }
  rep.n = jobs.length;
  const ask = jobs.filter((x) => x.j && x.j.dt);
  jobs.forEach((x) => { if (!(x.j && x.j.dt)) { rep.nojpg.push(x.name); if (x.cands.length > 1) rep.ambig++; } });
  const got = await selPeekRaw(ask.map((x) => x.raw.path), onProg);
  const more = [];
  ask.forEach((x) => {
    x.s = exifSame(x.j, got[x.raw.path]);
    if (x.s === false) x.cands.forEach((c) => { if (c.path !== x.raw.path && more.indexOf(c.path) < 0) more.push(c.path); });
  });
  const got2 = more.length ? await selPeekRaw(more) : {};
  ask.forEach((x) => {
    if (x.s === true) rep.same.push(x.name);
    else if (x.s === null) { rep.noraw.push(x.name); if (x.cands.length > 1) rep.ambig++; }
    else {
      const ok = x.cands.find((c) => c.path !== x.raw.path && exifSame(x.j, got2[c.path]) === true);
      if (ok) rep.swapped.push({ name: x.name, from: x.raw, to: ok });
      else rep.diff.push({ name: x.name, raw: x.raw });
    }
  });
  return rep;
}

// 결과를 화면에 · 고친 대로 hit 를 바꾼다 (복사는 이 hit 로 간다) · 확인하는 동안 [업로드 & 복사] 를 막는다
async function selVerifyShow(rbox, cp, items, hit, alt) {
  const box = rbox.querySelector('.sel-verify');
  if (!box) return null;
  const say = (h) => { box.innerHTML = h; };
  cp.disabled = true;
  let rep = null;
  try {
    rep = await selVerify(items, hit, alt, (a, b) => say('<p class="dbx-msg sel-vstat">같은 사진인지 확인하는 중… ' + a + ' / ' + b + '</p>'));
  } catch (_) { rep = null; }
  cp.disabled = false;
  const ok = rep ? rep.same.length + rep.swapped.length : 0;
  // 하나도 못 읽었으면 한 줄로 — 확인 때문에 셀렉이 막히면 안 된다
  if (!rep || (!ok && !rep.diff.length && rep.noraw.length)) {
    say('<p class="dbx-msg sel-warn">⚠ 같은 사진인지 확인하지 못했어요 (드롭박스가 답하지 않음) — 이름대로 넣어요.</p>');
    return rep;
  }
  rep.swapped.forEach((x) => { const i = hit.indexOf(x.from); if (i >= 0) hit[i] = x.to; });
  rep.diff.forEach((x) => { const i = hit.indexOf(x.raw); if (i >= 0) hit.splice(i, 1); });
  const names = (a) => '<div class="sel-names">' + a.map((n) => '<code>' + esc(n) + '</code>').join('') + '</div>';
  say((ok ? '<p class="dbx-msg sel-ok-in">✓ 같은 사진 ' + ok + '장 — JPG 와 RAW 의 찍은 시각이 같아요</p>' : '')
    + (rep.swapped.length ? '<p class="dbx-msg">이름이 같은 RAW 가 둘이라 찍은 시각이 맞는 쪽으로 골랐어요 — '
        + rep.swapped.length + '장</p>' + names(rep.swapped.map((x) => x.name)) : '')
    + (rep.diff.length ? '<div class="sel-vdiff"><b>같은 사진이 아닌 RAW ' + rep.diff.length + '장 — 넣지 않아요</b>'
        + names(rep.diff.map((x) => x.name))
        + '<p class="dbx-msg">이름은 같은데 찍은 시각이 달라요. 드롭박스에서 맞는 RAW 를 찾아 직접 넣어 주세요.</p></div>' : '')
    + (rep.nojpg.length ? '<p class="dbx-msg sel-warn">확인 못 함 ' + rep.nojpg.length
        + '장 — JPG 에 촬영 정보가 없어요 (카톡으로 받은 사진 등). 이름대로 넣어요.</p>' : '')
    + (rep.noraw.length ? '<p class="dbx-msg sel-warn">확인 못 함 ' + rep.noraw.length + '장 — RAW 를 못 읽었어요. 이름대로 넣어요.</p>' : '')
    + (rep.ambig ? '<p class="dbx-msg sel-warn">⚠ 그중 ' + rep.ambig
        + '장은 이름이 같은 RAW 가 여럿이라 어느 쪽인지 몰라요. 넣은 뒤 폴더를 열어 확인해 주세요.</p>' : ''));
  const pr = rbox.querySelector('.sel-plan-raw');
  if (pr) pr.textContent = 'RAW ' + hit.length + '장';
  return rep;
}

/* ── 폴더 이름으로 예식 찾기 ──────────────────────────────────── */
function selStart(folder, items) {
  const box = $('selWork');
  if (!box) return;
  // 사진이 아닌 것(.DS_Store, Thumbs.db, 메모 …)은 빼고 본다
  const keep = (items || []).filter((it) =>
    /\.(jpe?g|png|tiff?|heic|arw|cr[23]|nef|raf|dng)$/i.test(it.name) || !/\./.test(it.name));
  const p = selParse(folder);
  const cands = selCandidates(p, allBookings);
  const head = '<p class="dbx-msg">' + (folder ? '폴더 <b>' + esc(folder) + '</b>' : '고른 파일')
    + ' · ' + keep.length + '장</p>';

  if (cands.length && (cands.length === 1 || cands[0].score > cands[1].score)) {
    return selOpen({ b: cands[0].b, date: String(cands[0].b.wedding_date).slice(0, 10), folder: folder }, keep);
  }
  if (cands.length) {
    box.innerHTML = head + '<div class="sel-panel"><p class="dbx-msg">어느 예식인가요?</p>'
      + '<div class="sel-cands">' + cands.slice(0, 8).map((c, i) =>
        '<button type="button" class="sel-cand" data-i="' + i + '">'
        + '<b>' + esc(selDayLabel(c.b.wedding_date)) + '</b>'
        + '<span>' + esc(c.b.contractor_name || '') + '</span>'
        + '<small>' + esc([c.b.bride_name && '신부 ' + c.b.bride_name,
                           c.b.groom_name && '신랑 ' + c.b.groom_name].filter(Boolean).join(' · ')) + '</small>'
        + '</button>').join('') + '</div></div>';
    box.querySelectorAll('.sel-cand').forEach((el2) => el2.addEventListener('click', () => {
      const c = cands[Number(el2.dataset.i)];
      return selOpen({ b: c.b, date: String(c.b.wedding_date).slice(0, 10), folder: folder }, keep);
    }));
    return;
  }
  if (p.date) {
    // 우리 시스템이 생기기 전 예식이면 예약이 없다 — 날짜만으로도 백업 폴더는 찾을 수 있다
    return selOpen({ b: null, date: p.date, folder: folder }, keep);
  }
  box.innerHTML = head
    + '<div class="sel-panel"><p class="dbx-msg err">폴더 이름에서 예식을 못 찾았습니다.</p>'
    + '<p class="dbx-msg">예식 날짜나 이름을 넣어주세요 — 예: <b>260822</b> 또는 <b>홍길동</b></p>'
    + '<input type="text" class="sel-dest sel-find" placeholder="260822 홍길동" />'
    + '<button type="button" class="btn-sm primary sel-find-go">찾기</button></div>';
  const go = () => selStart(box.querySelector('.sel-find').value.trim(), keep);
  box.querySelector('.sel-find-go').addEventListener('click', go);
  box.querySelector('.sel-find').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
}

/* ── 고른 예식으로 RAW 찾아 보여주기 ──────────────────────────── */
async function selOpen(ctx, items) {
  const box = $('selWork');
  if (!box) return;
  const who = ctx.b ? (ctx.b.contractor_name || '') : '';
  const dayPath = selDayPath(ctx.date);
  box.innerHTML =
    '<div class="sel-panel">'
    + '<div class="sel-who"><b>' + esc(selDayLabel(ctx.date)) + '</b>'
    + '<span>' + esc(who || '(우리 예약에 없는 예식)') + '</span>'
    + (ctx.folder ? '<small class="sel-from">넣은 폴더 · ' + esc(ctx.folder) + '</small>'
                  : '<small class="sel-from">폴더 이름 없이 파일만 고르셨습니다</small>')
    + (ctx.b && ctx.b.wedding_venue ? '<small>' + esc(ctx.b.wedding_venue) + '</small>' : '')
    + '<button type="button" class="btn-sm sel-again">다시 고르기</button></div>'
    + '<div class="sel-step" id="selFolder"></div>'
    + '<div class="sel-step" id="selResult"></div>'
    + '</div>';
  box.querySelector('.sel-again').addEventListener('click', () => { box.innerHTML = ''; });

  const fbox = $('selFolder');
  const rbox = $('selResult');
  const say = (h) => { fbox.innerHTML = '<p class="dbx-msg">' + h + '</p>'; };
  if (!dayPath) { say('<span class="err">예식 날짜를 알 수 없습니다.</span>'); return; }

  say('드롭박스에서 그날 폴더를 여는 중…');
  const r = await sb.rpc('admin_dbx_ls_req', { p_path: dayPath, p_cursor: null });
  if (r.error) { say('<span class="err">' + esc(r.error.message) + '</span>'); return; }
  if (r.data && r.data.error) { say('<span class="err">' + esc(r.data.error) + '</span>'); return; }
  const day = await dbxWait('admin_dbx_ls_res', { p_req: r.data.req });
  if (day.missing) {
    say('<span class="err">드롭박스에 <b>' + esc(dayPath) + '</b> 폴더가 없습니다.<br />'
      + '아직 백업 전이거나 날짜 폴더 이름이 다릅니다.</span>'); return;
  }
  if (day.error) { say('<span class="err">' + esc(day.error) + '</span>'); return; }
  const folders = (day.entries || []).filter((e) => e.dir);
  if (!folders.length) { say('<span class="err">그날 폴더 안에 예식 폴더가 없습니다.</span>'); return; }

  // 어느 폴더를 볼지 고른다. 하나가 아니라 여럿일 수 있다 —
  // 2인 촬영이면 신부가 고른 사진이 메인·서브 폴더에 나뉘어 있다.
  // (○○○ 예식: 40장 중 ○○○ 31장 / ○○○ 9장)
  const chunks = nfc(ctx.folder)
    .split(/[^0-9A-Za-z가-힣]+/)
    .filter((x) => x.length >= 2 && !/^\d+$/.test(x));   // 날짜 같은 숫자 토막은 뺀다
  const hints = [who, ctx.b && ctx.b.bride_name, ctx.b && ctx.b.groom_name]
    .concat(selParse(ctx.folder).names).concat(chunks).filter(Boolean);
  const byName = hints.length
    ? folders.map((f, i) => (hints.some((n) => nfc(f.name).indexOf(nfc(n)) >= 0) ? i : -1)).filter((i) => i >= 0)
    : [];

  // 그날 폴더가 하나뿐이면 고민할 게 없다
  const on = new Set(folders.length === 1 ? [0] : byName);
  let photo = null;                     // 사진으로 세어본 결과 {i: 몇 장}
  let photoWeak = false;                // 조금밖에 안 겹쳐서 믿기 어려운 경우

  // 이름으로 못 맞췄으면 사진으로 맞춘다.
  // 신부가 준 파일 이름이 어느 폴더 RAW 에 실제로 들어 있는지 보면 확실하다.
  async function matchByPhoto() {
    const want = (items || []).map((x) => selBase(x.name).toLowerCase()).filter(Boolean);
    if (!want.length) return null;
    const cnt = {};
    for (let i = 0; i < folders.length && i < 6; i++) {
      say('사진으로 맞춰보는 중… (' + (i + 1) + '/' + Math.min(folders.length, 6) + ')');
      const got = await dbxRawFiles(folders[i].path, () => {});
      if (got.error) continue;
      const have = {};
      got.files.forEach((f) => { have[selBase(f.name).toLowerCase()] = 1; });
      const n = want.filter((w) => have[w]).length;
      if (n > 0) cnt[i] = n;
    }
    return Object.keys(cnt).length ? cnt : null;
  }

  const drawFolder = () => {
    const total = items.length;
    fbox.innerHTML =
      '<div class="sel-row"><span class="sel-lab">예식 폴더</span>'
      + '<div class="sel-folders">' + folders.map((f, i) =>
          '<label class="sel-fold' + (on.has(i) ? ' on' : '') + '">'
          + '<input type="checkbox" class="sel-fchk" data-i="' + i + '"' + (on.has(i) ? ' checked' : '') + ' />'
          + '<span>' + esc(f.name) + '</span>'
          + (photo && photo[i] ? '<b class="sel-fn">' + photo[i] + '장</b>'
             : photo ? '<b class="sel-fn none">0장</b>' : '')
          + '</label>').join('') + '</div></div>'
      + (photo && photoWeak
          ? '<p class="dbx-msg sel-warn">⚠ 사진을 세어봤지만 조금밖에 안 맞습니다'
            + ' — 같은 작가가 같은 카메라로 찍으면 번호가 우연히 겹칩니다.'
            + '<br />맞는 폴더를 직접 골라 주세요.</p>'
          : photo
          ? '<p class="dbx-msg sel-ok-in">✓ 사진이 어느 폴더에 있는지 세어봤습니다.'
            + (Object.keys(photo).length > 1 ? ' <b>두 폴더에 나뉘어 있어 둘 다 골랐습니다.</b>' : '') + '</p>'
          : byName.length > 1
          ? '<p class="dbx-msg sel-ok-in">✓ 이름이 맞는 폴더가 ' + byName.length + '개라 모두 골랐습니다'
            + ' (2인 촬영이면 사진이 나뉘어 있습니다)</p>'
          : !byName.length && folders.length > 1
          ? '<p class="dbx-msg sel-warn">⚠ 어느 예식인지 몰라 못 골랐습니다 — 직접 골라 주세요</p>'
          : '')
      + '<button type="button" class="btn-sm primary sel-go"' + (on.size ? '' : ' disabled') + '>'
      + '고른 폴더에서 RAW ' + total + '장 찾기</button>'
      + '<p class="dbx-msg sel-fstat"></p>';
    fbox.querySelectorAll('.sel-fchk').forEach((el2) => el2.addEventListener('change', () => {
      const i = Number(el2.dataset.i);
      if (el2.checked) on.add(i); else on.delete(i);
      rbox.innerHTML = '';
      drawFolder();
    }));
    fbox.querySelector('.sel-go').addEventListener('click', run);
  };

  async function run() {
    if (!on.size) return;
    const btn = fbox.querySelector('.sel-go');
    btn.disabled = true;
    const stat = fbox.querySelector('.sel-fstat');
    // 고른 폴더를 전부 훑어 RAW 를 한 자루에 담는다
    const files = [];
    const names = [];
    for (const i of [...on].sort((x, y) => x - y)) {
      const got = await dbxRawFiles(folders[i].path, (h) => { stat.textContent = folders[i].name + ' — ' + h; });
      if (got.error) { btn.disabled = false; stat.innerHTML = '<span class="err">' + esc(got.error) + '</span>'; return; }
      files.push.apply(files, got.files);
      names.push(got.rawName + ' ' + got.files.length.toLocaleString('ko-KR') + '장');
    }
    btn.disabled = false;
    stat.textContent = names.join(' + ') + (names.length > 1
      ? ' = 모두 ' + files.length.toLocaleString('ko-KR') + '장' : '');
    return selShow(rbox, ctx, folders[[...on][0]], { rawName: names.join(' + '), files: files }, items);
  }

  if (!byName.length && folders.length > 1 && items.length) {
    const cnt = await matchByPhoto();
    if (cnt) {
      photo = cnt;
      // 다 합쳐 절반도 안 되면 우연히 번호가 겹친 것일 수 있다 — 정하지 말고 물어본다
      const sum = Object.keys(cnt).reduce((a, k) => a + cnt[k], 0);
      photoWeak = sum * 2 < items.length;
      if (!photoWeak) Object.keys(cnt).forEach((i) => on.add(Number(i)));
    }
  }
  drawFolder();
  // 골라진 게 있으면 바로 찾는다. 아무것도 못 골랐으면 사람이 고르게 둔다.
  if (items.length && on.size) return run();
}

/* ── 결과 ─────────────────────────────────────────────────────── */
const selMB = (n) => (n >= 1024 * 1024 * 1024
  ? (n / 1024 / 1024 / 1024).toFixed(1) + 'GB' : Math.round(n / 1024 / 1024) + 'MB');

async function selShow(rbox, ctx, folder, got, items) {
  const want = (items || []).map((it) => it.name);
  const ups = (items || []).filter((it) => it.file || it.entry);   // 올릴 수 있는 것(알맹이가 있는 것)
  // 이름만 붙여넣은 경우(ups 가 아예 0)는 원래 그런 것이라 넘어간다.
  // 몇 장만 알맹이가 없는 건 다른 얘기다 — 그건 읽다 만 것이니 알려줘야 한다
  const noBody = ups.length ? (items || []).filter((it) => !it.file && !it.entry).map((it) => it.name) : [];
  const { hit, miss, dup, alt } = selMatch(want, got.files);
  // 같은 사진 확인 — JPG 알맹이가 있고 찾은 RAW 가 있을 때 (대표 12/23 4127)
  const vOn = !!(ups.length && hit.length);
  // 이름만 왔는데(JPG 알맹이 없음) 이름이 같은 RAW 가 여럿인 사진 — 어느 쪽인지 못 가린다
  const ambig = ups.length ? 0 : hit.filter((f) => alt[selBase(f.name).toLowerCase()]).length;
  if (!selRoots) selRoots = await selLoadRoots();
  // 자동으로 넣는 것은 «YYYY 자동셀렉» 에 모은다 — 손으로 하던 «셀렉파일» 과 갈라둔다.
  // 연도는 예식 연도가 아니라 셀렉한 시점이다. 해가 바뀌면 저절로 다음 해 폴더를 쓴다.
  const thisYear = new Date().getFullYear() + ' 자동셀렉';
  const roots = [ '/' + thisYear ].concat((selRoots || []).filter((p) => p !== '/' + thisYear));
  /* 넣을 폴더 이름 앞에 번호를 붙인다 (대표 2026-09-02 «4자리로 하자 0001 이렇게»).
     ⚠ 그 폴더 안을 실제로 세어 다음 번호를 정한다. 못 세면(드롭박스가 늦거나 막히면)
       번호 없이 간다 — 번호 때문에 셀렉이 막히면 안 된다 */
  let baseName = selDestName(ctx.date, ctx.folder, ctx.b && ctx.b.contractor_name);
  const num = await selNumFor('/' + thisYear);
  const name = num ? selWithNum(num, baseName) : baseName;
  const bytes = ups.reduce((s, it) => s + ((it.file && it.file.size) || 0), 0);

  rbox.innerHTML =
    '<div class="sel-nums">'
    + '<div class="sel-num ok"><b>' + hit.length + '</b><span>찾음</span></div>'
    + '<div class="sel-num' + (miss.length ? ' bad' : '') + '"><b>' + miss.length + '</b><span>못 찾음</span></div>'
    + '<div class="sel-num' + (dup.length ? ' warn' : '') + '"><b>' + dup.length + '</b><span>중복</span></div>'
    + '</div>'
    + (miss.length
        ? '<div class="sel-miss-box"><b>못 찾은 사진 ' + miss.length + '장</b>'
          + '<div class="sel-names">' + miss.map((n) => '<code>' + esc(n) + '</code>').join('') + '</div>'
          + '<p class="dbx-msg">이름이 바뀌었거나, 다른 예식 폴더일 수 있습니다. 위에서 예식 폴더를 바꿔 보세요.</p></div>'
        : '')
    + (dup.length
        ? '<p class="dbx-msg">같은 사진을 두 번 고르셨습니다 — 한 번만 복사합니다: '
          + esc(dup.join(', ')) + '</p>'
        : '')
    + (hit.length
        ? '<details class="sel-hits"><summary>찾은 ' + hit.length + '장 보기</summary>'
          + '<div class="sel-names">' + hit.map((f) => '<code>' + esc(f.name) + '</code>').join('') + '</div></details>'
        : '')
    + ((hit.length || ups.length)
        ? '<div class="sel-dest-box">'
          + '<div class="sel-row"><span class="sel-lab">넣을 곳</span>'
          + '<select class="sel-sel sel-root">' + roots.map((p, i) =>
              '<option value="' + esc(p) + '"' + (i === 0 ? ' selected' : '') + '>' + esc(p) + '</option>').join('')
          + '</select></div>'
          + '<input type="text" class="sel-dest sel-name" value="' + esc(name) + '" />'
          + '<p class="dbx-msg sel-plan">이 폴더를 새로 만들고 '
          + (ups.length ? '<b>신부 JPG ' + ups.length + '장</b>' + (bytes ? ' (' + selMB(bytes) + ')' : '') : '')
          + (ups.length && hit.length ? ' 과 ' : '')
          + (hit.length ? '<b class="sel-plan-raw">RAW ' + hit.length + '장</b>' : '')
          + ' 을 넣습니다.'
          /* ⚠ 번호를 못 붙였으면 **말해준다.** 2026-09-02~03 에 조용히 안 붙고 있었는데
               아무 표시가 없어 대표가 물어보실 때까지 몰랐다. 조용히 넘어가면 안 된다 */
          + (num ? '' : '<br /><b class="sel-warn">번호를 붙이지 못했습니다</b> — 드롭박스를 못 읽었습니다. 폴더 이름 앞에 손으로 붙여주세요.')
          + '</p>'
          // 이름은 왔는데 알맹이가 안 온 것 — 그대로 두면 «올렸습니다» 라고 하면서
          // 조용히 그 수만큼 모자라게 들어간다 (대표 신고 2026-08-24: RAW 40 · JPG 38)
          + (ups.length && noBody.length
              ? '<p class="dbx-msg sel-nobody">⚠ ' + noBody.length + '장은 <b>알맹이가 안 와서 못 올립니다</b> — '
                + esc(noBody.slice(0, 8).join(', '))
                + (noBody.length > 8 ? ' 외 ' + (noBody.length - 8) + '장' : '')
                + '<br />폴더를 다시 끌어다 놓거나 [파일 고르기] 로 다시 골라주세요. '
                + 'RAW 는 이름만으로 찾으니 그대로 들어갑니다.</p>'
              : '')
          + (vOn ? '<div class="sel-verify"><p class="dbx-msg sel-vstat">같은 사진인지 확인하는 중…</p></div>' : '')
          + (ambig ? '<p class="dbx-msg sel-warn">⚠ 이름이 같은 RAW 가 여럿인 사진 ' + ambig
              + '장 — JPG 파일 없이 이름만 와서 어느 쪽이 맞는지 확인하지 못했어요. 넣은 뒤 폴더를 열어 확인해 주세요.</p>' : '')
          + '<button type="button" class="btn-sm primary sel-copy">업로드 &amp; 복사</button>'
          + '<div class="sel-bar" hidden><i></i></div>'
          + '<p class="dbx-msg sel-stat"></p></div>'
        : '<p class="dbx-msg err">넣을 게 없습니다.</p>');

  const cp = rbox.querySelector('.sel-copy');
  if (!cp) return;
  cp.addEventListener('click', async () => {
    const dest = rbox.querySelector('.sel-root').value + '/' + rbox.querySelector('.sel-name').value.trim();
    const stat = rbox.querySelector('.sel-stat');
    const bar = rbox.querySelector('.sel-bar');
    const fill = bar && bar.querySelector('i');
    cp.disabled = true;
    if (bar) bar.hidden = false;
    const prog = (a, b) => { if (fill) fill.style.width = Math.round((a / Math.max(b, 1)) * 100) + '%'; };

    // ① 신부가 보낸 JPG 를 올린다 — 대표 PC 에서 드롭박스로 곧장 간다
    let upDone = 0, warn = '';
    if (ups.length) {
      const r = await selUpload(dest, ups, (a, bad) => {
        upDone = a; prog(a + (bad || 0), ups.length);
        stat.textContent = '신부 JPG 올리는 중… ' + a + ' / ' + ups.length
          + (bad ? '  (못 올린 것 ' + bad + ')' : '');
      });
      if (r.stopped) {
        cp.disabled = false; if (bar) bar.hidden = true;
        stat.innerHTML = '<span class="err">' + esc(r.stopped) + '</span>'; return;
      }
      upDone = r.done;
      // 못 올린 게 있으면 마지막까지 들고 간다 — 끝났다는 말에 묻히면 안 된다
      if (r.failed.length) {
        // 못 올린 것만 새 자리를 받아 한 번 더. 낱장 재시도(세 번)로도 안 되면 여기로 온다
        const again = ups.filter((it) => r.failed.some((f) => f.name === it.name));
        stat.textContent = '못 올린 ' + again.length + '장을 다시 올리는 중…';
        const r2 = await selUpload(dest, again, (a) => {
          stat.textContent = '다시 올리는 중… ' + a + ' / ' + again.length;
        });
        upDone += r2.done;
        if (r2.failed.length) {
          // 왜 안 올라갔는지 같이 적는다 — 이유를 모르면 손쓸 데가 없다 (2026-08-24)
          const why = {};
          r2.failed.forEach((f) => { (why[f.why] = why[f.why] || []).push(f.name); });
          warn = '<br /><span class="err">' + r2.failed.length + '장을 못 올렸습니다.<br />'
            + Object.keys(why).map((k) => esc(k) + ' — ' + esc(why[k].slice(0, 8).join(', '))
                + (why[k].length > 8 ? ' 외 ' + (why[k].length - 8) + '장' : '')).join('<br />')
            + '<br />드롭박스에서 확인하고 그것만 직접 올려주세요.</span>';
        }
      }
    }

    // ② 찾은 RAW 를 복사한다
    if (!hit.length) {
      if (upDone) await sb.rpc('admin_dbx_up_log',
        { p_booking_id: (ctx.b && ctx.b.id) || null, p_dest: dest, p_n: upDone });
      if (bar) bar.hidden = true;
      cp.textContent = '완료 ✓';
      stat.innerHTML = '<b class="sel-ok">✓ JPG ' + upDone + '장 올렸습니다.</b><br />'
        + '<a href="' + esc(selDbxUrl(dest)) + '" target="_blank" rel="noopener">' + esc(dest) + ' 열어보기 ↗</a>'
        + warn;
      toast('JPG ' + upDone + '장 올렸습니다');
      selNumBump();
      selRecent();
      return;
    }

    stat.textContent = 'RAW 복사하는 중… (장수가 많으면 조금 걸립니다)';
    const s = await sb.rpc('admin_dbx_copy_req',
      { p_booking_id: (ctx.b && ctx.b.id) || null, p_dest: dest, p_files: hit.map((f) => f.path) });
    if (s.error || (s.data && s.data.error)) {
      cp.disabled = false; if (bar) bar.hidden = true;
      stat.innerHTML = '<span class="err">' + esc((s.error && s.error.message) || s.data.error) + '</span>';
      return;
    }
    const args = { p_booking_id: (ctx.b && ctx.b.id) || null, p_dest: dest, p_n: s.data.n, p_up: upDone };
    let res = await dbxWait('admin_dbx_copy_res',
      Object.assign({ p_req: s.data.req, p_job: null }, args), 40000);
    // 장수가 많으면 드롭박스가 뒤에서 처리한다 — 다 될 때까지 물어본다(최대 3분)
    const until = Date.now() + 180000;
    while (res.again && Date.now() < until) {
      await new Promise((x) => setTimeout(x, 1500));
      stat.textContent = 'RAW 복사하는 중… 드롭박스가 처리하고 있습니다';
      res = await dbxWait('admin_dbx_copy_res',
        Object.assign({ p_req: res.again, p_job: res.job }, args), 60000);
    }
    if (res.again) res = { error: '복사가 아직 진행 중입니다. 잠시 후 드롭박스에서 확인해 주세요.' };
    if (bar) bar.hidden = true;
    if (res.error) { cp.disabled = false; stat.innerHTML = '<span class="err">' + esc(res.error) + '</span>'; return; }
    // 드롭박스가 장마다 결과를 주는데, 일부만 실패해도 예전엔 다 됐다고 말했다
    if (res.failed) {
      warn += '<br /><span class="err">RAW ' + res.failed + '장은 복사되지 않았습니다'
        + (res.why ? ' (' + esc(res.why) + ')' : '')
        + '<br />폴더를 열어 확인하고 그것만 다시 해주세요.</span>';
    }
    // 셀렉은 기본 40장이라 JPG 와 RAW 수가 같아야 한다 (대표 2026-08-24).
    // 어긋나면 어딘가 빠진 것이니 «넣었습니다» 로 끝내지 않고 짚어준다
    if (upDone && res.n && upDone !== res.n) {
      warn += '<br /><span class="err">⚠ JPG ' + upDone + '장 · RAW ' + res.n
        + '장 — <b>' + Math.abs(upDone - res.n) + '장이 어긋납니다.</b>'
        + '<br />셀렉은 짝이 맞아야 합니다. 폴더를 열어 모자란 쪽을 채워주세요.</span>';
    }
    stat.innerHTML = '<b class="sel-ok">✓ '
      + (upDone ? 'JPG ' + upDone + '장 + ' : '') + 'RAW ' + res.n + '장 넣었습니다.</b><br />'
      + '<a href="' + esc(selDbxUrl(res.dest)) + '" target="_blank" rel="noopener">' + esc(res.dest) + ' 열어보기 ↗</a>'
      + warn;
    cp.textContent = '완료 ✓';
    toast((upDone ? upDone + '장 올리고 ' : '') + res.n + '장 복사했습니다');
    selNumBump();
    selRecent();
  });
  if (vOn) await selVerifyShow(rbox, cp, items, hit, alt);
}

/* 신부가 보낸 JPG 올리기.
   파일은 우리 서버를 거치지 않는다 — 서버는 '이 경로에만 쓸 수 있는' 임시 링크만 내주고,
   알맹이는 대표 PC 에서 드롭박스로 곧장 간다. 한 번에 8장씩 받는다(그 이상은 드롭박스가 막는다). */
async function selUpload(dest, items, onProg, reqUp) {
  const failed = [];      // 못 올린 것들 (이름)
  let done = 0;
  let stop = '';          // 아예 더 갈 수 없는 사정(연결 끊김 등)

  for (let i = 0; i < items.length && !stop; i += 8) {
    const part = items.slice(i, i + 8);
    // 링크 받기 — 한 번 어긋나면 한 번 더 해본다(드롭박스가 잠깐 막을 때가 있다)
    let got = null;
    for (let tryN = 0; tryN < 2 && !got; tryN++) {
      if (tryN) await new Promise((x) => setTimeout(x, 1500));
      const r = reqUp ? await reqUp(part.map((x) => x.name)) : await sb.rpc('admin_dbx_up_req', { p_dest: dest, p_names: part.map((x) => x.name) });
      if (r.error) { if (tryN) stop = r.error.message; continue; }
      if (r.data && r.data.error) { stop = r.data.error; break; }   // 경로가 막힌 것 — 다시 해도 소용없다
      const res = await dbxWait('admin_dbx_up_res', { p_reqs: r.data.reqs }, 40000);
      if (res && res.links) got = res;
      else if (tryN) stop = (res && res.error) || '드롭박스가 응답하지 않습니다.';
    }
    if (!got) {
      // 이 묶음은 건너뛴다. 뒤는 계속 올린다 — 통째로 그만두면 «올라가다 말고» 가 된다
      part.forEach((it) => failed.push({ name: it.name, why: '올릴 자리를 못 받았습니다' }));
      continue;
    }

    const byName = {};
    (got.links || []).forEach((l) => { byName[l.name] = l; });
    // 한 묶음 안에서는 넷씩만 동시에 — 한꺼번에 여덟이면 회선이 막혀 더 느려진다
    for (let k = 0; k < part.length; k += 4) {
      await Promise.all(part.slice(k, k + 4).map(async (it) => {
        const l = byName[it.name];
        if (!l || !l.url) { failed.push({ name: it.name, why: (l && l.error) || '올릴 자리를 못 받았습니다' }); return; }
        let blob = null;
        try { blob = await selFile(it); } catch (e) { blob = null; }
        if (!blob) { failed.push({ name: it.name, why: '파일을 읽지 못했습니다' }); return; }
        // 한 장씩 세 번까지 다시 해본다. 예전엔 한 번 어긋나면 그걸로 끝이라
        // 매번 몇 장씩 남아 대표가 손으로 다시 눌러야 했다 (2026-08-24)
        let why = '';
        for (let tryN = 0; tryN < 3; tryN++) {
          if (tryN) await new Promise((x) => setTimeout(x, 800 * tryN));
          try {
            const up = await fetch(l.url, { method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
            if (up.ok) { done++; why = ''; break; }
            why = '드롭박스가 거절했습니다 (' + up.status + ')';
            // 400대는 다시 해도 같은 답이 온다. 429(너무 잦음)만 예외로 다시 해본다
            if (up.status >= 400 && up.status < 500 && up.status !== 429) break;
          } catch (e) { why = '올리는 도중 연결이 끊겼습니다'; }
        }
        if (why) failed.push({ name: it.name, why: why });
        if (onProg) onProg(done, failed.length);
      }));
    }
  }
  return { done: done, failed: failed, stopped: stop };
}

async function selLoadRoots() {
  const r = await sb.rpc('admin_dbx_roots_req');
  if (r.error || !r.data || r.data.error) return [];
  const res = await dbxWait('admin_dbx_roots_res', { p_req: r.data.req });
  return (res && res.roots) || [];
}

// 최근에 복사한 것 — 뭘 이미 했는지 한눈에
async function selRecent() {
  const el = $('selLog');
  if (!el) return;
  const { data } = await sb.rpc('admin_dbx_copy_recent');
  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="sel-log"><h3>최근에 복사한 것</h3>'
    + rows.map((x) => {
        // 셀렉은 기본 40장이라 JPG 와 RAW 수가 같아야 한다 (대표 2026-08-24).
        // 어긋난 줄은 붉게 짚어준다 — 251129 ○○○ 건이 JPG 38 · RAW 40 으로
        // 조용히 지나갔다. 목록에서 눈에 띄었으면 바로 알았을 것이다
        const odd = x.up && x.n && Number(x.up) !== Number(x.n);
        return '<div class="sel-log-row' + (odd ? ' odd' : '') + '"><span class="sel-log-n">'
          + (x.up ? 'JPG ' + x.up + (x.n ? ' + RAW ' + x.n : '') : x.n + '장')
          + (odd ? '<em title="JPG 와 RAW 수가 다릅니다">⚠ ' + Math.abs(x.up - x.n) + '장 차이</em>' : '')
          + '</span>'
          + '<a href="' + esc(selDbxUrl(x.dest)) + '" target="_blank" rel="noopener">' + esc(x.dest) + '</a>'
          + '<small>' + esc(fmtDateTime(x.at)) + '</small></div>';
      }).join('')
    + '</div>';
}

// 예약 상세의 버튼 — 전용 탭으로 넘겨준다
function dbxSelect(b) {
  const t = document.querySelector('.dtab[data-tab="select"]');
  if (t) t.click();
  const wd = String(b.wedding_date || '').slice(0, 10);
  setTimeout(() => selOpen({ b: b, date: wd, folder: '' }, []), 0);
}

/* ===== 드롭박스에서 신부에게 공유 =====
   앱 권한이 '읽기 + 공유 링크 만들기' 뿐이라 여기서 파일이 지워질 일은 없다.
   pg_net 이 비동기라 '요청 → 잠깐 기다렸다 꺼내기' 두 단계로 돈다. */
const dbxPicked = {};   // { 예약id: {path, name} } — 공유할 때 고른 예식 폴더

async function dbxWait(fn, args, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 600));
    const { data, error } = await sb.rpc(fn, args);
    if (error) return { error: error.message };
    if (!data || !data.pending) return data || {};
  }
  return { error: '드롭박스가 응답하지 않습니다. 잠시 후 다시 눌러주세요.' };
}

async function dbxShare(b, btn, box, input) {
  if (!box) return;
  const say = (h) => { box.innerHTML = h; };
  const pick = (sel) => box.querySelector(sel);
  btn.disabled = true;
  say('<p class="dbx-msg">드롭박스에서 폴더를 찾는 중…</p>');

  const start = await sb.rpc('admin_dbx_list_req', { p_booking_id: b.id });
  if (start.error) { say('<p class="dbx-msg err">' + esc(start.error.message) + '</p>'); btn.disabled = false; return; }
  if (start.data && start.data.error) { say('<p class="dbx-msg err">' + esc(start.data.error) + '</p>'); btn.disabled = false; return; }

  const list = await dbxWait('admin_dbx_list_res', { p_req: start.data.req });
  btn.disabled = false;
  if (list.error) { say('<p class="dbx-msg err">' + esc(list.error) + '</p>'); return; }
  if (list.missing) {
    say('<p class="dbx-msg err">드롭박스에 <b>' + esc(start.data.path) + '</b> 폴더가 없습니다.<br />아직 백업 전이거나 날짜 폴더 이름이 다릅니다.</p>');
    return;
  }
  const folders = list.folders || [];
  if (!folders.length) { say('<p class="dbx-msg err">그날 폴더 안에 예식 폴더가 없습니다.</p>'); return; }

  // 계약자·신부 이름이 들어간 폴더를 먼저 고른다
  const names = [b.contractor_name, b.bride_name].filter(Boolean);
  const hit = folders.findIndex((f) => names.some((n) => String(f.name).includes(n)));
  const sel = hit >= 0 ? hit : 0;

  /* 2인 촬영인데 이름이 든 폴더가 따로 둘 이상이면 «합치기» 를 권한다 (2026-11-18)
     한 예약에는 링크가 하나뿐이라, 메인·서브 폴더가 떨어져 있으면 한쪽만 신부에게 간다.
     대표 «그 해당날짜에 폴더를 만들어서 메인 서브 촬영 폴더를 거기로 옮긴뒤 링크를 만들어 보내는건» → «로직으로».
     ⚠ 폴더를 옮기기만 한다 — 지우는 것은 없다. 서버가 그 예식 날짜 폴더 바로 밑만 허락한다. */
  const nfcS = (s) => { try { return String(s == null ? '' : s).normalize('NFC'); } catch (e) { return String(s == null ? '' : s); } };
  const who3 = [b.contractor_name, b.bride_name, b.groom_name].filter(Boolean).map(nfcS);
  const matches = folders.filter((f) => who3.some((n) => nfcS(f.name).includes(n)));
  const canMerge = b.photographer === '2인 촬영' && matches.length >= 2 && matches.length <= 4;
  const ymd = String(b.wedding_date || '').slice(2, 10).replace(/-/g, '');
  const whoNew = [b.bride_name, b.groom_name].filter(Boolean);
  if (!whoNew.length && b.contractor_name) whoNew.push(b.contractor_name);
  const newName = nfcS((ymd + ' ' + whoNew.join(' ')).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim());
  // 새 폴더 이름과 같은 폴더가 이미 있으면(앞서 만들다 끊긴 경우·메인 폴더 이름이 같은 경우) 그 안으로 옮긴다
  const mergeInto = matches.find((f) => nfcS(f.name) === newName) || null;

  say('<p class="dbx-msg">어느 폴더를 보낼까요?</p>'
    + '<div class="dbx-list">' + folders.map((f, i) =>
        '<label class="dbx-item"><input type="radio" name="dbxPick" value="' + i + '"' + (i === sel ? ' checked' : '') + ' />'
        + '<span>' + esc(f.name) + '</span></label>').join('') + '</div>'
    + (canMerge
        ? '<div class="dbx-merge-box"><p class="dbx-msg err">⚠ 2인 촬영인데 이름이 든 폴더가 <b>' + matches.length
          + '개</b> 따로 있습니다. 하나만 보내면 나머지 작가의 사진이 빠집니다.</p>'
          + '<button type="button" class="btn-sm primary dbx-merge">📁 한 폴더로 합쳐서 링크 만들기</button></div>'
        : '')
    + '<button type="button" class="btn-sm primary dbx-go">이 폴더로 공유 링크 만들기</button>'
    + '<p class="dbx-msg dbx-stat"></p>');

  const go = pick('.dbx-go');
  if (!go) return;

  // 고른 폴더로 공유 링크를 만들어 예약에 저장하고, 카톡 보내기 단추를 보여 준다
  const makeLink = async (f, goBtn) => {
    dbxPicked[b.id] = f;
    if (goBtn) goBtn.disabled = true;
    pick('.dbx-stat').textContent = '공유 링크를 만드는 중…';
    const s = await sb.rpc('admin_dbx_share_req', { p_booking_id: b.id, p_path: f.path });
    if (s.error || (s.data && s.data.error)) {
      pick('.dbx-stat').textContent = (s.error && s.error.message) || s.data.error; if (goBtn) goBtn.disabled = false; return;
    }
    let res = await dbxWait('admin_dbx_share_res', { p_req: s.data.req, p_booking_id: b.id, p_path: f.path });
    // 이미 공유 링크가 있는 폴더면 서버가 기존 링크를 물어본다 — 그 답을 이어서 기다린다
    if (res.relist) {
      res = await dbxWait('admin_dbx_share_res', { p_req: res.relist, p_booking_id: b.id, p_path: f.path });
    }
    if (goBtn) goBtn.disabled = false;
    if (res.error) { pick('.dbx-stat').textContent = res.error; return; }
    b.download_link = res.url;
    const i = allBookings.findIndex((x) => x.id === b.id);
    if (i >= 0) allBookings[i].download_link = res.url;
    if (input) input.value = res.url;
    const sent = !!(b.alimtalk_sent && b.alimtalk_sent.E);
    say('<p class="dbx-msg ok">✓ 공유 링크를 만들어 저장했습니다.</p>'
      + '<p class="dbx-url">' + esc(res.url) + '</p>'
      + '<div class="dbx-done">'
      + '<a class="btn-sm" href="' + esc(res.url) + '" target="_blank" rel="noopener">링크 열어보기 ↗</a>'
      + '<button type="button" class="btn-sm btn-kakao-sm dbx-atk">'
      + (sent ? '카톡 다시 보내기' : '📨 신부에게 카톡 보내기') + '</button>'
      + '</div>'
      + '<p class="dbx-msg dbx-stat2"></p>');
    const atk = pick('.dbx-atk');
    if (atk) atk.addEventListener('click', async () => {
      atk.disabled = true;
      const before = atk.textContent;
      atk.textContent = '보내는 중…';
      const { error } = await sb.rpc('admin_send_alimtalk', { p_booking_id: b.id, p_template: 'E' });
      if (error) {
        atk.disabled = false; atk.textContent = before;
        const st = pick('.dbx-stat2'); if (st) st.textContent = '발송 실패: ' + error.message;
        return;
      }
      atk.textContent = '보냈습니다 ✓';
      b.alimtalk_sent = Object.assign({}, b.alimtalk_sent, { E: new Date().toISOString() });
      const i = allBookings.findIndex((x) => x.id === b.id);
      if (i >= 0) allBookings[i] = b;
      toast(esc(b.contractor_name || '') + '님께 보냈습니다');
      // 보내고 나면 '다운로드 링크' 목록에서 빠져야 한다
      renderDashboard();
    });
  };

  go.addEventListener('click', async () => {
    const idx = Number((pick('input[name="dbxPick"]:checked') || {}).value || 0);
    await makeLink(folders[idx], go);
  });

  // 합치기 — ① 새 폴더 ② 옮기기 ③ 그 폴더로 링크. 누르기 전에 무엇을 옮기는지 먼저 보여 준다
  const mergeBtn = pick('.dbx-merge');
  if (mergeBtn) mergeBtn.addEventListener('click', () => {
    const moving = mergeInto ? matches.filter((f) => f !== mergeInto) : matches;
    say('<p class="dbx-msg">' + (mergeInto
        ? '<b>' + esc(mergeInto.name) + '</b> 폴더 안으로'
        : '그날 폴더에 새 폴더 <b>' + esc(newName) + '</b> 를 만들고 그 안으로')
      + ' 아래 폴더를 옮긴 뒤, 그 폴더로 공유 링크를 만듭니다.</p>'
      + '<div class="dbx-list">' + moving.map((f) => '<div class="dbx-item static"><span>' + esc(f.name) + '</span></div>').join('') + '</div>'
      + '<p class="dbx-msg">파일은 지워지지 않고 폴더 위치만 바뀝니다. 이미 보낸 링크도 그대로 열립니다.</p>'
      + '<div class="dbx-done">'
      + '<button type="button" class="btn-sm primary dbx-merge-go">옮기고 링크 만들기</button>'
      + '<button type="button" class="btn-sm dbx-merge-cancel">취소</button></div>'
      + '<p class="dbx-msg dbx-stat"></p>');
    const mgo = pick('.dbx-merge-go');
    const mno = pick('.dbx-merge-cancel');
    if (mno) mno.addEventListener('click', () => dbxShare(b, btn, box, input));
    if (!mgo) return;
    mgo.addEventListener('click', async () => {
      const stat = pick('.dbx-stat');
      const info = (m) => { stat.className = 'dbx-msg dbx-stat'; stat.textContent = m; };
      const stop = (m) => { stat.className = 'dbx-msg dbx-stat err'; stat.textContent = m; mgo.disabled = false; if (mno) mno.disabled = false; };
      mgo.disabled = true; if (mno) mno.disabled = true;

      // ① 새 폴더 (이미 같은 이름의 폴더가 있으면 만들지 않는다)
      let parentPath;
      if (mergeInto) parentPath = mergeInto.path;
      else {
        info('① 새 폴더를 만드는 중…');
        const mk = await sb.rpc('admin_dbx_mkdir_req', { p_booking_id: b.id, p_name: newName });
        if (mk.error || (mk.data && mk.data.error)) return stop((mk.error && mk.error.message) || mk.data.error);
        const mr = await dbxWait('admin_dbx_mkdir_res', { p_req: mk.data.req, p_path: mk.data.path });
        if (mr.error) return stop(mr.error);
        parentPath = mr.path;
      }

      // ② 폴더 옮기기 — 장수가 많으면 드롭박스가 뒤에서 처리한다. 다 될 때까지 물어본다(최대 3분)
      info('② 폴더를 옮기는 중…');
      const paths = moving.map((f) => f.path);
      const mv = await sb.rpc('admin_dbx_move_req', { p_booking_id: b.id, p_parent: parentPath, p_from: paths });
      if (mv.error || (mv.data && mv.data.error)) return stop((mv.error && mv.error.message) || mv.data.error);
      const args = { p_booking_id: b.id, p_parent: parentPath, p_from: paths };
      let mres = await dbxWait('admin_dbx_move_res', Object.assign({ p_req: mv.data.req, p_job: null }, args), 40000);
      const until = Date.now() + 180000;
      while (mres.again && Date.now() < until) {
        await new Promise((x) => setTimeout(x, 1500));
        mres = await dbxWait('admin_dbx_move_res', Object.assign({ p_req: mres.again, p_job: mres.job }, args), 60000);
      }
      if (mres.again) return stop('아직 옮기는 중입니다. 잠시 후 드롭박스에서 확인한 뒤 처음부터 다시 눌러 주세요.');
      if (mres.error) return stop(mres.error);
      let movedN = mres.ok;
      if (mres.failed) {
        /* 드롭박스가 «internal_error» 로 끝맺어도 실제로는 옮겨져 있는 일이 있다 (2026-11-18 첫 실제 실행 —
           두 폴더가 다 옮겨졌는데 응답은 둘 다 internal_error). 드롭박스 설명서가 이 오류를
           «됐는지 직접 확인하라» 는 뜻으로 적어 둔다. 멈추기 전에 서버가 드롭박스를 읽어 확인한다.
           새 폴더 안에 있고 그날 폴더 바로 밑에는 없는 것만 «옮겨짐» 으로 센다. */
        const failMsg = (n) => n + '개 폴더를 옮기지 못했습니다' + (mres.why ? ' (' + mres.why + ')' : '')
          + ' — 드롭박스에서 폴더를 확인한 뒤 처음부터 다시 눌러 주세요.';
        info('드롭박스가 오류라고 알렸습니다 — 폴더가 옮겨졌는지 직접 확인하는 중…');
        const vq = await sb.rpc('admin_dbx_move_verify_req', { p_booking_id: b.id, p_parent: parentPath });
        if (vq.error || (vq.data && vq.data.error)) return stop(failMsg(mres.failed));
        const vr = await dbxWait('admin_dbx_move_verify_res',
          { p_req_parent: vq.data.req_parent, p_req_day: vq.data.req_day, p_booking_id: b.id, p_parent: parentPath, p_from: paths }, 40000);
        if (vr.error || !vr.done || vr.failed) return stop(failMsg(vr.failed || mres.failed));
        movedN = vr.ok;
      }
      toast('폴더 ' + movedN + '개를 옮겼습니다');

      // ③ 그 폴더로 공유 링크 — 이미 폴더에 걸린 옛 링크가 있으면 그것을 쓴다
      info('③ 공유 링크를 만드는 중…');
      await makeLink({ name: mergeInto ? mergeInto.name : newName, path: parentPath }, null);
    });
  });
}

/* ===== 클래리티 — 손님이 어디서 막혔나 =====
   우리 자체 집계는 '몇 명이 왔나'를 보여주고, 이건 '와서 어땠나'를 보여준다.
   매일 한 번 받아 쌓는다(클래리티 API 는 최근 3일치만 내주고 하루 10번 제한). */
const clSec = (s) => {
  const n = Number(s) || 0;
  return n >= 60 ? Math.floor(n / 60) + '분 ' + (n % 60) + '초' : n + '초';
};
function clarityHtml(d) {
  const L = d && d.latest;
  if (!L) {
    return '<div class="dash-card"><div class="dash-card-head"><h3>방문자 행동 <small>(클래리티)</small></h3></div>'
      + '<p class="dash-empty">아직 받아온 기록이 없습니다. 매일 아침 9시 30분에 하루치가 쌓입니다.</p></div>';
  }
  const md = String(L.the_date).slice(5).replace('-', '.');
  /* 며칠째 안 들어왔는지 (2026-09-04 대표 «방문자 행동이 업데이트가 안되는거 같아»).
     8/18 이후 17일을 조용히 굶었는데 아무 데서도 표가 안 났다 — 대표가 날짜를 보고 아셨다.
     이제는 화면이 먼저 말한다. 0 이면 어제 것까지 들어와 있다는 뜻이라 아무 말도 안 한다.
     ⚠ 하루치는 다음 날 아침에 들어온다. 그래서 1 부터가 «밀린 것» 이다 */
  const stale = Number(d.stale_days) || 0;
  const warn = stale >= 1
    ? '<p class="cl-stale">⚠ ' + stale + '일치가 안 들어왔습니다. '
      + '매일 아침 9시 30분에 받아 9시 40분에 쌓습니다.'
      + (d.last_error ? '<br /><small>마지막 오류 — ' + esc(d.last_error) + '</small>' : '')
      + '</p>'
    : '';
  const num = (v) => (v == null ? '-' : stNum(v));
  const card = (k, v, sub) => '<div class="st-card"><span class="st-k">' + k + '</span><strong>' + v
    + '</strong><span class="st-sub">' + (sub || '') + '</span></div>';
  // 답답함 신호 — 0이면 조용히, 있으면 눈에 띄게
  const sig = (label, cnt, pct, why) => {
    const on = Number(cnt) > 0;
    return '<div class="cl-sig' + (on ? ' on' : '') + '">'
      + '<span class="cl-sig-k">' + label + '</span>'
      + '<b>' + num(cnt) + '회</b>'
      + (on ? '<span class="cl-sig-p">세션의 ' + (Number(pct) || 0) + '%</span>' : '<span class="cl-sig-p">없음</span>')
      + '<span class="cl-sig-w">' + why + '</span></div>';
  };
  const pages = (d.pages || []).map((p) => {
    const u = String(p.url || '').replace(/^https?:\/\/[^/]+/, '') || '/';
    const top = Number((d.pages[0] || {}).visits) || 1;
    return '<div class="st-row"><span class="st-row-bar" style="width:' + Math.round((Number(p.visits) / top) * 100) + '%"></span>'
      + '<span class="st-row-k">' + esc(u) + '</span><span class="st-row-v">' + stNum(p.visits) + '</span></div>';
  }).join('');
  return '<div class="dash-card st-chart-card">'
    + '<div class="dash-card-head"><h3>방문자 행동 <small>(클래리티 · ' + esc(md) + ' 하루치)</small></h3></div>'
    + warn
    + '<div class="st-cards">'
      + card('세션', num(L.sessions), (L.bots ? '봇 ' + num(L.bots) + ' 제외 전' : ''))
      + card('순 방문자', num(L.users), '')
      + card('평균 스크롤', (L.scroll_avg == null ? '-' : L.scroll_avg + '%'), '아래까지 내려봄')
      + card('머문 시간', clSec(L.active_time), '실제로 움직인 시간')
    + '</div>'
    + '<div class="cl-sigs">'
      + sig('죽은 클릭', L.dead_cnt, L.dead_pct, '눌러도 아무 일 없는 곳을 눌렀다')
      + sig('분노 클릭', L.rage_cnt, L.rage_pct, '같은 자리를 연달아 눌렀다')
      + sig('빠른 이탈', L.quick_cnt, L.quick_pct, '들어왔다가 바로 뒤로 갔다')
      + sig('스크립트 오류', L.err_cnt, L.err_pct, '화면에서 뭔가 깨졌다')
    + '</div>'
    + (pages ? '<div class="cl-pages"><p class="cl-h">페이지별 열린 횟수 <small>(사람 수가 아니라 열린 횟수)</small></p>' + pages + '</div>' : '')
    + '<p class="st-note">클래리티는 최근 3일치만 내려주기 때문에 매일 아침 받아서 쌓습니다. '
    + '녹화 영상과 AI 요약은 클래리티 화면에서만 볼 수 있습니다.</p>'
    + '</div>';
}

async function renderClarity() {
  const box = $('clarityBox');
  if (!box) return;
  const { data, error } = await sb.rpc('admin_clarity', { p_days: 30 });
  if (error) { box.innerHTML = ''; return; }
  box.innerHTML = clarityHtml(data);
}

/* ⚠⚠ 「.st-range」 만으로 찾으면 안 된다. 화면에 그 이름이 둘이다 —
     발주 탭의 결제 거르개(.st-range.ab-paid)가 **먼저** 나와서 그쪽이 집혔다.
     그래서 7일·30일·90일이 2026-08-24(발주 탭이 생긴 날)부터 먹통이었다.
     대표 2026-09-05 «7일 30일 90일 안바뀌는거같은데?» — 열이틀 동안 아무도 몰랐다.
     제 상자 안에서만 찾는다 (CLAUDE.md 「자잘하지만 매번 걸리는 것」). */
const stRange = document.querySelector('#tab-stats .st-range');
if (stRange) {
  stRange.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-days]');
    if (!b) return;
    statsDays = parseInt(b.dataset.days, 10) || 7;
    stRange.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    statsLoaded = false;
    renderStats();
  });
}




/* ===== 배정 이력·점검 =====
   작가 배정은 사라지면 안 되는 데이터라, 바뀔 때마다 이전 값을 남기고(트리거)
   매시간 배정 수를 점검해 줄어들면 대표 폰으로 알림이 간다. 여기서는 그 결과를 본다. */
/* ⚠ booking_cancelled·booking_restored 는 배정 칸이 아니라 **예식 상태**가 바뀐 줄이다
     (대표 2026-09-16 «예식 취소로 배정이 취소된건 배정이력에 반영이 안되네»).
     예식이 취소되면 배정 칸은 그대로인데 위 「작가 배정됨」 카드는 하나 준다
     (그 카드는 취소를 뺀 앞으로의 예식만 센다). 숫자가 왜 줄었는지 여기 적혀야 안다.
     ⚠ 폰 경보는 취소로 안 울린다 — 경보는 취소·날짜와 무관한 수로 본다(20260830a) */
const AUDIT_ACT = { set: '배정', change: '작가 변경', clear: '배정 해제', booking_deleted: '예약 삭제',
  booking_cancelled: '예식 취소', booking_restored: '취소 해제' };
// 'booking' = 배정된 작가 없이 지운 예약 (admin_delete_booking 이 남긴다, 2026-12-30)
const AUDIT_FIELD = { assignee_id: '메인', sub_assignee_id: '서브', booking: '' };

/* ===== 신부님이 고르신 작가 (대표 2026-09-17 «배정때 내가 참고할 수 있게 알려줘야해») =====
   ⚠ **배정 고르개 바로 위**에 둔다 — 고르고 나서 보면 늦다.
   ⚠ 둘은 다른 것이다. 글자·색을 갈라 적는다:
     · 지정  — 돈을 받았다. **그 작가님이 촬영해야 한다**
     · 우선순위 — 무료이고 **약속이 아니다** («가능한 맞춰드립니다»). 가능하면 맞춘다
   ⚠ 막지는 않는다. 어긋날 때 한 번 물어볼 뿐이다 — 정하시는 것은 대표다 */
const pickName = (id) => {
  const s = (allStaff || []).find((x) => x.id === id);
  return s ? s.name : '(알 수 없는 작가)';
};
// 지금 고른 작가가 신부님 뜻과 맞나
function pickOk(b, staffId) {
  if (b.pick_pin) return b.pick_pin === staffId;
  const w = Array.isArray(b.pick_wish) ? b.pick_wish : [];
  return !w.length || w.indexOf(staffId) >= 0;
}
function pickLine(b) {
  if (b.pick_pin) {
    /* 접수와 동시에 그 작가로 배정된다 (대표 2026-09-17 «지정은 바로 그 작가로 배정되게 해줘»).
       그래서 「해 주세요」가 아니라 「해 두었습니다」다.
       ⚠ 대표가 다른 분으로 옮기셨거나, 이 판 이전에 들어온 예약이면 아직 아니다 — 그때는 그대로 청한다.
       ⚠ 못 하게 되었을 때 빠져나갈 길을 같이 둔다 (대표 «그 옵션을 취소도 할 수 있게 해줘») */
    const on = b.assignee_id && b.assignee_id === b.pick_pin;
    return '<p class="md-pick pin"><b>작가 지정</b> — ' + esc(pickName(b.pick_pin))
      + '<button type="button" class="md-pick-x" id="mPickCancel">지정 취소</button>'
      + '<em>' + (b.pick_fee_won ? won(b.pick_fee_won / 10000) + ' 받았습니다. ' : '')
      + (on ? '이 작가님으로 배정해 두었습니다' : '이 작가님으로 배정해 주세요') + '</em></p>';
  }
  /* 일반 → 지정으로 바꾸기 (대표 2026-12-09 «일반으로 예약했다가 작가 지정으로 바꾸고 싶은 고객은 어떻게 해?»
       → «만들어야해 배정하고 작가한테 바로 알림이가고 지정이라는것도 알려야하니까 커스텀으로 추가하는건 안되»).
     누르면 아래 상자에 고르개가 열린다. 고르고 「지정하기」 → 한 번 묻고 → admin_set_pick.
     ⚠ 취소된 예약·지난 예식에는 안 단다 (서버도 막는다) */
  const w = Array.isArray(b.pick_wish) ? b.pick_wish : [];
  const can = b.status !== '취소' && !!wDate(b) && wDate(b) >= startOfToday();
  /* 우선순위 바꾸기 (대표 2026-12-30 «그냥 관리자에서 바꾸기 하자 우선순위») — 단추가 둘이라 한 줄로 묶는다 */
  const btn = can ? '<span class="md-pick-bs"><button type="button" class="md-pick-x" id="mWishSet">우선순위 ' + (w.length ? '바꾸기' : '고르기') + '</button>'
    + '<button type="button" class="md-pick-x" id="mPickSet">지정으로 바꾸기</button></span>' : '';
  const box = can ? '<div class="md-pick-box mpw" id="mWishBox" hidden></div><div class="md-pick-box" id="mPickBox" hidden></div>' : '';
  if (!w.length) return can ? '<p class="md-pick none">작가 지정 없음' + btn + '</p>' + box : '';
  return '<p class="md-pick wish"><b>작가 우선순위</b> — '
    + w.map((id, i) => (i + 1) + '. ' + esc(pickName(id))).join(' · ')
    + '<em>무료이고 약속은 아닙니다. 가능하면 맞춰 주세요</em>' + btn + '</p>' + box;
}

/* 우선순위 바꾸기 — 누른 차례가 곧 1·2·3순위다. 다시 누르면 빠지고 뒤가 당겨진다.
   목록은 서버가 준다(admin_wish_choices): 손님 예약 폼과 같은 분들(대표 제외).
   그날 다른 촬영이 있는 분도 고를 수 있다 — 우선순위는 약속이 아니라 참고라서 까닭만 옆에 적는다.
   ⚠ 배정·금액은 안 바뀐다. 「저장」 을 눌러야 바뀐다 */
const WISH_MAX = 3;
const WISH_HINT = '원하시는 차례대로 눌러 주세요. 세 분까지 고를 수 있고, 다시 누르면 빠집니다.';
function wishBox(b, list, cur) {
  return '<p class="mpb-t">작가 우선순위</p><div class="mpb-list">'
    + list.map((s) => {
      const no = cur.indexOf(s.id) + 1;
      return `<button type="button" class="mpb-opt" data-id="${esc(s.id)}" data-no="${no || ''}" aria-pressed="${no > 0}">`
        + `<span class="mpb-nm">${esc(s.name)}${s.note ? `<i>${esc(s.note)}</i>` : ''}</span></button>`;
    }).join('') + '</div>'
    + `<p class="mpb-note" id="mWishNote">${WISH_HINT}${b.assignee_id ? ' 배정된 작가님은 그대로입니다.' : ''}</p>`
    + '<div class="mpb-acts"><button type="button" class="btn-sm btn-primary-sm" id="mWishGo" disabled>저장</button>'
    + '<button type="button" class="btn-sm mpb-no" id="mWishNo">닫기</button></div>';
}
const WISH_WHY = {
  too_many: '세 분까지 고를 수 있어요.',
  not_pickable: '우선순위로 고를 수 없는 작가님이에요.',
  pinned: '작가 지정 예약이라 우선순위를 둘 수 없어요.',
  cancelled: '취소된 예약이에요.',
  past: '지난 예식이에요.',
  no_booking: '예약을 찾지 못했어요.',
};

/* 지정으로 바꾸기 — 고르개 상자. 목록은 서버가 준다(admin_pick_choices): 손님 예약 폼과 같은 사람만,
   그날 안 되는 분은 까닭을 붙여 잠근다. ⚠ 고르는 것만으로는 아무것도 안 바뀐다 — 「지정하기」 를 눌러야 한다.
   눌러 고르는 카드로 둔다 (대표 2026-12-09 «다운 리스트 라고 하나? 저거 디자인좀 해줘») —
   아이폰 기본 고르개는 회색 알약이고, 열면 「이름 · 지정비 · 까닭」 이 길어 잘렸다.
   그날 안 되는 분은 접어 두고 몇 명인지만 보인다 (∨ 누르면 펴진다). 고를 분이 없으면 펴 둔다 */
const MPICK_HINT = '작가님을 누르면 바뀌는 것을 여기 보여 드려요.';
function pickSetBox(b, list) {
  const on = list.filter((s) => !s.why);
  const off = list.filter((s) => s.why);
  const card = (s) => `<button type="button" class="mpb-opt" data-id="${esc(s.id)}" aria-pressed="false">`
    + `<span class="mpb-nm">${esc(s.name)}${s.is_rep ? '<small>대표</small>' : ''}`
    + `${s.main ? '<i>지금 메인작가</i>' : ''}</span>`
    + `<span class="mpb-fee">지정비 ${esc(won(s.fee / 10000))}</span></button>`;
  const shut = on.length > 0;
  return '<p class="mpb-t">어느 작가님으로 지정할까요?</p>'
    + (on.length ? `<div class="mpb-list">${on.map(card).join('')}</div>`
      : '<p class="mpb-empty">그날 지정할 수 있는 작가님이 없어요.</p>')
    + (off.length
      ? `<button type="button" class="mpb-more" id="mPickMore" aria-expanded="${!shut}">`
        + `그날 안 되는 작가님 ${off.length}명 <span>${shut ? '∨' : '∧'}</span></button>`
        + `<ul class="mpb-off" id="mPickOff"${shut ? ' hidden' : ''}>`
        + off.map((s) => `<li><b>${esc(s.name)}</b><span>${esc(s.why)}</span></li>`).join('') + '</ul>'
      : '')
    + `<p class="mpb-note" id="mPickNote">${MPICK_HINT}</p>`
    + '<div class="mpb-acts"><button type="button" class="btn-sm btn-primary-sm" id="mPickGo" disabled>지정하기</button>'
    + '<button type="button" class="btn-sm mpb-no" id="mPickNo">닫기</button></div>';
}
/* 고른 분으로 바꾸면 무엇이 바뀌나 — 상자 안 글과 마지막 확인 창이 같은 말을 한다 */
function pickSetLines(b, s) {
  const fee = s.fee / 10000;
  const tot = Number(b.total_price) || 0;
  const w = Array.isArray(b.pick_wish) ? b.pick_wish : [];
  const held = !b.deposit_paid;
  return [
    `지정비 ${won(fee)}이 총액에 더해집니다 (${won(tot)} → ${won(tot + fee)})`,
    b.assignee_id === s.id ? `메인작가는 ${s.name} 작가님 그대로입니다`
      : b.assignee_id ? `메인작가가 ${pickName(b.assignee_id)} → ${s.name} 작가님으로 바뀝니다 (${pickName(b.assignee_id)} 작가님께는 배정 해제 알림)`
        : `메인작가로 ${s.name} 작가님을 배정합니다`,
    held ? '계약금 확인 전이라 작가님께는 계약금을 확인할 때 「지정 촬영」 알림이 갑니다'
      : `${s.name} 작가님께 「지정 촬영」 알림이 바로 갑니다`,
    ...(w.length ? ['작가 우선순위(' + w.map(pickName).join(' · ') + ')는 비웁니다'] : []),
  ];
}
const PICK_SET_WHY = {
  already: '이미 작가 지정 예약이에요.',
  busy: '그날 안 되는 작가님이에요.',
  is_sub: '이 예식 서브작가님이에요. 서브를 먼저 바꿔 주세요.',
  not_pickable: '지정을 받지 않는 작가님이에요.',
  cancelled: '취소된 예약이에요.',
  past: '지난 예식이에요.',
  no_booking: '예약을 찾지 못했어요.',
};

async function renderAudit() {
  const wrap = $('tab-audit');
  if (!wrap) return;
  /* 이력과 「확인했나」 를 **함께** 받는다 (대표 2026-09-10 «이거 확인하는거 사라진거 같은데»).
     전에는 확인 자료를 예약을 통째로 다시 불러올 때만 받았다. 그래서 방금 한 배정은
     이력에는 뜨는데 그 줄에 「확인 전」 이 안 붙어, 기능이 사라진 것처럼 보였다.
     ⚠ 알림이 나간 적 없는 배정에는 여전히 아무것도 안 붙인다 —
       「확인 안 함」 으로 적으면 작가가 안 한 것처럼 보인다. 물어본 적이 없는 것이다 */
  const [res, ackRes] = await Promise.all([
    sb.rpc('admin_assignment_audit', { p_days: 30 }),
    sb.rpc('admin_assign_ack'),
  ]);
  const { data, error } = res;
  if (ackRes && ackRes.data && typeof ackRes.data === 'object') assignAck = ackRes.data;
  if (error) { wrap.innerHTML = '<p class="empty">불러오지 못했습니다. (' + esc(error.message) + ')</p>'; return; }
  const d = data || {};
  const now = d.now || {};
  const last = d.last_check || {};
  const items = Array.isArray(d.items) ? d.items : [];
  const when = last.at ? fmtDateTime(last.at) : '아직 없음';

  const rows = items.length ? items.map((x) => {
    const dt = fmtDateTime(x.at);
    const wd = x.wedding_date ? ymdDot(x.wedding_date) : '';
    const risky = x.action === 'clear' || x.action === 'booking_deleted';
    /* 들어오는 줄(배정·취소 해제)은 new 칸에, 빠지는 줄(해제·삭제·예식 취소)은 old 칸에 이름이 있다.
       DB 쪽(private.log_booking_cancel_assignment)이 그 규칙으로 넣는다 */
    const who = x.field === 'booking' ? '배정 없음' : x.action === 'change' ? esc(x.old_staff_name || '-') + ' → ' + esc(x.new_staff_name || '-')
      : (x.action === 'set' || x.action === 'booking_restored') ? esc(x.new_staff_name || '-')
        : esc(x.old_staff_name || '-');
    /* 작가가 확인 눌렀나 (대표 2026-09-08 «확인을 거기 넣지 말고 배정이력에 넣어»).
       ⚠ 배정을 준 줄에만 붙인다. 해제·삭제 줄에 「확인함」이 붙으면 무엇을 확인했다는
         말인지 알 수 없다.
       ⚠ 지금 배정된 사람 기준이다. 그 뒤에 작가가 또 바뀌었으면 옛 줄에는 안 붙는다 —
         옛 줄에 붙이면 「전 작가가 확인했으니 됐다」 로 읽힌다 */
    const ak = (x.action === 'set' || x.action === 'change') ? ackOf(x.booking_id, x.field, x.new_staff_name) : null;
    const ackHtml = !ak ? ''
      : ak.ok
        ? '<span class="ackm ok">✓ 확인함<em>' + esc(ak.at || '') + '</em></span>'
        : '<span class="ackm no">확인 전</span>';
    return '<div class="au-row' + (risky ? ' risky' : '') + '">'
      + '<span class="au-at">' + esc(dt) + '</span>'
      + '<span class="au-act">' + esc(((AUDIT_FIELD[x.field] || '') + ' ' + (AUDIT_ACT[x.action] || x.action)).trim()) + '</span>'
      + '<span class="au-who">' + who + ackHtml + '</span>'
      + '<span class="au-bk">' + esc(x.contractor_name || '-') + (wd ? ' · ' + esc(wd) : '') + '</span>'
      + '</div>';
  }).join('') : '<p class="empty">최근 30일 안에 배정이 바뀐 적이 없습니다.</p>';

  wrap.innerHTML =
    '<div class="st-cards">'
    + '<div class="st-card"><span class="st-k">앞으로 예식</span><strong>' + (now.upcoming_total || 0) + '</strong><span class="st-sub">취소 제외</span></div>'
    + '<div class="st-card"><span class="st-k">작가 배정됨</span><strong>' + (now.upcoming_assigned || 0) + '</strong><span class="st-sub">메인 기준</span></div>'
    + '<div class="st-card"><span class="st-k">2주 내 미배정</span><strong>' + (now.unassigned_soon || 0) + '</strong><span class="st-sub">배정 필요</span></div>'
    + '</div>'
    + '<p class="st-note">매시간 자동 점검합니다. 배정 수가 줄어들면 대표님 폰으로 바로 알림이 갑니다. 마지막 점검: ' + esc(when) + '</p>'
    + '<div class="dash-card st-chart-card"><div class="dash-card-head"><h3>배정 변경 이력 <small>(최근 30일 · 최대 100건)</small></h3></div>'
    + '<div class="au-list">' + rows + '</div></div>';
}

/* ===== 작가 평가 (촬영 후 설문) =====
   응답은 대표만 열람. 작가에게 자동으로 가지 않으며, 필요할 때 [공유] 로 대표가 직접 보낸다. */
const ARRIVAL_TXT = { ontime: '제시간', late_small: '조금 늦음', late_big: '많이 늦음' };
// 점수는 10점 만점. 별은 5칸으로 줄여 그리고(÷2), 정확한 값은 옆에 숫자로 적는다
const FB_LOW = 6;                       // 이 점수 이하면 눈에 띄게 표시
// 응답이 두어 건뿐이면 한 사람 답에 점수가 크게 흔들린다 — 곧이곧대로 보지 않게 표시한다.
// 날짜 조회(dcStar)와 통계 화면이 함께 쓴다
const FB_THIN = 3;
// 응답률이 이보다 낮으면 눈에 띄게 — 설문이 제대로 나갔는지부터 봐야 한다
const FB_RATE_LOW = 20;
const stars = (n) => { const k = Math.max(0, Math.min(5, Math.round((Number(n) || 0) / 2)));
  return '★★★★★'.slice(0, k) + '☆☆☆☆☆'.slice(0, 5 - k); };
const avg1 = (v) => (v == null ? '-' : Number(v).toFixed(1));
let fbDays = 90;         // 응답 조회 기간 (기본 3개월)
let fbStaff = null;      // 특정 작가만 보기
let fbPendAll = false;   // '설문 안 온 예식'을 2주 이전까지 펼쳤는지
let fbPendOpen = false;  // '설문 안 온 예식' 카드를 폈는지 (기본 접힘)
let fbPage = 0;          // 받은 응답 페이지 (0부터)
const FB_PER = 10;       // 한 페이지에 보여줄 응답 수 (대표 2026-09-15 «10개씩 페이지 네이션 해줘 30개는 너무 길어»)
const fbRangeLabel = () => (fbDays >= 3650 ? '전체 기간' : fbDays >= 365 ? '최근 1년' : '최근 3개월');

/* ===== 작가 감점 (대표 요청 2026-08-28) =====
   설문 점수와 달리 **우리가 매기는 것**이다.
     취소 : 예식이 코앞일수록 무겁게. 1개월 지나면 소멸
     지각 : 설문 평균에서 빼내 절대 감점으로. 1년간 무지각이면 통째로 리셋
   ⚠ 면제(waived)는 지우지 않는다 — 무슨 일이 있었는지는 남고 점수만 빼 준다.
   ⚠ 지각은 설문으로만 알 수 있는데 응답률이 25% 다. 대표가 직접 넣을 수 있어야 한다 ===== */
const PEN_LABEL = {
  cancel: { m1: '취소 · 1개월 전', w2: '취소 · 2주 전', w1: '취소 · 1주 전' },
  late: { small: '지각 · 조금(10분 이내)', big: '지각 · 많이(10분 넘게)' },
};
const penName = (k, g) => (PEN_LABEL[k] && PEN_LABEL[k][g]) || (k + '/' + g);
let penOpen = false;

function penaltyCard() {
  const sum = penaltyData.sum || {};
  const rows = penaltyData.rows || [];

  // 지금 감점이 있는 작가만 위에 모아 보여준다
  const now = allStaff.filter((s) => s.active && sum[s.id] && Number(sum[s.id].total) > 0)
    .sort((a, b) => Number(sum[b.id].total) - Number(sum[a.id].total))
    .map((s) => {
      const v = sum[s.id];
      const bits = [];
      if (Number(v.cancel) > 0) bits.push(`취소 -${v.cancel}`);
      if (Number(v.late) > 0) {
        bits.push(`지각 -${v.late}` + (v.late_reset_in ? ` <i>${v.late_reset_in}일 뒤 리셋</i>` : ''));
      }
      return `<div class="pen-now"><b>${esc(s.name)}</b><span class="pen-tot">-${v.total}</span>
        <span class="pen-why">${bits.join(' · ')}</span></div>`;
    }).join('');

  const list = rows.map((r) => `
    <div class="pen-row${r.waived ? ' waived' : ''}">
      <span class="pen-d">${esc(ymdDot(r.at))}</span>
      <span class="pen-s">${esc(r.staff || '')}</span>
      <span class="pen-w">${esc(penName(r.kind, r.grade))}</span>
      <span class="pen-p">-${r.points}</span>
      <span class="pen-n">${esc(r.note || '')}${r.booking ? ' · ' + esc(r.booking.name || '') : ''}</span>
      <button type="button" class="btn-sm pen-wv" data-id="${r.id}" data-on="${r.waived ? '0' : '1'}">${r.waived ? '면제 취소' : '면제'}</button>
      <button type="button" class="btn-sm pen-del" data-id="${r.id}">삭제</button>
    </div>`).join('');

  const opts = allStaff.filter((s) => s.active)
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  const kinds = Object.entries(PEN_LABEL).flatMap(([k, gs]) =>
    Object.keys(gs).map((g) => `<option value="${k}:${g}">${esc(gs[g])}</option>`)).join('');
  const today = new Date();
  const ymdLocal = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0')
    + '-' + String(today.getDate()).padStart(2, '0');

  return '<div class="dash-card pen-card' + (penOpen ? ' open' : '') + '">'
    + '<div class="dash-card-head"><button type="button" class="fb-pendtoggle" id="penToggle" aria-expanded="'
      + (penOpen ? 'true' : 'false') + '">감점 <small>(취소 · 지각)</small> '
      + '<span class="dash-count">' + rows.filter((r) => !r.waived).length + '</span> '
      + '<span class="sv-caret">' + (penOpen ? '▴' : '▾') + '</span></button></div>'
    + (now ? '<div class="pen-nows">' + now + '</div>'
           : '<p class="st-note">지금 감점이 걸린 작가는 없습니다.</p>')
    + (penOpen
      ? '<div class="pen-add">'
          + '<select id="penStaff">' + opts + '</select>'
          + '<select id="penKind">' + kinds + '</select>'
          + '<input type="date" id="penAt" value="' + ymdLocal + '" />'
          + '<input type="text" id="penNote" placeholder="메모 (선택)" />'
          + '<button type="button" class="btn-sm primary" id="penAdd">넣기</button>'
        + '</div>'
        + '<div class="pen-list">' + (list || '<p class="empty">아직 없습니다.</p>') + '</div>'
        + '<p class="st-note">취소 감점은 <b>1개월</b>이 지나면 저절로 사라집니다. '
          + '지각은 <b>1년 동안 한 번도 늦지 않으면</b> 그때 쌓인 것이 통째로 없어집니다. '
          + '면제를 누르면 기록은 남고 점수만 빼 드립니다.</p>'
      : '');
}

// q(하나 찾기) · qa(모두 찾기) 를 받는다 — 감점 칸이 따로 떨어져 나갔기 때문
function bindPenalty(q, qa) {
  const tg = q('#penToggle');
  if (tg) tg.addEventListener('click', () => { penOpen = !penOpen; renderFeedback(); });
  const add = q('#penAdd');
  if (add) add.addEventListener('click', async () => {
    const kg = String((q('#penKind') || {}).value || '').split(':');
    const body = {
      staff_id: (q('#penStaff') || {}).value || '',
      kind: kg[0], grade: kg[1],
      at: (q('#penAt') || {}).value || '',
      note: (q('#penNote') || {}).value || '',
    };
    if (!body.staff_id || !body.kind) { toast('작가와 종류를 고르세요.'); return; }
    add.disabled = true;
    const { error } = await sb.rpc('admin_penalty_add', { p_patch: body });
    add.disabled = false;
    if (error) { alert('넣지 못했어요: ' + error.message); return; }
    toast('감점을 넣었어요');
    await loadStaffScores();
    renderFeedback();
  });
  qa('.pen-wv').forEach((b) => b.addEventListener('click', async () => {
    const { error } = await sb.rpc('admin_penalty_waive',
      { p_id: Number(b.dataset.id), p_on: b.dataset.on === '1' });
    if (error) { alert('바꾸지 못했어요: ' + error.message); return; }
    await loadStaffScores();
    renderFeedback();
  }));
  qa('.pen-del').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('이 기록을 아주 지울까요?\n(봐주시려는 것이면 [면제]를 쓰세요 — 기록은 남습니다)')) return;
    const { error } = await sb.rpc('admin_penalty_del', { p_id: Number(b.dataset.id) });
    if (error) { alert('지우지 못했어요: ' + error.message); return; }
    await loadStaffScores();
    renderFeedback();
  }));
}

async function renderFeedback() {
  const wrap = $('fbBody');
  if (!wrap) return;
  // 촬영 이력은 한 번만 받아 두면 된다 (기간을 바꿔도 안 바뀐다)
  const [fr, pr] = await Promise.all([
    sb.rpc('admin_feedback', { p_days: fbDays }),
    sb.rpc('admin_feedback_pending'),
    staffShots ? Promise.resolve() : loadStaffShots(),
  ]);
  if (fr.error) { wrap.innerHTML = '<p class="empty">불러오지 못했습니다. (' + esc(fr.error.message) + ')</p>'; return; }
  const d = fr.data || {};
  const staff = Array.isArray(d.staff) ? d.staff : [];
  const allItems = Array.isArray(d.items) ? d.items : [];
  const items = fbStaff ? allItems.filter((x) => x.staff_name === fbStaff) : allItems;

  // ── 설문 안 온 예식: 기본은 최근 2주만. 오래된 건 이제 와서 보내기 어색하므로 접어둔다 ──
  const pendAll = (Array.isArray(pr.data) ? pr.data : []).filter((x) => !x.done);
  const cut = new Date(); cut.setDate(cut.getDate() - 14);
  const isRecent = (x) => new Date(String(x.wedding_date).slice(0, 10) + 'T00:00:00') >= cut;
  const pendShown = fbPendAll ? pendAll : pendAll.filter(isRecent);
  const pendHidden = pendAll.length - pendShown.length;

  const pendRows = pendShown.map((x) => {
    const dd = ymdDot(x.wedding_date);
    return '<div class="fb-prow">'
      + '<span class="fb-pdate">' + esc(dd) + '</span>'
      + '<span class="fb-pname">' + esc(x.contractor_name || '-') + '</span>'
      + '<span class="fb-pstaff">' + esc(x.staff_name || '미배정') + '</span>'
      + (x.sent ? '<span class="fb-psent">알림톡 보냄</span>' : '')
      + '<button class="btn-sm fb-copy" data-id="' + esc(x.id) + '">설문 링크</button>'
      + '<button class="btn-sm btn-kakao-sm fb-sharelink" data-id="' + esc(x.id) + '" data-name="' + esc(x.contractor_name || '') + '">공유</button>'
      + '</div>';
  }).join('');

  // 평점과 촬영 건수를 한 줄에 묶는다 (대표 요청 2026-08-25 «작가 평점과 건수는 묶어서»).
  // 촬영 이력은 이름으로 맞춘다 — 설문 쪽은 이름만 들고 온다
  const shotsBy = {};
  ((staffShots && staffShots.staff) || []).forEach((x) => { shotsBy[x.staff_name] = x; });
  const staffRows = staff.length ? staff.map((s, si) => {
    const on = fbStaff === s.staff_name;
    const sh = shotsBy[s.staff_name];
    // 많이 간 곳은 셋만 보이고 나머지는 접는다 (대표 요청). 열면 열 곳까지
    const tops = (sh && sh.top) || [];
    const vName = (v) => esc(String(v).replace(/\s*[-/(,].*$/, '').slice(0, 16));
    const venue = tops.length
      ? '<span class="fb-svn">'
        + tops.slice(0, 3).map((x) => vName(x.venue) + ' <b>' + x.n + '</b>').join(' · ')
        + (tops.length > 3
          ? '<span class="fb-svn-more" hidden id="fbvn' + si + '"> · '
            + tops.slice(3, 10).map((x) => vName(x.venue) + ' <b>' + x.n + '</b>').join(' · ') + '</span>'
            + '<button type="button" class="fb-svn-btn" data-vn="' + si + '">더보기</button>'
          : '') + '</span>'
      : '';
    // 한 줄에 다 넣고 칸 높이를 낮춘다 (대표 요청 2026-08-25 «작가들 칸 높이를 낮춰줘»).
    // 「예식장 N곳」은 뺐다 — 대표가 「이건 뭐지? 빼도 될거 같은데」
    // 응답은 「9건 중 응답 2건 22%」 차례로 (대표가 정해준 말차례)
    const rate = s.target
      ? '<span class="fb-rate' + (Number(s.rate) < FB_RATE_LOW ? ' low' : '') + '">'
        + s.target + '건 중 응답 ' + s.n + '건 ' + (s.rate == null ? '-' : s.rate + '%') + '</span>'
      : '<span class="fb-rate">응답 ' + s.n + '건</span>';
    // 「응답 적음」은 뺐다 (대표 요청 2026-08-26). 응답률이 20% 아래면 붉게 뜨는 것으로 충분하다
    const tags = [
      s.avg_rec == null ? '' : '추천 ' + s.avg_rec,
      s.avg_overall == null ? '' : '만족 ' + avg1(s.avg_overall),
      s.sub_n ? '서브 ' + s.sub_avg : '',
      Number(s.late_n) ? '지각 ' + s.late_n : '',
      s.req_n ? '부탁 ' + s.req_n : '',
    ].filter(Boolean).join(' · ');
    return '<div class="fb-srow' + (on ? ' on' : '') + '" data-staff="' + esc(s.staff_name) + '" title="누르면 이 작가 응답만 보기">'
      // 이름 뒤에 「작가님」 을 작고 얇게 (대표 요청 2026-08-26)
      + '<span class="fb-sname">' + esc(s.staff_name) + '<i>작가님</i></span>'
      // 순위는 100점 만점 가중 점수. 2026-08-25 부터 추천 의향이 들어갔다.
      // 박스에 넣어 강조한다 (대표 요청 2026-08-26)
      + '<span class="fb-sscore"><b>' + (s.avg_score == null ? '-' : s.avg_score) + '</b><small>점</small></span>'
      // 촬영 건수 — 평점과 같은 줄에. 응답률은 그 바로 옆에 붙인다
      + '<span class="fb-sshot">' + (sh ? '촬영 <b>' + sh.shots + '</b>건' : '') + '</span>'
      + '<span class="fb-sn">' + rate + '</span>'
      + '<span class="fb-stags">' + tags + '</span>'
      + venue
      + '</div>';
  }).join('') : '<p class="empty">아직 응답이 없습니다.</p>';

  // 한 번도 응답이 없는 작가. 만점으로 채우지 않고 그대로 «평가 없음» 으로 둔다 —
  // 무응답은 만족이 아니라 «모른다» 이고, 안 찍힌 작가가 100점이 되면 그건 거짓 숫자다
  const silent = Array.isArray(d.silent) ? d.silent : [];
  const silentRow = silent.length
    ? '<div class="fb-silent">아직 응답이 하나도 없는 작가 — '
      + silent.map((x) => esc(x.staff_name) + ' <b>' + x.n + '건</b>').join(' · ')
      + '<small>점수를 만점으로 채우지 않습니다. 응답이 없는 건 «만족»이 아니라 «모름»이라서요.</small></div>'
    : '';

  // 서브로만 다닌 작가는 위 순위에 아예 안 뜬다 (메인 응답이 없어서). 따로 적어준다.
  // 별점(5점)과 위의 100점 만점 점수는 섞지 않는다 — 물어본 것이 다르다 (2026-08-24)
  const subs = (Array.isArray(d.subs) ? d.subs : [])
    .filter((x) => !staff.some((s) => s.staff_name === x.staff_name));
  const subRow = subs.length
    ? '<div class="fb-silent fb-subs">서브로 참여한 작가 — '
      + subs.map((x) => esc(x.staff_name) + ' <b>' + x.avg + '점</b> (' + x.n + '건)').join(' · ')
      + '<small>서브는 10점 만점 한 문항입니다. 위의 100점 만점 점수와는 물어본 것이 달라 섞지 않습니다.</small></div>'
    : '';

  // 페이지네이션 — 필터/기간이 바뀌어 목록이 짧아지면 마지막 페이지로 당겨준다
  const pageMax = Math.max(0, Math.ceil(items.length / FB_PER) - 1);
  if (fbPage > pageMax) fbPage = pageMax;
  const paged = items.slice(fbPage * FB_PER, fbPage * FB_PER + FB_PER);

  const chip = (label, val, bad) =>
    '<span class="fb-chip' + (bad ? ' bad' : '') + '">' + esc(label) + (val == null ? '' : ' <b>' + val + '</b>') + '</span>';

  const itemRows = paged.length ? paged.map((x) => {
    const wd = x.wedding_date ? ymdDot(x.wedding_date) : '';
    const who = x.bride_name || x.contractor_name || '-';
    const low = Number(x.overall) <= FB_LOW;
    return '<div class="fb-item' + (low ? ' low' : '') + '" data-id="' + esc(x.booking_id) + '">'
      + '<div class="fb-ihead">'
        + '<span class="fb-istar">' + stars(x.overall) + ' <b>' + x.overall + '</b><small>/10</small></span>'
        // 이름 · 예식장 · 날짜 (대표 요청 2026-08-26 «이름이랑 예식장이랑 날짜 넣어줘»)
        + '<span class="fb-iwho">' + esc(x.staff_name) + ' <small>('
          + [who, x.wedding_venue, wd].filter(Boolean).map(esc).join(' · ') + ')</small></span>'
      + '</div>'
      + '<div class="fb-chips">'
        + chip('도착 ' + (ARRIVAL_TXT[x.arrival] || x.arrival), null, x.arrival !== 'ontime')
        + chip('친절', x.kindness, Number(x.kindness) <= FB_LOW)
        + chip('요청', x.requests, Number(x.requests) <= FB_LOW)
        + chip('진행', x.flow, Number(x.flow) <= FB_LOW)
        + (x.family == null ? '' : chip('하객', x.family, Number(x.family) <= FB_LOW))
        // 추천 의향 — 0 도 답이라 == null 로만 걸러야 한다 (2026-08-25)
        + (x.recommend == null ? '' : chip('추천', x.recommend, Number(x.recommend) <= FB_LOW))
      + '</div>'
      // 「다음에 부탁드리고 싶은 것」 — 점수는 만점인데 여기에만 적히는 경우가 있다.
      // 실제로 고칠 거리라 제일 눈에 띄게 둔다.
      // ⚠ 예전엔 「📝 다음엔 — 없습니다 완벽한 작가님」처럼 나와 대표가 «저건 뭐야?» 하셨다
      //   (2026-08-30). 설문 8번 질문을 그대로 적고, 신부님 말은 따옴표로 감싼다.
      //   부탁이 없으면 칭찬을 적어주시는 분도 있어서, 물음과 답이 갈라져 보여야 한다
      + (x.next_req
         ? '<div class="fb-inext"><b>다음에 부탁드리고 싶은 것</b>'
           + '<span>“' + esc(x.next_req) + '”</span></div>' : '')
      + (x.issue && x.issue_text ? '<div class="fb-iissue"><b>불편했던 점</b>' + esc(x.issue_text) + '</div>'
         : (x.issue ? '<div class="fb-iissue">불편했던 점 있음 (내용 미작성)</div>' : ''))
      + (x.message ? '<div class="fb-imsg">' + esc(x.message) + '</div>' : '')
      + (x.message || x.issue_text || x.next_req ? '<button class="btn-sm fb-share" data-id="' + esc(x.booking_id) + '">작가에게 공유</button>' : '')
      + '</div>';
  }).join('') : '<p class="empty">' + (fbStaff ? '이 작가의 응답이 없습니다.' : '아직 응답이 없습니다.') + '</p>';

  const pager = items.length > FB_PER
    ? '<div class="fb-pager">'
      + '<button class="btn-sm fb-pg" data-pg="' + (fbPage - 1) + '"' + (fbPage <= 0 ? ' disabled' : '') + '>‹</button>'
      + '<span>' + (fbPage * FB_PER + 1) + '–' + Math.min(items.length, (fbPage + 1) * FB_PER) + ' / ' + items.length + '건</span>'
      + '<button class="btn-sm fb-pg" data-pg="' + (fbPage + 1) + '"' + (fbPage >= pageMax ? ' disabled' : '') + '>›</button>'
      + '</div>'
    : '';

  const rangeBtn = (v, t) => '<button class="btn-sm fb-range' + (fbDays === v ? ' active' : '') + '" data-days="' + v + '">' + t + '</button>';

  wrap.innerHTML =
    '<div class="st-cards fb-top">'
    + '<div class="st-card"><span class="st-k">응답</span><strong>' + (d.count || 0) + '</strong><span class="st-sub">' + esc(fbRangeLabel()) + '</span></div>'
    + '<div class="st-card"><span class="st-k">평균 점수</span><strong>' + (d.avg_score == null ? '-' : d.avg_score) + '</strong><span class="st-sub">100점 만점 · 가중</span></div>'
    // 지정 근거 (대표 요청 2026-08-25). 점수와 달리 이건 갈린다
    + '<div class="st-card"><span class="st-k">추천 의향</span><strong>' + (d.avg_rec == null ? '-' : d.avg_rec) + '</strong>'
      + '<span class="st-sub">10점 만점 · ' + (d.rec_n || 0) + '건</span></div>'
    + '<div class="st-card"><span class="st-k">응답률</span><strong'
      + (d.rate != null && Number(d.rate) < FB_RATE_LOW ? ' class="ab-no"' : '') + '>'
      + (d.rate == null ? '-' : d.rate + '%') + '</strong>'
      + '<span class="st-sub">지난 예식 ' + (d.target || 0) + '건 중</span></div>'
    + '<div class="st-card"><span class="st-k">설문 안 온 예식</span><strong>' + pendAll.length + '</strong><span class="st-sub">최근 60일 · 미응답</span></div>'
    + '</div>'
    + '<div class="dash-card st-chart-card"><div class="dash-card-head"><h3>작가별 <small>(점수 높은 순 · 누르면 그 작가 응답만)</small></h3></div>'
      + '<p class="st-note">점수 = 친절 20 · 요청 10 · 진행 15 · 하객 15 · <b>추천 20</b> (합 80 → 100점 환산)'
        + ' · <b>도착</b>은 아래 「감점」에서 따로 봅니다 (대표 결정 2026-08-28)</p>'

      + staffRows + silentRow + subRow + '</div>';

  /* 감점과 받은 응답은 각자 칸으로 (대표 2026-08-28).
     ⚠ 칸이 없는 자리(시험 시늉 판 등)에서는 원래대로 한 곳에 이어 붙인다 —
       한쪽에서만 보이고 다른 쪽에선 사라지면 안 된다 */
  const penEl = $('penBody'), itemsEl = $('fbItemsBody');
  const penHtml = penaltyCard();
  const itemsHtml = '<div class="dash-card">'
      + '<div class="dash-card-head"><h3>받은 응답 <small>(최근순)</small></h3>'
        + '<span class="fb-rangebar">' + rangeBtn(90, '3개월') + rangeBtn(365, '1년') + rangeBtn(3650, '전체') + '</span></div>'
      + (fbStaff ? '<div class="fb-filter"><b>' + esc(fbStaff) + '</b> 작가 응답만 보는 중 <button class="btn-sm fb-clear">전체 보기</button></div>' : '')
      + '<div class="fb-list">' + itemRows + '</div>'
      + pager
    + '</div>'
    + (pendAll.length
      ? '<div class="dash-card fb-pendcard' + (fbPendOpen ? ' open' : '') + '">'
        + '<div class="dash-card-head"><button type="button" class="fb-pendtoggle" id="pendToggle" aria-expanded="' + (fbPendOpen ? 'true' : 'false') + '">'
          + '설문 안 온 예식 <small>(링크를 복사해 직접 보낼 수 있습니다)</small> '
          + '<span class="dash-count">' + pendAll.length + '</span> <span class="sv-caret">' + (fbPendOpen ? '▴' : '▾') + '</span></button></div>'
        + (fbPendOpen
          ? '<div class="fb-pend">' + (pendShown.length ? pendRows : '<p class="empty">최근 2주 안에는 없습니다.</p>') + '</div>'
            + (pendHidden > 0 || fbPendAll
              ? '<button class="btn-sm fb-pendmore">' + (fbPendAll ? '최근 2주만 보기' : '2주 이전 ' + pendHidden + '건 더 보기') + '</button>'
              : '')
          : '')
        + '</div>'
      : '')
    + '<p class="st-note">응답은 지워지지 않고 계속 남습니다. 기간 버튼으로 예전 것도 언제든 다시 보실 수 있습니다. [작가에게 공유]를 누르면 손님 이름을 뺀 내용이 복사되어, 카톡에 붙여넣어 보내실 수 있습니다.</p>';

  if (penEl) penEl.innerHTML = penHtml; else wrap.innerHTML += penHtml;
  if (itemsEl) itemsEl.innerHTML = itemsHtml; else wrap.innerHTML += itemsHtml;

  /* 단추를 걸 때는 세 칸을 다 뒤진다 — 나누기 전에는 wrap 하나면 됐다 */
  const roots = [wrap, penEl, itemsEl].filter(Boolean);
  const q = (sel) => { for (const r of roots) { const x = r.querySelector(sel); if (x) return x; } return null; };
  const qa = (sel) => roots.reduce((acc, r) => acc.concat([].slice.call(r.querySelectorAll(sel))), []);

  bindPenalty(q, qa);

  const fbUrl = (id) => location.origin + '/f?b=' + id;
  qa('.fb-copy').forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(fbUrl(b.dataset.id)); toast('설문 링크 복사됨 · 카톡에 붙여넣어 보내세요'); }
    catch (_) { prompt('아래 링크를 복사하세요:', fbUrl(b.dataset.id)); }
  }));
  qa('.fb-sharelink').forEach((b) => b.addEventListener('click', async () => {
    const nm = b.dataset.name;
    const text = (nm ? nm + '님, ' : '') + '결혼 진심으로 축하드립니다.\n촬영을 담당한 작가에 대해 짧게 여쭙고 싶습니다. 30초면 됩니다.\n' + fbUrl(b.dataset.id);
    if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text); toast('메시지 복사됨 · 카톡에 붙여넣어 보내세요'); }
    catch (_) { prompt('아래 내용을 복사하세요:', text); }
  }));
  qa('.fb-share').forEach((b) => b.addEventListener('click', () => {
    const it = allItems.find((x) => x.booking_id === b.dataset.id);
    if (!it) return;
    const txt = ['[촬영 후 설문]',
      '전체 ' + it.overall + '/10점 · 친절 ' + it.kindness + ' · 요청 ' + it.requests + ' · 진행 ' + it.flow,
      it.issue && it.issue_text ? '아쉬운 점: ' + it.issue_text : '',
      it.message ? '한마디: ' + it.message : ''].filter(Boolean).join(String.fromCharCode(10));
    navigator.clipboard?.writeText(txt);
    toast('복사됐습니다 · 카톡에 붙여넣어 보내세요');
  }));
  /* ⚠⚠ class 로 찾으면 안 된다. 「감점」 카드 단추도 모양을 같이 쓰려고
     .fb-pendtoggle 을 달고 있어서, q() 가 **먼저 만나는 감점 단추**를 집어 갔다
     (roots 차례가 [wrap, penBody, fbItemsBody] 인데 설문 카드는 맨 뒤에 있다).
     그래서 설문 카드에는 아무것도 안 걸렸고, 감점 단추에는 두 개가 걸렸다 —
     대표 «이거 안펼쳐지는데?» (2026-09-15). 감점 단추처럼 **이름으로** 건다.
     ⚠ 한 화면에 같은 묶음이 여럿이면 통째로 찾지 않는다 (CLAUDE.md) */
  const pt = q('#pendToggle');
  if (pt) pt.addEventListener('click', () => { fbPendOpen = !fbPendOpen; renderFeedback(); });
  const more = q('.fb-pendmore');
  if (more) more.addEventListener('click', () => { fbPendAll = !fbPendAll; renderFeedback(); });
  qa('.fb-range').forEach((b) => b.addEventListener('click', () => {
    fbDays = Number(b.dataset.days) || 365; fbPage = 0; renderFeedback();
  }));
  qa('.fb-srow').forEach((r) => r.addEventListener('click', () => {
    fbStaff = fbStaff === r.dataset.staff ? null : r.dataset.staff; fbPage = 0; renderFeedback();
  }));
  // 많이 간 곳 더보기 — 줄 전체를 누르면 작가가 걸리므로 여기서 멈춘다 (2026-08-25)
  qa('.fb-svn-btn').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const more = $('fbvn' + b.dataset.vn);
    if (!more) return;
    more.hidden = !more.hidden;
    b.textContent = more.hidden ? '더보기' : '접기';
  }));
  const clr = q('.fb-clear');
  if (clr) clr.addEventListener('click', (e) => { e.stopPropagation(); fbStaff = null; fbPage = 0; renderFeedback(); });
  qa('.fb-pg').forEach((b) => b.addEventListener('click', () => {
    if (b.disabled) return;
    fbPage = Math.max(0, Number(b.dataset.pg) || 0); renderFeedback();
  }));
}

/* ===== 예약·매출 (대표 요청 2026-08-23) =====
   매출은 예식일 기준 총액(계약금+잔금), 순이익은 거기서 작가비를 뺀 것.
   작가비 규칙은 admin_sales() 안에 있고 여기서는 받은 값을 적기만 한다. */
let salesLoaded = false;
// 달마다 표에 보여줄 기간 (대표 요청 2026-08-24) — 최근 / 1년 / 전체
let salesSpan = 'now';
const SPAN_LABEL = { now: '최근', '1y': '1년', all: '전체' };

// 만원 단위를 사람이 읽는 말로. 10754 → '1억 754만'
function manwon(n) {
  const v = Math.round(Number(n) || 0), a = Math.abs(v), sign = v < 0 ? '-' : '';
  if (a < 10000) return sign + a.toLocaleString('ko-KR') + '만';
  const rest = a % 10000;
  return sign + Math.floor(a / 10000) + '억' + (rest ? ' ' + rest.toLocaleString('ko-KR') + '만' : '');
}

// 막대 한 줄 (많이 본 페이지 목록과 같은 모양을 쓴다)
function slBar(label, sub, value, ratio) {
  return '<div class="st-row"><span class="st-row-bar" style="width:' + Math.max(2, Math.round(ratio * 100)) + '%"></span>'
    + '<span class="st-row-k">' + label + (sub ? ' <small>' + sub + '</small>' : '') + '</span>'
    + '<span class="st-row-v">' + value + '</span></div>';
}

async function renderSales() {
  const wrap = $('salesBody');
  if (!wrap) return;
  if (!salesLoaded) wrap.innerHTML = '<p class="empty">불러오는 중…</p>';
  const { data, error } = await sb.rpc('admin_sales', { p_span: salesSpan });
  if (error || !data) {
    wrap.innerHTML = '<p class="empty">불러오지 못했습니다. (' + esc(error ? error.message : '') + ')</p>';
    return;
  }
  salesLoaded = true;
  const y = data.year || {}, c = data.cost || {};
  // 예식이 없는 달이라도 그 달 앨범 발주가 있으면 보여준다 — 나간 돈은 보여야 한다
  const months = (data.months || []).filter((m) => m.n > 0 || m.album > 0);
  const left = Math.max(0, (y.n || 0) - (y.done || 0));
  const rate = y.rev ? Math.round((y.profit / y.rev) * 1000) / 10 : null;
  const card = (k, v, sub) => '<div class="st-card"><span class="st-k">' + k + '</span><strong>' + v
    + '</strong><span class="st-sub">' + (sub || '') + '</span></div>';

  const maxRev = Math.max(1, ...months.map((m) => Number(m.rev) || 0));
  const rows = months.map((m) => {
    const now = m.m === data.this_m;
    return '<div class="sl-row' + (now ? ' now' : '') + '">'
      + '<span class="sl-m">' + esc(m.m.slice(2).replace('-', '.')) + '</span>'
      + '<span class="sl-n">' + m.n + '건</span>'
      + '<span class="sl-bwrap"><i class="sl-b" style="width:' + Math.round((m.rev / maxRev) * 100) + '%"></i>'
      + '<b class="sl-rev">' + manwon(m.rev) + '</b></span>'
      + '<span class="sl-al">' + (m.album ? '-' + manwon(m.album) : '') + '</span>'
      + '<span class="sl-pf' + (m.profit < 0 ? ' minus' : '') + '">' + manwon(m.profit) + '</span>'
      + '<span class="sl-un">' + (m.unassigned ? '<em>미배정 ' + m.unassigned + '</em>' : '') + '</span>'
      + '</div>';
  }).join('');

  // 해마다 한 줄 (대표 요청 2026-08-24). 매출 크기로 막대를 그린다
  const years = data.years || [];
  const yMax = Math.max(1, ...years.map((x) => Number(x.rev) || 0));
  const yearRows = years.map((x) => {
    const now = Number(x.y) === Number(data.this_y);
    return '<div class="sl-row sl-yrow' + (now ? ' now' : '') + '">'
      + '<span class="sl-m">' + x.y + '년</span>'
      + '<span class="sl-n">' + x.n + '건' + (x.done ? '<i>치른 ' + x.done + '</i>' : '') + '</span>'
      + '<span class="sl-y-rev"><i class="sl-b" style="width:' + Math.round((x.rev / yMax) * 100) + '%"></i>'
      + '<b>' + manwon(x.rev) + '</b></span>'
      + '<span class="sl-y-cost">-' + manwon(x.cost) + '</span>'
      + '<span class="sl-al">' + (x.album ? '-' + manwon(x.album) : '') + '</span>'
      + '<span class="sl-pf' + (x.profit < 0 ? ' minus' : '') + '">' + manwon(x.profit) + '</span>'
      + '</div>';
  }).join('');

  const opts = data.options || [];
  const optMax = Math.max(1, ...opts.map((o) => Number(o.rev) || 0));
  const optRows = opts.map((o) => slBar(esc(o.name), o.n + '건', manwon(o.rev), o.rev / optMax)).join('');
  const disc = (data.discounts || []).map((d) => esc(d.name) + ' ' + d.n + '건 ' + manwon(d.rev)).join(' · ');

  const vens = data.venues || [];
  const venMax = Math.max(1, ...vens.map((v) => Number(v.n) || 0));
  const venRows = vens.length
    // 금액은 뺐다 (대표 요청 2026-08-24) — 여기서 궁금한 건 «어디를 많이 갔나» 라
    // 건수면 충분하고, 금액까지 붙으니 줄이 시끄러웠다
    ? vens.map((v) => slBar(esc(v.venue) + (v.names > 1 ? ' <em class="sl-alias">이름 ' + v.names + '가지</em>' : ''),
        '', v.n + '건', v.n / venMax)).join('')
    : '<p class="empty sm">아직 기록이 없습니다.</p>';

  const L = data.lead || {};
  const bMax = Math.max(1, ...((L.buckets || []).map((b) => Number(b.n) || 0)));
  const lead = L.n
    ? '<div class="sl-lead"><strong>' + L.median + '일 전</strong>'
      + '<span>약 ' + (Math.round((L.median / 30) * 10) / 10) + '개월 · 가운뎃값 · ' + L.n + '건 기준</span></div>'
      + (L.buckets || []).map((b) => slBar(esc(b.k), '', b.n + '건', b.n / bMax)).join('')
      + '<p class="st-note">가장 빠른 건 ' + L.min + '일 전, 가장 이른 건 ' + L.max + '일 전에 잡혔습니다. '
      + '데이터 이전으로 하루에 몰려 들어온 건은 접수일이 진짜가 아니라 뺐습니다.</p>'
    : '<p class="empty sm">아직 셀 만큼 쌓이지 않았습니다.</p>';

  const fn = data.funnel || [];
  const funnel = fn.length
    ? fn.map((f) => '<div class="sl-fn"><span class="sl-fm">' + esc(String(f.m).replace('-', '.')) + '</span>'
        + '<span class="sl-fv">방문 ' + stNum(f.visits) + '</span><span class="sl-fa">→</span>'
        + '<span class="sl-fv">예약 ' + stNum(f.bk) + '</span>'
        + '<b class="sl-fp">' + (f.pct == null ? '-' : f.pct + '%') + '</b></div>').join('')
      + '<p class="st-note">방문 기록은 2026년 8월부터 쌓기 시작했습니다. 달이 몇 번 더 지나야 오르내림이 보입니다. '
      + '카톡·전화로 바로 오신 분은 방문에 안 잡혀 실제 전환은 이보다 낮습니다.</p>'
    : '<p class="empty sm">아직 방문 기록이 없습니다.</p>';

  wrap.innerHTML =
    '<div class="st-cards">'
    + card(y.y + '년 예식', stNum(y.n) + '건', '치른 ' + stNum(y.done) + ' · 남은 ' + stNum(left))
    + card('매출', manwon(y.rev), '예식일 기준 총액')
    + card('순이익', manwon(y.profit), rate == null ? '' : '매출의 ' + rate + '% · 앨범까지 뺀 값')
    + card('한 건 평균', manwon(y.avg), '옵션까지 넣은 값')
    + '</div>'

    // 해마다 — 매출은 예식일, 앨범은 발주일 기준이라 달로 보면 어긋나지만 해로 보면 상쇄된다
    + '<div class="dash-card st-chart-card"><div class="dash-card-head"><h3>해마다</h3></div>'
    + (years.length
      ? '<div class="sl-head sl-yh"><span>해</span><span class="sl-n">예식</span>'
        + '<span class="sl-y-rev">매출</span><span class="sl-y-cost">작가비</span>'
        + '<span class="sl-al">앨범</span><span class="sl-pf">순이익</span></div>'
        + '<div class="sl-list">' + yearRows + '</div>'
        + '<p class="st-note">달로 보면 매출(예식일)과 앨범값(발주일)의 때가 어긋나 이상해 보이는 달이 생깁니다. '
        + '해로 묶으면 서로 상쇄되니 <b>이 줄이 제일 정확합니다.</b></p>'
      : '<p class="empty sm">아직 없습니다.</p>')
    + '</div>'

    + '<div class="dash-card st-chart-card"><div class="dash-card-head"><h3>달마다 <small>(예식일 기준)</small></h3>'
    + '<span class="st-range sl-span">'
    + ['now', '1y', 'all'].map((k) => '<button class="btn-sm' + (salesSpan === k ? ' active' : '')
        + '" data-span="' + k + '">' + SPAN_LABEL[k] + '</button>').join('')
    + '</span></div>'
    + '<div class="sl-head"><span class="sl-m">달</span><span class="sl-n">예식</span>'
    + '<span class="sl-bwrap">매출</span><span class="sl-al">앨범</span>'
    + '<span class="sl-pf">순이익</span><span class="sl-un"></span></div>'
    + '<div class="sl-list">' + (rows || '<p class="empty sm">예식이 없습니다.</p>') + '</div>'
    + '<p class="st-note">작가비 ' + c.staff + '만 · 경기 출장 +' + c.travel + '만 · 2인 촬영 +' + c.sub + '만, '
    + esc(c.rep || '대표') + ' 작가님이 찍은 건은 전액 이익으로 잡습니다. '
    + '아직 작가가 안 정해진 건도 ' + c.staff + '만 나가는 것으로 미리 빼둡니다(보수적으로).<br>'
    + '<b>앨범값은 그 달에 넣은 발주액을 뺍니다.</b> 신부가 셀렉을 보내야 작업이 들어가서 '
    + '예식한 달과 앨범값 나가는 달이 다릅니다. 그래서 달 하나만 보면 어긋나 보일 수 있습니다 — '
    + '<b>1년 단위로 보시는 게 제일 정확합니다.</b></p></div>'

    + '<div class="dash-cards st-two">'
    + '<div class="dash-card"><div class="dash-card-head"><h3>옵션 <small>(매출의 ' + (data.opt_pct == null ? '-' : data.opt_pct + '%') + ')</small></h3></div>'
    + (optRows || '<p class="empty sm">아직 기록이 없습니다.</p>')
    + (disc ? '<p class="st-note">할인으로 나간 것 — ' + disc + '</p>' : '') + '</div>'
    + '<div class="dash-card"><div class="dash-card-head"><h3>많이 간 예식장</h3></div>'
    + venRows
    + '<p class="st-note">같은 곳인데 이름을 달리 적은 것(홀 이름·앞뒤 순서)은 하나로 묶었습니다.</p></div>'
    + '</div>'

    + '<div class="dash-cards st-two">'
    + '<div class="dash-card"><div class="dash-card-head"><h3>언제 예약하나</h3></div>' + lead + '</div>'
    + '<div class="dash-card"><div class="dash-card-head"><h3>방문 → 예약</h3></div>' + funnel + '</div>'
    + '</div>';

  // 달마다 표에 보여줄 기간 고르기
  wrap.querySelectorAll('.sl-span button').forEach((b) => b.addEventListener('click', () => {
    if (salesSpan === b.dataset.span) return;
    salesSpan = b.dataset.span;
    renderSales();
  }));
}

/* 통계 안의 세 칸. 순서는 admin.html 의 단추 차례가 정한다 —
   대표가 순서를 바꿔달라고 할 때 화면만 고치면 되게 (2026-08-25).
   맨 앞 칸이 곧 «기본으로 열리는 칸» 이고, 그 칸만 주소가 짧다(#stats). */
const stFirst = () => {
  const b = document.querySelector('.st-tg[data-sttab]');
  return b ? b.dataset.sttab : 'visits';   // 2026-08-28: 작가 평가가 「작가」 메뉴로 옮겨갔다
};
let stCur = '';                     // 아직 아무 칸도 안 열었다는 뜻
function stSub(sub) {
  const box = $('stToggle');
  if (!box) return;
  const btns = [].slice.call(box.querySelectorAll('button[data-sttab]'));
  let i = 0;
  btns.forEach((x, k) => { if (x.dataset.sttab === sub) i = k; });
  const cur = btns[i] ? btns[i].dataset.sttab : 'sales';
  stCur = cur;
  btns.forEach((x, k) => x.classList.toggle('active', k === i));
  box.style.setProperty('--st-i', i);                 // 표시등을 그 칸으로 밀어줌
  box.style.setProperty('--st-n', btns.length);       // 칸이 몇 개인지도 알려준다 (표시등 폭)
  $('salesBody').hidden = cur !== 'sales';
  $('statsBody').hidden = cur !== 'visits';
  // 작가 평가·감점·받은 응답은 「작가」 메뉴로 옮겼다 (대표 지시 2026-08-28)
  $('revBody').hidden = cur !== 'reviews';
  const bar = document.querySelector('.st-bar');
  if (bar) bar.hidden = cur !== 'visits';             // 기간 버튼·바로가기는 방문 통계 전용
  setHash(cur === stFirst() ? 'stats' : 'stats/' + cur);
  if (cur === 'sales') renderSales();
  if (cur === 'visits') renderStats();

  if (cur === 'reviews') renderEventReviews();
}
const stToggle = $('stToggle');
if (stToggle) {
  stToggle.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sttab]');
    if (b) stSub(b.dataset.sttab);
  });
}

/* ===== 이벤트 후기 모아보기 (통계 안, 대표 요청 2026-08-27 «후기도 관리자 통계에 넣어줘») =====

   지금까지 모이기만 하고 볼 데가 없었다. 홈의 [이벤트] 카드는 «승인 대기» 만 그리고
   대기가 0건이면 카드째 접혀서, 승인하는 순간 화면에서 사라졌다 (36건이 통째로 안 보였다).

   ⚠ 두 갈래를 반드시 갈라 보여준다. 섞으면 «후기 36건» 이 부풀려 보인다:
     · 링크 있는 것  = 신부가 실제로 글을 올린 것 (18건)
     · 직접 확인     = 대표가 예약 상세에서 체크만 한 것 — 글이 어디 있는지 모른다 (18건) */
let rvData = null;
let rvPosts = null;
let rvFilter = 'all';

/* 붙여넣은 글에서 후기를 뽑아낸다 (대표 «쌓여있는거 많거든? 그거 다 줄께»).
   한 줄에 하나. 주소만 있어도 되고, 뒤에 이름·예식장·날짜를 아무 차례로 적어도 된다.
   탭·쉼표·두 칸 이상 띄어쓰기로 나눈다 — 엑셀에서 긁어 붙이면 탭으로 온다 */
function rvParse(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let url = (line.match(/https?:\/\/\S+/) || [])[0];
    if (!url) continue;                                  // 주소가 없는 줄은 후기가 아니다
    // 「주소, 이름, 예식장」 처럼 쉼표로 나눠 붙이면 쉼표까지 주소로 딸려온다.
    // 그대로 두면 링크가 깨진다 — 끝에 붙은 문장부호를 뗀다
    url = url.replace(/[,;.]+$/, '');
    const rest = line.replace(url, ' ').split(/\t|,|\s{2,}/).map((s) => s.trim()).filter(Boolean);
    let who = '', venue = '', date = '';
    for (const bit of rest) {
      const d = bit.match(/(20\d{2})\D(\d{1,2})\D(\d{1,2})/);
      if (d && !date) { date = `${d[1]}-${String(d[2]).padStart(2, '0')}-${String(d[3]).padStart(2, '0')}`; continue; }
      // 이름은 짧고, 예식장은 길다. 이름이 먼저 나오는 게 보통이라 앞의 짧은 것을 이름으로 본다
      if (!who && bit.length <= 5) { who = bit; continue; }
      if (!venue) { venue = bit; continue; }
    }
    out.push({ kind: 'link', url, who, venue, wedding_date: date });
  }
  return out;
}

async function renderEventReviews(force) {
  const wrap = $('revBody');
  if (!wrap) return;
  if (!rvData || force) {
    wrap.innerHTML = '<p class="empty">불러오는 중…</p>';
    const { data, error } = await sb.rpc('admin_event_reviews');
    if (error) { wrap.innerHTML = `<p class="empty">불러오기 실패: ${esc(error.message)}</p>`; return; }
    rvData = data || {};
  }
  if (!rvPosts || force) {
    const { data: pd } = await sb.rpc('admin_review_posts');
    rvPosts = pd || { rows: [], candidates: [], n: 0, shown: 0 };
  }
  const d = rvData;
  const all = d.rows || [];
  const pct = d.bookings ? Math.round((d.joined / d.bookings) * 1000) / 10 : 0;
  const rows = rvFilter === 'link' ? all.filter((r) => r.has_link)
    : rvFilter === 'nolink' ? all.filter((r) => !r.has_link)
    : all;

  const card = (k, v, sub) => '<div class="st-card"><span class="st-k">' + k + '</span><strong>' + v
    + '</strong><span class="st-sub">' + sub + '</span></div>';
  const mon = (d.months || []).map((m) =>
    `<span class="rv-mon"><b>${esc(m.m.slice(2).replace('-', '.'))}</b> ${m.n}건<i>링크 ${m.linked}</i></span>`).join('');

  const btn = (k, label, n) => `<button type="button" class="btn-sm${rvFilter === k ? ' active' : ''}"`
    + ` data-rvf="${k}">${label} ${n}</button>`;

  // 「홈페이지 게시」 를 고르면 참여 목록 대신 실은 것들을 보여준다.
  // 칸을 또 만들지 않고 같은 자리를 나눠 쓴다 — 대표가 «박스 안에 박스» 를 싫어한다
  const onPosts = rvFilter === 'posts';
  const posts = rvPosts || { rows: [], candidates: [], shown: 0 };

  wrap.innerHTML =
    '<div class="st-cards">'
    + card('후기 이벤트 참여', d.n || 0, '앨범 ' + (d.album || 0) + ' · 할인 ' + (d.discount || 0))
    + card('링크가 있는 것', d.linked || 0, '신부님이 올린 글')
    + card('직접 확인', d.checked || 0, '링크 없이 체크만 한 것')
    + card('참여율', pct + '%', '예약 ' + (d.bookings || 0) + '건 중 ' + (d.joined || 0) + '건')
    + '</div>'
    + (mon ? '<div class="rv-months">' + mon + '</div>' : '')
    + '<div class="rv-filter">'
    + btn('all', '전체', all.length)
    + btn('link', '링크 있는 것', all.filter((r) => r.has_link).length)
    + btn('nolink', '직접 확인', all.filter((r) => !r.has_link).length)
    + '<span class="rv-sep"></span>'
    + btn('posts', '홈페이지 게시', posts.shown || 0)
    + '</div>'
    + (onPosts ? rvPostsHtml(posts)
      : (rows.length ? '<div class="rv-list">' + rows.map(rvRow).join('') + '</div>'
        : '<p class="empty">해당하는 후기가 없어요.</p>'));

  wrap.querySelectorAll('[data-rvf]').forEach((b) =>
    b.addEventListener('click', () => { rvFilter = b.dataset.rvf; renderEventReviews(); }));
  if (onPosts) rvBindPosts(wrap);
}

/* 홈페이지에 실은 것들 — 켜고 끄기·지우기·새로 넣기.
   «내려달라» 는 말이 오면 바로 내릴 수 있어야 한다 (대표가 손님께 한 약속) */
function rvPostsHtml(p) {
  const cand = (p.candidates || []).length;
  const rows = (p.rows || []).map((r) => {
    const body = r.kind === 'survey'
      ? `<p class="rv-pbody">${esc(String(r.body || '').slice(0, 140))}${String(r.body || '').length > 140 ? '…' : ''}</p>`
      : `<a class="rv-link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a>`;
    const meta = [r.who, r.venue, r.wedding_date].filter(Boolean).map(esc).join(' · ');
    return `
    <div class="rv-item${r.published ? '' : ' off'}">
      <div class="rv-main">
        <p class="rv-who"><span class="rv-tag">${r.kind === 'survey' ? '촬영 후기' : esc(r.site || '링크')}</span> ${meta}</p>
        ${body}
      </div>
      <div class="rv-side">
        <button type="button" class="btn-sm" data-rvp="${r.published ? 'hide' : 'show'}" data-id="${r.id}">${r.published ? '내리기' : '올리기'}</button>
        <button type="button" class="btn-sm od-cancel" data-rvp="delete" data-id="${r.id}">지우기</button>
      </div>
    </div>`;
  }).join('');

  return `
  <div class="rv-pub">
    <div class="rv-pub-head">
      <p class="rv-pub-t">홈페이지에 <b>${p.shown || 0}건</b> 실려 있습니다
        <a href="/reviews?adm=1" target="_blank" rel="noopener">게시 화면 열기 ↗</a></p>
      ${cand ? `<button type="button" class="btn-sm" id="rvTakeAll">아직 안 실은 ${cand}건 모두 싣기</button>` : ''}
      ${p.no_staff ? `<button type="button" class="btn-sm" id="rvRefill">작가 이름 채우기 ${p.no_staff}</button>` : ''}
      <button type="button" class="btn-sm btn-primary-sm" id="rvAddOpen">후기 붙여넣기</button>
    </div>
    <div class="rv-add" id="rvAdd" hidden>
      <p class="rv-add-h">한 줄에 하나씩. <b>주소만 있어도 됩니다.</b>
        뒤에 이름·예식장·날짜를 적으시면 같이 들어갑니다 (탭·쉼표로 나눠서).</p>
      <textarea id="rvAddText" rows="7" placeholder="https://blog.naver.com/xxx/123
https://blog.naver.com/yyy/456, 홍길동, 상록아트홀, 2026-05-10
https://cafe.naver.com/zzz/789	이서연	아펠가모 잠실	2026.06.14"></textarea>
      <div class="rv-add-acts">
        <span class="rv-add-msg" id="rvAddMsg"></span>
        <button type="button" class="btn-sm" id="rvAddCancel">닫기</button>
        <button type="button" class="btn-sm btn-primary-sm" id="rvAddGo">넣기</button>
      </div>
    </div>
    ${rows ? `<div class="rv-list">${rows}</div>` : '<p class="empty">아직 홈페이지에 실은 후기가 없어요.</p>'}
  </div>`;
}

function rvBindPosts(wrap) {
  const box = wrap.querySelector('#rvAdd');
  const open = wrap.querySelector('#rvAddOpen');
  if (open && box) {
    open.addEventListener('click', () => { box.hidden = !box.hidden; });
    wrap.querySelector('#rvAddCancel').addEventListener('click', () => { box.hidden = true; });
    wrap.querySelector('#rvAddGo').addEventListener('click', async () => {
      const items = rvParse(wrap.querySelector('#rvAddText').value);
      const msg = wrap.querySelector('#rvAddMsg');
      if (!items.length) { msg.textContent = '주소가 있는 줄이 없어요.'; return; }
      msg.textContent = `${items.length}건 넣는 중…`;
      const { data, error } = await sb.rpc('admin_review_post_add', { p_items: items });
      if (error) { msg.textContent = '실패: ' + error.message; return; }
      toast(`${data.added}건 넣었어요` + (data.skipped ? ` (${data.skipped}건은 이미 있거나 주소가 아니라 건너뜀)` : ''));
      renderEventReviews(true);
    });
  }
  // 예식이 아직 배정 전이면 작가 이름이 비어 있다. 배정한 뒤 이걸 누르면 채워진다.
  // 이름은 «옮겨 담은» 값이라 예약이 바뀌어도 저절로 안 따라온다 (빈 것만 채우고 적힌 건 안 덮는다)
  const refill = wrap.querySelector('#rvRefill');
  if (refill) {
    refill.addEventListener('click', async () => {
      const { data, error } = await sb.rpc('admin_review_post_refill');
      if (error) { alert('실패: ' + error.message); return; }
      toast(data.filled ? `${data.filled}건 채웠어요` : '아직 배정되지 않은 예식이라 채울 게 없어요');
      renderEventReviews(true);
    });
  }
  const take = wrap.querySelector('#rvTakeAll');
  if (take) {
    take.addEventListener('click', async () => {
      const { data, error } = await sb.rpc('admin_review_post_add', { p_items: rvPosts.candidates });
      if (error) { alert('실패: ' + error.message); return; }
      toast(`${data.added}건 실었어요`);
      renderEventReviews(true);
    });
  }
  wrap.querySelectorAll('[data-rvp]').forEach((b) => b.addEventListener('click', async () => {
    const act = b.dataset.rvp;
    if (act === 'delete' && !confirm('이 후기를 목록에서 지울까요? (신부님이 남긴 원본은 그대로 있습니다)')) return;
    const { error } = await sb.rpc('admin_review_post_set', { p_id: b.dataset.id, p_action: act });
    if (error) { alert('실패: ' + error.message); return; }
    toast({ show: '홈페이지에 올렸어요', hide: '홈페이지에서 내렸어요', delete: '지웠어요' }[act]);
    renderEventReviews(true);
  }));
}

function rvRow(r) {
  const wed = r.wedding_date ? `<small>예식 ${esc(fmtDateShort(r.wedding_date))}</small>` : '';
  // 링크가 없는 줄은 «없다» 고 분명히 적는다. 빈칸으로 두면 있는 줄처럼 읽힌다
  const body = r.has_link
    ? `<a class="rv-link" href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.link)}</a>`
    : '<span class="rv-nolink">링크 없음 — 예약 상세에서 체크한 건</span>';
  return `
  <div class="rv-item${r.status === 'pending' ? ' pending' : ''}">
    <div class="rv-main">
      <p class="rv-who"><b>${esc(r.name || '-')}</b> ${wed}</p>
      ${body}
    </div>
    <div class="rv-side">
      <span class="rv-tag${r.has_link ? '' : ' off'}">${esc(r.where || '-')}</span>
      <span class="rv-rw">${esc(r.reward || '-')}</span>
      <span class="rv-when">${esc(r.created_at || '')} 등록${r.status === 'pending' ? ' · <b>승인 대기</b>' : ''}</span>
    </div>
  </div>`;
}

/* ===== 앨범 발주 (대표 요청 2026-08-24) =====
   쓰시던 「발주 내역 관리」를 관리자 안으로 옮긴 것.
   예약(bookings)과는 잇지 않는다 — 신부가 셀렉을 보내야 작업이 들어가서 예식과 시점이
   제각각이고(24년 촬영이 지금 들어오기도 한다), 억지로 이으면 오히려 틀린다.
   여기서 넣은 금액은 「예약·매출」의 그 달 비용으로 빠진다. */
const abWon = (n) => Number(n || 0).toLocaleString('ko-KR') + '원';
const abYmd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  + '-' + String(d.getDate()).padStart(2, '0');
const abThisMonth = () => abYmd(new Date()).slice(0, 7);

let abPrices = [];          // 살아 있는 단가 목록
let abPick = {};            // 새 발주에서 고른 것 { 단가id: 수량 }
let abExtra = [];           // 기타 항목 [{ name, unit, qty }]
let abEditId = null;        // 고치는 중이면 그 발주 id
let abListMonth = 'all';    // 내역에서 고른 달
let abStatMonth = null;     // 통계에서 보는 달 (없으면 이번 달)
let abPaid = 'all';
let abQ = '';
let abLoaded = false;
let abPlans = [];           // 발주 예정 — 보정 탭 「앨범」 에서 「발주했음」 을 누른 분 (DB 20261229d)
let abPlanKey = null;       // 「고쳐서 등록」 으로 아래 폼에 올려 둔 분

async function renderAlbum() {
  if (!$('abList')) return;
  if (!abLoaded) $('abList').innerHTML = '<p class="empty">불러오는 중…</p>';
  if (!$('abDate').value) $('abDate').value = abYmd(new Date());
  const pr = await sb.rpc('admin_album_prices');
  if (pr.error) { $('abList').innerHTML = '<p class="empty">불러오지 못했습니다. (' + esc(pr.error.message) + ')</p>'; return; }
  abPrices = Array.isArray(pr.data) ? pr.data : [];
  abLoaded = true;
  abRenderGrid();
  await Promise.all([abPlanLoad(), abRenderList(), abRenderStats()]);
}

/* ── 발주 예정 (2026-12-29 대표 4662 «발주 했음 누르면 발주 칸에 … 예식 날짜 성함 해서 발주 예정으로 새 발주 위에 띄워주고 내가 확인하면 자동발주 등록되게») ──
   권수·페이지 수로 상품을 미리 고른다 — 화보 40 (1~3권) · 4권은 3권 + 화보 추가 · 40쪽 넘는 만큼 페이지 추가 × 권수 (대표 4668 «한권에 4페이지가 느는거고 3권이니까 12페이지지»)
   단가표에서 이름으로 찾는다. 못 찾거나 권수를 모르면 (또는 5권부터) 「상품 골라서 등록」 만 */
function abPlanLines(x) {
  const n = Number(x.albums) || 0, over = Math.max(0, (Number(x.pages) || 40) - 40);
  const find = (re) => abPrices.find((p) => re.test(String(p.name || '').replace(/\s/g, '')));
  if (n < 1 || n > 4) return null;
  const want = [[find(new RegExp('^화보40.*\\(' + Math.min(n, 3) + '권\\)')), 1]];
  if (n === 4) want.push([find(/^화보추가/), 1]);
  if (over) want.push([find(/^페이지추가/), over * n]);
  return want.every(([p]) => p) ? want.map(([p, q]) => ({ price_item_id: p.id, name: p.name, unit: p.unit, qty: q, item_type: p.type, kind: 'item' })) : null;
}
async function abPlanLoad() {
  const card = $('abPlanCard');
  if (!card) return;
  const { data, error } = await sb.rpc('admin_album_plans');
  abPlans = Array.isArray(data) ? data : [];
  card.hidden = !error && !abPlans.length;
  $('abPlanN').textContent = abPlans.length || '';
  $('abPlans').innerHTML = error ? '<p class="empty sm">발주 예정을 불러오지 못했습니다. (' + esc(error.message) + ')</p>' : abPlans.map(abPlanRow).join('');
}
function abPlanRow(x) {
  const l = abPlanLines(x), pg = Number(x.pages) || 0;
  return '<div class="ab-plan">'
    + '<p class="ab-plan-h"><b>' + esc(x.customer) + '</b>' + (x.demo ? '<i>시험</i>' : '')
    + '<span>' + (l ? abWon(l.reduce((n, i) => n + i.unit * i.qty, 0)) : '') + '</span></p>'
    + '<p class="ab-plan-i">' + (l ? abLineText(l) : '앨범 ' + (Number(x.albums) > 0 ? Number(x.albums) + '권' : '있음 (권수 모름)') + (pg ? ' · ' + pg + '페이지' : '') + ' — 상품을 골라 주세요') + '</p>'
    + (x.dup ? '<p class="ab-plan-dup">발주 내역에 같은 이름이 이미 있습니다 (' + esc(ymdDot(x.dup)) + ')</p>' : '')
    + '<div class="ab-act">' + (l ? '<button type="button" class="btn-sm dl-save" data-abplan="go" data-k="' + esc(x.key) + '">발주 등록</button>' : '')
    + '<button type="button" class="btn-sm" data-abplan="edit" data-k="' + esc(x.key) + '">' + (l ? '고쳐서 등록' : '상품 골라서 등록') + '</button>'
    + '<button type="button" class="btn-sm" data-abplan="skip" data-k="' + esc(x.key) + '">빼기</button></div></div>';
}
// 등록한 뒤 — 발주 내역·매입·홈 순이익까지 새로
async function abPlanDone(r) {
  toast(r.demo ? '시험용이라 발주 내역에는 넣지 않았습니다. 실제 신부님은 바로 들어갑니다.' : r.already ? '이미 발주 내역에 있습니다.' : '발주 내역에 넣었습니다. ' + abWon(r.total));
  await Promise.all([abPlanLoad(), abRenderList(), abRenderStats()]);
  if (!r.demo) { renderHomeStats(true); salesLoaded = false; }
}
async function abPlanTap(b) {
  const x = abPlans.find((p) => p.key === b.dataset.k), act = b.dataset.abplan;
  if (!x) return;
  if (act === 'edit') {
    abClear();
    (abPlanLines(x) || []).forEach((l) => { abPick[l.price_item_id] = l.qty; });
    abPlanKey = x.key;
    $('abCust').value = x.customer; $('abDate').value = x.date;
    abRenderGrid();
    $('abCust').closest('.dash-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('여기서 고친 뒤 [발주 등록]을 누르세요.');
    return;
  }
  if (act === 'skip' && !confirm(x.customer + ' — 발주 예정에서 뺄까요?\n발주 내역에는 넣지 않습니다. 보정 탭 「앨범」 에서 되돌린 뒤 「발주했음」 을 다시 누르면 또 올라옵니다.')) return;
  b.disabled = true;
  const { data, error } = act === 'skip' ? await sb.rpc('admin_album_plan_skip', { p_key: x.key })
    : await sb.rpc('admin_album_plan_save', { p_key: x.key, p_customer: x.customer, p_date: x.date, p_lines: abPlanLines(x).map((l) => ({ kind: 'item', price_item_id: l.price_item_id, qty: l.qty })) });
  if (error) { b.disabled = false; toast('하지 못했습니다. ' + error.message); return; }
  if (abPlanKey === x.key) abClear();
  if (act === 'skip') { toast('발주 예정에서 뺐습니다.'); await abPlanLoad(); } else await abPlanDone(data || {});
}

/* ── 새 발주 ── */
function abRenderGrid() {
  const box = $('abGrid');
  if (!box) return;
  box.innerHTML = abPrices.filter((p) => String(p.name || '').trim()).map((p) => {
    if (p.type === 'check') {
      const on = abPick[p.id] > 0;
      return '<button type="button" class="ab-item' + (on ? ' on' : '') + '" data-ck="' + esc(p.id) + '">'
        + '<span class="ab-nm">' + esc(p.name) + '</span>'
        + '<span class="ab-un">' + abWon(p.unit) + '</span></button>';
    }
    // 수량 칸을 단가와 같은 줄에 둔다 (대표 요청 2026-08-26 «수량 넣는 칸 올려줘
    // 그래서 박스크기 전부 동일하게»). 따로 한 줄을 쓰면 이 카드만 키가 커진다
    return '<div class="ab-item qty' + (abPick[p.id] > 0 ? ' on' : '') + '">'
      + '<span class="ab-nm">' + esc(p.name) + '</span>'
      + '<span class="ab-un">' + abWon(p.unit) + ' ×'
      + '<input type="number" min="0" step="1" class="ab-q" data-qt="' + esc(p.id) + '" value="'
      + (abPick[p.id] || '') + '" placeholder="0" /></span></div>';
  }).join('') || '<p class="empty sm">단가 항목이 없습니다. 아래 「단가 설정」에서 넣어주세요.</p>';
  abRenderExtras();
  abSum();
}

function abRenderExtras() {
  const box = $('abExtras');
  if (!box) return;
  box.innerHTML = abExtra.map((x, i) => '<div class="ab-ex" data-ex="' + i + '">'
    + '<input type="text" class="ab-ex-n" placeholder="항목 이름" value="' + esc(x.name || '') + '" />'
    + '<input type="number" class="ab-ex-u" min="0" placeholder="단가" value="' + (x.unit || '') + '" />'
    + '<span class="ab-ex-x">×</span>'
    + '<input type="number" class="ab-ex-q" min="1" placeholder="수량" value="' + (x.qty || '') + '" />'
    + '<span class="ab-ex-s">' + abWon((x.unit || 0) * (x.qty || 0)) + '</span>'
    + '<button type="button" class="ab-ex-del" data-exdel="' + i + '">✕</button></div>').join('');
}

function abSum() {
  let t = 0;
  abPrices.forEach((p) => { const q = Number(abPick[p.id]) || 0; if (q > 0) t += p.unit * q; });
  abExtra.forEach((x) => { t += (Number(x.unit) || 0) * (Number(x.qty) || 0); });
  if ($('abNewSum')) $('abNewSum').textContent = abWon(t);
  if ($('abSave')) $('abSave').textContent = abEditId ? '고쳐 저장' : abPlanKey ? '발주 등록' : '발주 저장';
  return t;
}

function abClear() {
  abPick = {}; abExtra = []; abEditId = null; abPlanKey = null;
  if ($('abCust')) $('abCust').value = '';
  if ($('abDate')) $('abDate').value = abYmd(new Date());
  abRenderGrid();
}

async function abSave() {
  const cust = ($('abCust').value || '').trim();
  const date = $('abDate').value;
  if (!cust) { toast('고객 이름을 적어주세요.'); $('abCust').focus(); return; }
  if (!date) { toast('발주 날짜를 골라주세요.'); return; }
  const lines = [];
  abPrices.forEach((p) => {
    const q = Number(abPick[p.id]) || 0;
    if (q > 0) lines.push({ kind: 'item', price_item_id: p.id, qty: p.type === 'check' ? 1 : q });
  });
  abExtra.forEach((x) => {
    const q = Number(x.qty) || 0;
    if (q > 0) lines.push({ kind: 'extra', name: (x.name || '').trim() || '기타', unit: Number(x.unit) || 0, qty: q });
  });
  if (!lines.length) { toast('상품을 하나 이상 고르세요.'); return; }

  $('abSave').disabled = true;
  const { data, error } = abPlanKey ? await sb.rpc('admin_album_plan_save', { p_key: abPlanKey, p_customer: cust, p_date: date, p_lines: lines })
    : await sb.rpc('admin_album_order_save',
    { p_id: abEditId, p_customer: cust, p_date: date, p_lines: lines });
  $('abSave').disabled = false;
  if (error) { toast('저장하지 못했습니다. ' + error.message); return; }
  if (abPlanKey) { abClear(); await abPlanDone(data || {}); return; }
  toast((abEditId ? '고쳤습니다. ' : '넣었습니다. ') + abWon(data && data.total));
  abClear();
  await Promise.all([abRenderList(), abRenderStats()]);
  renderHomeStats(true);          // 순이익이 바뀌었으니 홈 숫자도 새로
  salesLoaded = false;
}

/* ── 내역 ── */
function abLineText(lines) {
  return (lines || []).map((l) => (l.kind === 'extra' ? esc(l.name) + '×' + l.qty
    : l.item_type === 'check' ? esc(l.name) : esc(l.name) + ' ' + l.qty)).join(' · ');
}

async function abRenderList() {
  const box = $('abList');
  if (!box) return;
  const { data, error } = await sb.rpc('admin_album_orders',
    { p_month: abListMonth, p_paid: abPaid, p_q: abQ || null, p_limit: 400 });
  if (error || !data) { box.innerHTML = '<p class="empty">불러오지 못했습니다.</p>'; return; }

  // 달 탭 — 올해는 달마다, 지난 해는 해로 묶는다
  const ms = data.months || [];
  const thisY = String(new Date().getFullYear());
  const years = [];
  ms.forEach((m) => { const y = m.slice(0, 4); if (y !== thisY && years.indexOf(y) < 0) years.push(y); });
  const tab = (v, label) => '<button class="ab-tab' + (abListMonth === v ? ' active' : '') + '" data-abm="'
    + esc(v) + '">' + esc(label) + '</button>';
  $('abMonths').innerHTML = tab('all', '전체')
    + ms.filter((m) => m.slice(0, 4) === thisY)
        .map((m) => tab(m, m.slice(5) + '월' + (m === abThisMonth() ? ' (이번 달)' : ''))).join('')
    + years.map((y) => tab(y, y + '년')).join('');

  $('abListSum').textContent = data.count + '건 · ' + abWon(data.total);
  const items = data.items || [];
  box.innerHTML = items.length ? items.map((x) => '<div class="ab-row' + (x.paid ? '' : ' unpaid') + '" data-ab="' + esc(x.id) + '">'
    + '<span class="ab-d">' + esc(ymdDot(x.order_date)) + '</span>'
    + '<span class="ab-c">' + esc(x.customer) + '</span>'
    + '<span class="ab-i">' + abLineText(x.lines) + '</span>'
    + '<span class="ab-t">' + abWon(x.total) + '</span>'
    + '<label class="ab-p"><input type="checkbox" data-abpaid="' + esc(x.id) + '"' + (x.paid ? ' checked' : '') + ' />'
    + '<span>' + (x.paid ? '완료' : '미결제') + '</span></label>'
    + '<span class="ab-b"><button class="btn-sm" data-abedit="' + esc(x.id) + '">수정</button>'
    + '<button class="btn-sm od-cancel" data-abdel="' + esc(x.id) + '">삭제</button></span>'
    + '</div>').join('')
    + (data.shown < data.count ? '<p class="st-note">앞의 ' + data.shown + '건만 보여드립니다. 달로 좁혀 보세요.</p>' : '')
    : '<p class="empty sm">해당하는 발주가 없습니다.</p>';
}

/* ── 통계 ── */
/* 「전체 미결제」 — 위 넉 칸은 **고른 달만** 센다. 그래서 지난달 발주를 결제완료로 체크해도 이번 달 칸은 그대로라
   미결제가 잘못 세어지는 것처럼 보였다 (대표 2026-12-01 «미결제가 제대로 계산이 안됨» → 12-10 «가자»).
   달마다 미결제는 서버가 이미 주고 있다 (by_month 의 unpaid) — 여기서는 더하기만 한다.
   누르면 아래 내역이 「모든 달 · 미결제」 로 바뀌고 그리로 내려간다 (abShowUnpaid) */
function abUnpaidAll(byMonth) {
  const list = (byMonth || []).filter((x) => Number(x.unpaid) > 0)
    .sort((x, y) => (x.m < y.m ? -1 : 1));               // 오래 밀린 달이 앞
  const sum = list.reduce((n, x) => n + Number(x.unpaid), 0);
  const head = '<span class="st-k">전체 미결제 <small>모든 달</small></span>';
  if (!sum) return '<div class="st-card ab-allun">' + head + '<strong>0원</strong><span class="st-sub">밀린 결제가 없습니다</span></div>';
  const y = abThisMonth().slice(0, 4);
  const mon = (m) => (m.slice(0, 4) === y ? '' : m.slice(2, 4) + '년 ') + Number(m.slice(5)) + '월';
  return '<button type="button" class="st-card ab-allun" data-aball="1">' + head
    + '<strong class="ab-no">' + abWon(sum) + '</strong>'
    + '<span class="st-sub">' + list.map((x) => '<span>' + esc(mon(x.m)) + ' ' + Number(x.unpaid).toLocaleString('ko-KR') + '</span>').join('') + '</span>'
    + '<span class="ab-allun-go">목록 보기 ↓</span></button>';
}

async function abRenderStats() {
  const box = $('abStatCards');
  if (!box) return;
  const { data, error } = await sb.rpc('admin_album_stats', { p_month: abStatMonth });
  if (error || !data) { box.innerHTML = '<p class="empty sm">불러오지 못했습니다.</p>'; return; }
  abStatMonth = data.month;
  const s = data.sum || {};
  $('abStatM').textContent = String(data.month).slice(0, 4) + '년 ' + Number(String(data.month).slice(5)) + '월';
  const card = (k, v, sub, cls) => '<div class="st-card"><span class="st-k">' + k + '</span><strong'
    + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</strong><span class="st-sub">' + (sub || '') + '</span></div>';
  box.innerHTML = card('총매입', abWon(s.total))
    + card('결제완료', abWon(s.paid), '', 'ab-ok')
    + card(Number(String(data.month).slice(5)) + '월 미결제', abWon(s.unpaid), '', Number(s.unpaid) > 0 ? 'ab-no' : '')
    + card('건수', (s.count || 0) + '건', (s.people || 0) + '명')
    + abUnpaidAll(data.by_month);

  const bm = data.by_month || [];
  const bmMax = Math.max(1, ...bm.map((x) => Number(x.total) || 0));
  $('abByMonth').innerHTML = bm.length ? bm.map((x) => '<div class="st-row'
    + (x.m === data.month ? ' ab-now' : '') + '" data-abstat="' + esc(x.m) + '">'
    + '<span class="st-row-bar" style="width:' + Math.round((x.total / bmMax) * 100) + '%"></span>'
    + '<span class="st-row-k">' + esc(x.m.replace('-', '.')) + ' <small>' + x.n + '건</small></span>'
    + '<span class="st-row-v">' + abWon(x.total) + '</span></div>').join('')
    : '<p class="empty sm">아직 없습니다.</p>';

  const bi = data.by_item || [];
  const biMax = Math.max(1, ...bi.map((x) => Number(x.total) || 0));
  $('abByItem').innerHTML = bi.length ? bi.map((x) => '<div class="st-row">'
    + '<span class="st-row-bar" style="width:' + Math.round((x.total / biMax) * 100) + '%"></span>'
    + '<span class="st-row-k">' + esc(x.nm) + ' <small>' + x.qty + '개</small></span>'
    + '<span class="st-row-v">' + abWon(x.total) + '</span></div>').join('')
    : '<p class="empty sm">이 달에는 발주가 없습니다.</p>';
}

/* ── 단가 설정 ── */
async function abRenderPrices() {
  const box = $('abPrices');
  if (!box) return;
  const { data, error } = await sb.rpc('admin_album_prices');
  if (error) { box.innerHTML = '<p class="empty sm">불러오지 못했습니다.</p>'; return; }
  abPrices = Array.isArray(data) ? data : [];
  box.innerHTML = abPrices.map((p, i) => '<div class="ab-pr" data-pr="' + esc(p.id) + '">'
    + '<input type="text" class="ab-pr-n" value="' + esc(p.name) + '" />'
    + '<input type="number" class="ab-pr-u" min="0" value="' + p.unit + '" />'
    + '<select class="ab-pr-t"><option value="check"' + (p.type === 'check' ? ' selected' : '') + '>체크</option>'
    + '<option value="qty"' + (p.type === 'qty' ? ' selected' : '') + '>수량</option></select>'
    + '<button class="btn-sm ab-pr-up"' + (i === 0 ? ' disabled' : '') + '>▲</button>'
    + '<button class="btn-sm ab-pr-dn"' + (i === abPrices.length - 1 ? ' disabled' : '') + '>▼</button>'
    + '<button class="btn-sm od-cancel ab-pr-del">삭제</button></div>').join('')
    || '<p class="empty sm">항목이 없습니다.</p>';
  abRenderGrid();
}

/* ── 손가락 ── */
if ($('abGrid')) {
  $('abGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ck]');
    if (!b) return;
    const id = b.dataset.ck;
    abPick[id] = abPick[id] > 0 ? 0 : 1;
    abRenderGrid();
  });
  $('abGrid').addEventListener('input', (e) => {
    const q = e.target.closest('[data-qt]');
    if (!q) return;
    abPick[q.dataset.qt] = Math.max(0, Number(q.value) || 0);
    q.closest('.ab-item').classList.toggle('on', abPick[q.dataset.qt] > 0);
    abSum();
  });
}
if ($('abExtras')) {
  $('abExtras').addEventListener('input', (e) => {
    const row = e.target.closest('[data-ex]');
    if (!row) return;
    const i = Number(row.dataset.ex);
    if (e.target.classList.contains('ab-ex-n')) abExtra[i].name = e.target.value;
    if (e.target.classList.contains('ab-ex-u')) abExtra[i].unit = Number(e.target.value) || 0;
    if (e.target.classList.contains('ab-ex-q')) abExtra[i].qty = Number(e.target.value) || 0;
    row.querySelector('.ab-ex-s').textContent = abWon((abExtra[i].unit || 0) * (abExtra[i].qty || 0));
    abSum();
  });
  $('abExtras').addEventListener('click', (e) => {
    const d = e.target.closest('[data-exdel]');
    if (!d) return;
    abExtra.splice(Number(d.dataset.exdel), 1);
    abRenderExtras(); abSum();
  });
}
if ($('abAddExtra')) $('abAddExtra').addEventListener('click', () => {
  abExtra.push({ name: '', unit: 0, qty: 1 }); abRenderExtras(); abSum();
});
if ($('abReset')) $('abReset').addEventListener('click', abClear);
if ($('abPlans')) $('abPlans').addEventListener('click', (e) => { const b = e.target.closest('[data-abplan]'); if (b) abPlanTap(b); });
if ($('abSave')) $('abSave').addEventListener('click', abSave);

if ($('abMonths')) $('abMonths').addEventListener('click', (e) => {
  const b = e.target.closest('[data-abm]');
  if (!b) return;
  abListMonth = b.dataset.abm; abRenderList();
});
document.querySelectorAll('.ab-paid button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.ab-paid button').forEach((x) => x.classList.toggle('active', x === b));
  abPaid = b.dataset.paid; abRenderList();
}));
if ($('abQ')) $('abQ').addEventListener('input', () => {
  clearTimeout(abQ._t);
  abQ._t = setTimeout(() => { abQ = $('abQ').value.trim(); abRenderList(); }, 300);
});

if ($('abList')) $('abList').addEventListener('click', async (e) => {
  const pd = e.target.closest('[data-abpaid]');
  if (pd) {
    const r = await sb.rpc('admin_album_order_paid', { p_id: pd.dataset.abpaid, p_paid: pd.checked });
    if (r.error) { pd.checked = !pd.checked; toast('바꾸지 못했습니다.'); return; }
    salesLoaded = false;
    await Promise.all([abRenderList(), abRenderStats()]);
    return;
  }
  const ed = e.target.closest('[data-abedit]');
  if (ed) { abLoadForEdit(ed.dataset.abedit); return; }
  const dl = e.target.closest('[data-abdel]');
  if (dl) {
    const row = dl.closest('.ab-row');
    const who = row ? (row.querySelector('.ab-c') || {}).textContent : '';
    if (!confirm(who + ' 발주를 지울까요? 되돌릴 수 없습니다.')) return;
    const r = await sb.rpc('admin_album_order_del', { p_id: dl.dataset.abdel });
    if (r.error) { toast('지우지 못했습니다.'); return; }
    toast('지웠습니다.');
    salesLoaded = false;
    await Promise.all([abPlanLoad(), abRenderList(), abRenderStats()]);   // 「발주 예정」 에서 넣은 것이면 거기로 다시 올라온다
    renderHomeStats(true);
  }
});

// 고칠 것을 위 폼에 올려둔다. 원본은 지우지 않는다 — 저장하면 그 자리에서 바뀐다
async function abLoadForEdit(id) {
  const { data } = await sb.rpc('admin_album_orders', { p_month: 'all', p_paid: 'all', p_q: null, p_limit: 2000 });
  const o = ((data || {}).items || []).find((x) => x.id === id);
  if (!o) { toast('그 발주를 찾지 못했습니다.'); return; }
  abEditId = id; abPlanKey = null;
  abPick = {}; abExtra = [];
  (o.lines || []).forEach((l) => {
    if (l.kind === 'extra') abExtra.push({ name: l.name, unit: l.unit, qty: l.qty });
    else if (l.price_item_id) abPick[l.price_item_id] = l.qty;
  });
  $('abCust').value = o.customer;
  $('abDate').value = String(o.order_date).slice(0, 10);
  abRenderGrid();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast('위에서 고친 뒤 [고쳐 저장]을 누르세요. 결제 여부는 그대로 남습니다.');
}

if ($('abPrev')) $('abPrev').addEventListener('click', () => { abStatMove(-1); });
if ($('abNext')) $('abNext').addEventListener('click', () => { abStatMove(1); });
if ($('abThis')) $('abThis').addEventListener('click', () => { abStatMonth = abThisMonth(); abRenderStats(); });
function abStatMove(d) {
  const [y, m] = String(abStatMonth || abThisMonth()).split('-').map(Number);
  const t = new Date(y, m - 1 + d, 1);
  abStatMonth = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
  abRenderStats();
}
if ($('abStatCards')) $('abStatCards').addEventListener('click', (e) => {
  if (e.target.closest('[data-aball]')) abShowUnpaid();
});
/* 「전체 미결제」 를 누르면 — 내역을 모든 달 · 미결제만으로 바꾸고 그리로 내려간다.
   찾던 이름이 남아 있으면 그 사람 것만 나와 합계가 안 맞는다 → 비운다 */
async function abShowUnpaid() {
  abListMonth = 'all'; abPaid = 'unpaid'; abQ = '';
  if ($('abQ')) $('abQ').value = '';
  document.querySelectorAll('.ab-paid button').forEach((x) => x.classList.toggle('active', x.dataset.paid === 'unpaid'));
  await abRenderList();
  $('abList').scrollTop = 0;
  $('abListCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
if ($('abByMonth')) $('abByMonth').addEventListener('click', (e) => {
  const r = e.target.closest('[data-abstat]');
  if (r) { abStatMonth = r.dataset.abstat; abRenderStats(); }
});

if ($('abPriceToggle')) $('abPriceToggle').addEventListener('click', () => {
  const body = $('abPriceBody');
  const open = body.hidden;
  body.hidden = !open;
  $('abPriceToggle').setAttribute('aria-expanded', String(open));
  const caret = $('abPriceToggle').querySelector('.sv-caret');
  if (caret) caret.textContent = open ? '▴' : '▾';
  if (open) abRenderPrices();
});
if ($('abPriceAdd')) $('abPriceAdd').addEventListener('click', async () => {
  const r = await sb.rpc('admin_album_price_save',
    { p_id: null, p_name: '새 항목', p_unit: 0, p_type: 'check', p_active: true });
  if (r.error) { toast('넣지 못했습니다.'); return; }
  await abRenderPrices();
});
if ($('abPrices')) {
  // 고치는 즉시 저장한다 (원본도 그랬다). 너무 자주 부르지 않게 잠깐 기다렸다가
  const save = (row) => {
    clearTimeout(row._t);
    row._t = setTimeout(async () => {
      const r = await sb.rpc('admin_album_price_save', {
        p_id: row.dataset.pr,
        p_name: row.querySelector('.ab-pr-n').value,
        p_unit: Number(row.querySelector('.ab-pr-u').value) || 0,
        p_type: row.querySelector('.ab-pr-t').value,
        p_active: true });
      if (r.error) { toast('저장하지 못했습니다.'); return; }
      abPrices = abPrices.map((p) => (p.id === row.dataset.pr && r.data ? r.data : p));
      abRenderGrid();
      toast('저장했습니다.');
    }, 600);
  };
  $('abPrices').addEventListener('input', (e) => {
    const row = e.target.closest('[data-pr]'); if (row) save(row);
  });
  $('abPrices').addEventListener('change', (e) => {
    const row = e.target.closest('[data-pr]'); if (row) save(row);
  });
  $('abPrices').addEventListener('click', async (e) => {
    const row = e.target.closest('[data-pr]');
    if (!row) return;
    if (e.target.classList.contains('ab-pr-del')) {
      if (!confirm('이 항목을 지울까요? 과거 발주 금액은 그대로 남습니다.')) return;
      const r = await sb.rpc('admin_album_price_off', { p_id: row.dataset.pr });
      if (r.error) { toast('지우지 못했습니다.'); return; }
      toast('지웠습니다.'); await abRenderPrices(); return;
    }
    const up = e.target.classList.contains('ab-pr-up');
    const dn = e.target.classList.contains('ab-pr-dn');
    if (!up && !dn) return;
    const ids = abPrices.map((p) => p.id);
    const i = ids.indexOf(row.dataset.pr);
    const j = up ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    const r = await sb.rpc('admin_album_price_order', { p_ids: ids });
    if (r.error) { toast('순서를 바꾸지 못했습니다.'); return; }
    await abRenderPrices();
  });
}

/* ===== 설정 하위탭 (상품·가격 · 갤러리 · 배정 이력) =====
   작가관리는 「작가」 메뉴로 옮겼다 (대표 지시 2026-08-28) ===== */
let currentSubtab = 'pricing';
function showSubtab(st) {
  currentSubtab = st;
  if ($('tab-pricing')) $('tab-pricing').hidden = st !== 'pricing';
  if ($('tab-gallery')) $('tab-gallery').hidden = st !== 'gallery';
  if ($('tab-penalty')) $('tab-penalty').hidden = st !== 'penalty';
  // ⚠ 배정 이력은 2026-09-08 에 캘린더 밑으로 갔다. 여기서 건드리면 남의 칸을 끈다
  // ⚠ 설정 안의 단추만 만진다. 캘린더·작가 쪽도 .sub-tab 이라 통째로 찾으면 남의 것을 끈다
  const box = document.querySelector('#tab-settings .dash-subtabs');
  if (box) box.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.subtab === st));
  setHash('settings/' + st);
  if (st === 'pricing') renderPricing();
  if (st === 'gallery') loadGallery();
  if (st === 'penalty') renderPenalty();
}
const dashSubtabs = document.querySelector('#tab-settings .dash-subtabs');
if (dashSubtabs) dashSubtabs.addEventListener('click', (e) => {
  const t = e.target.closest('.sub-tab'); if (!t) return;
  showSubtab(t.dataset.subtab);
});

/* ===== 위약금 계산 (설정 → 위약금 계산) =====
   대표 2026-12-22 «그 취소 위약금 계산기 하나 만들자 / 예식 날짜랑 잔금 기입하면 지금 날짜기준으로 위약금 얼마인지 안내» → «관리자 화면에».
   규정(rules.html 「일방적 계약 취소시 위약금」) 그대로 — 예식 날짜 기준 당일~30일 내 잔금의 80% · 31일~60일 내 50% · 그보다 앞이면 없음.
   남은 날은 오늘 한국 날짜부터 예식일까지 센다 (예식 당일 = 0일 · 30일 전 = 80% · 31일 전 = 50% · 60일 전 = 50% · 61일 전 = 없음).
   ⚠ 규정을 바꾸면 PN_RULES 와 rules.html 을 같이 고친다 — 시험 penalty.test.mjs 가 둘을 견준다 */
const PN_RULES = [{ upTo: 30, pct: 80 }, { upTo: 60, pct: 50 }]; // 남은 날이 upTo 이하면 그 %. 작은 것부터
// 한국 날짜 'YYYY-MM-DD' — 기기 시계가 다른 나라에 맞춰져 있어도 한국 날로 센다
const pnTodayKst = (now = Date.now()) => new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
const pnDayNo = (ymd) => { const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const pnYmd = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
// 「1월 22일(금)」 / 해가 다르면 「2027년 1월 22일(금)」
const pnMd = (ymd, today) => {
  const n = pnDayNo(ymd), dt = new Date(n * 86400000);
  const y = dt.getUTCFullYear();
  return (today && String(today).slice(0, 4) !== String(y) ? y + '년 ' : '')
    + (dt.getUTCMonth() + 1) + '월 ' + dt.getUTCDate() + '일(' + '일월화수목금토'[dt.getUTCDay()] + ')';
};
const pnComma = (w) => String(w).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const pnMan = (w) => { const m = Math.round(w / 1000) / 10; return (Number.isInteger(m) ? m : m.toFixed(1)) + '만원'; };
// wedding 'YYYY-MM-DD' · bal 만원(1만 이상이면 원으로 적으신 것으로 본다 — 잔금이 1억이 넘을 일은 없다) · today 'YYYY-MM-DD'
function penaltyCalc(wedding, bal, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(wedding || '').slice(0, 10))) return { err: 'date' };
  const t = String(bal == null ? '' : bal).replace(/[,\s]/g, '');
  const v = Number(t);
  if (t === '' || !Number.isFinite(v) || v < 0) return { err: 'bal' };
  const asWon = v >= 10000;
  const won = Math.round(asWon ? v : v * 10000);
  const days = pnDayNo(wedding) - pnDayNo(today);
  if (days < 0) return { err: 'past', days };
  const r = PN_RULES.find((x) => days <= x.upTo);
  const pct = r ? r.pct : 0;
  const fee = Math.round(won * pct / 100);
  // 더 무거운 구간이 시작하는 날 — 「○월 ○일부터 취소하면 80%」
  const nx = PN_RULES.filter((x) => x.upTo < days).pop();
  const next = nx ? { pct: nx.pct, from: pnYmd(pnDayNo(wedding) - nx.upTo) } : null;
  return { days, pct, won, fee, asWon, next };
}
function renderPenalty() {
  const out = $('pnOut');
  if (!out) return;
  const today = pnTodayKst();
  const r = penaltyCalc($('pnDate').value, $('pnBal').value, today);
  const todayTxt = pnMd(today);
  if (r.err === 'date' || r.err === 'bal') {
    out.innerHTML = `<p class="pn-empty">예식 날짜와 잔금을 넣으면 오늘 ${esc(todayTxt)} 기준 위약금이 나와요.</p>`;
    return;
  }
  if (r.err === 'past') {
    out.innerHTML = `<p class="pn-empty">예식이 이미 지났어요 (${-r.days}일 전).</p>`;
    return;
  }
  out.innerHTML = `
    <div class="pn-res${r.pct ? ' on' : ''}">
      <p class="pn-d">오늘 ${esc(todayTxt)} · 예식까지 <b>${r.days}일</b>${r.days === 0 ? ' (예식 당일)' : ''}</p>
      <p class="pn-amt">${r.pct ? `위약금 <b>${pnMan(r.fee)}</b>` : '<b>위약금 없음</b>'}</p>
      <p class="pn-sub">${r.pct
        ? `잔금 ${pnMan(r.won)}의 ${r.pct}% = ${pnComma(r.fee)}원`
        : '예식까지 61일 이상 남아 있어 위약금이 없어요.'}</p>
      ${r.next ? `<p class="pn-next">${esc(pnMd(r.next.from, today))}부터 취소하면 잔금의 ${r.next.pct}%</p>` : ''}
      ${r.asWon ? '<p class="pn-note">잔금을 원으로 적으신 것으로 보고 계산했어요.</p>' : ''}
    </div>`;
}
['pnDate', 'pnBal'].forEach((id) => {
  const el = $(id);
  if (el) { el.addEventListener('input', renderPenalty); el.addEventListener('change', renderPenalty); }
});

/* ===== 이벤트 (짝꿍 / 후기) ===== */
async function loadEvents() {
  const buddyList = $('evBuddyList'), reviewList = $('evReviewList');
  buddyList.innerHTML = '<p class="empty">불러오는 중…</p>';
  reviewList.innerHTML = '';
  const { data, error } = await sb.rpc('admin_event_list');
  if (error) { buddyList.innerHTML = `<p class="empty">불러오기 실패: ${esc(error.message)}</p>`; return; }
  renderBuddyList(data.buddies || []);
  renderReviewList(data.reviews || []);
  updateEventBadge(data);
}

// 이벤트는 홈 카드가 됐다 (2026-08-24). 챙길 게 없으면 카드째 접어 둔다.
// 승인된 것·처리 끝난 것 말고 «지금 손댈 게 있나» 만 센다
function updateEventBadge(data) {
  const pend = (data.buddies || []).filter((b) => b.status === 'matched').length
             + (data.reviews || []).filter((r) => r.status === 'pending').length;
  const n = $('dcEvents');
  if (n) n.textContent = pend;
  const card = $('card-events');
  if (card) card.hidden = pend === 0;
}

const EV_REWARD = (r) => (r === '앨범' ? '앨범 1권' : r === '할인' ? '1만원 할인' : (r || '-'));

function renderBuddyList(list) {
  const wrap = $('evBuddyList');
  list = (list || []).filter((b) => b.status !== 'approved'); // 승인된 건 숨김
  if (!list.length) { wrap.innerHTML = '<p class="empty">승인 대기 중인 짝꿍이 없어요.</p>'; return; }
  wrap.innerHTML = list.map((b) => {
    const pending = b.status === 'matched';
    const a = `${esc(b.a_name || '-')} <small>(${esc(fmtDate(b.a_date))})</small>`;
    const p = `${esc(b.b_name || '-')} <small>(${esc(fmtDate(b.b_date))})</small>`;
    return `
    <div class="ev-item${pending ? ' pending' : ''}">
      <div class="ev-main">
        <div class="ev-pair">${a} <span class="ev-amp">↔</span> ${p}</div>
        <div class="ev-meta">혜택 — ${esc(b.a_name || 'A')}: ${esc(EV_REWARD(b.a_reward))} / ${esc(b.b_name || 'B')}: ${esc(EV_REWARD(b.b_reward))}</div>
        <div class="ev-meta">${pending ? '<b class="ev-wait">승인 대기</b>' : '<span class="ev-done">승인 완료 ✓</span>'}</div>
      </div>
      <div class="ev-actions">
        ${pending
          ? `<button class="btn-sm ev-approve" data-kind="buddy" data-id="${b.id}">승인</button>
             <button class="btn-sm od-cancel ev-cancel" data-kind="buddy" data-id="${b.id}">취소</button>`
          : `<button class="btn-sm od-cancel ev-cancel" data-kind="buddy" data-id="${b.id}">취소</button>`}
      </div>
    </div>`;
  }).join('');
  bindEventActions();
}

function renderReviewList(list) {
  const wrap = $('evReviewList');
  list = (list || []).filter((r) => r.status !== 'approved'); // 승인된 건 숨김
  if (!list.length) { wrap.innerHTML = '<p class="empty">승인 대기 중인 후기가 없어요.</p>'; return; }
  wrap.innerHTML = list.map((r) => {
    const pending = r.status === 'pending';
    const st = r.status === 'approved' ? '<span class="ev-done">승인 완료 ✓</span>'
      : r.status === 'rejected' ? '<span class="ev-reject">반려됨</span>'
      : '<b class="ev-wait">승인 대기</b>';
    return `
    <div class="ev-item${pending ? ' pending' : ''}">
      <div class="ev-main">
        <div class="ev-pair">${esc(r.name || '-')}</div>
        <div class="ev-meta"><a href="${esc(r.link)}" target="_blank" rel="noopener" class="ev-link">${esc(r.link)}</a></div>
        <div class="ev-meta">혜택 ${esc(EV_REWARD(r.reward))} · ${st}</div>
      </div>
      <div class="ev-actions">
        ${pending
          ? `<button class="btn-sm ev-approve" data-kind="review" data-id="${r.id}">승인</button>
             <button class="btn-sm od-cancel ev-reject" data-kind="review" data-id="${r.id}">반려</button>`
          : `<button class="btn-sm ev-approve" data-kind="review" data-id="${r.id}">승인</button>`}
      </div>
    </div>`;
  }).join('');
  bindEventActions();
}

function bindEventActions() {
  document.querySelectorAll('#card-events .ev-approve').forEach((btn) =>
    btn.addEventListener('click', () => eventAction(btn.dataset.kind, btn.dataset.id, 'approve')));
  document.querySelectorAll('#card-events .ev-cancel').forEach((btn) =>
    btn.addEventListener('click', () => eventAction(btn.dataset.kind, btn.dataset.id, 'cancel')));
  document.querySelectorAll('#card-events .ev-reject').forEach((btn) =>
    btn.addEventListener('click', () => eventAction(btn.dataset.kind, btn.dataset.id, 'reject')));
}

async function eventAction(kind, id, action) {
  const rpc = kind === 'buddy' ? 'admin_buddy_set' : 'admin_review_set';
  const { error } = await sb.rpc(rpc, { p_id: id, p_action: action });
  if (error) { alert('처리 실패: ' + error.message); return; }
  const labels = { approve: '승인했어요', cancel: '취소했어요', reject: '반려했어요' };
  toast(labels[action] || '처리 완료');
  // 할인(승인된 '할인' 혜택)이 바뀔 수 있으니 갱신 후 대시보드 반영
  const dres = await sb.rpc('admin_event_discounts');
  eventDiscounts = (dres.data && typeof dres.data === 'object') ? dres.data : {};
  loadEvents();
  renderDashboard();
}

/* 대기 목록 — [{ file, url }] 하나씩 누적. url 은 **작게 줄인** 미리보기 (아직 만드는 중이면 null).
   대표 2026-12-08 «파일 드래그드롭 하고 나면 다 느리네 글자도 안쳐지고» — 전에는 72px 네모에 카메라 원본을
   그대로 띄워(URL.createObjectURL(원본)) 글자 하나 칠 때마다 수천만 화소 그림을 다시 그렸다.
   이제 face-focus.js 워커가 뒤에서 짧은 변 144px 로 줄여 준다. 워커를 못 쓰는 브라우저만 예전처럼 원본 */
let glQueue = [];
const glFiles = $('glFiles');
const glDrop = document.querySelector('.gl-upload');
const GQ_THUMB = 144;   // 72px 네모 × 화면 배율 2

function renderQueue() {
  const q = $('glQueue');
  if (!q) return;
  q.innerHTML = glQueue
    .map((it, i) => `<div class="gq-item">${it.url ? `<img src="${it.url}" alt="" />` : '<span class="gq-wait"></span>'}<button type="button" class="gq-x" data-i="${i}" aria-label="빼기">×</button></div>`)
    .join('');
  q.querySelectorAll('.gq-x').forEach((b) =>
    b.addEventListener('click', () => {
      const i = Number(b.dataset.i);
      if (glQueue[i].url) URL.revokeObjectURL(glQueue[i].url);
      glQueue.splice(i, 1);
      renderQueue();
    })
  );
  $('glFileLabel').textContent = glQueue.length ? glQueue.length + '장 대기 중 · 더 추가 가능' : '사진 선택 / 드래그앤드롭';
}
// 미리보기를 한 장씩 만든다 (한꺼번에 하면 원본 여러 장이 동시에 메모리에 풀린다)
let glThumbBusy = false;
async function glMakeThumbs() {
  if (glThumbBusy) return;
  glThumbBusy = true;
  try {
    for (;;) {
      const it = glQueue.find((x) => !x.url && !x.tried);
      if (!it) break;
      it.tried = true;
      let url = null;
      try {
        if (window.OTBFace && window.OTBFace.thumb) url = URL.createObjectURL(await window.OTBFace.thumb(it.file, GQ_THUMB));
      } catch (e) { url = null; }
      if (!url) url = URL.createObjectURL(it.file);   // 워커를 못 쓰면 예전처럼 원본
      if (glQueue.includes(it)) { it.url = url; renderQueue(); }
      else URL.revokeObjectURL(url);                  // 그새 뺀 사진
    }
  } finally {
    glThumbBusy = false;
  }
}
function addFiles(files) {
  Array.from(files)
    .filter((f) => f.type.startsWith('image/'))
    .forEach((f) => glQueue.push({ file: f, url: null }));
  renderQueue();
  glMakeThumbs();
}
function clearQueue() {
  glQueue.forEach((it) => { if (it.url) URL.revokeObjectURL(it.url); });
  glQueue = [];
  renderQueue();
}

if (glFiles) {
  glFiles.addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('glUploadBtn').addEventListener('click', uploadGallery);

  if (glDrop) {
    ['dragenter', 'dragover'].forEach((ev) =>
      glDrop.addEventListener(ev, (e) => { e.preventDefault(); glDrop.classList.add('drag'); })
    );
    glDrop.addEventListener('dragleave', (e) => { if (!glDrop.contains(e.relatedTarget)) glDrop.classList.remove('drag'); });
    glDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      glDrop.classList.remove('drag');
      if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });
  }
}

function setGlStatus(msg, type) {
  const s = $('glStatus');
  s.textContent = msg;
  s.className = 'gl-status' + (type ? ' ' + type : '');
}

// 클라이언트에서 리사이즈 (용량 작게) — 워커를 못 쓸 때만 화면에서 한다 (glPrepare)
function resizeImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(src);
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      cv.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('이미지 변환 실패'))), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('이미지를 읽을 수 없습니다')); };
    img.src = src;
  });
}

/* 올릴 사진의 얼굴을 찾아 네모로 자를 자리를 정한다 (대표 2026-10-27 «1번이 나을거 같은뎅» — 올릴 때 바로).
   규칙과 얼굴 찾기는 face-focus.js 한 곳 (옛 사진을 채운 것과 같은 규칙).
   ⚠ 무엇이든 실패하면 null — 사진은 그대로 올라가고 홈에서 예전처럼 가운데로 잘린다. 올리기를 막지 않는다 */
let glFaceReady = false;
async function glFocusOf(blob) {
  if (!window.OTBFace || typeof createImageBitmap !== 'function') return null;
  let bm = null;
  try {
    bm = await createImageBitmap(blob);
    const f = await window.OTBFace.focusForImage(bm);
    if (f) glFaceReady = true;
    return f;
  } catch (e) {
    return null;
  } finally {
    if (bm && bm.close) bm.close();
  }
}

/* 올릴 사진 하나 → { blob: 1400 으로 줄인 JPG, focus: 자를 자리 또는 null }
   대표 2026-12-08 «브라우저가 너무 버벅되는데» — 줄이기·얼굴 찾기를 face-focus.js 워커(뒤쪽 일꾼)에서 한다.
   화면에서 하던 것과 같은 셈이다(같은 파일). 워커를 못 쓰거나 실패하면 예전처럼 화면에서 한다 —
   사진을 못 읽는 것도 화면 쪽이 예전 그대로 「이미지를 읽을 수 없습니다」 로 알린다 */
async function glPrepare(file) {
  if (window.OTBFace && window.OTBFace.prepare) {
    try {
      const r = await window.OTBFace.prepare(file, 1400, 0.82);
      if (r && r.blob) {
        if (r.focus) glFaceReady = true;
        return { blob: r.blob, focus: r.focus || null };
      }
    } catch (e) {
      if (window.console) console.warn('뒤에서 줄이기 실패 — 화면에서 한다', e && e.message);
    }
  }
  const blob = await resizeImage(file, 1400, 0.82);
  return { blob, focus: await glFocusOf(blob) };
}

async function uploadGallery() {
  const files = glQueue.map((it) => it.file);
  const venue = $('glVenue').value.trim();
  // 올릴 때 작가도 같이 찍는다 (대표 요청 2026-08-25) — 나중에 손볼 일이 없게
  const upStaff = $('glUpStaff').value || null;
  if (!files.length) { setGlStatus('사진을 선택해 주세요.', 'err'); return; }
  const btn = $('glUploadBtn');
  btn.disabled = true;
  // 한 장을 올리는 동안 다음 한 장을 미리 줄여 둔다 (올리는 순서는 그대로 한 장씩)
  let next = glPrepare(files[0]);
  try {
    for (let i = 0; i < files.length; i++) {
      // 처음 한 장은 얼굴 찾는 엔진을 받느라 조금 걸린다 (한 번 받으면 브라우저가 기억한다)
      setGlStatus(i === 0 && !glFaceReady ? '얼굴 찾기 준비 중... (처음 한 번만 조금 걸려요)' : '업로드 중... (' + (i + 1) + '/' + files.length + ')');
      const { blob, focus } = await next;
      next = i + 1 < files.length ? glPrepare(files[i + 1]) : null;
      if (next) next.catch(() => {});   // 여기서 멈추면 다음 장 실패는 아무도 안 받는다 — 경고만 막는다
      setGlStatus('업로드 중... (' + (i + 1) + '/' + files.length + ')');
      const path = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
      const up = await sb.storage.from('gallery').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (up.error) throw up.error;
      const pub = sb.storage.from('gallery').getPublicUrl(path);
      const add = await sb.rpc('admin_gallery_add', { payload: { image_path: path, image_url: pub.data.publicUrl, venue, staff_id: upStaff,
        focus_x: focus ? focus.x : null, focus_y: focus ? focus.y : null } });
      if (add.error) throw add.error;
    }
    const n = files.length;
    clearQueue();
    $('glFiles').value = '';
    $('glVenue').value = '';
    // 작가 고른 것은 안 지운다 — 같은 예식 사진을 이어서 올리는 경우가 많다
    setGlStatus(n + '장 업로드 완료!', 'ok');
    loadGallery();
  } catch (err) {
    setGlStatus('실패: ' + (err.message || err), 'err');
  } finally {
    btn.disabled = false;
  }
}

let glAllItems = [];
let glActiveTag = '전체';
let glSearch = '';
let glTagsOpen = false;
let glPage = 1;
const GL_PER = 20; // 4 x 5

async function loadGallery() {
  const { data, error } = await sb.rpc('gallery_list');
  if (error) { $('glGrid').innerHTML = '<p class="empty">목록 오류: ' + esc(error.message) + '</p>'; return; }
  glAllItems = data || [];
  glActiveTag = '전체';
  glSearch = '';
  glTagsOpen = false;
  glPage = 1;
  glPicked.clear();
  // 올릴 때 고를 작가 목록 (2026-08-25). 고른 것은 다시 그려도 남긴다
  const up = $('glUpStaff');
  if (up) { const keep = up.value; up.innerHTML = glStaffOptions(keep); up.value = keep; }
  renderGalleryAdmin();
}

const glVisible = () => {
  if (glSearch) {
    const t = glSearch.toLowerCase();
    return glAllItems.filter((g) => (g.venue || '').toLowerCase().includes(t));
  }
  if (glActiveTag === '전체') return glAllItems;
  // 아직 작가를 안 찍은 것만 — 689장을 훑을 때 어디까지 했는지 보려고 (2026-08-25)
  if (glActiveTag === '작가 미지정') return glAllItems.filter((g) => !g.staff_id);
  return glAllItems.filter((g) => g.venue === glActiveTag);
};

function renderGalleryAdmin() {
  renderGalleryTags();
  renderGalleryBulk();
  renderGalleryGrid();
}

/* 작가별 촬영 이력 — 몇 건 찍었고 어디를 많이 갔나 (대표 요청 2026-08-25
   «전체 촬영건수도 기록해주고 / 홀별로많이 간 순위 10위까지»).
   우리 예약(2026-06~)과 캘린더에서 읽어 넣은 지난 이력(2018~)을 합친 값이다.
   다른 업체에서 찍은 것은 안 들어간다 — 우리 스케줄로 한 것만 */
let staffShots = null;
async function loadStaffShots() {
  const { data, error } = await sb.rpc('admin_staff_shots', { p_top: 10 });
  if (!error && data) staffShots = data;
}
// 「우리가 많이 간 예식장」은 홈으로 옮겼다 (대표 요청 2026-08-25).
// 통계 안에 카드를 또 만드니 «박스 안에 박스 안에 박스» 가 됐다
function renderHomeVenues() {
  const box = $('homeVenuesBody');
  if (!box) return;
  const list = (staffShots && staffShots.venues) || [];
  if (!list.length) { box.innerHTML = '<p class="empty sm">아직 자료가 없습니다.</p>'; return; }
  const cut = (v) => esc(String(v).replace(/\s*[-/(,].*$/, '').slice(0, 18));
  box.innerHTML = list.map((v, i) =>
    '<span class="vn-item"><i>' + (i + 1) + '</i>' + cut(v.venue) + ' <b>' + v.n + '</b></span>').join('');
}

// 사진마다 「누가 찍었는지」 를 고르는 칸 (대표 요청 2026-08-25 «갤러리도 누구사진인지»).
// 자동으로는 못 붙인다 — 사진에 날짜가 없고, 같은 예식장을 여러 번 갔다
const glStaffOptions = (sel) =>
  '<option value="">작가 미지정</option>'
  + allStaff.map((s) =>
    `<option value="${esc(s.id)}"${s.id === sel ? ' selected' : ''}>${esc(s.name)}${s.active ? '' : ' (비활성)'}</option>`).join('');

// 고른 사진 (체크한 것). 쪽을 넘겨도 남아 있게 화면 바깥에 둔다
const glPicked = new Set();

// 지금 보고 있는 목록을 한꺼번에 찍는다.
// 예식장 이름을 눌렀을 때만이 아니라 **검색만 해도** 뜬다 (대표 요청 2026-08-25).
// 한 예식장에 작가가 섞여 있으면 체크해서 그것만 찍는다
function renderGalleryBulk() {
  const box = $('glBulk');
  const list = glVisible();
  // 전체를 보고 있을 때는 안 뜬다 — 689장을 통째로 찍는 건 사고다.
  // 다만 체크한 게 있으면 그것만 찍을 수 있게 띄운다
  const filtered = !!glSearch || glActiveTag !== '전체';
  const pickedHere = list.filter((g) => glPicked.has(g.id)).length;
  box.hidden = !filtered && !pickedHere;
  if (box.hidden) return;

  const empty = list.filter((g) => !g.staff_id).length;
  const what = glSearch ? '「' + esc(glSearch) + '」 검색' : esc(glActiveTag);
  box.innerHTML =
    '<span class="gl-bulk-t"><b>' + what + '</b> ' + list.length + '장'
      + (empty ? ' · <em>미지정 ' + empty + '장</em>' : ' · 전부 지정됨')
      + (pickedHere ? ' · <b class="gl-picked">체크 ' + pickedHere + '장</b>' : '') + '</span>'
    + '<label class="gl-bulk-over"><input type="checkbox" id="glPickAll"'
      + (pickedHere && pickedHere === list.length ? ' checked' : '') + ' /> 이 목록 전체 체크</label>'
    + '<select id="glBulkStaff">' + glStaffOptions('') + '</select>'
    + (pickedHere
      ? '<button class="btn-sm btn-primary-sm" id="glPickGo">체크한 ' + pickedHere + '장 지정</button>'
      : '')
    + '<label class="gl-bulk-over"><input type="checkbox" id="glBulkOver" /> 이미 찍힌 것도 덮어쓰기</label>'
    + '<button class="btn-sm" id="glBulkGo">이 목록 전부 지정</button>';

  const staffName = () => { const s = $('glBulkStaff'); return s.options[s.selectedIndex].text; };
  const after = (ids, val) => {
    glAllItems.forEach((g) => { if (ids.has(g.id)) g.staff_id = val; });
    renderGalleryAdmin();
  };

  $('glPickAll').addEventListener('change', (e) => {
    list.forEach((g) => (e.target.checked ? glPicked.add(g.id) : glPicked.delete(g.id)));
    renderGalleryAdmin();
  });

  // 체크한 것만 — 한 예식장에 여러 작가가 섞였을 때 쓴다
  const go = $('glPickGo');
  if (go) go.addEventListener('click', async () => {
    const ids = list.filter((g) => glPicked.has(g.id)).map((g) => g.id);
    const val = $('glBulkStaff').value || null;
    if (!confirm('체크한 ' + ids.length + '장을 «' + staffName() + '» 으로 찍을까요?')) return;
    const { data, error } = await sb.rpc('admin_gallery_staff_many', { p_ids: ids, p_staff_id: val });
    if (error) { alert('지정 실패: ' + error.message); return; }
    const set = new Set(ids);
    ids.forEach((id) => glPicked.delete(id));
    toast((data && data.n) + '장 지정했습니다');
    after(set, val);
  });

  // 목록 전부 — 검색 결과에도 쓸 수 있게 id 로 보낸다 (예식장 이름 하나로는 검색을 못 담는다)
  $('glBulkGo').addEventListener('click', async () => {
    const over = $('glBulkOver').checked;
    const target = over ? list : list.filter((g) => !g.staff_id);
    if (!target.length) { toast('바꿀 사진이 없습니다'); return; }
    const val = $('glBulkStaff').value || null;
    if (!confirm(what.replace(/<[^>]+>/g, '') + ' ' + target.length + '장을 «' + staffName() + '» 으로 찍을까요?')) return;
    const ids = target.map((g) => g.id);
    let n = 0;
    for (let i = 0; i < ids.length; i += 500) {          // 서버가 한 번에 500장까지 받는다
      const { data, error } = await sb.rpc('admin_gallery_staff_many',
        { p_ids: ids.slice(i, i + 500), p_staff_id: val });
      if (error) { alert('지정 실패: ' + error.message); return; }
      n += (data && data.n) || 0;
    }
    toast(n + '장 지정했습니다');
    after(new Set(ids), val);
  });
}

// 태그: 사진 많은 순 + 검색 + 한 줄 접기(더보기)
function renderGalleryTags() {
  $('glEmpty').hidden = glAllItems.length > 0;
  const counts = {};
  glAllItems.forEach((g) => { if (g.venue) counts[g.venue] = (counts[g.venue] || 0) + 1; });
  const venues = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

  // 작가를 아직 안 찍은 것 — 남은 일이 얼마나인지 보여준다 (2026-08-25)
  const noStaff = glAllItems.filter((g) => !g.staff_id).length;
  const top = `<div class="gl-tags-top">
      <button class="gl-tag${glActiveTag === '전체' && !glSearch ? ' active' : ''}" data-v="전체">전체 ${glAllItems.length}</button>
      ${noStaff ? `<button class="gl-tag gl-tag-todo${glActiveTag === '작가 미지정' && !glSearch ? ' active' : ''}" data-v="작가 미지정">작가 미지정 ${noStaff}</button>` : ''}
      <span class="gl-tag-search"><input id="glTagSearch" type="text" placeholder="예식장 검색" autocomplete="off" value="${esc(glSearch)}" /></span>
      ${venues.length ? `<button type="button" class="gl-more" id="glMore">${glTagsOpen ? '접기 ▴' : '더보기 ▾'}</button>` : ''}
    </div>`;
  const wrap = `<div class="gl-tagwrap${glTagsOpen ? ' open' : ''}" id="glTagWrap">` +
    venues.map((v) => `<button class="gl-tag${v === glActiveTag && !glSearch ? ' active' : ''}" data-v="${esc(v)}">${esc(v)} ${counts[v]}</button>`).join('') +
    `</div>`;
  $('glTags').innerHTML = top + wrap;

  const si = $('glTagSearch');
  si.addEventListener('input', () => {
    glSearch = si.value.trim();
    glActiveTag = '전체';
    glPage = 1;
    $('glTags').querySelectorAll('.gl-tag').forEach((b) => b.classList.remove('active'));
    renderGalleryGrid();
  });
  const more = $('glMore');
  if (more) more.addEventListener('click', () => {
    glTagsOpen = !glTagsOpen;
    $('glTagWrap').classList.toggle('open', glTagsOpen);
    more.textContent = glTagsOpen ? '접기 ▴' : '더보기 ▾';
  });
  $('glTags').querySelectorAll('#glTagWrap .gl-tag, .gl-tags-top .gl-tag').forEach((b) =>
    b.addEventListener('click', () => { glActiveTag = b.dataset.v; glSearch = ''; glPage = 1; renderGalleryAdmin(); })
  );
}

// ⚠ 수파베이스 변환은 폭만 주면 줄이지 않고 가운데를 그 폭만큼 **잘라** 준다 (1400×933 → 400×933).
//   가로·세로를 같이 주고 contain 으로 받는다 — 홈 갤러리(main.js thumb)와 같은 까닭 (2026-10-27).
//   긴 쪽 = w × 1.5 → 네모 칸을 채우는 짧은 쪽이 w. 원본보다 크게 달라고 하면 원본 그대로 온다
const imgThumb = (url, w) =>
  url && url.includes('/object/public/')
    ? url.replace('/object/public/', '/render/image/public/') +
      `?width=${Math.round(w * 1.5)}&height=${Math.round(w * 1.5)}&resize=contain&quality=82`
    : url;
// 네모로 자를 자리 — 홈 갤러리와 같은 값·같은 규칙 (gallery.focus_x·focus_y, %). 비었거나 50·50 이면 가운데
const glPos = (g) => {
  const x = Number(g.focus_x), y = Number(g.focus_y);
  if (g.focus_x == null || g.focus_y == null || !(x >= 0 && x <= 100 && y >= 0 && y <= 100)) return '';
  return x === 50 && y === 50 ? '' : ` style="object-position:${x}% ${y}%"`;
};

function renderGalleryGrid() {
  // 그리드 (페이지네이션 20장)
  const list = glVisible();
  const start = (glPage - 1) * GL_PER;
  const grid = $('glGrid');
  grid.innerHTML = list
    .slice(start, start + GL_PER)
    .map((g) => `<div class="gl-item${glPicked.has(g.id) ? ' picked' : ''}"><label class="gl-pick"><input type="checkbox" class="gl-pick-cb" data-id="${esc(g.id)}"${glPicked.has(g.id) ? ' checked' : ''} /></label><img src="${esc(imgThumb(g.image_url, 400))}" alt=""${glPos(g)} loading="lazy" decoding="async" /><div class="gl-meta"><input class="gl-venue-edit" data-id="${esc(g.id)}" value="${esc(g.venue || '')}" placeholder="장소 태그" /><button class="gl-del" data-id="${esc(g.id)}" data-path="${esc(g.image_path)}">삭제</button></div><select class="gl-staff${g.staff_id ? '' : ' none'}" data-id="${esc(g.id)}">${glStaffOptions(g.staff_id)}</select></div>`)
    .join('');
  // 사진을 누르면 크게 본다 (대표 요청 2026-08-30 «썸네일로만 보이고 전체를 볼 수 없어서»).
  // 체크칸·작가고르개·장소칸·삭제는 제 일을 해야 하므로 사진에만 건다
  grid.querySelectorAll('.gl-item img').forEach((im) => {
    const id = im.closest('.gl-item').querySelector('.gl-staff').dataset.id;
    im.addEventListener('click', () => glLbOpen(id));
  });
  // 체크 — 여러 장 골라서 한 작가로 찍을 때 쓴다 (대표 요청 2026-08-25)
  grid.querySelectorAll('.gl-pick-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      if (cb.checked) glPicked.add(cb.dataset.id); else glPicked.delete(cb.dataset.id);
      cb.closest('.gl-item').classList.toggle('picked', cb.checked);
      renderGalleryBulk();          // 「체크 N장」 만 다시 그린다 (사진은 그대로 둔다)
    });
  });
  // 사진마다 작가 고르기 — 고르는 즉시 저장한다
  grid.querySelectorAll('.gl-staff').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const { error } = await sb.rpc('admin_gallery_staff', {
        p_id: sel.dataset.id, p_staff_id: sel.value || null,
      });
      if (error) { alert('작가 지정 실패: ' + error.message); return; }
      const it = glAllItems.find((x) => x.id === sel.dataset.id);
      if (it) it.staff_id = sel.value || null;
      sel.classList.toggle('none', !sel.value);
      renderGalleryBulk();
      if (glActiveTag === '작가 미지정') renderGalleryAdmin();   // 지정하면 이 목록에서 빠진다
    });
  });
  grid.querySelectorAll('.gl-del').forEach((b) =>
    b.addEventListener('click', () => deleteGalleryItem(b.dataset.id, b.dataset.path))
  );
  grid.querySelectorAll('.gl-venue-edit').forEach((inp) => {
    let orig = inp.value;
    const save = async () => {
      const val = inp.value.trim();
      if (val === orig) return;
      const { error } = await sb.rpc('admin_gallery_update', { p_id: inp.dataset.id, p_venue: val });
      if (error) { alert('태그 수정 실패: ' + error.message); inp.value = orig; return; }
      orig = val;
      const it = glAllItems.find((x) => x.id === inp.dataset.id);
      if (it) it.venue = val || null;
      renderGalleryAdmin();
    };
    inp.addEventListener('blur', save);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
  });

  // 페이저
  const pages = Math.ceil(list.length / GL_PER);
  const pg = $('glPager');
  if (pages <= 1) { pg.innerHTML = ''; return; }
  /* 몇 칸을 보일지 **화면 폭에서 정한다** (대표 2026-09-13 «페이지번호 폭에서 나가버리네»).
     전에는 열 칸을 늘 늘어놓았다. 740장이면 37쪽이라 폰에서 양옆으로 삐져나가
     왼쪽 「1」 은 눌리지도 않았다.
     ⚠ flex-wrap 에 맡기면 아무 데서나 접힌다 — 보일 칸 수를 내가 정한다.
     늘 「처음 … 지금 언저리 … 끝」 꼴이라 몇 쪽이 되든 한 줄에 들어간다 */
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 1024;
  const side = vw < 420 ? 1 : vw < 700 ? 2 : 4;     // 지금 쪽 양옆으로 몇 칸
  const want = new Set([1, pages, glPage]);          // 처음·끝·지금은 늘 보인다
  for (let i = 1; i <= side; i++) { want.add(glPage - i); want.add(glPage + i); }
  const nums = [...want].filter((i) => i >= 1 && i <= pages).sort((a, b) => a - b);
  const JUMP = 10;                                   // … 를 누르면 열 쪽 건너뛴다
  let html = `<button class="gpg nav" data-p="${glPage - 1}"${glPage === 1 ? ' disabled' : ''}>‹</button>`;
  let prev = 0;
  for (const i of nums) {
    // 건너뛴 자리에는 … — 누르면 그쪽으로 열 쪽 간다
    if (i - prev > 1) {
      const jump = prev < glPage ? Math.max(1, glPage - JUMP) : Math.min(pages, glPage + JUMP);
      html += `<button class="gpg dots" data-p="${jump}">…</button>`;
    }
    html += `<button class="gpg${i === glPage ? ' active' : ''}" data-p="${i}">${i}</button>`;
    prev = i;
  }
  html += `<button class="gpg nav" data-p="${glPage + 1}"${glPage === pages ? ' disabled' : ''}>›</button>`;
  pg.innerHTML = html;
  pg.querySelectorAll('.gpg').forEach((b) =>
    b.addEventListener('click', () => { if (b.disabled) return; glPage = Number(b.dataset.p); renderGalleryGrid(); $('glTags').scrollIntoView({ behavior: 'smooth', block: 'start' }); })
  );
}

/* ===== 사진 크게 보기 (대표 요청 2026-08-30
   «갤러리는 이제 이름을 채워야지 / 근데 관리자에서는 사진이 썸네일로만 보이고 전체를 볼 수
     없어서 누구건지 좀 판단이 어렵네»)

   작가 이름을 채우는 일이 목적이다. 그래서 크게 보는 김에 **여기서 바로 작가를 고르고,
   고르면 다음 장으로 넘어간다.** 451장을 훑어야 해서 한 장마다 닫았다 열면 못 한다.

   ⚠ 「작가 미지정」 만 보고 있을 때, 작가를 고르면 그 사진은 목록에서 빠진다.
     그때마다 목록이 줄면 «다음 장» 이 엉뚱한 데로 튄다. 그래서 열 때 목록을 **찍어 두고**
     그 사본으로 넘긴다. 닫을 때 한 번만 다시 그린다.
   ⚠ admin.html 은 줄끝이 CRLF 라 손대지 않았다. 이 화면은 여기서 만든다 */
let glLbList = [];      // 열 때 찍어둔 목록 (사본)
let glLbIdx = 0;
let glLbEl = null;

function glLbBuild() {
  if (glLbEl) return glLbEl;
  const d = document.createElement('div');
  d.className = 'gl-lb';
  d.hidden = true;
  d.innerHTML =
    '<button type="button" class="gl-lb-x" aria-label="닫기">✕</button>'
    + '<button type="button" class="gl-lb-nav prev" aria-label="이전 사진">‹</button>'
    + '<button type="button" class="gl-lb-nav next" aria-label="다음 사진">›</button>'
    + '<div class="gl-lb-stage"><img alt="" /></div>'
    + '<div class="gl-lb-bar">'
    +   '<div class="gl-lb-info"><b class="gl-lb-venue"></b><span class="gl-lb-n"></span></div>'
    +   '<div class="gl-lb-pick">'
    +     '<label for="glLbStaff">찍은 작가</label>'
    +     '<select id="glLbStaff"></select>'
    +   '</div>'
    +   '<p class="gl-lb-tip">작가를 고르면 <b>다음 장</b>으로 넘어갑니다. ← → 로도 넘길 수 있어요.</p>'
    + '</div>';
  document.body.appendChild(d);
  glLbEl = d;

  d.querySelector('.gl-lb-x').addEventListener('click', glLbClose);
  d.querySelector('.prev').addEventListener('click', () => glLbGo(-1));
  d.querySelector('.next').addEventListener('click', () => glLbGo(1));
  // 사진 바깥(어두운 곳)을 누르면 닫는다. 사진·아래 띠를 눌렀을 때는 안 닫는다
  d.addEventListener('click', (e) => { if (e.target === d) glLbClose(); });

  d.querySelector('#glLbStaff').addEventListener('change', glLbSaveStaff);
  return d;
}

function glLbOpen(id) {
  const list = glVisible();
  const i = list.findIndex((g) => g.id === id);
  if (i < 0) return;
  glLbList = list.slice();          // ← 사본. 아래에서 목록이 줄어도 여기는 안 흔들린다
  glLbIdx = i;
  const d = glLbBuild();
  d.hidden = false;
  document.body.classList.add('gl-lb-on');
  document.addEventListener('keydown', glLbKey);
  glLbRender();
}

function glLbClose() {
  if (!glLbEl) return;
  glLbEl.hidden = true;
  document.body.classList.remove('gl-lb-on');
  document.removeEventListener('keydown', glLbKey);
  renderGalleryAdmin();             // 그동안 찍은 작가를 목록에 반영한다 (여기서 한 번만)
}

function glLbKey(e) {
  if (e.key === 'Escape') { glLbClose(); return; }
  // 작가를 고르는 중에는 ← → 가 목록을 넘겨야 하지, 사진을 넘기면 안 된다
  if (e.target && e.target.tagName === 'SELECT') return;
  if (e.key === 'ArrowLeft') glLbGo(-1);
  if (e.key === 'ArrowRight') glLbGo(1);
}

function glLbGo(step) {
  const n = glLbIdx + step;
  if (n < 0 || n >= glLbList.length) return;
  glLbIdx = n;
  glLbRender();
}

function glLbRender() {
  const d = glLbEl;
  const g = glLbList[glLbIdx];
  if (!d || !g) return;
  // 늘 최신 값을 쓴다 — 사본은 차례만 잡아둔 것이고, 작가는 그새 바뀌었을 수 있다
  const cur = glAllItems.find((x) => x.id === g.id) || g;
  const img = d.querySelector('img');
  img.src = imgThumb(cur.image_url, 1400);
  d.querySelector('.gl-lb-venue').textContent = cur.venue || '장소 없음';
  const left = glLbList.filter((x) => {
    const it = glAllItems.find((y) => y.id === x.id) || x;
    return !it.staff_id;
  }).length;
  d.querySelector('.gl-lb-n').textContent =
    (glLbIdx + 1) + ' / ' + glLbList.length + (left ? ' · 미지정 ' + left + '장' : ' · 다 채웠습니다');
  const sel = d.querySelector('#glLbStaff');
  sel.innerHTML = glStaffOptions(cur.staff_id);
  sel.value = cur.staff_id || '';
  sel.classList.toggle('none', !cur.staff_id);
  d.querySelector('.prev').disabled = glLbIdx === 0;
  d.querySelector('.next').disabled = glLbIdx === glLbList.length - 1;
}

async function glLbSaveStaff(e) {
  const sel = e.target;
  const g = glLbList[glLbIdx];
  if (!g) return;
  const val = sel.value || null;
  sel.disabled = true;
  const { error } = await sb.rpc('admin_gallery_staff', { p_id: g.id, p_staff_id: val });
  sel.disabled = false;
  if (error) { alert('작가 지정 실패: ' + error.message); glLbRender(); return; }
  const it = glAllItems.find((x) => x.id === g.id);
  if (it) it.staff_id = val;
  g.staff_id = val;
  // 골랐으면 다음 장으로. 마지막 장이면 그 자리에 남아 셈만 고쳐 그린다
  if (glLbIdx < glLbList.length - 1) glLbGo(1); else glLbRender();
}

async function deleteGalleryItem(id, path) {
  if (!confirm('이 사진을 삭제할까요?')) return;
  const { error } = await sb.rpc('admin_gallery_delete', { p_id: id });
  if (error) { alert('삭제 실패: ' + error.message); return; }
  if (path) await sb.storage.from('gallery').remove([path]);
  glAllItems = glAllItems.filter((g) => g.id !== id);
  // 현재 페이지가 비면 이전 페이지로
  const pages = Math.max(1, Math.ceil(glVisible().length / GL_PER));
  if (glPage > pages) glPage = pages;
  renderGalleryAdmin();
}

/* ===== 웹 푸시 알림 (신규 예약) ===== */
const VAPID_PUBLIC = 'BBKafqxDWhKLbQCm7VRSkiFA0NwBy7DrlXFju432bq5KMS8v5XRKBFJC4HmKEtf3WZdQsz7xqQ-3RbVkVBJw1QM';
function urlB64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const base = (b64 + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base); const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}
let swReg = null;
// 홈 화면 아이콘의 숫자를 지운다 (대표 요청 2026-08-27)
function clearBadge() {
  try { if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch (_) {}
}

async function initPush() {
  const btn = document.getElementById('notifyBtn');
  if (!btn) return;
  clearBadge();        // 화면을 열었으니 아이콘 숫자를 지운다
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return; // 미지원
  try {
    swReg = await navigator.serviceWorker.register('sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
  } catch (e) { console.warn('SW 등록 실패', e); return; }
  let sub = await swReg.pushManager.getSubscription();
  // 기존 구독이 현재 VAPID 키와 다르면 해지(키 교체 대응) → 새로 구독 유도
  if (sub) {
    const cur = urlB64ToUint8(VAPID_PUBLIC);
    const old = new Uint8Array(sub.options && sub.options.applicationServerKey ? sub.options.applicationServerKey : []);
    const same = old.length === cur.length && old.every((v, i) => v === cur[i]);
    if (!same) { try { await sub.unsubscribe(); } catch (_) {} sub = null; }
  }
  if (sub && Notification.permission === 'granted') { await saveSub(sub); return; } // 이미 구독됨(키 일치)
  btn.hidden = false;
  btn.addEventListener('click', enablePush);
}
async function enablePush() {
  const btn = document.getElementById('notifyBtn');
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { alert('알림이 거부됐어요. 브라우저/홈화면 앱 설정에서 알림을 허용해 주세요.'); return; }
    const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC) });
    await saveSub(sub);
    btn.textContent = '알림 켜짐 ✓';   // 디자인 3 — 제목·단추 앞 이모지 없음 (12/19 대표 3793)
    setTimeout(() => { btn.hidden = true; }, 1500);
    toast('신규 예약 알림이 켜졌어요.');
  } catch (e) {
    console.error(e);
    alert('알림 켜기에 실패했어요. 아이폰은 먼저 이 페이지를 홈 화면에 추가한 뒤, 그 앱에서 켜야 해요.');
  }
}
async function saveSub(sub) {
  const j = sub.toJSON();
  await sb.rpc('save_push_subscription', {
    p_endpoint: j.endpoint,
    p_p256dh: j.keys && j.keys.p256dh,
    p_auth: j.keys && j.keys.auth,
  });
}

/* ===== 모바일 당겨서 새로고침 (pull-to-refresh, 스피너) ===== */
(function () {
  if (!('ontouchstart' in window)) return; // 터치 기기에서만
  // 브라우저 기본 당김새로고침 끄고 직접 처리 (홈화면 앱에선 기본 동작이 없어서 직접 구현 필요)
  try { document.documentElement.style.overscrollBehaviorY = 'contain'; document.body.style.overscrollBehaviorY = 'contain'; } catch (_) {}
  const st = document.createElement('style');
  st.textContent = '@keyframes otbSpin{to{transform:rotate(360deg)}}';
  document.head.appendChild(st);
  const ind = document.createElement('div');
  ind.style.cssText = 'position:fixed;top:0;left:0;right:0;display:flex;justify-content:center;align-items:flex-end;height:0;overflow:hidden;z-index:99999;transition:height .15s ease;pointer-events:none;padding-bottom:8px';
  const sp = document.createElement('div');
  sp.style.cssText = 'width:24px;height:24px;border:3px solid rgba(138,122,82,.25);border-top-color:#8a7a52;border-radius:50%;opacity:0';
  ind.appendChild(sp);
  document.body.appendChild(ind);
  const TH = 70;
  let startY = 0, pulling = false, h = 0;
  const atTop = () => (document.scrollingElement || document.documentElement).scrollTop <= 0;
  const modalOpen = () => { const m = document.getElementById('modal'); return m && !m.hidden; };
  window.addEventListener('touchstart', (e) => {
    pulling = e.touches.length === 1 && atTop() && !modalOpen();
    if (pulling) { startY = e.touches[0].clientY; h = 0; sp.style.animation = ''; }
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!pulling) return;
    const d = e.touches[0].clientY - startY;
    if (d > 0 && atTop()) {
      h = Math.min(d * 0.5, 90);
      ind.style.height = h + 'px';
      sp.style.opacity = Math.min(h / TH, 1);
      sp.style.transform = 'rotate(' + Math.round(d * 2) + 'deg)';
    } else { pulling = false; ind.style.height = '0px'; h = 0; }
  }, { passive: true });
  window.addEventListener('touchend', () => {
    if (!pulling) return;
    pulling = false;
    if (h >= TH) {
      sp.style.transform = ''; sp.style.opacity = '1';
      sp.style.animation = 'otbSpin .6s linear infinite';
      ind.style.height = '46px';
      setTimeout(() => location.reload(), 350);
    } else { ind.style.height = '0px'; }
    h = 0;
  });
})();

/* 폰으로 돌아오면 겹침표를 「오래됐다」 로 둔다 (대표 2026-09-10 «되면 좋겠네»).
   작가가 그 사이 「촬영 불가」를 찍었을 수 있다. 여기서 받아오지는 않는다 —
   다음에 쓸 때(모달을 열거나 일정표를 그릴 때) ensureConf 가 새로 받는다.
   ⚠ 거는 곳은 파일 맨 아래다. 함수 옆에 두면 화면 시험이 그 대목을 잘라 돌릴 때
     document 가 없어 통째로 터진다 (staff-calendar.js 에서 그렇게 터진 적이 있다) */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') expireConf();
});
window.addEventListener('pageshow', (e) => { if (e.persisted) expireConf(); });
/* 📸 오늘 예식 — 켜 둔 채 날이 바뀌었으면 새로 받는다 (어제 예식이 「오늘」 로 남지 않게) */
const todayWake = () => { if (todayStale()) loadBookings(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') todayWake(); });
// 메모를 적다가 앱을 바꾸거나 화면을 닫을 때 — 못 다 저장한 것을 바로 (대표 4525)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') [...rtMyWait.keys()].forEach(rtMyFlush); });
window.addEventListener('pageshow', (e) => { if (e.persisted) todayWake(); });
