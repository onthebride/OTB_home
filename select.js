/* ===== 사진 셀렉 (2026-12-17, 대표 3535·3538·3540·3561) =====
   내 예약 확인 → 「사진 셀렉하기」 → /select?b=<예약 id>

   · 🛒 = 장바구니. 다시 누르면 빠진다. 40장 이상 담고 「접수」 하면 장바구니 그대로 접수된다
     (12/17 대표 3598 «장바구니에 최종을 따로 고를 필요없겠다». 그 전엔 장바구니 → 최종(♡/✓)을 따로 골랐다 — 3561·3588)
   · 받아서 고른 분은 고른 파일을 끌어다 놓으면 이름만 읽어 목록에서 찾아 장바구니에 담는다 — 파일은 안 올린다
   · 접수한 뒤에도 기한 안이면 「접수 수정하기」 (대표 3561 «접수 수정도 할 수 있게»)
   · 사진 목록과 썸네일은 엣지 함수 select-photos 가 드롭박스에서 그때 받아 준다 (어디에도 저장 안 함).
     24장 묶음을 6장씩 넷으로 나눠 동시에 받는다 — 첫 사진이 1초쯤에 뜬다 (대표 3595 «썸네일도 더 빨리»).
     칸은 사진 원래 비율 그대로 줄을 맞춘다 (대표 3587).
     화면 가까이 온 묶음만 받고, 멀어진 묶음은 그림을 떼어 폰 메모리를 아낀다 (다시 오면 브라우저 캐시에서).
   · 누르는 대로 저장된다 — 나중에 이어서 고를 수 있다. 보던 자리도 기억한다.
   · ?adm=1 — 관리자가 확인하러 열 때. 아무것도 바꾸지 않는다 (대표가 눌러 신부의 셀렉이 바뀌면 안 된다). */
(function () {
  const cfg = window.OTB_CONFIG || {};
  const FN = (cfg.SUPABASE_URL || '') + '/functions/v1/select-photos';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const bid = params.get('b') || '';
  const readOnly = params.get('adm') === '1';
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const BASE = 40;

  let info = null;
  let files = [];          // 공유 폴더 안 상대 경로 (번호 = 차례)
  let ver = '';            // 목록 버전 — 썸네일 주소에 붙인다. 서버 목록과 다르면 409 → 다시 연다
  let CH = 24;
  const idxOf = new Map();
  const cart = new Set();  // 🛒 장바구니 = 접수할 사진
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
  const canEdit = () => !readOnly && info && info.state === 'open';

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
    if (m.includes('select_cannot_edit')) return '셀렉 기한이 지나 수정할 수 없어요. 채팅으로 말씀해 주세요.';
    if (m.includes('select_closed')) return '지금은 셀렉을 바꿀 수 없어요. 페이지를 새로 열어 주세요.';
    if (m.includes('select_too_many')) return '너무 많이 담으셨어요. 접수는 400장까지예요. 몇 장을 빼 주세요.';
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
    const guide = `<a href="select-guide?b=${esc(bid)}">셀렉 안내</a>`;
    if (info.state === 'wait') { msg('원본 사진이 준비되면 여기서 바로 고르실 수 있어요. 🤍'); return; }
    if (info.state === 'nofolder') { msg(`이 예약은 웹 셀렉이 준비되어 있지 않아요.<br>${guide}대로 메일로 보내 주시거나 채팅으로 말씀해 주세요.`); return; }
    if (info.state === 'closed') {
      msg(`셀렉 기한(<b>${ymdDot(info.deadline)}</b>)이 지났어요.<br>기한이 지난 뒤에는 <b>${esc(info.fee)}만원</b> 입금이 확인되면 접수할 수 있어요.<br>받아 두신 JPG 로 고르신 뒤 채팅으로 말씀해 주세요.`);
      return;
    }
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
    if (!canEdit()) $('goBtn').hidden = true;
    if (canEdit()) $('upBox').hidden = false;
    buildGrid();
    updateCount();
    bind();
    restorePos();
    watch();
    if (info.state === 'done') setView('cart');
  }

  function renderIntro() {
    const A = Number(info.albums) || 0;
    const unit = won(info.unit || 5000);
    const rows = [];
    const done = $('doneBox');
    if (info.state === 'done') {
      done.hidden = false;
      done.innerHTML = `<p><b>✓ ${ymdDot(info.submitted_at)} 에 접수됐어요</b> · 사진 ${num((info.finals || []).length)}장 · 보정 ${esc(info.strength || '-')}</p>`
        + (info.can_edit && !readOnly
          ? '<button type="button" class="sl-edit" id="editBtn">접수 수정하기</button><small>고치신 뒤 다시 「접수」를 눌러야 반영돼요.</small>'
          : (readOnly ? '' : '<small>셀렉 기한이 지나 이제는 바꿀 수 없어요.</small>'));
    } else if (Number(info.submit_n) > 0) {
      done.hidden = false;
      done.className = 'sl-done editing';
      done.innerHTML = '<p><b>접수를 고치는 중이에요.</b></p><small>다 고치시면 위의 「접수」를 다시 눌러 주세요. 누르기 전까지는 예전 접수대로 작업해요.</small>';
    }
    if (info.state !== 'done') {
      rows.push(`셀렉 기한 <b>${ymdDot(info.deadline)}</b> 까지 <span class="sl-dim">(${info.new_rule ? '원본 링크를 보내드린 날부터 6개월' : '예식일부터 1년'})</span>`);
    }
    rows.push(`40장을 넘으면 추가 보정비 장당 <b>${unit}</b>`);
    if (A > 0) rows.push(`앨범에도 넣으시면 페이지 추가 장당 ${unit} × 앨범 <b>${A}권</b>`);
    rows.push('사진을 누르면 크게 볼 수 있어요');
    $('rulesList').innerHTML = rows.map((r) => `<li>${r}</li>`).join('');
    if (readOnly) $('adminNote').hidden = false;
  }

  /* ===== 바둑판 ===== */
  const cellCls = (i) => 'sl-cell' + (cart.has(files[i]) ? ' on' : '');
  const ratios = new Map();   // 사진 번호 → 가로÷세로 (썸네일이 오면 안다 — 떼어 내도 칸 크기는 그대로 둔다)
  const rStyle = (i) => (ratios.has(i) ? ` style="--r:${ratios.get(i)}"` : '');
  const cellHtml = (i) => `<div class="${cellCls(i)}" data-i="${i}"${rStyle(i)}><i class="sl-cart" aria-hidden="true"></i></div>`;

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
    cart: '장바구니가 비어 있어요.<br>전체에서 마음에 드는 사진의 🛒 를 눌러 담아 주세요.',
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
  function setView(v) {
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
    if (v !== 'all') {
      renderPicks();
      window.scrollTo(0, $('introCard').offsetTop + $('introCard').offsetHeight);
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
    $('nCart').textContent = `${num(n)} / ${BASE}`;
    const tc = $('tabCart');
    tc.classList.toggle('full', n === BASE);
    tc.classList.toggle('over', n > BASE);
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
    if (busy.has(k)) return;
    const on = !cart.has(k);
    busy.add(k);
    if (on) cart.add(k); else cart.delete(k);
    paintCells(i);
    try {
      await rpc('select_toggle', { p_booking_id: bid, p_key: k, p_on: on });
      if (on && cart.size === BASE) toast(`${BASE}장을 다 담으셨어요! 위의 「접수」를 눌러 주세요`);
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
        ? `<p class="sl-up-msg ok">찾은 사진 <b>${num(found.length)}장</b>을 장바구니에 담았어요.${r && r.added < found.length ? ` <span class="sl-dim">(이미 담겨 있던 ${num(found.length - r.added)}장 포함)</span>` : ''}</p>`
        : '')
      + (miss.length
        ? `<div class="sl-up-miss"><p><b>못 찾은 사진 ${num(miss.length)}장</b> — 파일 이름이 바뀐 것 같아요.<br><small>휴대폰·카카오톡으로 받으면 이름이 바뀔 수 있어요. 그 사진은 전체에서 찾아 🛒 를 눌러 주세요.</small></p>`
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
    h.textContent = inCart ? '🛒 담음 · 빼기' : '🛒 담기';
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
  function sheetSummary() {
    const n = cart.size;
    const extra = Math.max(0, n - BASE);
    const A = Number(info.albums) || 0;
    const unit = Number(info.unit) || 5000;
    let h = `<p class="sl-sum-n">담은 사진 <b>${num(n)}장</b>${extra ? ` <span class="sl-dim">(${BASE}장 + 추가 ${num(extra)}장)</span>` : ''}</p>`;
    if (n < BASE) {
      h += `<p class="sl-sum-sub warn">${BASE}장까지 <b>${num(BASE - n)}장</b> 더 담아 주세요. (전체에서 사진 오른쪽 위 🛒)</p>`;
    } else if (extra) {
      h += '<div class="sl-fee">';
      h += `<p>추가 보정 ${num(extra)}장 × ${won(unit)} = <b>${won(extra * unit)}</b></p>`;
      if (A > 0) h += `<p>앨범 ${A}권에 모두 넣으시면 페이지 추가 ${num(extra)}장 × ${A}권 × ${won(unit)} = <b>${won(extra * A * unit)}</b></p>`;
      h += `<p class="sl-dim">${A > 0 ? '앨범마다 넣을 사진을 다르게 하셔도 돼요. ' : ''}추가 비용은 접수 뒤 따로 안내드려요.</p>`;
      h += '</div>';
    }
    return h;
  }
  function paintSheet() {
    $('sheetSum').innerHTML = sheetSummary();
    const n = cart.size;
    const again = Number(info.submit_n) > 0;
    const btn = $('submitBtn');
    btn.disabled = n < BASE;
    btn.textContent = n < BASE ? `${BASE}장을 채워 주세요` : (again ? '수정 접수하기' : '셀렉 접수하기');
    $('sheetNote').textContent = '접수한 뒤에도 셀렉 기한 안에는 「접수 수정하기」로 고치실 수 있어요. 작업 기간은 접수일부터 약 130일이에요.';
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
      if (e.target.closest('.sl-cart')) { toggleCart(i); return; }
      openViewer(i);
    };
    $('grid').addEventListener('click', onGrid);
    $('pickGrid').addEventListener('click', onGrid);
    document.querySelectorAll('.sl-tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.v)));
    $('goBtn').addEventListener('click', openSheet);
    $('vClose').addEventListener('click', () => closeViewer(false));
    $('vPrev').addEventListener('click', () => step(-1));
    $('vNext').addEventListener('click', () => step(1));
    $('vHeart').addEventListener('click', () => toggleCart(curIdx()));
    $('sheetClose').addEventListener('click', () => closeSheet(false));
    $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(false); });
    document.querySelectorAll('input[name="strength"]').forEach((r) => r.addEventListener('change', () => saveMeta(true)));
    $('memoBox').addEventListener('input', () => saveMeta(false));
    $('submitBtn').addEventListener('click', submit);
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
    window.addEventListener('popstate', () => { closeViewer(true); closeSheet(true); });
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
