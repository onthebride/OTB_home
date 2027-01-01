/* ===== 예약 전용 포털 (내 예약 확인하기) ===== */
const sb =
  window.supabase && window.OTB_CONFIG
    ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
    : null;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const bookingId = params.get('b');
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ACCOUNT = { bank: '카카오뱅크', number: '3333-01-3327565', holder: '김병훈' };

// 상품/옵션 설명 카탈로그 (상품 변경 시 여기만 고치면 됨)
const PRODUCT_DESC = {
  '베이직': ['예식 1시간 30분 전, 신부대기실부터 원판촬영까지', '40장 디테일 보정', '원본 제공'],
  '스페셜': ['예식 1시간 30분 전, 신부대기실부터 원판촬영까지', '40장 디테일 보정', '원본 제공', '앨범 1권 포함'],
};
const OPTION_DESC = {
  '폐백촬영': '환복 후 기념사진 · 폐백 진행 장면 촬영',
  '연회장 인사촬영': '연회장에서 하객 인사 촬영 (최대 30분)',
  '2부 촬영': '2부 행사 현장 촬영',
  '2인 촬영': '작가 2명이 동시에 촬영',
  '대표지정': '대표 작가 지정 촬영',
  '앨범 1권 추가': '추가 앨범 제작 1권',
  '출장비': '촬영 출장 비용',
};
const productDesc = (name) => {
  const key = Object.keys(PRODUCT_DESC).find((k) => String(name).startsWith(k));
  return key ? PRODUCT_DESC[key] : [];
};

const loadCard = $('loadCard');
const errCard = $('errCard');
const portalMain = $('portalMain');
const show = (el) => { [loadCard, errCard, portalMain].forEach((x) => (x.hidden = x !== el)); };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const won = (n) => (n == null ? '-' : Number(n).toLocaleString('ko-KR') + '만원');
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
const fmtDate = (d) => {
  if (!d) return '-';
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return d;
  const wd = ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()];
  return `${ymdDot(dt)}(${wd})`;
};

let info = null;
const isDemo = params.get('demo') === '1';

const DEMO_INFO = {
  contractor_name: '홍길동', wedding_date: '2026-09-12', wedding_time: '오후 1:30',
  wedding_venue: '아펠가모 선릉', package: '베이직(데이터형)',
  items: [
    { group: '상품', name: '베이직', price: 55 },
    { group: '옵션', name: '폐백촬영', price: 10 },
    { group: '옵션', name: '2인 촬영', price: 25 },
  ],
  total_price: 90, effective_total: 89, discount: 1,
  event_rewards: [{ type: '짝꿍', reward: '할인' }, { type: '후기', reward: '앨범' }],
  deposit: 10, balance: 79, deposit_paid: true, balance_paid: true,
  download_ready: true, download_link: 'https://example.com/download',
  status: '확정', survey_done: true,
  photographer: { reveal: true, main_name: '이몽룡', main_phone: '010-1234-5678', main_memo: '안녕하세요, 메인을 맡은 이몽룡입니다. 잘 진행해드리겠습니다. 편하게 말씀해 주세요.', sub_name: '성춘향', sub_phone: '010-8765-4321', sub_memo: null },
  buddy: { state: 'approved', partner_name: '김철수', reward: '할인', my_role: 'requester', id: 'demo' },
  buddies: [{ state: 'approved', partner_name: '김철수', reward: '할인', my_role: 'requester', id: 'demo' }],
  buddy_max: 2,
  review: { link: 'https://blog.naver.com/example', reward: '앨범', status: 'approved' },
};

const rewardSelect = (id, val) => `<select id="${id}" class="pt-reward-sel">
  <option value="할인"${val === '할인' ? ' selected' : ''}>1만원 할인</option>
  <option value="앨범"${val === '앨범' ? ' selected' : ''}>앨범 1권</option>
</select>`;

async function load() {
  if (isDemo) { info = DEMO_INFO; render(); show(portalMain); return; }
  if (!sb || !bookingId || !uuidRe.test(bookingId)) { show(errCard); return; }
  const { data, error } = await sb.rpc('portal_booking_info', { p_booking_id: bookingId });
  if (!error && !data && await rawKeyToRetouch()) return;
  if (error || !data) { show(errCard); return; }
  info = data;
  render();
  show(portalMain);
}

function render() {
  $('greet').innerHTML = `<b>${esc(info.contractor_name || '')}</b>님, 예약 내용을 확인하세요.`;

  // 예약 정보
  const statusBadge = info.status === '확정'
    ? '<span class="pt-badge ok">확정</span>'
    : `<span class="pt-badge wait">${esc(info.status || '신규')}</span>`;
  // 담당 작가 (예식 일주일 전부터 공개)
  const ph = info.photographer || {};
  let photogHtml;
  // 작가가 설문 확인 때 남긴 말은 그 작가 이름 바로 아래에 (대표 2026-11-29 «신부에게 하고싶은 말 메모»)
  const photogLine = (role, name, phone, memo) =>
    `<span class="pt-photog-line"><b>${role}</b> ${esc(name)}${phone ? ` <a class="pt-photog-tel" href="tel:${esc(phone)}">${esc(phone)}</a>` : ''}</span>`
    + (memo ? `<span class="pt-photog-memo">${esc(memo)}</span>` : '');
  if (!ph.reveal) {
    photogHtml = '<span class="pt-photog-soon">예식 일주일 전 공개</span>';
  } else if (ph.main_name) {
    photogHtml = photogLine('메인', ph.main_name, ph.main_phone, ph.main_memo)
      + (ph.sub_name ? photogLine('서브', ph.sub_name, ph.sub_phone, ph.sub_memo) : '');
  } else {
    photogHtml = '<span class="pt-photog-soon">배정 중</span>';
  }
  $('infoList').innerHTML = `
    <dt>예식일</dt><dd>${esc(fmtDate(info.wedding_date))}</dd>
    <dt>예식시간</dt><dd>${esc(info.wedding_time || '-')}</dd>
    <dt>예식장</dt><dd>${esc(info.wedding_venue || '-')}</dd>
    <dt>담당작가</dt><dd>${photogHtml}</dd>
    <dt>예약상태</dt><dd>${statusBadge}</dd>`;

  // 상품 / 옵션 (구조화)
  const items = Array.isArray(info.items) ? info.items : [];
  const products = items.filter((it) => it.group === '상품');
  const options = items.filter((it) => it.group === '옵션');
  const mainName = (products[0] && products[0].name) || info.package || '상품';
  const descLis = productDesc(mainName).map((d) => `<li>${esc(d)}</li>`).join('');
  // 베이직/스페셜 본상품 + (출장비 등 '상품'그룹 부가)
  const productExtra = products.slice(1).map((p) =>
    `<div class="pt-opt-row"><div class="pt-opt-info"><span class="nm">${esc(p.name)}</span></div><span class="pt-opt-price">${won(p.price)}</span></div>`).join('');
  $('productBox').innerHTML = `
    <div class="pt-product">
      <div class="pt-product-top"><span class="pt-product-name">${esc(mainName)}</span><span class="pt-product-price">${won(products[0] ? products[0].price : null)}</span></div>
      ${descLis ? `<ul class="pt-product-desc">${descLis}</ul>` : ''}
    </div>
    ${productExtra ? `<div class="pt-optgroup-label">포함</div>${productExtra}` : ''}`;
  const optRows = options.map((o) => {
    const ds = OPTION_DESC[o.name] ? `<span class="ds">${esc(OPTION_DESC[o.name])}</span>` : '';
    return `<div class="pt-opt-row"><div class="pt-opt-info"><span class="nm">${esc(o.name)}</span>${ds}</div><span class="pt-opt-price">${won(o.price)}</span></div>`;
  }).join('');
  // 승인된 이벤트 혜택을 옵션처럼 표시 (할인=−n만원, 앨범=무료)
  // 짝꿍은 두 분까지라 같은 이벤트가 두 줄 나올 수 있다 — 그때는 순번을 붙인다 (같은 줄 둘이면 잘못 들어간 것처럼 보인다)
  const rewards = Array.isArray(info.event_rewards) ? info.event_rewards : [];
  const typeN = {}, typeSeen = {};
  rewards.forEach((r) => { typeN[r.type] = (typeN[r.type] || 0) + 1; });
  const rewardRows = rewards.map((r) => {
    const isDc = r.reward === '할인';
    typeSeen[r.type] = (typeSeen[r.type] || 0) + 1;
    const no = typeN[r.type] > 1 ? ' ' + typeSeen[r.type] : '';
    const nm = `${esc(r.type)} 이벤트${no} ${isDc ? '할인' : '앨범 1권'}`;
    const price = isDc ? '−1만원' : '무료';
    return `<div class="pt-opt-row"><div class="pt-opt-info"><span class="nm">${nm}</span></div><span class="pt-opt-price ${isDc ? 'minus' : 'free'}">${price}</span></div>`;
  }).join('');
  $('optionsWrap').innerHTML =
    (options.length ? `<div class="pt-optgroup-label">추가 옵션</div>${optRows}` : '') +
    (rewardRows ? `<div class="pt-optgroup-label">이벤트 혜택</div>${rewardRows}` : '');

  const depBadge = info.deposit_paid ? '<span class="pt-badge ok">입금완료</span>' : '<span class="pt-badge wait">입금 전</span>';
  const balBadge = info.balance_paid ? '<span class="pt-badge ok">입금완료</span>' : '<span class="pt-badge wait">입금 전</span>';
  const discount = info.discount || 0;
  $('amountBox').innerHTML = `
    <div class="pt-amount-row"><span class="lbl">계약금</span><span>${won(info.deposit)} ${depBadge}</span></div>
    <div class="pt-amount-row"><span class="lbl">잔금</span><span>${won(info.balance)} ${balBadge}</span></div>
    ${discount > 0 ? `<div class="pt-amount-row"><span class="lbl">이벤트 할인</span><span class="pt-discount">−${discount}만원</span></div>` : ''}
    <div class="pt-amount-row total"><span class="lbl">총 금액</span><span>${won(info.effective_total != null ? info.effective_total : info.total_price)}</span></div>`;

  // 계좌
  $('accountBox').innerHTML = `
    <p class="bank">${esc(ACCOUNT.bank)}</p>
    <p class="acc"><span>${esc(ACCOUNT.number)}</span><button type="button" class="pt-copy" id="copyAcc" aria-label="계좌번호 복사">복사</button></p>
    <p class="holder">예금주 ${esc(ACCOUNT.holder)}</p>`;
  // 복사 단추는 계좌번호 바로 옆, 글자는 「복사」만 (12/19 대표 3785 «계좌번호 복사 버튼을 계좌번호 옆으로 / 그냥 "복사"만 해도 될거같아»)
  $('copyAcc').addEventListener('click', () => {
    navigator.clipboard?.writeText(ACCOUNT.number.replace(/[^0-9]/g, ''));
    $('copyAcc').textContent = '복사됨 ✓';
    setTimeout(() => ($('copyAcc').textContent = '복사'), 1500);
  });

  // 진행 안내
  const steps = [
    ['계약금 입금', '안내드린 계좌로 계약금을 입금하시면 예약이 확정됩니다.'],
    ['예식 전 설문 작성', '촬영 전 원하시는 장면·요청사항을 미리 알려주세요.'],
    ['예식 전 스케줄 확인 · 잔금', '예식 일주일 전 최종 스케줄 체크 안내를 보내드립니다.<br />확인 후 잔금 결제 해주시면 됩니다.'],
    ['예식 당일 촬영', '담당 작가가 예식 1시간 30분 전 도착해 촬영합니다.<br />더 일찍 시작하고 싶으시면(얼리스타트) 30분당 5만 원이 추가됩니다.'],
    ['셀렉 · 보정 · 데이터 전달', '촬영 후 약 일주일 내 다운로드 링크를 보내드립니다.'],
  ];
  $('stepsBox').innerHTML = steps.map(([t, d]) => `<li><span class="st">${t}</span><span class="sd">${d}</span></li>`).join('');

  // 계약사항 받기 — 취소된 예약은 숨긴다 (만드는 쪽 contract.js 도 취소면 안 만든다)
  $('contractCard').hidden = info.status === '취소';
  $('contractBtn').href = isDemo ? 'contract?demo=1' : `contract?b=${bookingId}`;

  // 설문 — 예식 한 달 전부터 연다. 그 전엔 잠가두고 언제부터인지 알려준다
  // (예약하자마자 써야 하냐는 문의가 잦았다. 일찍 쓰면 그때 가서 다 바뀐다)
  const surveyBtn = $('surveyBtn');
  surveyBtn.href = `survey?b=${bookingId}`;
  const open = info.survey_open !== false;
  if (!open) {
    const from = info.survey_open_at ? new Date(String(info.survey_open_at).slice(0, 10) + 'T00:00:00') : null;
    const fromTxt = from ? `${from.getMonth() + 1}월 ${from.getDate()}일` : '예식 한 달 전';
    $('surveyDesc').innerHTML = `<b>${esc(fromTxt)}</b>부터 작성하실 수 있어요.<br />`
      + '예식이 가까워지면 알려드릴게요. 지금 미리 쓰지 않으셔도 됩니다.';
    surveyBtn.textContent = `${fromTxt}부터 열려요`;
    surveyBtn.classList.add('locked');
    surveyBtn.removeAttribute('href');
  } else if (info.survey_done) {
    $('surveyDesc').innerHTML = '설문을 작성해 주셔서 감사합니다. 내용은 언제든 수정할 수 있어요.';
    surveyBtn.textContent = '설문 수정하기';
    surveyBtn.classList.add('ghost');
  }

  renderDownload();
  renderBuddy();
  renderReview();
}

/* 보정본을 받은 2027 신부님 — 「사진 셀렉하기」 자리를 「보정본 확인하기」로 */
async function pickToRetouch() {
  try {
    const { data } = await sb.rpc('select_info', { p_booking_id: bookingId });
    const rt = data && data.rt;
    const a = $('pickBtn'), p = $('pickNote');
    if (!rt || !a) return;
    if (rt.status === 'deleted') {   // 최종 승인 뒤 원본·보정본을 지운 분 — 받기 단추가 빈 링크를 가리킨다
      $('downloadBox').innerHTML = '<p class="pt-sub">작업이 모두 끝나 원본·보정본이 삭제됐어요.<br />함께해 주셔서 감사합니다.</p>';
      return;
    }
    // 원본이 지워지는 날 · 이미 지웠으면 빈 링크를 접는다 (대표 4871)
    const srcEnd = rt.src_at ? new Date(String(rt.src_at).slice(0, 10) + 'T00:00:00+09:00') : null;
    if (rt.src_deleted_at && $('srcBox')) $('srcBox').innerHTML = '<p class="pt-sub">보정본을 보내 드린 지 4주가 지나 <b>원본은 삭제됐어요.</b></p>';
    if (rt.src_deleted_at && $('dlNotes')) $('dlNotes').innerHTML = '<li>보정본은 <b>최종 승인 2주 뒤</b> 서버에서 삭제됩니다.</li>';   // 원본 링크 이야기는 이제 뜻이 없다
    const srcTxt = srcEnd ? `<br /><b>원본은 ${srcEnd > new Date() ? ymdDot(rt.src_at) + '에' : '곧'} 삭제돼요.</b> 필요하시면 그 전에 꼭 받아 두세요.` : '';
    if (['sent', 'approved', 'shipped'].includes(rt.status)) {
      a.href = 'retouch?b=' + encodeURIComponent(bookingId || '');
      a.textContent = '보정본 확인하기';
      if (p) p.innerHTML = rt.status === 'sent' ? '보정본이 도착했어요. 확인하시고 고칠 곳이 있으면 사진마다 적어 주세요.' : '최종 승인을 마쳤어요. 보정본도 삭제되기 전에 꼭 받아 두세요.';
      if (p) p.innerHTML += srcTxt;
    } else if (rt.status === 'working' && p) {
      p.innerHTML = '지금 <b>보정 작업 중</b>이에요. 끝나면 알려 드릴게요.';
    }
  } catch { /* 그대로 둔다 */ }
}

/* 예약이 우리 쪽에 없는 예전 신부님 (2026-12-27 대표 4330 «예약이 없으면 번호를 입력하면 알림톡 가게») —
   알림톡 단추 주소는 /portal?b=… 하나뿐이라 그 자리에 보정본 열쇠가 온다. 예약이 아니고 열쇠가 맞으면 보정본 화면으로 넘긴다 */
async function rawKeyToRetouch() {
  try {
    const { data } = await sb.rpc('raw_rt_info', { p_token: bookingId });
    if (!data || !data.raw) return false;
    location.replace('retouch?r=' + encodeURIComponent(bookingId));
    return true;
  } catch { return false; }
}

/* 예전 방식(메일 셀렉 → RAW 찾기) 신부님 — 보정본이 오면 「보정본 확인하기」 (2026-12-23 대표 4083, DB 20261223d portal_raw_rt).
   알림톡 「보정완료 안내」 단추가 이 페이지로 온다. 열쇠 링크(/retouch?r=…)로 보정본 화면을 연다 */
async function rawToRetouch() {
  try {
    const { data } = await sb.rpc('portal_raw_rt', { p_booking_id: bookingId });
    const box = $('rawRtBox');
    if (!data || !data.key || !box) return;
    box.innerHTML = `<p class="pt-sub" style="margin:16px 0 8px">${data.status === 'sent'
      ? '보정본이 도착했어요. 확인하시고 고칠 곳이 있으면 사진마다 적어 주세요.' : '최종 승인을 마쳤어요. 보정본은 여기서 다시 받으실 수 있어요.'}</p>
      <a class="pt-btn gold full" href="retouch?r=${esc(data.key)}">보정본 확인하기</a>`;
  } catch { /* 그대로 둔다 */ }
}

/* ===== 원본파일 다운로드 (잔금 입금 확인 시 활성화) ===== */
function renderDownload() {
  const box = $('downloadBox');
  // 웹 셀렉 (2026-12-17 대표 3538 «내 예약하기를 통해 셀렉하기 링크를 들어가면 미리보기 썸네일») — 받지 않고 여기서 바로 고른다.
  // 2027 예식부터만 (대표 3619 «26년은 이미 지금처럼 안내가 다 갔으니까 27년도 신부부터») — 26년 신부님은 셀렉 안내 그대로
  const web = String(info.wedding_date || '') >= '2027-01-01';
  // 원본 링크·삭제 안내 — 2027 예식은 새 규칙 (12/18 대표 3712 «셀렉 기한 6개월» · 3714 «6개월이 지나도 작업이 끝난 게 아니면
  // 원본은 지우면 안 돼 / 그냥 링크만 지우는 거야» · 3721 «바꿔줘»). 2026 예식은 이미 나간 안내 그대로.
  // 보정본을 보냈으면 끝난 것으로 본다 — 4주 뒤 원본 (2027-01-01 대표 4871 «보정을 보냈다는건 끝났다는거랑 같아»)
  // 7개월은 셀렉 접수가 없는 분만 (12/27 대표 4320 «7개월 후에는 모든 데이터는 삭제된다고») — 접수한 분은 보정(약 130일)이 7개월을 넘길 수 있다
  const notes = web
    ? `<ul class="pt-dl-notes" id="dlNotes">
    <li>링크는 보내 드린 날부터 <b>6개월</b> 동안 유지됩니다.<br />셀렉 접수 없이 <b>7개월</b>이 지나면 모든 데이터가 삭제됩니다.</li>
    <li>다운로드가 어려우시면 USB 구매로 받으실 수 있습니다. (10만원)</li>
    <li>원본은 <b>보정본을 보내 드린 날부터 4주 뒤</b> 서버에서 삭제됩니다.<br />6개월이 안 됐어도 삭제되니 그 전에 꼭 받아 두세요.</li>
    <li>보정본은 <b>최종 승인 2주 뒤</b> 서버에서 삭제됩니다.<br />남아 있는 원본도 그때 같이 삭제됩니다.</li>
  </ul>`
    : `<ul class="pt-dl-notes">
    <li>링크는 <b>3개월</b> 동안 유지됩니다.</li>
    <li>다운로드가 어려우시면 USB 구매로 받으실 수 있습니다. (10만원)</li>
    <li>원본은 작업 여부와 상관없이 <b>14개월 이후</b> 사전 안내 없이 서버에서 삭제됩니다.</li>
  </ul>`;
  const selectLink = `<a class="pt-btn ghost full" href="select-guide?b=${esc(bookingId || '')}" style="margin-top:10px">셀렉 안내 보기</a>`;
  const pickLink = web ? `<p class="pt-sub" id="pickNote" style="margin:16px 0 8px">셀렉은 사진을 받지 않고 <b>여기서 바로</b> 하실 수 있어요.</p>
      <a class="pt-btn gold full" id="pickBtn" href="select?b=${esc(bookingId || '')}">사진 셀렉하기</a>` : '';
  const ready = !!(info.download_ready && info.download_link);
  if (ready) {
    box.innerHTML = `
      <div id="srcBox">
      <p class="pt-sub">촬영본 원본파일이 준비됐어요.<br />PC에서 받으시려면 아래 링크를 복사해 PC 브라우저에 붙여넣어 주세요.</p>
      <a class="pt-btn ${web ? 'ghost ' : ''}full" href="${esc(info.download_link)}" target="_blank" rel="noopener">원본파일 다운로드</a>
      <div class="pt-dl-url">
        <input type="text" class="pt-dl-urlinput" readonly value="${esc(info.download_link)}" />
        <button type="button" class="pt-dl-copy" id="dlCopyBtn">복사</button>
      </div>
      </div>
      ${notes}${pickLink}${web ? '' : selectLink}${web ? '' : '<div id="rawRtBox"></div>'}`;
    // 보정본이 오면 같은 자리 단추가 「보정본 확인하기」로 (2026-12-18 2단계 — 알림톡 H·I 단추가 이 페이지로 온다)
    if (web) pickToRetouch(); else rawToRetouch();
    const cb = $('dlCopyBtn');
    if (cb) cb.addEventListener('click', () => {
      navigator.clipboard?.writeText(info.download_link);
      cb.textContent = '복사됨 ✓';
      setTimeout(() => (cb.textContent = '복사'), 1500);
    });
  } else if (info.balance_paid) {
    box.innerHTML = `<div class="pt-locked">
      <p>촬영 후 원본이 준비되면<br>이곳에서 바로 받으실 수 있어요.</p></div>`;
  } else {
    box.innerHTML = `<div class="pt-locked">
      <p><b>잔금 입금이 확인되면</b> 원본 다운로드가 열려요.</p></div>`;
  }
  // 링크 올라오면 다운로드 박스를 최상단으로
  const card = document.getElementById('downloadCard');
  if (card) card.classList.toggle('dl-top', ready);
}

/* ===== 짝꿍 ===== */
/* 짝꿍은 두 분까지 (대표 2026-10-08 «짝궁 2번까지해서 전반적으로 고쳐줘»).
   맺은 짝꿍마다 한 칸 — 칸마다 혜택 고르개가 따로 있다. 두 분이 안 찼으면 아래에 등록 칸을 하나 더 둔다.
   ⚠ 칸이 둘이라 고르개·단추 id 에 순번을 붙이고, 혜택을 바꿀 때 그 짝꿍 id 를 같이 보낸다
     (id 없이 보내면 서버가 최근 짝꿍을 바꾼다 — 앞 칸을 고쳤는데 뒷 칸이 바뀐다)
   두 분과 맺으려면 그중 한 분은 예약 일주일 안의 새 예약 고객 (대표 2026-11-09) — 막는 것은 DB 의 buddy_register 가 하고,
   여기는 안내만 단다. 순서는 안 본다 (대표 2026-12-07 «2번 짝궁을 먼저 할 수 있지?» — 손님이 「1번과 2번 순서를
   바꿀 수 있을까요?」 하고 물었다):
   · 두 번째 등록 칸 위 — 이미 맺은 분이 맺을 때 새 예약 고객이었으면(partner_new) 「이번 분은 아니어도 괜찮아요」
   · 맨 위 — 이 손님이 아직 새 예약 고객이면 그 마지막 날(buddy_new_until)을 미리 알린다
     (대표 «일주일 내 해야해서 사전에 안내가 되야할거 같아»)
   · 승인 전 짝꿍은 손님이 취소할 수 있다 (대표 «짝궁 취소버튼 넣어줘») — 보낸 신청은 보낸 분만, 매칭은 두 분 다.
     승인된 것은 혜택이 이미 들어가서 대표가 관리자 화면에서 끈다 (막는 것은 DB 의 buddy_cancel) */
const BUDDY_MAX = 2;

// 「12월 13일(일)」
const buddyDay = (d) => {
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return String(d);
  return `${dt.getMonth() + 1}월 ${dt.getDate()}일(${'일월화수목금토'[dt.getDay()]})`;
};

// 「2027년 3월 14일(일)」 — 상대 예식일은 해가 넘어갈 수 있어 해까지 (대표 2026-12-22 «상대방 예식날짜도 표시»)
const buddyWedDay = (d) => {
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return String(d);
  return `${dt.getFullYear()}년 ${buddyDay(d)}`;
};
// 순번 줄 — 「짝꿍 1 · 홍길동님 · 2027년 3월 14일(일) 예식」. 관리자가 직접 넣은 짝꿍은 상대가 없어 순번만
const buddyNoHtml = (b, i) => `<p class="pt-buddy-no">짝꿍 ${i + 1}`
  + (b.partner_name ? `<span> · ${esc(b.partner_name)}님</span>` : '')
  + (b.partner_date ? `<span> · ${esc(buddyWedDay(b.partner_date))} 예식</span>` : '')
  + '</p>';

// 승인 전 짝꿍 취소 단추 — 칸마다 순번
const buddyCancelHtml = (i, label) => `
      <div class="pt-buddy-cancel">
        <button type="button" class="pt-btn ghost sm" id="buddyCancel_${i}">${label}</button>
        <p class="pt-status" id="buddyCancelStatus_${i}"></p>
      </div>`;

// 짝꿍이 어디까지 왔나 — 세 칸 (대표 2026-12-22 «상대방이 눌러야 하는지 모르는거 같은데 /
//   상대방이 확인을 눌러야 관리자 승인을 받을 수 있다고 안내를 하던지»).
// 신청한 분은 「신청을 보냈어요」 를 보고 끝난 줄 알았고, 상대에게는 알림이 안 가서 상대 분이 페이지를 열어 누르기 전엔 멈춰 있었다.
// now: 0 = 등록 칸(신청 전) · 1 = 상대 확인 대기 · 2 = 관리자 승인 대기 (승인된 칸에는 안 단다).
// 받은 분(partner)에게는 가운데 칸이 「내 확인」 — 누를 사람이 자기라는 것이 보이게
const buddySteps = (now, role) => {
  const names = role === 'partner' ? ['신청 받음', '내 확인', '관리자 승인'] : ['신청', '상대 확인', '관리자 승인'];
  return '<ol class="pt-bsteps">' + names.map((nm, k) => {
    const cls = k < now ? ' class="done"' : k === now ? ' class="now"' : '';
    return `<li${cls}><em>${k + 1}</em>${nm}${k < now ? ' ✓' : ''}</li>`;
  }).join('') + '</ol>';
};

// 상대 예약이 취소되어 풀린 짝꿍 — 짝꿍 칸 맨 위에 까닭을 적는다 (대표 2026-12-29
//   «취소되면 상대방에 예약취소로 짝궁 취소됨 안내글을 넣자»). 전에는 짝꿍도 혜택도 말없이 사라졌다.
// buddies_gone 은 서버가 「예약 취소로 풀린 것」 만 골라 준다. 승인된 것이었으면 빠진 혜택까지,
// 할인이고 잔금 전이면 잔금이 달라진 것까지. 다시 맺으라는 말은 자리가 있고 예식 전일 때만.
// 보고 나면 지울 수 있다 (대표 «저 안내글은 지울수도 있게 해줘») — 지웠다는 표시는 서버에 남아 다른 기기로 열어도 다시 안 뜬다
function buddyGoneHtml(room) {
  const gone = Array.isArray(info.buddies_gone) ? info.buddies_gone : [];
  const wed = info.wedding_date ? new Date(String(info.wedding_date).slice(0, 10) + 'T23:59:59') : null;
  const again = room && (!wed || wed >= new Date());
  return gone.map((g, i) => {
    const was = g.was === 'approved';
    const lost = was && g.reward === '할인'
      ? '받기로 하신 1만원 할인도 함께 빠졌어요.' + (info.balance_paid ? '' : ' 잔금이 1만원 늘었으니 위의 잔금 금액을 확인해 주세요.')
      : was && g.reward === '앨범' ? '받기로 하신 앨범 1권도 함께 빠졌어요.' : '';
    const more = [lost, again && i === gone.length - 1 ? '다른 분과 다시 짝꿍을 맺으실 수 있어요.' : ''].filter(Boolean).join('<br>');
    return `<div class="pt-state wait pt-buddy-gone"><b>${esc(g.partner_name || '상대')}</b>님의 예약이 취소되어 짝꿍${was ? '도' : ' 신청도'} 함께 취소되었어요.${more ? `<span class="pt-next">${more}</span>` : ''}
      <div class="pt-buddy-cancel">
        <button type="button" class="pt-btn ghost sm" id="buddyGone_${i}">안내 지우기</button>
        <p class="pt-status" id="buddyGoneStatus_${i}"></p>
      </div></div>`;
  }).join('');
}

async function hideBuddyGone(id, i) {
  const st = $('buddyGoneStatus_' + i), btn = $('buddyGone_' + i);
  st.className = 'pt-status'; st.textContent = '지우는 중…'; btn.disabled = true;
  const { error } = await sb.rpc('buddy_gone_hide', { p_buddy_id: id, p_booking: bookingId });
  if (error) { st.className = 'pt-status err'; st.textContent = '지우지 못했어요. 잠시 뒤 다시 눌러 주세요.'; btn.disabled = false; return; }
  await reload();
}

function buddyList() {
  if (Array.isArray(info.buddies)) return info.buddies;
  const b = info.buddy; // 옛 서버 답 — 최근 1건
  return b && b.state && b.state !== 'none' ? [b] : [];
}

function buddyItemHtml(b, i) {
  const who = esc(b.partner_name || '상대');
  // 내 혜택 선택 줄 (승인 후에도 변경 가능)
  const rewardRow = `<div class="pt-reward-row"><span class="pt-reward-lbl">내 혜택</span>${rewardSelect('bd_reward_sel_' + i, b.reward)}</div>`;
  if (b.state === 'sent_waiting') {
    return `${buddySteps(1, 'requester')}<div class="pt-state wait"><b>${who}</b>님께 짝꿍 신청을 보냈어요.<span class="pt-next"><b>아직 끝나지 않았어요.</b> ${who}님이 본인 「내 예약 확인하기」 페이지에서 「맞아요, 확인」을 누르셔야 관리자 승인으로 넘어가요. ${who}님께는 알림이 따로 가지 않으니 꼭 알려 주세요.</span></div>${rewardRow}${buddyCancelHtml(i, '신청 취소')}`;
  }
  if (b.state === 'incoming_confirm') {
    return `
      ${buddySteps(1, 'partner')}
      <div class="pt-state"><b>${who}</b>님이 회원님을 짝꿍으로 등록했어요!<br>맞으면 받을 혜택을 고르고 확인해 주세요.<span class="pt-next"><b>「맞아요, 확인」을 누르셔야</b> 관리자 승인으로 넘어가요.</span></div>
      <div class="pt-reward-row"><span class="pt-reward-lbl">받을 혜택</span>${rewardSelect('bd_confirm_reward_' + i, b.reward)}</div>
      <div class="pt-confirm-actions">
        <button type="button" class="pt-btn" id="buddyYes_${i}">맞아요, 확인</button>
        <button type="button" class="pt-btn ghost" id="buddyNo_${i}">아니에요</button>
      </div>
      <p class="pt-status" id="buddyConfirmStatus_${i}"></p>`;
  }
  if (b.state === 'matched') {
    return `${buddySteps(2, b.my_role)}<div class="pt-state wait"><b>${who}</b>님과 짝꿍 매칭 완료! <b>관리자 승인</b>을 기다리고 있어요.</div>${rewardRow}${buddyCancelHtml(i, '짝꿍 취소')}`;
  }
  // approved — 관리자가 직접 넣은 짝꿍은 상대 이름이 없다
  return `<div class="pt-state good">${b.partner_name ? `<b>${who}</b>님과 ` : ''}짝꿍 이벤트 참여 완료!</div>${rewardRow}`;
}

function buddyFormHtml() {
  return `
      ${buddySteps(0, 'requester')}
      <p class="pt-buddy-how">신청하신 뒤 <b>상대 분도 본인 「내 예약 확인하기」 페이지에서 「맞아요, 확인」</b>을 누르셔야 관리자 승인으로 넘어가요.</p>
      <div class="pt-form">
        <div class="pt-row2">
          <div class="pt-field"><label>상대 예식일</label><input type="date" id="bd_date" /></div>
          <div class="pt-field"><label>상대 계약자명</label><input type="text" id="bd_name" placeholder="예) 홍길동" /></div>
        </div>
        <div class="pt-field"><label>받을 혜택</label>
          <select id="bd_reward"><option value="할인">1만원 할인</option><option value="앨범">앨범 1권 추가</option></select>
        </div>
        <button type="button" class="pt-btn full" id="bd_submit">짝꿍 등록하기</button>
        <p class="pt-status" id="bd_status"></p>
      </div>`;
}

function renderBuddy() {
  const list = buddyList();
  const max = Number(info.buddy_max) || BUDDY_MAX;
  const box = $('buddyBody');
  // 짝꿍이 하나라도 있으면 칸마다 순번을 단다 — 다음 칸이 그 뒤에 붙는다
  const numbered = list.length > 0;
  const room = list.length < max;
  // 이 손님이 아직 새 예약 고객이면 그 마지막 날을 미리 — 짝꿍이 이미 한 분 있는 분과는 이 날까지만 맺을 수 있다
  const until = room && info.buddy_new_until;
  const newLine = until
    ? `<p class="pt-buddy-new">회원님은 <b>${esc(buddyDay(until))}</b>까지 신규 예약 고객이에요.<br>이 날까지 신청하시면 짝꿍이 이미 한 분 있는 분과도 맺으실 수 있어요.</p>`
    : '';
  // 두 번째 등록 칸 위 — 이미 맺은 분이 맺을 때 새 예약 고객이었으면 이번 분은 아니어도 된다 (순서 안 봄)
  const cond = list[0] && list[0].partner_new
    ? '<p class="pt-buddy-cond">짝꿍 1이 신규 예약 고객이라 이번 분은 <b>신규 예약 고객이 아니어도</b> 괜찮아요.</p>'
    : '<p class="pt-buddy-cond">이번 분은 <b>예약하신 지 일주일 이내</b>인 신규 예약 고객이어야 해요.</p>';
  box.innerHTML = buddyGoneHtml(room) + newLine + list.map((b, i) => `
    <div class="pt-buddy-item">
      ${numbered ? buddyNoHtml(b, i) : ''}
      ${buddyItemHtml(b, i)}
    </div>`).join('') + (room ? `
    <div class="pt-buddy-item">
      ${numbered ? `<p class="pt-buddy-no">짝꿍 ${list.length + 1}<span> · 한 분 더 맺으실 수 있어요</span></p>
      ${cond}` : ''}
      ${buddyFormHtml()}
    </div>` : '');
  (Array.isArray(info.buddies_gone) ? info.buddies_gone : []).forEach((g, i) => $('buddyGone_' + i).addEventListener('click', () => hideBuddyGone(g.id, i)));
  list.forEach((b, i) => {
    if (b.state === 'incoming_confirm') {
      $('buddyYes_' + i).addEventListener('click', () => confirmBuddy(b.id, true, $('bd_confirm_reward_' + i).value, i));
      $('buddyNo_' + i).addEventListener('click', () => confirmBuddy(b.id, false, null, i));
      return;
    }
    const sel = $('bd_reward_sel_' + i);
    if (sel) sel.addEventListener('change', () => setBuddyReward(b.id, sel.value));
    const cx = $('buddyCancel_' + i);
    if (cx) cx.addEventListener('click', () => cancelBuddy(b.id, b.partner_name, i));
  });
  if (room) $('bd_submit').addEventListener('click', registerBuddy);
}

async function registerBuddy() {
  const date = $('bd_date').value;
  const name = $('bd_name').value.trim();
  const reward = $('bd_reward').value;
  const st = $('bd_status');
  st.className = 'pt-status';
  if (!date || !name) { st.className = 'pt-status err'; st.textContent = '상대 예식일과 계약자명을 입력해주세요.'; return; }
  $('bd_submit').disabled = true; st.textContent = '등록 중…';
  const { error } = await sb.rpc('buddy_register', { p_requester: bookingId, p_partner_name: name, p_partner_date: date, p_reward: reward });
  if (error) { st.className = 'pt-status err'; st.textContent = error.message.replace(/^.*?:\s*/, ''); $('bd_submit').disabled = false; return; }
  await reload();
}

async function setBuddyReward(id, reward) {
  const { error } = await sb.rpc('buddy_set_reward', { p_booking: bookingId, p_reward: reward, p_buddy_id: id });
  if (error) { alert('혜택 변경 실패: ' + error.message); return; }
  await reload();
}

async function cancelBuddy(id, name, i) {
  if (!confirm(`${name ? name + '님과의 ' : ''}짝꿍 신청을 취소할까요?`)) return;
  const st = $('buddyCancelStatus_' + i), btn = $('buddyCancel_' + i);
  st.className = 'pt-status'; st.textContent = '취소 중…'; btn.disabled = true;
  const { error } = await sb.rpc('buddy_cancel', { p_buddy_id: id, p_booking: bookingId });
  if (error) { st.className = 'pt-status err'; st.textContent = error.message.replace(/^.*?:s*/, ''); btn.disabled = false; return; }
  await reload();
}

async function confirmBuddy(id, accept, reward, i) {
  const st = $('buddyConfirmStatus_' + i);
  st.className = 'pt-status'; st.textContent = '처리 중…';
  const { error } = await sb.rpc('buddy_confirm', { p_buddy_id: id, p_booking: bookingId, p_accept: accept, p_reward: reward || null });
  if (error) { st.className = 'pt-status err'; st.textContent = error.message.replace(/^.*?:\s*/, ''); return; }
  await reload();
}

/* ===== 후기 ===== */
/* 「글 제목에 예식장 이름과 온더브라이드를 넣어주세요」 (대표 2026-09-06
     «제목에 예식장 이름이랑 온더브라이드 이름 넣어서 후기 써달라고 수정 해줘»)
   검색으로 찾아오시는 분들이 보려면 제목에 그 둘이 있어야 한다.
   ⚠ 보기글에 **그 신부님 예식장 이름**을 그대로 넣는다. 남의 예식장을 예로 들면
     자기 것으로 바꿔 쓸 생각을 못 하신다.
   ⚠ 예식장이 아직 안 정해진 분도 있다 — 그때는 「예식장 이름」이라고만 적는다 */
function reviewTitleTip() {
  const v = (info.wedding_venue || '').trim();
  return `<p class="pt-tip">글 제목에 <b>예식장 이름</b>과 <b>온더브라이드</b>를 꼭 넣어주세요.
    <span>예) ${esc(v || '예식장 이름')} 본식스냅 온더브라이드 후기</span></p>`;
}

function renderReview() {
  const r = info.review;
  const box = $('reviewBody');
  if (r && r.status === 'approved') {
    box.innerHTML = `<div class="pt-state good">후기 이벤트 참여 완료!</div>
      <div class="pt-reward-row"><span class="pt-reward-lbl">내 혜택</span>${rewardSelect('rv_reward_sel', r.reward)}</div>`;
    $('rv_reward_sel').addEventListener('change', () => setReviewReward($('rv_reward_sel').value));
    return;
  }
  const pending = r && r.status === 'pending';
  const rejected = r && r.status === 'rejected';
  box.innerHTML = `
    ${pending ? '<div class="pt-state wait">후기를 접수했어요. <b>관리자 확인</b> 후 적용됩니다. 아래에서 수정할 수 있어요.</div>' : ''}
    ${rejected ? '<div class="pt-state wait">후기가 반려되었어요. 링크를 확인 후 다시 등록해 주세요.</div>' : ''}
    ${reviewTitleTip()}
    <div class="pt-form" style="margin-top:${pending || rejected ? '10px' : '0'}">
      <div class="pt-field"><label>후기 링크</label><input type="url" id="rv_link" placeholder="https://..." value="${esc(r?.link || '')}" /></div>
      <div class="pt-field"><label>받을 혜택</label>
        <select id="rv_reward">
          <option value="할인"${r?.reward === '할인' ? ' selected' : ''}>1만원 할인</option>
          <option value="앨범"${r?.reward === '앨범' ? ' selected' : ''}>앨범 1권 추가</option>
        </select>
      </div>
      <button type="button" class="pt-btn full" id="rv_submit">${pending ? '후기 수정하기' : '후기 등록하기'}</button>
      <p class="pt-status" id="rv_status"></p>
    </div>`;
  $('rv_submit').addEventListener('click', registerReview);
}

async function registerReview() {
  const link = $('rv_link').value.trim();
  const reward = $('rv_reward').value;
  const st = $('rv_status');
  st.className = 'pt-status';
  if (!link) { st.className = 'pt-status err'; st.textContent = '후기 링크를 입력해주세요.'; return; }
  $('rv_submit').disabled = true; st.textContent = '등록 중…';
  const { error } = await sb.rpc('review_register', { p_booking: bookingId, p_link: link, p_reward: reward });
  if (error) { st.className = 'pt-status err'; st.textContent = error.message.replace(/^.*?:\s*/, ''); $('rv_submit').disabled = false; return; }
  await reload();
}

async function setReviewReward(reward) {
  const { error } = await sb.rpc('review_set_reward', { p_booking: bookingId, p_reward: reward });
  if (error) { alert('혜택 변경 실패: ' + error.message); return; }
  await reload();
}

async function reload() {
  const { data } = await sb.rpc('portal_booking_info', { p_booking_id: bookingId });
  if (data) { info = data; render(); }
}

load();
