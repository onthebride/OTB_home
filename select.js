/* ===== 사진 셀렉 (2026-12-17, 대표 3535·3538·3540·3561) =====
   내 예약 확인 → 「사진 셀렉하기」 → /select?b=<예약 id>

   · 체크 = 장바구니. 다시 누르면 빠진다. 40장 이상 담고 「셀렉 확인」 → 「접수」 하면 장바구니 그대로 접수된다
     (12/18 대표 3656 «그냥 체크 박스로 가자» — 3588 🛒 → 3634 ♡ → 체크 박스)
     (12/17 대표 3598 «장바구니에 최종을 따로 고를 필요없겠다». 그 전엔 장바구니 → 최종(♡/✓)을 따로 골랐다 — 3561·3588)
   · 받아서 고른 분은 고른 파일을 끌어다 놓으면 이름만 읽어 목록에서 찾아 장바구니에 담는다 — 파일은 안 올린다
   · 접수한 뒤에도 기한 안이면 「접수 수정하기」 (대표 3561 «접수 수정도 할 수 있게»)
   · 사진 목록과 썸네일은 엣지 함수 select-photos 가 드롭박스에서 그때 받아 준다 (어디에도 저장 안 함).
     24장 묶음을 6장씩 넷으로 나눠 동시에 받는다 — 첫 사진이 1초쯤에 뜬다 (대표 3595 «썸네일도 더 빨리»).
     칸은 사진 원래 비율 그대로 줄을 맞춘다 (대표 3587).
     화면 가까이 온 묶음만 받고, 멀어진 묶음은 그림을 떼어 폰 메모리를 아낀다 (다시 오면 브라우저 캐시에서).
   · 누르는 대로 저장된다 — 나중에 이어서 고를 수 있다. 보던 자리도 기억한다.
   · ?adm=1 — 관리자가 확인하러 열 때. 아무것도 바꾸지 않는다 (대표가 눌러 신부의 셀렉이 바뀌면 안 된다).
   · ?add=1 「사진 추가」 · ?add=swap 「앨범 사진 교체」 — 보정본을 받은 뒤 (12/18 대표 3667·3669 «추가는 수정처럼 / 입금 후 작업시작 / 횟수 제한 없음»).
     12/28 대표 4482 «직관적이지 않은데 교체와 추가를 따로 버튼을 만드는게» — 한 창에서 고르던 것을 단추부터 갈랐다. 교체는 앨범이 있을 때만.
     원본에서 새로 고를 사진만 체크한다 (이미 보정한 것·전에 추가한 것은 못 고름). 체크는 이 기기에만 두었다가 접수 때 한 번에 보낸다 → 장당 금액·계좌
     추가: 앨범이 있으면 앨범 페이지도 추가 / 앨범엔 안 넣기 · 교체: 새로 넣을 사진 체크 → 앨범에서 뺄 보정본을 같은 장수만큼 */
(function () {
  const cfg = window.OTB_CONFIG || {};
  const FN = (cfg.SUPABASE_URL || '') + '/functions/v1/select-photos';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const bid = params.get('b') || '';
  const readOnly = params.get('adm') === '1';
  // 새로고침해도 처음 연 것처럼 맨 위에서 — 브라우저가 전에 보던 높이로 데려가지 않게 (12/19 대표 3781 «새로고침하면 바로 위로 안가고 썸네일부터»).
  // 고르는 중이던 분은 restorePos() 가 「지난번 보시던 곳부터」를 따로 해 준다 (알림 글과 함께)
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch { /* 그만 */ }
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const BASE = 40;
  // 추가 비용 입금 계좌 (셀렉 안내 페이지·가격 안내와 같은 것)
  const BANK_ACC = {
    bank: '카카오뱅크', no: '3333-01-3327565',
    holder: '김병훈',   // 예금주 — 손님이 입금할 계좌라 그대로 (repopii 시험은 holder: 줄만 봐준다)
  };
  const BANK = `${BANK_ACC.bank} ${BANK_ACC.no} ${BANK_ACC.holder}`;
  const BANK_NO = BANK_ACC.no;

  let info = null;
  const wantAdd = ['1', 'swap'].includes(params.get('add'));
  let addMode = false;                       // false · 'add'(사진 추가) · 'swap'(앨범 사진 교체)
  const doneSet = new Set();                 // 추가 모드: 이미 보정한(접수한) 것 + 전에 추가한 것
  const ADD_KEY = (params.get('add') === 'swap' ? 'otb-rt-swap-' : 'otb-rt-add-') + bid;       // 추가 모드 체크는 이 기기에만 (접수 때 한 번에 보낸다)
  let files = [];          // 공유 폴더 안 상대 경로 (번호 = 차례)
  let ver = '';            // 목록 버전 — 썸네일 주소에 붙인다. 서버 목록과 다르면 409 → 다시 연다
  let CH = 24;
  const idxOf = new Map();
  const cart = new Set();  // 체크한 사진(장바구니) = 접수할 사진
  let view = 'all';
  const busy = new Set();

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const won = (n) => Number(n).toLocaleString('ko-KR') + '원';
  const num = (n) => Number(n).toLocaleString('ko-KR');
  const pad = (n) => String(n).padStart(2, '0');
  const ymdDot = (v) => {
    if (!v) return '-';
    const s = String(v);
    const d = s.length <= 10 ? new Date(s + 'T00:00:00') : new Date(s);
    return isNaN(d) ? s : `${pad(d.getFullYear() % 100)}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const canEdit = () => !readOnly && info && (info.state === 'open' || addMode);

  let toastT = 0;
  function toast(t) {
    const el = $('toast');
    el.textContent = t;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (el.hidden = true), 2800);
  }

  async function rpc(name, args) {
    const r = await fetch(`${cfg.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: cfg.SUPABASE_KEY, Authorization: 'Bearer ' + cfg.SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const t = await r.text();
    let j = null;
    try { j = JSON.parse(t); } catch { /* 빈 답 */ }
    if (!r.ok) { const e = new Error((j && j.message) || 'rpc ' + r.status); e.status = r.status; throw e; }
    return j;
  }
  const whyText = (e) => {
    const m = String((e && e.message) || '');
    if (m.includes('select_too_few')) return `사진 ${BASE}장을 채워 주세요.`;
    if (m.includes('select_no_strength')) return '보정 강도를 골라 주세요.';
    if (m.includes('select_cannot_edit:retouch')) return '보정 작업이 시작되어 접수를 고칠 수 없어요. 보정본을 받으신 뒤 2주 안에 보정본 확인 화면에서 추가하거나 바꾸실 수 있어요.';
    if (m.includes('select_cannot_edit')) return '셀렉 기한이 지나 수정할 수 없어요. 채팅으로 말씀해 주세요.';
    if (m.includes('select_closed')) return '지금은 셀렉을 바꿀 수 없어요. 페이지를 새로 열어 주세요.';
    if (m.includes('select_too_many')) return '너무 많이 담으셨어요. 접수는 400장까지예요. 몇 장을 빼 주세요.';
    if (m.includes('rt_already')) return '이미 보정했거나 추가한 사진이 있어요. 페이지를 새로 열어 주세요.';
    if (m.includes('rt_swap_closed')) return '사진을 추가하거나 바꾸실 수 있는 기간이 지났어요. 수정 요청은 보정본 확인 화면에서 그대로 하실 수 있어요.';
    if (m.includes('rt_swap')) return '앨범에서 뺄 보정본을 고른 사진과 같은 장수로 골라 주세요.';
    if (m.includes('rt_album_mode')) return '앨범에 넣는 방법을 골라 주세요.';
    if (m.includes('rt_too_many')) return '한 번에 100장까지 추가할 수 있어요.';
    if (m.includes('rt_not_sent')) return '지금은 추가할 수 없어요. 보정본 화면을 새로 열어 주세요.';
    return '저장이 안 됐어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
  };

  function msg(html) {
    $('msgCard').hidden = false;
    $('msgText').innerHTML = html;
  }

  /* ===== 시작 ===== */
  async function start() {
    $('backLink').href = 'portal?b=' + encodeURIComponent(bid);
    if (!uuidRe.test(bid) || !cfg.SUPABASE_URL) {
      msg('예약 링크를 확인해 주세요.<br>카카오톡으로 보내드린 <b>내 예약 확인</b> 링크로 들어와 주세요.');
      return;
    }
    try { info = await rpc('select_info', { p_booking_id: bid }); } catch { msg('잠시 문제가 생겼어요. 조금 뒤 다시 열어 주세요.'); return; }
    if (!info) { msg('예약 링크를 확인해 주세요.'); return; }
    (info.picks || []).forEach((k) => cart.add(k));
    // 접수된 것을 볼 때는 접수한 그대로
    if (info.state === 'done' && (info.finals || []).length) { cart.clear(); info.finals.forEach((k) => cart.add(k)); }
    // 사진 추가 · 앨범 사진 교체 — 보정본을 보낸 뒤(sent) 2주까지 · 교체는 앨범이 있어야. 아니면 보정본 화면으로
    if (wantAdd) {
      if (readOnly || !(info.state === 'done' && info.rt && info.rt.status === 'sent' && info.rt.swap_open !== false)) { location.replace('retouch?b=' + encodeURIComponent(bid)); return; }
      addMode = params.get('add') === 'swap' ? 'swap' : 'add';
      if (addMode === 'swap' && !(Number(info.rt.albums) > 0)) { location.replace('retouch?b=' + encodeURIComponent(bid)); return; }
      if (addMode === 'swap') addModeSel = 'swap';
      (info.finals || []).concat(info.rt.added || []).forEach((k) => doneSet.add(k));
      cart.clear();
      try { JSON.parse(sessionStorage.getItem(ADD_KEY) || '[]').forEach((k) => { if (!doneSet.has(k)) cart.add(k); }); } catch { /* 그만 */ }
    }
    if (info.state === 'old') { msg('웹 셀렉은 <b>2027년 예식</b>부터예요.<br>보내드린 <a href="select-guide?b=' + esc(bid) + '">셀렉 안내</a>대로 진행해 주세요.'); return; }
    if (info.state === 'wait') { msg('원본 사진이 준비되면 여기서 바로 고르실 수 있어요.'); return; }
    if (info.state === 'nofolder') { msg('이 예약은 웹 셀렉이 아직 준비되어 있지 않아요.<br>채팅으로 말씀해 주시면 바로 열어 드릴게요.'); return; }
    if (info.state === 'closed') {
      msg(`셀렉 기한(<b>${ymdDot(info.deadline)}</b>)이 지났어요.<br>기한이 지난 뒤에는 <b>${esc(info.fee)}만원</b> 입금이 확인되면 접수할 수 있어요.<br>받아 두신 JPG 로 고르신 뒤 채팅으로 말씀해 주세요.${info.new_rule ? '<br><b>원본 링크를 보내 드린 날부터 7개월이 지나면 모든 데이터가 삭제돼요.</b>' : ''}`);
      return;
    }
    if (info.rt && info.rt.status === 'deleted') { msg('작업이 모두 끝나 원본·보정본이 삭제됐어요.<br>함께해 주셔서 감사합니다.'); return; }
    // 원본만 먼저 지운 분 (대표 4871) — 이 화면의 사진은 원본 폴더에서 온다
    if (info.rt && info.rt.src_deleted_at) { msg('원본이 삭제되어 고르신 사진을 여기서 보실 수 없어요.<br><a href="retouch?b=' + esc(bid) + (readOnly ? '&adm=1' : '') + '">보정본 확인하기</a>'); return; }
    renderIntro();
    msg('사진 목록을 불러오는 중이에요…<br><small>처음 한 번은 10초쯤 걸려요</small>');
    let L = null;
    for (let tries = 0; tries < 4 && !L; tries++) {
      try {
        const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&list=1`);
        if (r.ok) L = await r.json();
        else if (r.status === 503) await sleep(4000);
        else break;
      } catch { await sleep(2000); }
    }
    if (!L || !Array.isArray(L.files)) { msg('사진을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.'); return; }
    if (!L.files.length) { msg('아직 사진이 올라오지 않았어요. 채팅으로 말씀해 주세요.'); return; }
    files = L.files;
    ver = String(L.v || '');
    CH = L.chunk || 24;
    files.forEach((k, i) => idxOf.set(k, i));
    $('msgCard').hidden = true;
    $('introCard').hidden = false;
    $('bar').hidden = false;
    // 아래 줄(몇 장 · 셀렉 확인)은 고칠 수 있을 때만 — 접수된 것·관리자 보기에선 안 보인다
    $('foot').hidden = !canEdit();
    document.body.classList.toggle('has-foot', canEdit());
    if (canEdit() && !addMode) $('upBox').hidden = false;
    if (addMode) $('tabCart').firstChild.textContent = addMode === 'swap' ? '새로 넣을 사진' : '추가';
    paintFoot();
    buildGrid();
    updateCount();
    bind();
    restorePos();
    watch();
    // 접수한 화면은 「고른 사진」 칸으로 연다 — 열 때는 맨 위 그대로 (탭을 눌러 바꿀 때만 사진 첫 줄로, 대표 3781)
    if (info.state === 'done' && !addMode) setView('cart', true);
  }

  function renderIntro() {
    const unit = won(info.unit || 5000);
    if (addMode) {
      $('backLink').href = 'retouch?b=' + encodeURIComponent(bid);
      $('backLink').textContent = '보정본 확인';
      document.querySelector('.sl-title').textContent = addMode === 'swap' ? '앨범 사진 교체' : '사진 추가';
      document.querySelector('.sl-lead').innerHTML = addMode === 'swap'
        ? `<b>1.</b> 앨범에 새로 넣을 사진을 <b>체크</b>해 주세요.<br><b>2.</b> <b>뺄 사진 고르기</b>를 눌러 뺄 사진을 골라 주세요.<br>장당 <b>${unit}</b> · 입금이 확인되면 작업해요.`
        : `보정본에 더할 사진을 <b>체크</b>해 주세요.<br>장당 <b>${unit}</b> · 입금이 확인되면 작업해요.`;
      $('rulesList').hidden = true;
      $('guideBody').innerHTML = guideHtml();
      $('guideBox').hidden = false;
      return;
    }
    const rows = [];
    const done = $('doneBox');
    // 접수 수정하기 — 금액 상자 맨 아래가 아니라 사진 위 줄 오른쪽에 (대표 3762)
    const canReopen = info.state === 'done' && info.can_edit && !readOnly && !(info.rt && info.rt.status !== 'wait');
    if ($('editBtn')) $('editBtn').hidden = !canReopen;   // 옛 select.html 이 남아 있어도 멈추지 않게
    if (info.state === 'done') {
      done.hidden = false;
      // 접수한 뒤에도 「체크하고 접수해 주세요」가 남아 있었다 (3702) — 고치는 중(접수 수정하기)은 새로 열려 원래 글로 돌아간다
      document.querySelector('.sl-lead').innerHTML = '접수가 끝났어요. 고르신 사진은 아래 <b>고른 사진</b>에서 볼 수 있어요.';
      const cd = calc((info.finals || []).length);
      // 항목마다 왼쪽 세로줄 (12/21 대표 «여기도 항목별로 세로줄») — 접수 내용은 .sl-st 한 묶음, 금액은 그 아래 따로.
      // 세로줄 색: 회색 · 보정 작업 중 초록(working) · 보정본 도착 검정(arrived) · 접수 고치는 중 빨강(fix)
      const rtArrived = info.rt && ['sent', 'approved', 'shipped'].includes(info.rt.status);
      const rtWorking = info.rt && info.rt.status === 'working';
      done.innerHTML = `<div class="sl-st${rtArrived ? ' arrived' : rtWorking ? ' working' : ''}">`
        + `<p><b>✓ ${ymdDot(info.submitted_at)} 접수</b> · 사진 ${num((info.finals || []).length)}장 · 보정 ${esc(info.strength || '-')}`
        + (info.fast ? ' · 빠른 작업' : '') + (Number(info.albums_add) > 0 ? ` · 앨범 추가 ${num(info.albums_add)}권` : '') + '</p>'
        // 보정 작업 (2단계) — 작업 중이면 그렇게, 보정본이 오면 보정본 화면으로
        + (info.rt && ['sent', 'approved', 'shipped'].includes(info.rt.status)
          ? `<p class="sl-eta"><b>보정본이 도착했어요</b></p><a class="sl-edit sl-rt-go" href="retouch?b=${encodeURIComponent(bid)}${readOnly ? '&adm=1' : ''}">보정본 확인하기</a>`
          : `<p class="sl-eta">${info.rt && info.rt.status === 'working' ? '<b>지금 보정 작업 중이에요</b> · ' : ''}보정 마무리 예상 <b>${eta(info.submitted_at)}</b> 무렵</p>`)
        + (canReopen || readOnly || (info.rt && info.rt.status !== 'wait') ? '' : '<small>셀렉 기한이 지나 이제는 바꿀 수 없어요.</small>')
        + '</div>'
        + (cd.total > 0 ? payHtml(cd, true) : '');
    } else if (Number(info.submit_n) > 0) {
      done.hidden = false;
      done.className = 'sl-done editing';
      done.innerHTML = '<div class="sl-st fix"><p><b>접수를 고치는 중이에요.</b></p><small>다 고치시면 아래 「셀렉 확인」에서 다시 접수해 주세요.</small></div>';
    }
    if (info.state !== 'done' && info.deadline) rows.push(`셀렉 기한 <b>${ymdDot(info.deadline)}</b> 까지`);
    rows.push(`40장 넘으면 장당 <b>${unit}</b>`);
    $('rulesList').innerHTML = rows.map((r) => `<li>${r}</li>`).join('');
    $('rulesList').hidden = info.state === 'done';   // 접수 뒤엔 금액 상자에 다 있다
    $('guideBody').innerHTML = guideHtml();
    $('guideBox').hidden = false;
    if (readOnly) $('adminNote').hidden = false;
  }

  /* ===== 바둑판 ===== */
  const cellCls = (i) => 'sl-cell' + (cart.has(files[i]) ? ' on' : '') + (addMode && doneSet.has(files[i]) ? ' done' : '');
  const ratios = new Map();   // 사진 번호 → 가로÷세로 (썸네일이 오면 안다 — 떼어 내도 칸 크기는 그대로 둔다)
  const rStyle = (i) => (ratios.has(i) ? ` style="--r:${ratios.get(i)}"` : '');
  const cellHtml = (i) => `<div class="${cellCls(i)}" data-i="${i}"${rStyle(i)}><i class="sl-chk" aria-hidden="true"></i></div>`;

  let chunkEls = [];
  function buildGrid() {
    const grid = $('grid');
    const frag = document.createDocumentFragment();
    const n = Math.ceil(files.length / CH);
    chunkEls = [];
    for (let c = 0; c < n; c++) {
      const el = document.createElement('div');
      el.className = 'sl-chunk';
      el.dataset.c = c;
      let h = '';
      for (let i = c * CH; i < Math.min(files.length, (c + 1) * CH); i++) h += cellHtml(i);
      el.innerHTML = h;
      frag.appendChild(el);
      chunkEls.push(el);
    }
    grid.appendChild(frag);
  }

  // 썸네일 묶음: 받은 것(data) · 지금 그림이 붙은 것(attached) · 화면 가까이(near)
  const data = new Map();
  const attached = new Set();
  const near = new Set();
  const loading = new Set();
  const failedAt = new Map();
  const MAX_ATTACH = 16;
  const MAX_DATA = 60;
  const PAR = 2;            // 동시에 받는 묶음 — 묶음마다 6장씩 넷이라 요청은 8개까지
  const PART = 6;
  const oneThumb = new Map();     // 장바구니 보기에서 번호로 받은 것

  const thumbOf = (i) => {
    const d = data.get(Math.floor(i / CH));
    if (d) return d[i % CH] || null;
    return oneThumb.get(i) || null;
  };
  const src = (b64) => 'data:image/jpeg;base64,' + b64;
  function jpegRatio(b64) {
    try {
      const s = atob(b64.slice(0, 65536));
      let p = 2;
      while (p + 9 < s.length) {
        if (s.charCodeAt(p) !== 0xff) return 0;
        const m = s.charCodeAt(p + 1);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          const h = (s.charCodeAt(p + 5) << 8) | s.charCodeAt(p + 6);
          const w = (s.charCodeAt(p + 7) << 8) | s.charCodeAt(p + 8);
          return w > 0 && h > 0 ? w / h : 0;
        }
        p += 2 + ((s.charCodeAt(p + 2) << 8) | s.charCodeAt(p + 3));
      }
    } catch { /* 깨진 글자 — 기본 비율 그대로 */ }
    return 0;
  }
  function setRatio(cell, r) {
    if (!cell || !(r > 0.2 && r < 5)) return;
    const v = r.toFixed(4);
    ratios.set(Number(cell.dataset.i), v);
    if (cell.style.getPropertyValue('--r') !== v) cell.style.setProperty('--r', v);
  }
  /* 줄 높이가 바뀌어도 보던 자리를 그대로 — 바 바로 아래 칸을 붙잡고, 바뀐 뒤 그 칸이 움직인 만큼 되돌린다.
     (위쪽 묶음이 나중에 와서 줄이 바뀌면 화면이 밀린다. 브라우저 것은 아이폰에 없어 꺼 두고 직접 한다) */
  function anchorCell() {   // 바 바로 아래 칸 — 3px 틈에 걸리면 조금 옆·아래를 다시 본다
    const y = Math.max(0, $('bar').getBoundingClientRect().bottom || 0);
    for (const dy of [4, 12, 24, 48]) {
      for (const fx of [0.5, 0.25, 0.75]) {
        const c = document.elementsFromPoint(window.innerWidth * fx, y + dy).map((e) => e.closest && e.closest('.sl-cell')).find(Boolean);
        if (c) return c;
      }
    }
    return null;
  }
  function keepPlace(fn) {
    const a = anchorCell();
    const y0 = a ? a.getBoundingClientRect().top : 0;
    fn();
    if (a && a.isConnected) { const d = a.getBoundingClientRect().top - y0; if (Math.abs(d) >= 1) window.scrollBy(0, d); }
  }

  function fillCell(cell, b64) {
    if (!cell || cell.querySelector('img')) return;
    if (!b64) { cell.classList.add('bad'); return; }
    setRatio(cell, jpegRatio(b64));
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.src = src(b64);
    cell.insertBefore(img, cell.firstChild);
  }

  function attach(c) {
    const d = data.get(c);
    const el = chunkEls[c];
    if (!d || !el) return;
    keepPlace(() => el.querySelectorAll('.sl-cell').forEach((cell, k) => fillCell(cell, d[k])));
    attached.add(c);
    data.delete(c); data.set(c, d);           // 최근에 쓴 것을 뒤로 (오래된 것부터 버린다)
  }
  function detach(c) {
    const el = chunkEls[c];
    if (el) el.querySelectorAll('img').forEach((im) => im.remove());
    attached.delete(c);
  }

  const center = () => window.scrollY + window.innerHeight / 2;
  const topOf = (c) => chunkEls[c].firstElementChild.getBoundingClientRect().top + window.scrollY;
  const botOf = (c) => chunkEls[c].lastElementChild.getBoundingClientRect().bottom + window.scrollY;
  const dist = (c) => Math.abs((topOf(c) + botOf(c)) / 2 - center());

  // 그사이 서버 목록이 바뀌었다(409) — 번호가 어긋난 사진을 보여주지 않게 다시 연다 (같은 버전에서 한 번만)
  let relisting = false;
  function listChanged() {
    if (relisting) return;
    relisting = true;
    try { if (sessionStorage.getItem('otb-sel-relist') === ver) return; sessionStorage.setItem('otb-sel-relist', ver); } catch { return; }
    location.reload();
  }
  async function fetchIdx(idx) {
    const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&i=${idx.join(',')}&v=${ver}`);
    if (r.status === 409) { listChanged(); throw new Error('changed'); }
    if (r.status === 503) { await sleep(1000 * (Number(r.headers.get('Retry-After')) || 3)); throw new Error('busy'); }
    if (!r.ok) throw new Error('http ' + r.status);
    return (await r.json()).items || [];
  }
  // 24장 한 번에 4~5초 → 6장씩 넷을 동시에 받으면 첫 6장 약 1초, 넷 다 약 2.5초 (12/17 잰 것)
  async function fetchChunk(c) {
    loading.add(c);
    const base = c * CH;
    const n = Math.max(0, Math.min(CH, files.length - base));
    const got = new Array(n).fill(null);
    let bad = false;
    try {
      const parts = [];
      for (let k = 0; k < n; k += PART) parts.push(k);
      await Promise.all(parts.map((k) => {
        const idx = [];
        for (let m = k; m < Math.min(n, k + PART); m++) idx.push(base + m);
        return fetchIdx(idx).then((items) => {
          items.forEach((t, m) => { got[k + m] = t || null; });
          if (near.has(c) && view === 'all') {   // 온 만큼 바로 붙인다
            const el = chunkEls[c];
            keepPlace(() => items.forEach((t, m) => fillCell(el.children[k + m], t)));
          }
        }).catch(() => { bad = true; });
      }));
      if (bad) { failedAt.set(c, Date.now()); return; }
      data.set(c, got);
      failedAt.delete(c);
      if (near.has(c) && view === 'all') attach(c);
      trim();
    } finally {
      loading.delete(c);
      pump();
    }
  }

  function pump() {
    if (view !== 'all') return;
    const want = [...near].filter((c) => !attached.has(c));
    want.filter((c) => data.has(c)).forEach(attach);       // 이미 받아 둔 것은 바로 붙이고
    const todo = want.filter((c) => !data.has(c) && !loading.has(c) && !(failedAt.has(c) && Date.now() - failedAt.get(c) < 5000))
      .sort((a, b) => dist(a) - dist(b));
    while (loading.size < PAR && todo.length) fetchChunk(todo.shift());
    if (want.some((c) => failedAt.has(c))) setTimeout(pump, 5200);
  }

  function trim() {
    if (attached.size > MAX_ATTACH) {
      [...attached].filter((c) => !near.has(c)).sort((a, b) => dist(b) - dist(a))
        .slice(0, attached.size - MAX_ATTACH).forEach(detach);
    }
    if (data.size > MAX_DATA) {
      for (const c of data.keys()) {
        if (data.size <= MAX_DATA) break;
        if (!near.has(c) && !attached.has(c)) data.delete(c);
      }
    }
  }

  function watch() {
    const hits = new Map();   // 묶음 → 지금 걸린 칸들
    const io = new IntersectionObserver((ents) => {
      for (const e of ents) {
        const i = Number(e.target.dataset.i);
        const c = Math.floor(i / CH);
        if (!hits.has(c)) hits.set(c, new Set());
        if (e.isIntersecting) hits.get(c).add(i); else hits.get(c).delete(i);
        if (hits.get(c).size) near.add(c); else near.delete(c);
      }
      pump();
      trim();
    }, { rootMargin: '120% 0px 120% 0px' });
    chunkEls.forEach((el) => {
      const cs = el.children;
      new Set([cs[0], cs[cs.length >> 1], cs[cs.length - 1]]).forEach((x) => x && io.observe(x));
    });
  }

  /* 보던 자리 기억 — 3,000장이 넘으니 다음에 열면 거기서부터 */
  const POS_KEY = 'otb-sel-pos-' + bid;
  function restorePos() {
    if (info.state === 'done') return;
    let c = 0;
    try { c = Number(localStorage.getItem(POS_KEY)) || 0; } catch { /* 사생활 보호 모드 */ }
    if (c > 1 && chunkEls[c]) {
      const bar = $('bar').offsetHeight || 0;
      window.scrollTo(0, topOf(c) - bar - 4);
      toast('지난번 보시던 곳부터 보여드려요');
    }
  }
  let posT = 0;
  function savePos() {
    clearTimeout(posT);
    posT = setTimeout(() => {
      if (view !== 'all') return;
      const y = window.scrollY + ($('bar').offsetHeight || 0) + 8;
      let lo = 0, hi = chunkEls.length - 1, best = 0;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (topOf(m) <= y) { best = m; lo = m + 1; } else hi = m - 1; }
      try { localStorage.setItem(POS_KEY, String(best)); } catch { /* 저장 못 해도 그만 */ }
    }, 400);
  }

  /* ===== 장바구니 보기 ===== */
  const listOf = (set) => [...set].map((k) => idxOf.get(k)).filter((i) => i != null).sort((a, b) => a - b);
  const EMPTY = {
    cart: '아직 고른 사진이 없어요.<br>마음에 드는 사진을 체크해 주세요.',
  };

  async function renderPicks() {
    const list = listOf(cart);
    const g = $('pickGrid');
    g.innerHTML = list.length ? `<div class="sl-chunk">${list.map(cellHtml).join('')}</div>` : '';
    $('pickEmpty').innerHTML = EMPTY[view] || '';
    $('pickEmpty').hidden = list.length > 0;
    $('cartHint').hidden = !(view === 'cart' && list.length && canEdit());
    list.forEach((i) => { const t = thumbOf(i); if (t) fillCell(g.querySelector(`.sl-cell[data-i="${i}"]`), t); });
    const need = list.filter((i) => !thumbOf(i));
    const myView = view;
    for (let k = 0; k < need.length; k += CH) {
      const part = need.slice(k, k + CH);
      try {
        const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&i=${part.join(',')}&v=${ver}`);
        if (r.status === 409) { listChanged(); return; }
        if (!r.ok) continue;
        const j = await r.json();
        part.forEach((i, n) => {
          if (j.items && j.items[n]) oneThumb.set(i, j.items[n]);
          if (view === myView) keepPlace(() => fillCell(g.querySelector(`.sl-cell[data-i="${i}"]`), j.items && j.items[n]));
        });
      } catch { /* 다음에 다시 */ }
    }
  }

  let allPos = 0;
  /* 아래 줄 단추 — 전체를 볼 때는 「셀렉 확인」(고른 사진만 보기), 고른 사진을 볼 때는 「접수」 (12/27 대표 «셀렉 확인 화면에 들어가면 아래에 접수 보이게») */
  function paintFoot() {
    $('goBtn').textContent = addMode === 'swap' ? '뺄 사진 고르기' : view === 'all' ? '셀렉 확인' : (addMode ? '추가 접수' : '접수');
  }
  function goNext() {
    if (addMode === 'swap') openAddSheet();   // 교체는 바로 뺄 사진으로 — 화면을 하나 덜 거친다
    else if (view === 'all') setView('cart');
    else if (addMode) openAddSheet();
    else openSheet();
  }
  // 「전체 사진 다시 보기」 — 고른 사진에서는 전체로(보던 자리), 이미 전체면 첫 사진부터
  function seeAll() {
    if (view !== 'all') setView('all');
    else window.scrollTo(0, $('introCard').offsetTop + $('introCard').offsetHeight);
  }
  function setView(v, stay) {   // stay — 처음 열 때: 칸만 바꾸고 화면 높이는 그대로(맨 위)
    if (view === v) return;
    if (view === 'all') allPos = window.scrollY;
    view = v;
    ['all', 'cart'].forEach((k) => {
      const t = document.querySelector(`.sl-tab[data-v="${k}"]`);
      t.classList.toggle('on', k === v);
      t.setAttribute('aria-selected', String(k === v));
    });
    $('grid').hidden = v !== 'all';
    $('pickGrid').hidden = v === 'all';
    $('pickEmpty').hidden = true;
    $('cartHint').hidden = true;
    paintFoot();
    if (v !== 'all') {
      renderPicks();
      if (!stay) window.scrollTo(0, $('introCard').offsetTop + $('introCard').offsetHeight);
    } else {
      $('pickGrid').innerHTML = '';
      if (allPos) window.scrollTo(0, allPos);
      pump();
    }
  }

  /* ===== 고르기 ===== */
  function updateCount() {
    const n = cart.size;
    $('nAll').textContent = num(files.length);
    $('nCart').textContent = addMode ? `${num(n)}장` : `${num(n)} / ${BASE}`;
    const tc = $('tabCart');
    tc.classList.toggle('full', n === BASE);
    tc.classList.toggle('over', n > BASE);
    // 아래 줄 — 몇 장(넘으면 아래에 추가 몇 장) · 진행 막대 (디자인 3번). 추가·교체 때는 장수만
    $('footN').innerHTML = addMode ? `${num(n)}장<small>${addMode === 'swap' ? '교체' : '추가'}</small>`
      : `${num(n)}<small>/ ${BASE}장</small>${n > BASE ? `<em>추가 ${num(n - BASE)}장</em>` : ''}`;
    $('footP').hidden = addMode;
    $('footBar').style.width = Math.min(100, (n / BASE) * 100) + '%';
    $('foot').classList.toggle('full', n >= BASE);
  }

  function paintCells(i) {
    document.querySelectorAll(`.sl-cell[data-i="${i}"]`).forEach((c) => { c.className = cellCls(i) + (c.querySelector('img') ? '' : (c.classList.contains('bad') ? ' bad' : '')); });
    updateCount();
    if (!$('viewer').hidden && curIdx() === i) paintView();
  }

  function guard() {
    if (readOnly) { toast('관리자 보기에서는 바꾸지 않아요'); return false; }
    if (!canEdit()) { toast(info && info.can_edit ? '바꾸시려면 위의 「접수 수정하기」를 눌러 주세요' : '접수된 셀렉은 바꿀 수 없어요'); return false; }
    return true;
  }

  async function toggleCart(i) {
    if (!guard()) return;
    const k = files[i];
    if (addMode && doneSet.has(k)) { toast('이미 보정한 사진이에요'); return; }
    if (busy.has(k)) return;
    const on = !cart.has(k);
    busy.add(k);
    if (on) cart.add(k); else cart.delete(k);
    paintCells(i);
    // 추가 모드는 이 기기에만 적어 둔다 (접수 때 한 번에)
    if (addMode) {
      try { sessionStorage.setItem(ADD_KEY, JSON.stringify([...cart])); } catch { /* 그만 */ }
      busy.delete(k);
      return;
    }
    try {
      await rpc('select_toggle', { p_booking_id: bid, p_key: k, p_on: on });
      if (on && cart.size === BASE) toast(`${BASE}장을 다 고르셨어요! 아래 「${view === 'all' ? '셀렉 확인' : '접수'}」${view === 'all' ? '을' : '를'} 눌러 주세요`);
    } catch (e) {
      if (on) cart.delete(k); else cart.add(k);
      paintCells(i);
      toast(whyText(e));
    } finally {
      busy.delete(k);
    }
  }

  /* ===== 받은 파일로 고르기 — 이름만 읽는다 ===== */
  const normName = (s) => String(s || '').normalize('NFC').toLowerCase().split(/[\\/]/).pop();
  let byName = null;
  function nameMap() {
    if (byName) return byName;
    byName = new Map();
    files.forEach((p, i) => {
      const k = normName(p);
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(i);
    });
    return byName;
  }

  // 끌어다 놓은 폴더 안까지 이름을 모은다
  async function namesFromDrop(dt) {
    const out = [];
    const items = [...(dt.items || [])].map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
    if (!items.length) return [...(dt.files || [])].map((f) => f.name);
    const walk = async (en) => {
      if (en.isFile) { out.push(en.name); return; }
      if (!en.isDirectory) return;
      const rd = en.createReader();
      for (;;) {
        const batch = await new Promise((ok) => rd.readEntries(ok, () => ok([])));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    };
    for (const en of items) await walk(en);
    return out;
  }

  async function useNames(names) {
    if (!guard()) return;
    const jpg = names.filter((n) => /\.jpe?g$/i.test(n) && !String(n).startsWith('._'));
    const box = $('upResult');
    if (!jpg.length) { box.innerHTML = '<p class="sl-up-msg bad">JPG 사진 파일이 없어요. 고르신 사진(JPG)을 넣어 주세요.</p>'; return; }
    const map = nameMap();
    const found = [];
    const miss = [];
    const seen = new Set();
    for (const n of jpg) {
      const k = normName(n);
      if (seen.has(k)) continue;
      seen.add(k);
      const hit = map.get(k);
      if (hit) found.push(...hit); else miss.push(n);
    }
    box.innerHTML = '<p class="sl-up-msg">찾는 중…</p>';
    let r = null;
    if (found.length) {
      try {
        r = await rpc('select_add', { p_booking_id: bid, p_keys: found.map((i) => files[i]), p_final: false });
      } catch (e) { box.innerHTML = `<p class="sl-up-msg bad">${esc(whyText(e))}</p>`; return; }
      found.forEach((i) => cart.add(files[i]));
      found.forEach((i) => paintCells(i));
    }
    box.innerHTML =
      (found.length
        ? `<p class="sl-up-msg ok">찾은 사진 <b>${num(found.length)}장</b>을 체크해 두었어요.${r && r.added < found.length ? ` <span class="sl-dim">(이미 담겨 있던 ${num(found.length - r.added)}장 포함)</span>` : ''}</p>`
        : '')
      + (miss.length
        ? `<div class="sl-up-miss"><p><b>못 찾은 사진 ${num(miss.length)}장</b> — 파일 이름이 바뀐 것 같아요.<br><small>휴대폰·카카오톡으로 받으면 이름이 바뀔 수 있어요. 그 사진은 전체에서 찾아 체크해 주세요.</small></p>`
          + `<div class="sl-up-names">${miss.slice(0, 60).map((n) => `<code>${esc(n)}</code>`).join('')}${miss.length > 60 ? ` 외 ${num(miss.length - 60)}장` : ''}</div></div>`
        : '');
    if (found.length) { setView('cart'); renderPicks(); }
  }

  /* ===== 크게 보기 ===== */
  let vList = null;   // null = 전체 차례, 아니면 번호 목록
  let vPos = 0;
  const curIdx = () => (vList ? vList[vPos] : vPos);
  const vTotal = () => (vList ? vList.length : files.length);
  // 폰에서 가로 사진은 1024 로 (0.5초쯤 빠르고 데이터 1/3). 세로 사진은 1024 면 512×768 이라 흐려서 2048 그대로
  const phone = () => Math.min(window.innerWidth, window.innerHeight) < 700;
  const bigUrl = (i) => `${FN}?b=${encodeURIComponent(bid)}&big=${i}&v=${ver}` + (phone() && Number(ratios.get(i) || 0) > 1.05 ? '&sz=m' : '');

  function paintView() {
    const k = files[curIdx()];
    const inCart = cart.has(k);
    const h = $('vHeart');
    h.classList.toggle('on', inCart);
    h.textContent = inCart ? '✓ 체크됨 · 빼기' : '체크하기';
    const edit = canEdit();
    h.hidden = !edit && !inCart;
    h.disabled = !edit;
  }

  let vToken = 0;
  function showV() {
    const i = curIdx();
    const my = ++vToken;
    $('vPos').textContent = `${num(vPos + 1)} / ${num(vTotal())}`;
    $('vName').textContent = String(files[i] || '').split('/').pop();
    paintView();
    const img = $('vImg');
    const t = thumbOf(i);
    img.src = t ? src(t) : '';
    img.classList.toggle('soft', !!t);
    $('vLoad').hidden = !!t;
    const pre = new Image();
    pre.onload = () => { if (my === vToken) { img.src = pre.src; img.classList.remove('soft'); $('vLoad').hidden = true; } };
    pre.onerror = () => { if (my === vToken) $('vLoad').hidden = true; };
    pre.src = bigUrl(i);
    [vPos + 1, vPos - 1, vPos + 2, vPos - 2].forEach((p) => { if (p >= 0 && p < vTotal()) new Image().src = bigUrl(vList ? vList[p] : p); });
    $('vPrev').disabled = vPos <= 0;
    $('vNext').disabled = vPos >= vTotal() - 1;
  }

  function openViewer(i) {
    vList = view === 'all' ? null : listOf(cart);
    if (vList && !vList.includes(i)) vList = null;
    vPos = vList ? Math.max(0, vList.indexOf(i)) : i;
    $('viewer').hidden = false;
    if (window.otbLockScroll) window.otbLockScroll();
    if (!(history.state && history.state.slv)) history.pushState({ slv: 1 }, '');
    showV();
  }
  function closeViewer(fromPop) {
    if ($('viewer').hidden) return;
    $('viewer').hidden = true;
    $('vImg').src = '';
    if (window.otbUnlockScroll) window.otbUnlockScroll();
    if (!fromPop && history.state && history.state.slv) history.back();
    if (view !== 'all') renderPicks();     // 크게 보며 뺀 것은 닫을 때 정리
  }
  function step(d) {
    const p = vPos + d;
    if (p < 0 || p >= vTotal()) return;
    vPos = p;
    showV();
  }

  /* ===== 접수 확인 ===== */
  /* 추가 비용 — 40장 넘는 보정 · 그 사진을 앨범에도 넣으면 페이지 · 앨범 추가 · 빠른 작업 (가격은 DB select_prices 에서 온다) */
  function calc(n) {
    const unit = Number(info.unit) || 5000;
    const extra = Math.max(0, n - BASE);
    const addA = Number(info.albums_add) || 0;
    const A = (Number(info.albums) || 0) + addA;
    const lines = [];
    if (extra) lines.push([`추가 보정 ${num(extra)}장 × ${won(unit)}`, extra * unit]);
    if (extra && A > 0 && info.album_pages) lines.push([`앨범 페이지 추가 ${num(extra)}장 × ${A}권 × ${won(unit)}`, extra * A * unit]);
    if (addA) lines.push([`앨범 추가 ${num(addA)}권 × ${won(info.album_fee || 50000)}`, addA * (Number(info.album_fee) || 50000)]);
    if (info.fast) lines.push(['빠른 작업', Number(info.fast_fee) || 100000]);
    return { n, extra, A, lines, total: lines.reduce((t, l) => t + l[1], 0) };
  }
  // 입금하실 금액 + 계좌 (대표 3619 «접수하면 위에 가격이랑 계좌번호 안내»)
  function payHtml(c, after) {
    return '<div class="sl-pay">'
      + `<p class="sl-pay-t">${after ? '입금하실 금액' : '추가 비용'} <b>${won(c.total)}</b></p>`
      + '<ul>' + c.lines.map((l) => `<li><span>${l[0]}</span><b>${won(l[1])}</b></li>`).join('') + '</ul>'
      + `<p class="sl-pay-bank">${esc(BANK)} <button type="button" class="sl-copy" data-copy="${BANK_NO}">계좌 복사</button></p>`
      + '</div>';
  }
  function sheetSummary(c) {
    let h = `<p class="sl-sum-n">고른 사진 <b>${num(c.n)}장</b>${c.extra ? ` <span class="sl-dim">(${BASE}장 + 추가 ${num(c.extra)}장)</span>` : ''}</p>`;
    if (c.n < BASE) h += `<p class="sl-sum-sub warn">${BASE}장까지 <b>${num(BASE - c.n)}장</b> 더 골라 주세요.</p>`;
    return h;
  }
  function optsHtml(c) {
    const addA = Number(info.albums_add) || 0;
    let h = '<div class="sl-opts">';
    h += `<label class="sl-opt"><input type="checkbox" id="optFast"${info.fast ? ' checked' : ''} /><span><b>빠른 작업</b> ${won(info.fast_fee || 100000)}<small>보정본 약 1주 · 작업 순서 맨 앞</small></span></label>`;
    h += `<div class="sl-opt sl-opt-n"><span><b>앨범 추가</b> 1권 ${won(info.album_fee || 50000)}${Number(info.albums) > 0 ? `<small>지금 ${num(info.albums)}권</small>` : ''}</span>`
      + `<span class="sl-step"><button type="button" data-albums="-1" aria-label="앨범 한 권 빼기"${addA <= 0 ? ' disabled' : ''}>−</button><b>${num(addA)}권</b><button type="button" data-albums="1" aria-label="앨범 한 권 더하기"${addA >= 10 ? ' disabled' : ''}>+</button></span></div>`;
    if (c.extra && c.A > 0) {
      h += `<label class="sl-opt"><input type="checkbox" id="optPages"${info.album_pages ? ' checked' : ''} /><span><b>추가 ${num(c.extra)}장도 앨범에 넣기</b><small>페이지 장당 ${won(info.unit || 5000)} × ${c.A}권</small></span></label>`;
    }
    return h + '</div>';
  }
  function paintSheet() {
    const c = calc(cart.size);
    $('payBox').innerHTML = c.total > 0 ? payHtml(c, false) : '';
    $('sheetSum').innerHTML = sheetSummary(c);
    $('optsBox').innerHTML = optsHtml(c);
    const again = Number(info.submit_n) > 0;
    const btn = $('submitBtn');
    btn.disabled = c.n < BASE;
    btn.textContent = c.n < BASE ? `${BASE}장을 채워 주세요` : (again ? '수정 접수하기' : '셀렉 접수하기');
    $('sheetNote').innerHTML = `보정 마무리 예상 <b>${eta(null)}</b> 무렵${info.fast ? ' (빠른 작업)' : ''}`;
  }
  // 고르기 저장 — 누르는 대로 (접수 전까지 바꿀 수 있다)
  let optT = 0;
  function saveOpts(now) {
    clearTimeout(optT);
    const go = () => rpc('select_opts_save', { p_booking_id: bid, p_fast: !!info.fast, p_albums_add: Number(info.albums_add) || 0, p_album_pages: info.album_pages !== false })
      .catch((e) => toast(whyText(e)));
    if (now) return go();
    optT = setTimeout(go, 500);
    return null;
  }
  /* 보정 마무리 예상 — 접수일부터 약 130일, ⚡ 빠른 작업은 약 1주 (셀렉 안내와 같은 말 · 대표 3634 «보정 마무리 예상 시점 안내») */
  const RETOUCH_DAYS = 130, FAST_DAYS = 7;
  function eta(from) {
    const d = from ? new Date(from) : new Date();
    d.setDate(d.getDate() + (info.fast ? FAST_DAYS : RETOUCH_DAYS));
    return ymdDot(d.toISOString());
  }
  /* 셀렉 안내 — 위는 짧게 (대표 3634 «설명글이 너무 많다 줄일 수 있는건 줄여주고 너무 자세한 설명은 빼줘»)
     남긴 것: 기한 · 비용 · 보정 기간 · 원본·보정본 삭제 (대표 3616 «기한안에 필요하면 다시 받아라 그 뒤는 없다»)
     아래는 예전 셀렉 안내(select-guide)의 원본·보정 예시 · 보정의 범위 · 수정 · 앨범 확인을 웹 셀렉에 맞춰 줄인 것
     (12/18 대표 3663 «셀렉 안내 그 내용 있잖아 그걸 넣어야하는데 보정예시같은거») — 메일·파일 이름 이야기는 뺐다 */
  function guideHtml() {
    const unit = won(info.unit || 5000);
    const row = (t, x) => `<li><b>${t}</b> ${x}</li>`;
    return '<ul class="sl-guide-list">'
      + (info.deadline ? row('기한', `${ymdDot(info.deadline)}까지 · 지나면 ${esc(info.fee || 10)}만원 입금 뒤 접수`) : '')
      + row('추가 보정', `40장 넘으면 장당 ${unit} (앨범에도 넣으면 페이지 장당 ${unit} × 권수)`)
      + row('앨범 추가', `1권 ${won(info.album_fee || 50000)}`)
      + row('빠른 작업', `${won(info.fast_fee || 100000)} · 보정본 약 1주`)
      + row('보정 기간', '접수일부터 약 130일 · 세부 요청은 보정본을 보고 사진마다 말씀해 주세요')
      + row('계좌', esc(BANK))
      + '</ul>'
      + (info.new_rule && info.deadline && info.state !== 'done' ? '<p class="sl-guide-warn">원본 링크를 보내 드린 날부터 <b>셀렉 접수 없이 7개월이 지나면 모든 데이터가 삭제돼요.</b></p>' : '')
      // 원본은 보정본을 보낸 날부터 4주, 최종 승인 전이라도 (2027-01-01 대표 4871)
      + '<p class="sl-guide-warn"><b>원본은 보정본을 보내 드린 날부터 4주 뒤, 보정본은 최종 승인 2주 뒤 삭제돼요.</b> 먼저 승인하시면 남은 원본도 그때 같이 삭제돼요. 그 전에 꼭 받아 두세요. 삭제된 뒤에는 다시 받을 수 없어요.</p>'
      + guideMore(unit);
  }
  function guideMore(unit) {
    const li = (x) => '<li>' + x + '</li>';
    const sec = (h, body) => '<section class="sl-gsec"><h4>' + h + '</h4>' + body + '</section>';
    return sec('원본과 보정 예시',
        '<ul>'
        + li('원본은 「결과물」이 아니에요. 테스트 컷·연사 컷이 섞여 있는 게 정상이에요.')
        + li('예식장 조명 때문에 원본이 어두울 수 있어요. 노출이 빗나간 사진도 대부분 살릴 수 있어요.')
        + '</ul>'
        + '<div class="sl-ba">'
        + '<img src="assets/guide/sample-before.jpg" alt="보정 예시 1 — 왼쪽 원본, 오른쪽 노출 조정" loading="lazy" />'
        + '<img src="assets/guide/sample-after.jpg" alt="보정 예시 2 — 왼쪽 원본, 오른쪽 노출 조정" loading="lazy" />'
        + '</div>'
        + '<p class="sl-ba-note">* 사진마다 왼쪽(before)이 원본, 오른쪽(after)은 노출만 맞춘 것이에요. 최종본이 아니에요.</p>'
        + '<ul>'
        + li('수평이 틀어진 사진도 골라도 돼요. 보정할 때 바로잡아요.')
        + li('사진이 시간 순서가 아닐 수 있어요. 앨범은 시간 순서대로 배치하고, 보정본을 받으신 뒤 순서를 직접 정하실 수도 있어요.')
        + '</ul>')
      + sec('보정하는 것',
        '<p>수평·노출·색감·피부·윤곽·크롭은 기본으로 모두 해요.</p><ul>'
        + li('<b>색감</b> 보정하면 원본 색은 꼭 달라져요. 원하시는 톤은 보정본을 보시고 말씀해 주세요. (「화이트톤」 같은 막연한 표현은 맞추기 어려워요)')
        + li('<b>피부</b> 잡티·점·주름을 약하게 정리해요. 원치 않으시면 접수할 때 메모에 적어 주세요. 작업한 뒤에는 되돌리기 어려워요.')
        + li('<b>윤곽</b> 성형 수준은 하지 않아요. 얼굴 대칭·입꼬리 정도, 신랑·신부만 해요.')
        + li('사진에 끼어든 하객·스탭을 지우는 건 어려울 수 있어요.')
        + '</ul>')
      + sec('수정 · 교체',
        '<ul>'
        + li('보정 수정은 횟수 제한 없이 해 드려요. (한 번에 1~2주)')
        + li(`보정본을 받은 뒤 사진을 추가하거나 다른 사진으로 바꾸시면 장당 ${unit}이에요. <b>보정본을 보내 드린 날부터 2주 안에</b>만 하실 수 있어요.`)
        + '</ul>')
      + sec('앨범',
        '<ul>'
        + li('보정본을 확인하시고 「최종 승인」을 눌러 주셔야 앨범을 만들어요.')
        + li('앨범에 넣을 순서는 보정본을 받으신 뒤 직접 정하실 수 있어요. 순서를 정해 두시면 최종 승인 뒤 그 순서대로 책장을 넘겨 보는 <b>디지털 앨범</b>도 받으실 수 있어요.')
        + li('제본·배송은 주말·공휴일 빼고 약 15일')
        + '</ul>');
  }
  /* ===== 사진 추가 (?add=1) · 앨범 사진 교체 (?add=swap) 접수 ===== */
  let addSheetEl = null;
  let addModeSel = null;             // pages · swap · none
  const swapSet = new Set();         // 교체: 앨범에서 뺄 보정본 이름
  let rtFiles = null;                // 보정본 이름 (교체 고를 때 받는다)
  const rtThumb = new Map();
  const rtRatio = new Map();         // 보정본 번호 → 가로÷세로
  let swapLoading = false, swapFail = false;
  function addSheet() {
    if (addSheetEl) return addSheetEl;
    addSheetEl = document.createElement('div');
    addSheetEl.className = 'sl-sheet-bg';
    addSheetEl.id = 'addSheet';
    addSheetEl.hidden = true;
    addSheetEl.setAttribute('role', 'dialog');
    addSheetEl.setAttribute('aria-modal', 'true');
    addSheetEl.innerHTML = '<div class="sl-sheet"><div class="sl-sheet-head"><h2>' + (addMode === 'swap' ? '앨범에서 뺄 사진' : '사진 추가') + '</h2>'
      + '<button type="button" class="sl-view-x dark" data-add-close aria-label="닫기">✕</button></div>'
      + '<div id="addBody"></div><button type="button" class="sl-submit" id="addGo"></button></div>';
    document.body.appendChild(addSheetEl);
    addSheetEl.addEventListener('click', (e) => {
      if (e.target === addSheetEl || e.target.closest('[data-add-close]')) { closeAddSheet(false); return; }
      const sw = e.target.closest('[data-swap]');
      if (sw) {
        const k = sw.dataset.swap;
        if (swapSet.has(k)) swapSet.delete(k);
        else if (swapSet.size < cart.size) swapSet.add(k);
        else toast(`${num(cart.size)}장까지 고를 수 있어요`);
        sw.classList.toggle('on', swapSet.has(k));
        sw.setAttribute('aria-pressed', String(swapSet.has(k)));
        paintAddGo();   // 다시 그리면 고르던 칸의 스크롤이 맨 위로 튄다 — 그 자리만 고친다
      }
    });
    addSheetEl.addEventListener('change', (e) => {
      if (e.target.name === 'addMode') { addModeSel = e.target.value; paintAdd(); }
    });
    addSheetEl.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.swap) { e.preventDefault(); e.target.click(); } });
    addSheetEl.querySelector('#addGo').addEventListener('click', submitAdd);
    return addSheetEl;
  }
  function addCost() {
    const unit = Number(info.unit) || 5000;
    const n = cart.size;
    const A = Number(info.rt && info.rt.albums) || 0;
    const lines = [[`보정 ${num(n)}장 × ${won(unit)}`, n * unit]];
    if (A > 0 && addModeSel === 'pages') lines.push([`앨범 페이지 ${num(n)}장 × ${A}권 × ${won(unit)}`, n * A * unit]);
    return { n, A, lines, total: lines.reduce((t, l) => t + l[1], 0) };
  }
  function paintAdd() {
    const el = addSheet();
    const c = addCost();
    const swap = addMode === 'swap';
    let h = swap ? `<p class="sl-sum-n">새로 넣을 사진 <b>${num(c.n)}장</b><br>앨범에서 뺄 사진도 <b>${num(c.n)}장</b> 골라 주세요.</p>`
      : `<p class="sl-sum-n">새로 고른 사진 <b>${num(c.n)}장</b></p>`;
    if (swap) {
      h += `<h3 class="sl-sheet-h">뺄 사진 <small id="swapN"></small></h3>`
        + (rtFiles ? '<div class="sl-swap"><div class="sl-swap-g">' + rtFiles.map((k, i) => `<div role="button" tabindex="0" class="sl-swap-c${swapSet.has(k) ? ' on' : ''}" data-swap="${esc(k)}" data-si="${i}" aria-pressed="${swapSet.has(k)}" aria-label="${esc(k)}"${rtRatio.has(i) ? ` style="--r:${rtRatio.get(i)}"` : ''}>${rtThumb.has(i) ? `<img alt="" src="${src(rtThumb.get(i))}" />` : ''}</div>`).join('') + '</div></div>'
          : `<p class="sl-sheet-note">${swapFail ? '보정본을 불러오지 못했어요. 이 창을 닫고 다시 열어 주세요.' : '보정본을 불러오는 중…'}</p>`);
    } else if (c.A > 0) {
      const opt = (v, t, s) => `<label class="sl-opt"><input type="radio" name="addMode" value="${v}"${addModeSel === v ? ' checked' : ''} /><span><b>${t}</b><small>${s}</small></span></label>`;
      h += '<h3 class="sl-sheet-h">앨범에도 넣을까요?</h3><div class="sl-opts">'
        + opt('pages', '앨범 페이지도 추가', `앨범 ${c.A}권에 페이지를 더해요 · 페이지 장당 ${won(info.unit || 5000)} × ${c.A}권`)
        + opt('none', '앨범엔 안 넣기', '보정본만 받아요')
        + '</div>';
    }
    h += payHtml(c, true) + '<p class="sl-sheet-note">입금이 확인되면 작업을 시작해요 · 보통 1~2주</p>';
    el.querySelector('#addBody').innerHTML = h;
    paintAddGo();
  }
  function paintAddGo() {
    const el = addSheet();
    const c = addCost();
    const sn = el.querySelector('#swapN');
    if (sn) sn.textContent = `${num(swapSet.size)} / ${num(c.n)}장`;
    const swap = addMode === 'swap', left = c.n - swapSet.size;
    const ready = c.n > 0 && (swap ? left === 0 : (c.A === 0 || !!addModeSel));
    const go = el.querySelector('#addGo');
    go.disabled = !ready;
    go.textContent = c.n === 0 ? '사진을 체크해 주세요' : (ready ? `${won(c.total)} · ${swap ? '교체' : '추가'} 접수하기`
      : (swap ? (left > 0 ? `뺄 사진을 ${num(left)}장 더 골라 주세요` : `뺄 사진을 ${num(-left)}장 빼 주세요`) : '앨범에도 넣을지 골라 주세요'));
  }
  /* 뺄 보정본 썸네일 — 창을 열 때 미리 받기 시작한다. 6장씩 넷을 같이 (하나씩 받으면 44장에 19초 — 12/27 잰 것).
     바쁘면(503)·끊기면 다시, 그사이 보정본이 바뀌었으면(409) 목록부터 다시 */
  async function loadSwap() {
    if (swapLoading || (rtFiles && rtThumb.size >= rtFiles.length)) return;
    swapLoading = true;
    swapFail = false;
    try {
      for (let round = 0; round < 2; round++) {
        let L = null;
        for (let tries = 0; tries < 3 && !L; tries++) {
          try {
            const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&rt=list`);
            if (r.ok) L = await r.json();
            else if (r.status === 503) await sleep(2000);
            else break;
          } catch { await sleep(1000); }
        }
        if (!L || !Array.isArray(L.files)) { swapFail = true; break; }
        if (!rtFiles || rtFiles.join('\n') !== L.files.join('\n') || round) {
          rtFiles = L.files;
          rtThumb.clear();
          rtRatio.clear();
          for (const k of [...swapSet]) if (!rtFiles.includes(k)) swapSet.delete(k);
        }
        repaintSwap();
        const need = rtFiles.map((_, i) => i).filter((i) => !rtThumb.has(i));
        const parts = [];
        for (let k = 0; k < need.length; k += 6) parts.push(need.slice(k, k + 6));
        let next = 0, changed = false;
        const worker = async () => {
          while (next < parts.length && !changed) {
            const idx = parts[next++];
            for (let tries = 0; tries < 3 && !changed; tries++) {
              try {
                const t = await fetch(`${FN}?b=${encodeURIComponent(bid)}&rt=1&i=${idx.join(',')}&v=${L.v}`);
                if (t.status === 409) { changed = true; return; }
                if (t.status === 503) { await sleep(1500); continue; }
                if (!t.ok) break;
                const j = await t.json();
                idx.forEach((i, m) => fillSwap(i, j.items && j.items[m]));
                break;
              } catch { await sleep(1000); }
            }
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (!changed) break;
      }
    } finally { swapLoading = false; }
    if (swapFail) repaintSwap();
  }
  function repaintSwap() { if (addSheetEl && !addSheetEl.hidden && addModeSel === 'swap') paintAdd(); }
  function fillSwap(i, b64) {
    if (!b64) return;
    rtThumb.set(i, b64);
    const r = jpegRatio(b64);
    if (r > 0.2 && r < 5) rtRatio.set(i, r.toFixed(4));
    const b = addSheetEl && addSheetEl.querySelector(`.sl-swap-c[data-si="${i}"]`);
    if (!b || b.querySelector('img')) return;
    if (rtRatio.has(i)) b.style.setProperty('--r', rtRatio.get(i));
    const img = document.createElement('img');
    img.alt = '';
    img.src = src(b64);
    b.insertBefore(img, b.firstChild);
  }
  function openAddSheet() {
    if (!cart.size) { toast(addMode === 'swap' ? '앨범에 새로 넣을 사진을 먼저 체크해 주세요' : '추가할 사진을 먼저 체크해 주세요'); return; }
    $('toast').hidden = true;
    for (const k of [...swapSet]) if (rtFiles && !rtFiles.includes(k)) swapSet.delete(k);
    addSheet().hidden = false;
    paintAdd();
    if (addMode === 'swap') loadSwap();
    if (window.otbLockScroll) window.otbLockScroll();
    if (!(history.state && history.state.sla)) history.pushState({ sla: 1 }, '');
  }
  function closeAddSheet(fromPop) {
    if (!addSheetEl || addSheetEl.hidden) return;
    addSheetEl.hidden = true;
    if (window.otbUnlockScroll) window.otbUnlockScroll();
    if (!fromPop && history.state && history.state.sla) history.back();
  }
  async function submitAdd() {
    const go = addSheetEl.querySelector('#addGo');
    const c = addCost();
    go.disabled = true;
    go.textContent = '접수하는 중…';
    try {
      await rpc('select_rt_add', { p_booking_id: bid, p_files: [...cart], p_album_mode: c.A > 0 ? addModeSel : 'none', p_swap_out: addModeSel === 'swap' ? [...swapSet] : [] });
      try { sessionStorage.removeItem(ADD_KEY); } catch { /* 그만 */ }
      location.replace('retouch?b=' + encodeURIComponent(bid));
    } catch (e) {
      toast(whyText(e));
      paintAdd();
    }
  }

  function openSheet() {
    if (!canEdit()) return;
    $('toast').hidden = true;   // 「40장을 다 담으셨어요」가 접수 단추를 가리지 않게
    paintSheet();
    document.querySelectorAll('input[name="strength"]').forEach((r) => { r.checked = r.value === info.strength; });
    $('memoBox').value = info.memo || '';
    $('sheet').hidden = false;
    if (window.otbLockScroll) window.otbLockScroll();
    if (!(history.state && history.state.sls)) history.pushState({ sls: 1 }, '');
  }
  function closeSheet(fromPop) {
    if ($('sheet').hidden) return;
    $('sheet').hidden = true;
    if (window.otbUnlockScroll) window.otbUnlockScroll();
    if (!fromPop && history.state && history.state.sls) history.back();
  }
  let saveT = 0;
  function saveMeta(now) {
    clearTimeout(saveT);
    const go = async () => {
      const r = document.querySelector('input[name="strength"]:checked');
      info.strength = r ? r.value : null;
      info.memo = $('memoBox').value;
      try { await rpc('select_save', { p_booking_id: bid, p_strength: info.strength, p_memo: info.memo }); } catch (e) { toast(whyText(e)); }
    };
    if (now) return go();
    saveT = setTimeout(go, 800);
    return null;
  }
  async function submit() {
    if (!document.querySelector('input[name="strength"]:checked')) { toast('보정 강도를 골라 주세요'); return; }
    if (cart.size < BASE) return;
    const btn = $('submitBtn');
    btn.disabled = true;
    btn.textContent = '접수하는 중…';
    try {
      clearTimeout(saveT);
      await rpc('select_save', { p_booking_id: bid, p_strength: info.strength, p_memo: $('memoBox').value });
      clearTimeout(optT);   // 고른 것이 안 적히면 접수하지 않는다 (금액이 틀린 채 접수되지 않게)
      await rpc('select_opts_save', { p_booking_id: bid, p_fast: !!info.fast, p_albums_add: Number(info.albums_add) || 0, p_album_pages: info.album_pages !== false });
      await rpc('select_submit', { p_booking_id: bid });
      try { localStorage.removeItem(POS_KEY); } catch { /* 그만 */ }
      location.replace(location.pathname + location.search);
    } catch (e) {
      toast(whyText(e));
      paintSheet();
    }
  }
  async function startEdit() {
    const btn = $('editBtn');
    if (btn) btn.disabled = true;
    try {
      await rpc('select_edit', { p_booking_id: bid });
      location.replace(location.pathname + location.search);
    } catch (e) {
      if (btn) btn.disabled = false;
      toast(whyText(e));
    }
  }

  /* ===== 손잡이 ===== */
  function bind() {
    const onGrid = (e) => {
      const cell = e.target.closest('.sl-cell');
      if (!cell) return;
      const i = Number(cell.dataset.i);
      if (e.target.closest('.sl-chk')) { toggleCart(i); return; }
      openViewer(i);
    };
    $('grid').addEventListener('click', onGrid);
    $('pickGrid').addEventListener('click', onGrid);
    document.querySelectorAll('.sl-tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.v)));
    $('goBtn').addEventListener('click', goNext);
    $('allBtn').addEventListener('click', seeAll);
    $('vClose').addEventListener('click', () => closeViewer(false));
    $('vPrev').addEventListener('click', () => step(-1));
    $('vNext').addEventListener('click', () => step(1));
    $('vHeart').addEventListener('click', () => toggleCart(curIdx()));
    $('sheetClose').addEventListener('click', () => closeSheet(false));
    $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(false); });
    document.querySelectorAll('input[name="strength"]').forEach((r) => r.addEventListener('change', () => saveMeta(true)));
    $('memoBox').addEventListener('input', () => saveMeta(false));
    $('submitBtn').addEventListener('click', submit);
    // 접수 창의 고르기 — 빠른 작업 · 앨범 추가 · 추가 사진도 앨범에
    $('optsBox').addEventListener('change', (e) => {
      if (e.target.id === 'optFast') info.fast = e.target.checked;
      else if (e.target.id === 'optPages') info.album_pages = e.target.checked;
      else return;
      paintSheet();
      saveOpts(false);
    });
    $('optsBox').addEventListener('click', (e) => {
      const b = e.target.closest('[data-albums]');
      if (!b) return;
      info.albums_add = Math.max(0, Math.min(10, (Number(info.albums_add) || 0) + Number(b.dataset.albums)));
      paintSheet();
      saveOpts(false);
    });
    // 계좌 복사 (접수 창 · 접수된 화면)
    document.addEventListener('click', (e) => {
      const b = e.target.closest('.sl-copy');
      if (!b) return;
      try { navigator.clipboard.writeText(b.dataset.copy); toast('계좌번호를 복사했어요'); } catch { toast(b.dataset.copy); }
    });
    if ($('editBtn')) $('editBtn').addEventListener('click', startEdit);
    // 받은 파일로 고르기
    const drop = $('upDrop');
    ['dragenter', 'dragover'].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((n) => drop.addEventListener(n, () => drop.classList.remove('over')));
    drop.addEventListener('drop', async (e) => { e.preventDefault(); useNames(await namesFromDrop(e.dataTransfer)); });
    ['upFiles', 'upDir'].forEach((id) => $(id).addEventListener('change', (e) => {
      useNames([...(e.target.files || [])].map((f) => f.name));
      e.target.value = '';
    }));
    window.addEventListener('popstate', () => { closeViewer(true); closeSheet(true); closeAddSheet(true); });
    window.addEventListener('scroll', savePos, { passive: true });
    document.addEventListener('keydown', (e) => {
      if ($('viewer').hidden) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'Escape') closeViewer(false);
      else if (e.key === ' ') { e.preventDefault(); toggleCart(curIdx()); }
    });
    // 폰: 옆으로 밀어 넘기기
    let sx = 0, sy = 0, st = 0;
    const stage = $('vStage');
    stage.addEventListener('touchstart', (e) => { if (e.touches.length !== 1) { st = 0; return; } sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); }, { passive: true });
    stage.addEventListener('touchend', (e) => {
      if (!st) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      st = 0;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  start();
})();
