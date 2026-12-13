/* ===== 계약사항 받기 (대표 2026-12-13 «그 신부 페이지 에서 계약사항 다운받기 넣자») =====
   「내 예약 확인」(portal) 의 「계약사항 받기」 → 여기.
   예약 내용(portal_booking_info) + 규정 전문을 A4 쪽으로 나눠 그림으로 찍고(html2canvas), 그 그림들을 PDF 한 파일로 묶는다.
   · 규정은 /rules 의 #rulesSource 를 그대로 가져온다 — 같은 글을 두 군데 두지 않는다 (규정을 고치면 여기도 바로 따라온다)
   · 미리보기 = PDF 에 들어가는 그 그림 그대로. 길게 눌러 사진으로도 저장된다 (카톡 안에서도)
   · 카카오톡 안의 브라우저는 파일 저장이 안 된다 — 「PDF로 저장」 을 누르면 휴대폰 기본 브라우저로 이 페이지를 다시 연다
   · 연락처는 안 넣는다 (portal_booking_info 가 주지도 않는다 — 링크만 있으면 열리는 자리다)
   · 취소된 예약은 안 만든다
   ⚠ PDF 는 직접 쓴다 — JPEG 쪽만 든 가장 단순한 PDF. 글꼴을 박을 일이 없고(한글 글꼴은 몇 MB) 라이브러리 하나를 덜 받는다 */
const sb =
  window.supabase && window.OTB_CONFIG
    ? window.supabase.createClient(window.OTB_CONFIG.SUPABASE_URL, window.OTB_CONFIG.SUPABASE_KEY)
    : null;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const bookingId = params.get('b');
const isDemo = params.get('demo') === '1';
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* 어디서 열었나 — 알림톡 링크라 거의 카톡 안의 브라우저다 (staff-calendar.js 와 같은 판정) */
const UA = navigator.userAgent || '';
const IN_KAKAO = /KAKAOTALK/i.test(UA);
const IN_APP = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(UA);

/* 상품·옵션 설명 — portal.js 의 것과 **같아야 한다** (고칠 때 두 군데 다. contract.test 가 같은지 본다) */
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

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const won = (n) => (n == null ? '-' : Number(n).toLocaleString('ko-KR') + '만원');
/* 날짜는 26.09.05 모양 (portal 과 같다). 시각 없는 글자는 T00:00:00 을 붙여 이 자리 시각으로 읽는다 — 안 그러면 UTC 로 하루 밀린다 */
const dPad = (n) => String(n).padStart(2, '0');
const ymdDot = (v) => {
  if (!v) return '-';
  const d = v instanceof Date ? v : new Date(String(v).length <= 10 ? String(v) + 'T00:00:00' : String(v));
  if (isNaN(d)) return String(v);
  return `${dPad(d.getFullYear() % 100)}.${dPad(d.getMonth() + 1)}.${dPad(d.getDate())}`;
};
const fmtDate = (v) => {
  if (!v) return '-';
  const dt = new Date(String(v).slice(0, 10) + 'T00:00:00');
  if (isNaN(dt)) return String(v);
  return `${ymdDot(dt)}(${'일월화수목금토'[dt.getDay()]})`;
};

/* 보기 자료 — 이름은 가짜, 값은 지금 상품 값(베이직 49 · 연회장 5 · 2인 25) */
const DEMO_INFO = {
  contractor_name: '홍길동', wedding_date: '2026-09-12', wedding_time: '오후 1:30',
  wedding_venue: '아펠가모 선릉', package: '베이직(데이터형)',
  items: [
    { group: '상품', name: '베이직', price: 49 },
    { group: '옵션', name: '연회장 인사촬영', price: 5 },
    { group: '옵션', name: '2인 촬영', price: 25 },
  ],
  total_price: 79, effective_total: 78, discount: 1,
  event_rewards: [{ type: '짝꿍', reward: '할인' }, { type: '후기', reward: '앨범' }],
  deposit: 10, balance: 68, deposit_paid: true, balance_paid: false,
  status: '확정', booked_at: '2026-03-02', deposit_paid_at: '2026-03-03',
};

const loadCard = $('loadCard');
const errCard = $('errCard');
const ctMain = $('ctMain');
const show = (el) => { [loadCard, errCard, ctMain].forEach((x) => (x.hidden = x !== el)); };

const FAIL = {
  link: ['예약 링크를 확인해 주세요', '카카오톡으로 보내드린 내 예약 확인 링크로 들어와 주세요.'],
  canceled: ['취소된 예약이에요', '취소된 예약은 계약사항을 만들 수 없어요. 궁금한 점은 채팅으로 문의해 주세요.'],
  make: ['계약사항을 만들지 못했어요', '잠시 뒤 다시 열어 주세요. 계속 안 되면 카카오톡 채널로 말씀해 주세요.'],
};
function fail(kind, e) {
  if (e) console.warn('[contract]', kind, e);
  $('errTitle').textContent = FAIL[kind][0];
  $('errText').textContent = FAIL[kind][1];
  show(errCard);
}

let pdfUrl = null, fileName = 'onthebride-contract.pdf', docNo = '';

async function load() {
  $('backLink').href = isDemo ? 'portal?demo=1' : `portal?b=${encodeURIComponent(bookingId || '')}`;
  let info;
  if (isDemo) info = DEMO_INFO;
  else {
    if (!sb || !bookingId || !uuidRe.test(bookingId)) return fail('link');
    const { data, error } = await sb.rpc('portal_booking_info', { p_booking_id: bookingId });
    if (error || !data) return fail('link', error);
    info = data;
  }
  if (info.status === '취소') return fail('canceled');

  try {
    docNo = docNumber(info);
    const rules = await loadRules();
    const pages = await layout(info, rules);
    const shots = await capture(pages);
    const pdf = buildPdf(shots);
    pdfUrl = URL.createObjectURL(pdf);
    fileName = pdfName(info);
    $('pages').innerHTML = shots.map((s, i) => `<img src="${s.url}" alt="계약사항 ${i + 1}쪽" />`).join('');
    $('stage').innerHTML = '';
  } catch (e) {
    return fail('make', e);
  }
  readySave();
  show(ctMain);
}

/* 규정 전문 — 규정 안내 페이지의 본문 그대로 */
async function loadRules() {
  const res = await fetch('/rules', { cache: 'no-cache' });
  if (!res.ok) throw new Error('rules ' + res.status);
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
  const src = doc.getElementById('rulesSource');
  if (!src || src.querySelectorAll('h4').length < 5) throw new Error('rules empty');
  return src;
}

/* 문서번호 — OTB-예식일-예약번호 앞 네 자리-발행일 (예: OTB-260912-E20D-261213).
   예약번호 앞 네 자리는 링크(122비트)를 짐작하는 데 아무 도움이 안 되는 길이다 */
function docNumber(info) {
  const d = (v) => ymdDot(v).replace(/\./g, '');
  const id4 = isDemo ? 'DEMO' : String(bookingId || '').replace(/-/g, '').slice(0, 4).toUpperCase();
  return `OTB-${info.wedding_date ? d(info.wedding_date) : '000000'}-${id4}-${d(new Date())}`;
}

function pdfName(info) {
  const nm = String(info.contractor_name || '').replace(/[\\/:*?"<>|\s]+/g, '');
  const d = info.wedding_date ? ymdDot(info.wedding_date).replace(/\./g, '') : '';
  return ['온더브라이드', '계약사항', nm, d].filter(Boolean).join('_') + '.pdf';
}

/* ── 문서 조각 ── */
function blocks(info, rules) {
  const out = [];
  const add = (cls, html) => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; out.push(d); return d; };

  add('cd-top', `<img class="cd-logo" src="assets/logo-black.png" alt="" />
    <h1 class="cd-title">본식스냅 계약사항</h1>
    <p class="cd-issued">발행일 ${esc(ymdDot(new Date()))} · 문서번호 ${esc(docNo)}<br />발행일 기준의 예약 내용입니다</p>`);

  // 계약 정보 — 계약금 확인일은 확인됐는데 기록이 없는 옛 예약이면 「확인됨」 (날짜를 지어내지 않는다)
  const depDay = info.deposit_paid ? (info.deposit_paid_at ? ymdDot(info.deposit_paid_at) : '확인됨') : '입금 전';
  add('cd-sec', `<h2 class="cd-h">계약 정보</h2>
    <dl class="cd-info">
      <dt>계약자</dt><dd>${esc(info.contractor_name || '-')}</dd>
      <dt>예약 상태</dt><dd>${esc(info.status || '신규')}</dd>
      <dt>예식일</dt><dd>${esc(fmtDate(info.wedding_date))}</dd>
      <dt>예식시간</dt><dd>${esc(info.wedding_time || '-')}</dd>
      <dt>예식장</dt><dd class="wide">${esc(info.wedding_venue || '-')}</dd>
      <dt>예약 접수일</dt><dd>${esc(info.booked_at ? ymdDot(info.booked_at) : '-')}</dd>
      <dt>계약금 확인일</dt><dd>${esc(depDay)}</dd>
    </dl>`);

  // 상품 · 금액 — portal 의 「신청 상품 · 옵션」 과 같은 줄
  const items = Array.isArray(info.items) ? info.items : [];
  const products = items.filter((it) => it.group === '상품');
  const options = items.filter((it) => it.group === '옵션');
  const mainName = (products[0] && products[0].name) || info.package || '상품';
  const row = (kind, nm, ds, amt, cls = '') =>
    `<tr><td class="kind">${kind}</td><td><span class="nm">${esc(nm)}</span>${ds ? `<span class="ds">${esc(ds)}</span>` : ''}</td><td class="amt ${cls}">${amt}</td></tr>`;
  let rows = row('상품', mainName, productDesc(mainName).join(' · '), won(products[0] ? products[0].price : null));
  // 본상품 말고 「상품」 묶음에 든 것(출장비 등) — portal 은 「포함」 칸에 둔다. 문서에서는 같은 「상품」 으로 적는다
  products.slice(1).forEach((p) => { rows += row('상품', p.name, OPTION_DESC[p.name] || '', won(p.price)); });
  options.forEach((o) => { rows += row('옵션', o.name, OPTION_DESC[o.name] || '', won(o.price)); });
  // 짝꿍은 두 분까지라 같은 이벤트가 두 줄일 수 있다 — 그때는 순번 (portal 과 같다)
  const rewards = Array.isArray(info.event_rewards) ? info.event_rewards : [];
  const typeN = {}, typeSeen = {};
  rewards.forEach((r) => { typeN[r.type] = (typeN[r.type] || 0) + 1; });
  rewards.forEach((r) => {
    const isDc = r.reward === '할인';
    typeSeen[r.type] = (typeSeen[r.type] || 0) + 1;
    const no = typeN[r.type] > 1 ? ' ' + typeSeen[r.type] : '';
    rows += row('이벤트', `${r.type} 이벤트${no} ${isDc ? '할인' : '앨범 1권'}`, '', isDc ? '−1만원' : '무료', isDc ? 'minus' : 'free');
  });
  const paid = (ok, day) => ok
    ? `<span class="cd-paid ok">입금 완료${day ? ' ' + esc(day) : ''}</span>`
    : '<span class="cd-paid wait">입금 전</span>';
  const total = info.effective_total != null ? info.effective_total : info.total_price;
  // 이벤트는 받는 날 뒤에도 참여하실 수 있다 — 이 금액이 끝이 아니라는 것을 표 바로 아래에 늘 적는다
  // (대표 2026-12-13 «이벤트는 할지 안할지 모르니까 이벤트 참여여부에따라 최종 구성이나 금액이 달라질 수 있음 으로 할까?»)
  add('cd-sec', `<h2 class="cd-h">상품 · 금액</h2>
    <table class="cd-tbl">
      <thead><tr><th class="kind">구분</th><th>내용</th><th class="amt">금액</th></tr></thead>
      <tbody>${rows}
        <tr class="sum"><th colspan="2">총 금액</th><td class="amt">${won(total)}</td></tr>
        <tr class="pay"><th colspan="2">계약금</th><td class="amt">${won(info.deposit)}${paid(info.deposit_paid, info.deposit_paid_at ? ymdDot(info.deposit_paid_at) : '')}</td></tr>
        <tr class="pay"><th colspan="2">잔금</th><td class="amt">${won(info.balance)}${paid(info.balance_paid, '')}</td></tr>
      </tbody>
    </table>
    <p class="cd-note">※ 이벤트 참여 여부에 따라 최종 구성이나 금액이 달라질 수 있습니다.</p>`);

  // 규정 — 제목(h4)은 다음 글과 한 덩이로 (쪽 끝에 제목만 남지 않게)
  add('cd-sec cd-keep', '<h2 class="cd-h">계약 규정</h2><p class="cd-lead">예약 신청 때 확인하고 동의하신 규정 전문입니다.</p>');
  const kids = [...rules.children];
  for (let i = 0; i < kids.length; i++) {
    const k = kids[i];
    if (k.classList.contains('rules-sign')) {
      add('cd-sign', k.innerHTML);
      continue;
    }
    const box = document.createElement('div');
    box.className = 'cd-rule';
    box.appendChild(document.importNode(k, true));
    if (k.tagName === 'H4' && kids[i + 1] && !kids[i + 1].classList.contains('rules-sign')) {
      box.appendChild(document.importNode(kids[i + 1], true));
      i++;
    }
    out.push(box);
  }
  return out;
}

function newPage(stage, foot) {
  const pg = document.createElement('div');
  pg.className = 'cd-page';
  pg.innerHTML = `<div class="cd-body"></div><div class="cd-foot"><span>${esc(foot)}</span><span class="cd-no"></span></div>`;
  stage.appendChild(pg);
  return pg;
}
const over = (body) => body.scrollHeight > body.clientHeight + 1;

/* 쪽 나누기 — 글꼴이 다 온 뒤에 잰다 (대신 글꼴로 재면 쪽 끝이 어긋난다) */
async function layout(info, rules) {
  const stage = $('stage');
  stage.innerHTML = '';
  const list = blocks(info, rules);
  // 먼저 한 줄로 다 늘어놓아 글꼴을 불러오게 하고, 다 올 때까지 기다린다 (최대 6초)
  const m = newPage(stage, '');
  m.classList.add('cd-measure');
  list.forEach((b) => m.firstElementChild.appendChild(b));
  void m.offsetHeight;
  await waitFonts([...new Set(stage.textContent)].join(''));
  await waitImages(stage);
  stage.innerHTML = '';

  const foot = `온더브라이드 본식스냅 계약사항 · ${info.contractor_name || ''} · ${fmtDate(info.wedding_date)} 예식`;
  const pages = [];
  let pg = newPage(stage, foot); pages.push(pg);
  for (const b of list) {
    let body = pg.firstElementChild;
    body.appendChild(b);
    if (!over(body) || body.children.length === 1) continue;
    // 넘친다 — 새 쪽으로. 바로 앞이 「붙여 둘 제목」 이면 같이 옮긴다
    const prev = b.previousElementSibling;
    pg = newPage(stage, foot); pages.push(pg);
    body = pg.firstElementChild;
    if (prev && prev.classList.contains('cd-keep')) body.appendChild(prev);
    body.appendChild(b);
  }
  pages.forEach((p, i) => { p.querySelector('.cd-no').textContent = `${docNo} · ${i + 1} / ${pages.length}`; });
  await waitFonts('');
  return pages;
}

/* 구글 한글 글꼴은 글자 묶음마다 따로 온다 — 문서에 든 글자를 넘겨 그 묶음을 다 불러 둔다 (최대 6초, 못 받으면 대신 글꼴로) */
function waitFonts(text) {
  if (!document.fonts || !document.fonts.ready) return Promise.resolve();
  const loads = text ? ['400 12px "Noto Sans KR"', '500 12px "Noto Sans KR"', '700 12px "Noto Sans KR"', '600 15px "Noto Serif KR"']
    .map((f) => document.fonts.load(f, text).catch(() => null)) : [];
  return Promise.race([
    Promise.all(loads).then(() => document.fonts.ready),
    new Promise((r) => setTimeout(r, 6000)),
  ]);
}
function waitImages(root) {
  return Promise.all([...root.querySelectorAll('img')].map((im) => (im.complete ? null
    : new Promise((r) => { im.onload = im.onerror = r; setTimeout(r, 6000); }))));
}

/* 쪽마다 2배로 찍어 JPEG 로 (1588 × 2246) */
async function capture(pages) {
  if (typeof window.html2canvas !== 'function') throw new Error('html2canvas 없음');
  const shots = [];
  for (const pg of pages) {
    const cv = await window.html2canvas(pg, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true });
    secure(cv, docNo);
    const url = cv.toDataURL('image/jpeg', 0.9);
    shots.push({ url, w: cv.width, h: cv.height, bytes: dataBytes(url) });
    cv.width = cv.height = 0; // 아이폰은 캔버스 메모리가 빠듯하다 — 바로 놓는다
  }
  return shots;
}
/* 위변조 방지 무늬 (대표 2026-12-13 «그 수정방지 같은 패턴 넣을 수 있음?»)
   찍은 쪽 그림 위에 「곱하기(multiply)」 로 겹쳐 그린다 — 흰 바탕에만 연하게 묻고 검은 글자는 그대로 검다.
   · 엇갈린 물결선 두 겹 (상품권·증명서 바탕 무늬)
   · 가운데 둥근 무늬 하나
   · 아주 작은 글자 줄 — ONTHEBRIDE 온더브라이드 문서번호, 줄마다 조금씩 밀어 반복
   덧칠해 고치면 그 자리만 무늬가 끊겨 티가 난다. 글자가 아니라 그림이라 PDF 편집기로 글자를 바꿀 수도 없다 */
function secure(cv, no) {
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height, s = W / 794;
  g.save();
  // ⚠ html2canvas 가 남긴 옮김(화면 밖 -10000px 만큼)·배율을 지운다 — 안 지우면 무늬가 그림 밖에 그려진다
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  const wave = (color, n, a1, l1, a2, l2, ph) => {
    g.strokeStyle = color;
    g.lineWidth = 0.6 * s;
    for (let k = 0; k <= n; k++) {
      const base = -30 * s + (k / n) * (H + 60 * s);
      g.beginPath();
      for (let x = 0; x <= W + 3 * s; x += 3 * s) {
        const y = base + a1 * s * Math.sin(x / (l1 * s) + k * ph) + a2 * s * Math.sin(x / (l2 * s) - k * ph * 1.7);
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    }
  };
  wave('rgba(176,141,87,0.16)', 90, 9, 46, 4, 13, 0.22);
  wave('rgba(110,135,150,0.11)', 90, 8, 58, 3, 17, -0.31);
  // 가운데 둥근 무늬
  const cx = W / 2, cy = H * 0.5;
  g.strokeStyle = 'rgba(176,141,87,0.06)';
  g.lineWidth = 0.6 * s;
  for (let k = 0; k < 20; k++) {
    g.beginPath();
    for (let i = 0; i <= 720; i++) {
      const th = (i / 720) * Math.PI * 2;
      const r = (150 + 26 * Math.sin(12 * th + k * 0.314) + 10 * Math.sin(5 * th - k * 0.628)) * s;
      if (i === 0) g.moveTo(cx + r * Math.cos(th), cy + r * Math.sin(th));
      else g.lineTo(cx + r * Math.cos(th), cy + r * Math.sin(th));
    }
    g.stroke();
  }
  // 아주 작은 글자 줄
  g.fillStyle = 'rgba(151,116,63,0.17)';
  g.font = `${5.2 * s}px sans-serif`;
  const unit = `ONTHEBRIDE 온더브라이드 ${no}    `;
  const uw = g.measureText(unit).width;
  for (let y = 20 * s, row = 0; y < H; y += 46 * s, row++) {
    for (let x = -((row * 41 * s) % uw); x < W; x += uw) g.fillText(unit, x, y);
  }
  g.restore();
}

function dataBytes(url) {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

/* 가장 단순한 PDF — 쪽마다 A4(595.28 × 841.89pt) 에 JPEG 한 장을 꽉 채운다.
   물건 번호: 1 목록 · 2 쪽 묶음 · 그 뒤 쪽마다 셋(쪽 · 그림 · 그리기 명령). 끝의 xref 에 각 물건이 몇 바이트째에서 시작하는지 적는다 */
function buildPdf(shots) {
  const enc = new TextEncoder();
  const parts = []; let len = 0; const offs = [];
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, fn) => { offs[n] = len; put(`${n} 0 obj\n`); fn(); put('\nendobj\n'); };
  const W = '595.28', H = '841.89';
  put('%PDF-1.4\n%âãÏÓ\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${shots.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] /Count ${shots.length} >>`));
  shots.forEach((s, i) => {
    const p = 3 + 3 * i;
    obj(p, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`));
    obj(p + 1, () => {
      put(`<< /Type /XObject /Subtype /Image /Width ${s.w} /Height ${s.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${s.bytes.length} >>\nstream\n`);
      put(s.bytes);
      put('\nendstream');
    });
    const cmd = `q ${W} 0 0 ${H} 0 0 cm /Im${i} Do Q`;
    obj(p + 2, () => put(`<< /Length ${cmd.length} >>\nstream\n${cmd}\nendstream`));
  });
  const size = 3 + 3 * shots.length;
  const xref = len;
  let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) x += String(offs[n]).padStart(10, '0') + ' 00000 n \n';
  put(x);
  put(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/* 「PDF로 저장」 — 미리 다 만들어 두고, 누르면 바로 받는다 (기다렸다 받게 하면 아이폰이 「누른 것」 으로 안 쳐 막는다) */
function readySave() {
  const btn = $('saveBtn'), hint = $('saveHint');
  btn.disabled = false;
  btn.textContent = 'PDF로 저장';
  if (IN_KAKAO) {
    hint.innerHTML = '카카오톡 안에서는 파일 저장이 안 돼서, 누르시면 <b>휴대폰 브라우저로 열어</b> 드려요. 거기서 한 번 더 눌러 주세요.';
  } else if (IN_APP) {
    hint.innerHTML = '저장이 안 되면 오른쪽 위 <b>⋯</b> 를 눌러 <b>「다른 브라우저로 열기」</b> 를 고른 뒤 다시 눌러 주세요.';
  }
  btn.addEventListener('click', () => {
    if (IN_KAKAO) {
      location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);
      return;
    }
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
}

load();
