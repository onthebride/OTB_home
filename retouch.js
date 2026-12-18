/* ===== 보정본 확인 (2026-12-18, 대표 3616·3667·3669·3671) =====
   내 예약 확인 → 「보정본 확인하기」 → /retouch?b=<예약 id>   (관리자가 「신부에게 보내기」를 누른 뒤에 열린다)

   · 사진을 눌러 크게 보고, 고칠 곳이 있으면 그 사진에 수정 요청을 적는다 (적는 대로 저장 — 초안).
     다 적으면 아래 「수정 요청 보내기」 → 대표 관리자 「수정 요청」 목록으로. 수정이 시작되면 여기에 「수정 작업 중」.
   · 「사진 추가·교체」 → 셀렉 화면(select?b=…&add=1)에서 원본을 새로 골라 접수 (장당 금액·계좌 바로 안내, 입금 뒤 작업)
   · 고칠 곳이 없으면 「최종 승인」 — 열린 수정·추가가 없을 때만. 앨범이 있으면 받는 분·연락처·주소가 있어야 한다.
     승인 2주 뒤 원본·보정본이 지워진다 (대표 3616 «기한안에 필요하면 다시 받아라 그 뒤는 없다», 3671 앨범도 같게)
   · ?adm=1 — 관리자가 확인하러 열 때. 아무것도 바꾸지 않는다 */
(function () {
  const cfg = window.OTB_CONFIG || {};
  const FN = (cfg.SUPABASE_URL || '') + '/functions/v1/select-photos';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const bid = params.get('b') || '';
  const readOnly = params.get('adm') === '1';
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // 추가 비용 입금 계좌 (셀렉 화면과 같은 것)
  const BANK_ACC = {
    bank: '카카오뱅크', no: '3333-01-3327565',
    holder: '김병훈',   // 예금주 — 손님이 입금할 계좌라 그대로 (repopii 시험은 holder: 줄만 봐준다)
  };
  const BANK = `${BANK_ACC.bank} ${BANK_ACC.no} ${BANK_ACC.holder}`;

  let info = null;
  let rt = null;
  let files = [];
  let ver = '';
  const drafts = new Map();      // 보정본 이름 → 적어 둔 수정 요청 (아직 안 보냄)
  const past = new Map();        // 보정본 이름 → 보낸 요청들 [{seq, body, status}]

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const won = (n) => Number(n).toLocaleString('ko-KR') + '원';
  const num = (n) => Number(n).toLocaleString('ko-KR');
  const pad = (n) => String(n).padStart(2, '0');
  const ymdDot = (v) => {
    if (!v) return '-';
    const d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v);
    return isNaN(d) ? String(v) : `${pad(d.getFullYear() % 100)}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sent = () => rt && rt.status === 'sent';
  const canEdit = () => !readOnly && sent();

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
    if (m.includes('rt_open_rounds')) return '수정·추가가 끝난 뒤에 승인할 수 있어요.';
    if (m.includes('rt_unsent_notes')) return '적어 두신 수정 요청을 먼저 보내 주세요.';
    if (m.includes('rt_need_ship')) return '앨범 받으실 분 · 연락처 · 주소를 적어 주세요.';
    if (m.includes('rt_not_sent')) return '지금은 바꿀 수 없어요. 페이지를 새로 열어 주세요.';
    if (m.includes('rt_too_long')) return '500자까지 적을 수 있어요.';
    if (m.includes('rt_no_notes')) return '수정 요청을 먼저 적어 주세요.';
    return '저장이 안 됐어요. 인터넷 연결을 확인하고 다시 눌러 주세요.';
  };
  function msg(html) {
    $('msgCard').hidden = false;
    $('msgText').innerHTML = html;
  }

  /* ===== 시작 ===== */
  async function start() {
    $('backLink').href = 'portal?b=' + encodeURIComponent(bid);
    if (!uuidRe.test(bid) || !cfg.SUPABASE_URL) { msg('예약 링크를 확인해 주세요.<br>카카오톡으로 보내드린 <b>내 예약 확인</b> 링크로 들어와 주세요.'); return; }
    try { info = await rpc('select_info', { p_booking_id: bid }); } catch { msg('잠시 문제가 생겼어요. 조금 뒤 다시 열어 주세요.'); return; }
    rt = info && info.rt;
    if (!rt || !['sent', 'approved', 'shipped'].includes(rt.status)) {
      msg(rt && rt.status === 'working' ? '지금 보정 작업 중이에요.<br>보정본이 준비되면 알려 드릴게요.' : '보정본이 아직 준비되지 않았어요.<br>준비되면 알려 드릴게요.');
      return;
    }
    Object.entries(rt.drafts || {}).forEach(([k, v]) => drafts.set(k, v));
    (rt.rounds || []).forEach((r) => (r.notes || []).forEach((n) => {
      if (!past.has(n.file)) past.set(n.file, []);
      past.get(n.file).push({ seq: r.seq, body: n.body, status: r.status });
    }));
    msg('보정본을 불러오는 중이에요…');
    let L = null;
    for (let tries = 0; tries < 4 && !L; tries++) {
      try {
        const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&rt=list`);
        if (r.ok) L = await r.json();
        else if (r.status === 503) await sleep(3000);
        else break;
      } catch { await sleep(2000); }
    }
    if (!L || !Array.isArray(L.files)) { msg('보정본을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.'); return; }
    files = L.files;
    ver = String(L.v || '');
    $('msgCard').hidden = true;
    $('introCard').hidden = false;
    if (readOnly) $('adminNote').hidden = false;
    renderIntro();
    buildGrid();
    bind();
    loadThumbs();
    paintDock();
  }

  const openRounds = () => (rt.rounds || []).filter((r) => r.status !== 'done' && r.status !== 'cancel');

  function renderIntro() {
    const del = rt.delete_at ? ymdDot(rt.delete_at) : null;
    if (sent()) {
      $('leadText').innerHTML = `보정본 <b>${num(files.length)}장</b>이 도착했어요.<br>사진을 눌러 크게 보시고, 고칠 곳이 있으면 그 사진에 적어 주세요.`;
    } else {
      $('leadText').innerHTML = `보정본 <b>${num(files.length)}장</b> · 최종 승인을 마쳤어요.`;
    }
    // 상태 — 승인 뒤엔 삭제일을 크게
    $('statusBox').innerHTML = rt.status === 'approved' || rt.status === 'shipped'
      ? `<p class="rt-del"><b>${del}</b>에 원본·보정본이 삭제돼요.</p><p class="rt-del-s">그 전에 꼭 받아 두세요. 삭제된 뒤에는 다시 받을 수 없어요.</p>`
      : '';
    const open = openRounds();
    $('actsBox').innerHTML =
      `<button type="button" class="rt-btn" id="zipBtn">보정본 모두 받기</button>`
      + (canEdit() ? `<a class="rt-btn" href="select?b=${encodeURIComponent(bid)}&add=1">사진 추가·교체</a>` : '')
      + (canEdit() ? '<button type="button" class="rt-btn primary" id="approveOpen">최종 승인</button><p class="rt-acts-note" id="approveNote" hidden></p>' : '');
    $('roundsBox').innerHTML = roundsHtml();
  }

  const ST = { unpaid: '입금 확인 중', wait: '기다리는 중', working: '수정 작업 중', done: '완료', cancel: '취소함' };
  const MODE = { pages: '앨범 페이지도 추가', swap: '앨범 사진과 바꾸기', none: '보정만' };
  function roundsHtml() {
    const rs = (rt.rounds || []).filter((r) => r.status !== 'cancel').slice().reverse();
    if (!rs.length) return '';
    return '<ul class="rt-rlist">' + rs.map((r) => {
      const what = r.kind === 'add' ? `사진 추가·교체 ${num(r.n)}장 · ${won(r.cost)} <span class="rt-dim">(${esc(MODE[r.album_mode] || '')})</span>` : `수정 요청 ${num(r.n)}장`;
      const when = r.status === 'done' ? ymdDot(r.done_at) : ymdDot(r.created_at);
      let extra = '';
      if (r.status === 'unpaid') {
        extra = `<p class="rt-pay">${esc(BANK)} <button type="button" class="rt-link" data-copy="${esc(BANK_ACC.no)}">계좌 복사</button>`
          + (canEdit() ? ` <button type="button" class="rt-link" data-cancel="${r.seq}">취소</button>` : '') + '</p>';
      }
      return `<li class="rt-r st-${esc(r.status)}"><span class="rt-r-what">${what}</span><span class="rt-r-st">${esc(ST[r.status] || r.status)} · ${when}</span>${extra}</li>`;
    }).join('') + '</ul>';
  }

  /* ===== 바둑판 — 보정본은 많아야 수십 장이라 한 번에 그린다 (6장씩 받아 붙인다) ===== */
  const ratios = new Map();
  function cellHtml(i) {
    const k = files[i];
    const mark = drafts.has(k) ? '<i class="rt-mark draft">수정 요청 적음</i>'
      : (past.has(k) ? `<i class="rt-mark ${past.get(k).some((p) => p.status !== 'done') ? 'open' : 'done'}">${past.get(k).some((p) => p.status !== 'done') ? '수정 요청함' : '수정됨'}</i>` : '');
    return `<div class="sl-cell rt-cell" data-i="${i}"${ratios.has(i) ? ` style="--r:${ratios.get(i)}"` : ''}>${mark}</div>`;
  }
  function buildGrid() {
    $('grid').innerHTML = `<div class="sl-chunk">${files.map((_, i) => cellHtml(i)).join('')}</div>`;
  }
  function paintCell(i) {
    const cell = document.querySelector(`#grid .sl-cell[data-i="${i}"]`);
    if (!cell) return;
    const img = cell.querySelector('img');
    const tmp = document.createElement('div');
    tmp.innerHTML = cellHtml(i);
    const fresh = tmp.firstChild;
    if (img) fresh.insertBefore(img, fresh.firstChild);
    cell.replaceWith(fresh);
  }
  const thumbs = new Map();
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
    } catch { /* 기본 비율 */ }
    return 0;
  }
  function fill(i, b64) {
    const cell = document.querySelector(`#grid .sl-cell[data-i="${i}"]`);
    if (!cell || cell.querySelector('img')) return;
    if (!b64) { cell.classList.add('bad'); return; }
    thumbs.set(i, b64);
    const r = jpegRatio(b64);
    if (r > 0.2 && r < 5) { ratios.set(i, r.toFixed(4)); cell.style.setProperty('--r', r.toFixed(4)); }
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.src = 'data:image/jpeg;base64,' + b64;
    cell.insertBefore(img, cell.firstChild);
  }
  async function loadThumbs() {
    const parts = [];
    for (let k = 0; k < files.length; k += 6) parts.push(Array.from({ length: Math.min(6, files.length - k) }, (_, m) => k + m));
    let next = 0;
    const worker = async () => {
      while (next < parts.length) {
        const idx = parts[next++];
        for (let tries = 0; tries < 3; tries++) {
          try {
            const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&rt=1&i=${idx.join(',')}&v=${ver}`);
            if (r.status === 409) { location.reload(); return; }
            if (r.status === 503) { await sleep(1500); continue; }
            if (!r.ok) break;
            const j = await r.json();
            idx.forEach((i, m) => fill(i, j.items && j.items[m]));
            break;
          } catch { await sleep(1000); }
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  /* ===== 크게 보기 + 수정 요청 ===== */
  let vPos = 0;
  let vToken = 0;
  const phone = () => Math.min(window.innerWidth, window.innerHeight) < 700;
  const bigUrl = (i) => `${FN}?b=${encodeURIComponent(bid)}&rtbig=${i}&v=${ver}` + (phone() && Number(ratios.get(i) || 0) > 1.05 ? '&sz=m' : '');
  function showV() {
    const i = vPos;
    const my = ++vToken;
    const k = files[i];
    $('vPos').textContent = `${num(i + 1)} / ${num(files.length)}`;
    $('vName').textContent = k;
    const img = $('vImg');
    const t = thumbs.get(i);
    img.src = t ? 'data:image/jpeg;base64,' + t : '';
    img.classList.toggle('soft', !!t);
    $('vLoad').hidden = !!t;
    const pre = new Image();
    pre.onload = () => { if (my === vToken) { img.src = pre.src; img.classList.remove('soft'); $('vLoad').hidden = true; } };
    pre.onerror = () => { if (my === vToken) $('vLoad').hidden = true; };
    pre.src = bigUrl(i);
    [i + 1, i - 1].forEach((p) => { if (p >= 0 && p < files.length) new Image().src = bigUrl(p); });
    $('vPrev').disabled = i <= 0;
    $('vNext').disabled = i >= files.length - 1;
    const ps = past.get(k) || [];
    $('vPast').innerHTML = ps.map((p) => `<p><b>${esc(ST[p.status] || '')}</b> ${esc(p.body)}</p>`).join('');
    $('vNoteWrap').hidden = !canEdit();
    $('vNote').value = drafts.get(k) || '';
    $('vNoteSaved').textContent = '';
  }
  function openViewer(i) {
    vPos = i;
    $('viewer').hidden = false;
    if (window.otbLockScroll) window.otbLockScroll();
    if (!(history.state && history.state.rtv)) history.pushState({ rtv: 1 }, '');
    showV();
  }
  function closeViewer(fromPop) {
    if ($('viewer').hidden) return;
    flushNote();
    $('viewer').hidden = true;
    $('vImg').src = '';
    if (window.otbUnlockScroll) window.otbUnlockScroll();
    if (!fromPop && history.state && history.state.rtv) history.back();
  }
  function step(d) {
    const p = vPos + d;
    if (p < 0 || p >= files.length) return;
    flushNote();
    vPos = p;
    showV();
  }
  // 적는 대로 저장 (0.7초 쉬면) — 사진을 넘기거나 닫을 때도 바로
  let noteT = 0;
  let noteFor = null;
  function flushNote() {
    if (noteFor == null) return;
    clearTimeout(noteT);
    const k = noteFor;
    noteFor = null;
    saveNote(k, $('vNote').value);
  }
  async function saveNote(k, body) {
    const t = String(body || '').trim();
    if ((drafts.get(k) || '') === t) return;
    try {
      await rpc('select_rt_note', { p_booking_id: bid, p_file: k, p_body: t });
      if (t) drafts.set(k, t); else drafts.delete(k);
      if (files[vPos] === k && !$('viewer').hidden) $('vNoteSaved').textContent = t ? '저장됨' : '';
      paintCell(files.indexOf(k));
      paintDock();
    } catch (e) { toast(whyText(e)); }
  }
  // 최종 승인 — 열린 수정·추가가 없고, 적어 두고 안 보낸 요청도 없을 때만
  function paintApprove() {
    const b = $('approveOpen');
    if (!b) return;
    const why = openRounds().length ? '수정·추가가 끝나면 최종 승인을 누를 수 있어요.'
      : (drafts.size ? '적어 두신 수정 요청을 먼저 보내 주세요 (아래 「수정 요청 보내기」).' : '');
    b.disabled = !!why;
    $('approveNote').hidden = !why;
    $('approveNote').textContent = why;
  }
  function paintDock() {
    paintApprove();
    const n = drafts.size;
    $('dock').hidden = !(canEdit() && n > 0);
    $('dockN').innerHTML = `수정 요청 <b>${num(n)}장</b> 적음`;
    document.body.classList.toggle('has-dock', !$('dock').hidden);
  }
  async function sendRevise() {
    flushNote();
    const b = $('reviseBtn');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `${num(drafts.size)}장 보낼게요 · 한 번 더`; return; }
    b.disabled = true;
    try {
      await rpc('select_rt_revise', { p_booking_id: bid });
      location.reload();
    } catch (e) { b.disabled = false; b.dataset.sure = ''; b.textContent = '수정 요청 보내기'; toast(whyText(e)); }
  }

  /* ===== 최종 승인 ===== */
  function openSheet() {
    const until = new Date(Date.now() + 14 * 86400000);
    $('agreeDate').textContent = ymdDot(until.toISOString()) + ' 무렵';
    $('delWarn').innerHTML = '<b>승인 2주 뒤 원본·보정본이 삭제돼요.</b> 그 전에 꼭 받아 두세요. 삭제된 뒤에는 다시 받을 수 없어요.';
    $('shipBox').hidden = !(Number(rt.albums) > 0);
    $('agreeBox').checked = false;
    $('approveBtn').disabled = true;
    $('sheet').hidden = false;
    if (window.otbLockScroll) window.otbLockScroll();
    if (!(history.state && history.state.rts)) history.pushState({ rts: 1 }, '');
  }
  function closeSheet(fromPop) {
    if ($('sheet').hidden) return;
    $('sheet').hidden = true;
    if (window.otbUnlockScroll) window.otbUnlockScroll();
    if (!fromPop && history.state && history.state.rts) history.back();
  }
  async function approve() {
    const b = $('approveBtn');
    const album = Number(rt.albums) > 0;
    const name = $('shipName').value.trim(), phoneNo = $('shipPhone').value.trim(), addr = $('shipAddr').value.trim();
    if (album && (!name || phoneNo.replace(/\D/g, '').length < 9 || addr.length < 5)) { toast('앨범 받으실 분 · 연락처 · 주소를 적어 주세요.'); return; }
    b.disabled = true;
    b.textContent = '승인하는 중…';
    try {
      await rpc('select_rt_approve', { p_booking_id: bid, p_name: name, p_phone: phoneNo, p_addr: addr });
      location.replace(location.pathname + location.search);
    } catch (e) { b.disabled = false; b.textContent = '최종 승인하기'; toast(whyText(e)); }
  }

  async function zip() {
    const b = $('zipBtn');
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '준비하는 중…';
    try {
      const r = await fetch(`${FN}?b=${encodeURIComponent(bid)}&rtzip=1`);
      const j = r.ok ? await r.json() : null;
      if (!j || !j.url) throw new Error('link');
      toast('보정본을 받기 시작해요 (zip 하나로)');
      location.href = j.url;
    } catch { toast('지금은 받을 수 없어요. 조금 뒤 다시 눌러 주세요.'); }
    b.disabled = false;
    b.textContent = old;
  }

  /* ===== 손잡이 ===== */
  function bind() {
    $('grid').addEventListener('click', (e) => {
      const cell = e.target.closest('.sl-cell');
      if (cell) openViewer(Number(cell.dataset.i));
    });
    $('introCard').addEventListener('click', async (e) => {
      const t = e.target;
      if (t.id === 'zipBtn') zip();
      else if (t.id === 'approveOpen') openSheet();
      else if (t.dataset.copy) {
        try { await navigator.clipboard.writeText(t.dataset.copy); toast('계좌번호를 복사했어요'); } catch { toast(t.dataset.copy); }
      } else if (t.dataset.cancel) {
        if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = '한 번 더 누르면 취소'; return; }
        try { await rpc('select_rt_add_cancel', { p_booking_id: bid, p_seq: Number(t.dataset.cancel) }); location.reload(); }
        catch (e2) { toast(whyText(e2)); }
      }
    });
    $('vClose').addEventListener('click', () => closeViewer(false));
    $('vPrev').addEventListener('click', () => step(-1));
    $('vNext').addEventListener('click', () => step(1));
    $('vNote').addEventListener('input', () => {
      noteFor = files[vPos];
      $('vNoteSaved').textContent = '';
      clearTimeout(noteT);
      noteT = setTimeout(flushNote, 700);
    });
    $('reviseBtn').addEventListener('click', sendRevise);
    $('sheetClose').addEventListener('click', () => closeSheet(false));
    $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(false); });
    $('agreeBox').addEventListener('change', () => { $('approveBtn').disabled = !$('agreeBox').checked; });
    $('approveBtn').addEventListener('click', approve);
    window.addEventListener('popstate', () => { closeViewer(true); closeSheet(true); });
    document.addEventListener('keydown', (e) => {
      if ($('viewer').hidden || e.target === $('vNote')) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'Escape') closeViewer(false);
    });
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
    window.addEventListener('pagehide', flushNote);
  }

  start();
})();
