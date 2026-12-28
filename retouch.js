/* ===== 보정본 확인 (2026-12-18, 대표 3616·3667·3669·3671) =====
   내 예약 확인 → 「보정본 확인하기」 → /retouch?b=<예약 id>   (관리자가 「신부에게 보내기」를 누른 뒤에 열린다)

   · 사진을 눌러 크게 보고, 고칠 곳이 있으면 그 사진에 수정 요청을 적는다 (적는 대로 저장 — 초안).
     다 적으면 아래 「수정 요청 보내기」 → 대표 관리자 「수정 요청」 목록으로. 수정이 시작되면 여기에 「수정 작업 중」.
   · 「사진 추가」(select?b=…&add=1) · 「앨범 사진 교체」(&add=swap, 앨범이 있을 때만) → 셀렉 화면에서 원본을 새로 골라 접수 (장당 금액·계좌 바로 안내, 입금 뒤 작업)
   · 「앨범 추가」 — 권수를 골라 신청하면 금액·계좌. 입금이 확인되면 접수 (12/28 대표 4524). 앨범이 없던 분도 · 최종 승인 전까지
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
  /* 예전 신부님 — RAW 찾기 셀렉 (2026-12-23 대표 4083 «수정 요청 최종승인까지 넣어줘», DB 20261223d)
     /retouch?r=<폴더 열쇠>. 예약 id 를 모른다 → 「내 예약」 단추 없음 · 사진 추가·교체 없음 · 승인 뒤 삭제 없음 */
  const rkey = params.get('r') || '';
  const RAW = !bid && uuidRe.test(rkey);
  const KQ = RAW ? 'r=' + encodeURIComponent(rkey) : 'b=' + encodeURIComponent(bid);   // 엣지 함수 주소의 열쇠
  const keyArg = () => (RAW ? { p_token: rkey } : { p_booking_id: bid });
  const fnName = (web) => (RAW ? web.replace(/^select_rt_/, 'raw_rt_') : web);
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
    if (m.includes('rt_open_rounds')) return '수정·추가가 끝난 뒤에 승인할 수 있습니다.';
    if (m.includes('rt_unsent_notes')) return '적어 두신 수정 요청을 먼저 보내 주세요.';
    if (m.includes('rt_need_ship')) return '앨범 받으실 분 · 연락처 · 주소를 적어 주세요.';
    if (m.includes('rt_not_sent')) return '지금은 바꿀 수 없습니다. 페이지를 새로 열어 주세요.';
    if (m.includes('rt_too_long')) return '500자까지 적을 수 있습니다.';
    if (m.includes('rt_no_notes')) return '수정 요청을 먼저 적어 주세요.';
    if (m.includes('rt_album_open')) return '이미 신청하신 앨범 추가가 있습니다. 페이지를 새로 열어 주세요.';
    if (m.includes('rt_album_max')) return '더 추가하실 수 있는 권수를 넘었습니다. 권수를 줄여 주세요.';
    if (m.includes('rt_cannot_cancel')) return '이미 접수되어 취소할 수 없습니다. 페이지를 새로 열어 주세요.';
    if (m.includes('rt_closed')) return '지금은 열 수 없습니다. 받으신 링크를 다시 확인해 주세요.';
    return '저장이 안 됐습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
  };
  function msg(html) {
    $('msgCard').hidden = false;
    $('msgText').innerHTML = html;
  }

  /* ===== 시작 ===== */
  async function start() {
    // 관리자 보기(adm)는 표시를 달고 넘어간다 — 셀렉 화면에서도 아무것도 안 바뀌게
    const adm = readOnly ? '&adm=1' : '';
    $('backLink').href = 'portal?b=' + encodeURIComponent(bid) + adm;
    if ($('selLink')) $('selLink').href = 'select?b=' + encodeURIComponent(bid) + adm;   // 옛 retouch.html 이 남아 있어도 멈추지 않게
    if (RAW) { $('backLink').hidden = true; if ($('selLink')) $('selLink').hidden = true; }   // 열쇠 링크로 온 분 — 내 예약 주소를 모르고 웹 셀렉도 없다
    if ((!RAW && !uuidRe.test(bid)) || !cfg.SUPABASE_URL) { msg('예약 링크를 확인해 주세요.<br>카카오톡으로 보내드린 <b>내 예약 확인</b> 링크로 들어와 주세요.'); return; }
    try { info = RAW ? await rpc('raw_rt_info', { p_token: rkey }) : await rpc('select_info', { p_booking_id: bid }); } catch { msg('잠시 문제가 생겼습니다. 조금 뒤 다시 열어 주세요.'); return; }
    rt = info && info.rt;
    if (rt && rt.status === 'deleted') { msg('작업이 모두 끝나 원본·보정본이 삭제됐습니다.<br>함께해 주셔서 감사합니다.'); return; }
    if (!rt || !['sent', 'approved', 'shipped'].includes(rt.status)) {
      msg(rt && rt.status === 'working' ? '지금 보정 작업 중입니다.<br>보정본이 준비되면 알려 드리겠습니다.' : '보정본이 아직 준비되지 않았습니다.<br>준비되면 알려 드리겠습니다.');
      return;
    }
    Object.entries(rt.drafts || {}).forEach(([k, v]) => drafts.set(k, v));
    (rt.rounds || []).forEach((r) => (r.notes || []).forEach((n) => {
      if (!past.has(n.file)) past.set(n.file, []);
      past.get(n.file).push({ seq: r.seq, body: n.body, status: r.status });
    }));
    msg('보정본을 불러오는 중입니다…');
    let L = null;
    for (let tries = 0; tries < 4 && !L; tries++) {
      try {
        const r = await fetch(`${FN}?${KQ}&rt=list`);
        if (r.ok) L = await r.json();
        else if (r.status === 503) await sleep(3000);
        else break;
      } catch { await sleep(2000); }
    }
    if (!L || !Array.isArray(L.files)) { msg('보정본을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'); return; }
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
      $('leadText').innerHTML = `보정본 <b>${num(files.length)}장</b>이 도착했습니다.`;
    } else {
      $('leadText').innerHTML = `보정본 <b>${num(files.length)}장</b> · 최종 승인을 마쳤습니다.`;
    }
    // 상태 — 보내 드린 동안엔 수정 요청 하는 법을 크게 (2026-12-28 대표 4443 «좀 강조를 해줘») · 승인 뒤엔 삭제일을 크게
    $('statusBox').innerHTML = sent()
      ? '<div class="rt-how"><p class="rt-how-t">수정사항이 있으면 사진을 눌러 크게 보시고 아래에 적어 주세요!</p><p class="rt-how-s">수정사항은 모아서 <b>한 번에</b> 보내셔야 합니다.<br>따로 보내시면 <b>순서가 밀립니다.</b></p><p class="rt-how-s rt-how-ok">더 이상 수정사항이 없으면 <b>최종 승인</b>을 눌러 주세요.</p></div>'
      : (rt.status === 'approved' || rt.status === 'shipped') && del   // RAW(예전 신부님)는 삭제일이 없다
      ? (new Date(rt.delete_at) > new Date() ? `<p class="rt-del"><b>${del}</b>에 원본·보정본이 삭제됩니다.</p><p class="rt-del-s">그 전에 꼭 받아 두세요.<br>삭제된 뒤에는 다시 받을 수 없습니다.</p>`
        : '<p class="rt-del">원본·보정본이 <b>곧 삭제됩니다.</b></p><p class="rt-del-s">아직 안 받으셨다면 지금 받아 두세요.<br>삭제된 뒤에는 다시 받을 수 없습니다.</p>')
      : '';
    const open = openRounds();
    $('actsBox').innerHTML =
      `<button type="button" class="rt-btn" id="zipBtn">보정본 모두 받기</button>`
      + (canEdit() && !RAW ? `<a class="rt-btn" href="select?b=${encodeURIComponent(bid)}&add=1">사진 추가</a>` : '')
      + (canEdit() && !RAW && Number(rt.albums) > 0 ? `<a class="rt-btn" href="select?b=${encodeURIComponent(bid)}&add=swap">앨범 사진 교체</a>` : '')
      + (canEdit() ? '<button type="button" class="rt-btn primary" id="approveOpen">최종 승인</button><p class="rt-acts-note" id="approveNote" hidden></p>' : '');
    $('roundsBox').innerHTML = roundsHtml();
    renderAlbum();
  }

  /* ===== 앨범 추가 (2026-12-28 대표 4524 «지금도 앨범 추가 하실 수 있습니다 / 1권에 5만원 / 계좌번호 알려주고 입금하면 접수된다») =====
     신청하면 이 칸 자리에 금액·계좌가 적힌 줄(roundsHtml)이 생기고, 입금이 확인되면 「접수됨」. 입금 전 신청은 한 번에 하나라 그동안 칸은 접는다 */
  let albN = 1;
  const albWait = () => (rt.rounds || []).some((r) => r.kind === 'album' && r.status === 'unpaid');
  function renderAlbum() {
    const el = $('albumBox'), fee = Number(info.album_fee) || 0;
    if (!el) return;
    el.hidden = !(sent() && fee && !albWait());
    if (el.hidden) { el.innerHTML = ''; return; }
    const off = (x) => (readOnly || x ? ' disabled' : '');   // 관리자 보기 — 보이기만
    el.innerHTML = `<p class="rt-alb-t">지금도 앨범을 추가하실 수 있습니다.</p>`
      + `<p class="rt-alb-s">1권에 <b>${won(fee)}</b>입니다. 권수를 골라 신청하신 뒤<br>아래 계좌로 입금하시면 접수됩니다.</p>`
      + `<p class="rt-pay">${esc(BANK)} <button type="button" class="rt-link" data-copy="${esc(BANK_ACC.no)}">계좌 복사</button></p>`
      + `<div class="rt-alb-go"><span class="sl-step"><button type="button" data-alb="-1" aria-label="한 권 빼기"${off(albN <= 1)}>−</button><b>${num(albN)}권</b><button type="button" data-alb="1" aria-label="한 권 더하기"${off(albN >= 10)}>+</button></span>`
      + `<button type="button" class="rt-btn" id="albBtn"${off()}>앨범 ${num(albN)}권 추가 · ${won(albN * fee)}</button></div>`;
  }
  // 화면을 새로 열지 않고 자료만 다시 — 신청한 자리에서 바로 계좌 줄이 보이게
  async function refresh() {
    const x = RAW ? await rpc('raw_rt_info', { p_token: rkey }) : await rpc('select_info', { p_booking_id: bid });
    if (!x || !x.rt) { location.reload(); return; }
    info = x; rt = x.rt;
    renderIntro();
    paintDock();
  }
  async function askAlbum(b) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `${num(albN)}권 신청합니다 · 한 번 더`; return; }
    b.disabled = true;
    try {
      await rpc(fnName('select_rt_album'), { ...keyArg(), p_n: albN });
      albN = 1;
      await refresh();
      toast('신청했습니다. 입금하시면 접수됩니다.');
    } catch (e) { renderAlbum(); toast(whyText(e)); }
  }

  const ST = { unpaid: '입금 확인 중', wait: '기다리는 중', working: '수정 작업 중', done: '완료', cancel: '취소함' };
  const MODE = { pages: '앨범 페이지도 추가', swap: '앨범 사진과 바꾸기', none: '보정만' };
  function roundsHtml() {
    const rs = (rt.rounds || []).filter((r) => r.status !== 'cancel').slice().reverse();
    if (!rs.length) return '';
    return '<ul class="rt-rlist">' + rs.map((r) => {
      const alb = r.kind === 'album';
      const what = alb ? `앨범 추가 ${num(r.n)}권 · ${won(r.cost)}` : r.kind === 'add' ? (r.album_mode === 'swap' ? `앨범 사진 교체 ${num(r.n)}장 · ${won(r.cost)}` : `사진 추가 ${num(r.n)}장 · ${won(r.cost)} <span class="rt-dim">(${esc(MODE[r.album_mode] || '')})</span>`) : `수정 요청 ${num(r.n)}장`;
      const when = r.status === 'done' ? ymdDot(r.done_at) : ymdDot(r.created_at);
      let extra = '';
      if (r.status === 'unpaid') {
        extra = `<p class="rt-pay">${alb ? '<b>입금하시면 접수됩니다.</b><br>' : ''}${esc(BANK)} <button type="button" class="rt-link" data-copy="${esc(BANK_ACC.no)}">계좌 복사</button>`
          + (canEdit() ? ` <button type="button" class="rt-link" data-cancel="${r.seq}"${alb ? ' data-kind="album"' : ''}>취소</button>` : '') + '</p>';
      }
      return `<li class="rt-r st-${esc(r.status)}"><span class="rt-r-what">${what}</span><span class="rt-r-st">${esc((alb && r.status === 'done' && '접수됨') || ST[r.status] || r.status)} · ${when}</span>${extra}</li>`;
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
            const r = await fetch(`${FN}?${KQ}&rt=1&i=${idx.join(',')}&v=${ver}`);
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
  const bigUrl = (i) => `${FN}?${KQ}&rtbig=${i}&v=${ver}` + (phone() && Number(ratios.get(i) || 0) > 1.05 ? '&sz=m' : '');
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
    fitNote();
  }
  // 적는 칸은 줄이 늘면 같이 커진다 (2026-12-28 대표 4443). 사진이 안 보일 만큼은 말고 화면 1/3 까지 — 그 뒤로는 칸 안에서 민다
  function fitNote() {
    const t = $('vNote');
    t.style.height = 'auto';
    const need = t.scrollHeight + t.offsetHeight - t.clientHeight, max = Math.round(window.innerHeight / 3);
    t.style.height = Math.min(need, max) + 'px';
    t.style.overflowY = need > max ? 'auto' : 'hidden';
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
      await rpc(fnName('select_rt_note'), { ...keyArg(), p_file: k, p_body: t });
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
    const open = openRounds();
    const why = open.length ? (open.every((r) => r.kind === 'album') ? '앨범 추가 입금이 확인되면 최종 승인을 누를 수 있습니다. 추가를 안 하시려면 아래에서 취소해 주세요.' : '수정·추가가 끝나면 최종 승인을 누를 수 있습니다.')
      : (drafts.size ? '적어 두신 수정 요청을 먼저 보내 주세요 (아래 「수정 요청 보내기」).' : '');
    b.disabled = !!why;
    $('approveNote').hidden = !why;
    $('approveNote').textContent = why;
  }
  function paintDock() {
    paintApprove();
    const n = drafts.size;
    $('dock').hidden = !(canEdit() && n > 0);
    $('dockN').innerHTML = `수정 요청 <b>${num(n)}장</b> 적음<small>다 적은 뒤 한 번에 보내 주세요</small>`;
    document.body.classList.toggle('has-dock', !$('dock').hidden);
  }
  async function sendRevise() {
    flushNote();
    const b = $('reviseBtn');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = `${num(drafts.size)}장 보냅니다 · 한 번 더`; return; }
    b.disabled = true;
    try {
      await rpc(fnName('select_rt_revise'), keyArg());
      location.reload();
    } catch (e) { b.disabled = false; b.dataset.sure = ''; b.textContent = '수정 요청 보내기'; toast(whyText(e)); }
  }

  /* ===== 최종 승인 ===== */
  function openSheet() {
    const until = new Date(Date.now() + 14 * 86400000);
    $('agreeDate').textContent = ymdDot(until.toISOString()) + ' 무렵';
    $('delWarn').innerHTML = '<b>승인 2주 뒤 원본·보정본이 삭제됩니다.</b><br>그 전에 꼭 받아 두세요.<br>삭제된 뒤에는 다시 받을 수 없습니다.';
    $('shipBox').hidden = !(Number(rt.albums) > 0);
    if (RAW) {
      // 예전 신부님 — 승인 뒤 삭제 없음 · 앨범 권수를 모르면(예약 없음) 받는 곳은 적고 싶을 때만
      $('delWarn').innerHTML = '<b>승인하시면 더는 수정할 수 없습니다.</b><br>보정본은 「보정본 모두 받기」로 받아 두세요.';
      const unknown = rt.albums == null;
      $('shipBox').hidden = !(unknown || Number(rt.albums) > 0);
      const h = $('shipBox').querySelector('.sl-sheet-h small');
      if (h) h.textContent = unknown ? '(앨범을 하셨으면 적어 주세요 · 없으면 비워 두세요)' : '(꼭 적어 주세요)';
      const ag = $('agreeBox').parentElement && $('agreeBox').parentElement.querySelector('span');
      if (ag) ag.textContent = '승인하면 더는 수정할 수 없는 것을 확인했습니다.';
    }
    $('agreeBox').checked = false;
    $('approveBtn').disabled = true;
    showSure(false);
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
  /* 「최종 승인하기」 다음에 한 번 더 — «2주 뒤 삭제되고 되돌릴 수 없다» (2026-12-27 대표). 예전 신부님(RAW)은 삭제가 없어 바로 승인 */
  function showSure(on) {
    if (!$('sureBox')) return;
    $('sheetForm').hidden = on;
    $('sureBox').hidden = !on;
    $('sheetTitle').textContent = on ? '한 번만 더 확인해 주세요' : '최종 승인';
    if (!on) return;
    $('sureDate').textContent = ymdDot(new Date(Date.now() + 14 * 86400000).toISOString());
    // 빠르게 두 번 누른 손가락이 같은 자리의 「네, 승인할게요」 까지 누르지 않게
    $('sureBtn').disabled = true;
    setTimeout(() => { $('sureBtn').disabled = false; }, 800);
  }
  async function approve(sure) {
    const b = sure === true ? $('sureBtn') : $('approveBtn');
    const album = Number(rt.albums) > 0;
    const name = $('shipName').value.trim(), phoneNo = $('shipPhone').value.trim(), addr = $('shipAddr').value.trim();
    if (album && (!name || phoneNo.replace(/\D/g, '').length < 9 || addr.length < 5)) { toast('앨범 받으실 분 · 연락처 · 주소를 적어 주세요.'); return; }
    // RAW — 앨범 권수를 모를 때: 하나라도 적었으면 셋 다 (서버도 같은 검사)
    if (RAW && rt.albums == null && (name || phoneNo || addr) && (!name || phoneNo.replace(/\D/g, '').length < 9 || addr.length < 5)) { toast('앨범 받으실 분 · 연락처 · 주소를 다 적어 주세요 (앨범이 없으면 모두 비워 주세요).'); return; }
    if (sure !== true && !RAW && $('sureBox')) { showSure(true); return; }
    b.disabled = true;
    b.textContent = '승인하는 중…';
    try {
      await rpc(fnName('select_rt_approve'), { ...keyArg(), p_name: name, p_phone: phoneNo, p_addr: addr });
      location.replace(location.pathname + location.search);
    } catch (e) { b.disabled = false; b.textContent = sure === true ? '네, 승인합니다' : '최종 승인하기'; showSure(false); toast(whyText(e)); }
  }

  async function zip() {
    const b = $('zipBtn');
    b.disabled = true;
    const old = b.textContent;
    b.textContent = '준비하는 중…';
    try {
      const r = await fetch(`${FN}?${KQ}&rtzip=1`);
      const j = r.ok ? await r.json() : null;
      if (!j || !j.url) throw new Error('link');
      toast('보정본을 받기 시작합니다 (zip 하나로)');
      // direct — 이 화면을 둔 채 바로 받는다 (12/28 대표 4459). 카톡 같은 앱 안 브라우저는 받기가 안 되는 것이 있어 드롭박스 화면으로 연다
      location.href = (!/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent) && j.direct) || j.url;
    } catch { toast('지금은 받을 수 없습니다. 조금 뒤 다시 눌러 주세요.'); }
    b.disabled = false;
    b.textContent = old;
  }

  /* 보고 있는 사진 한 장만 — 원본 크기 (2026-12-28 대표 4460 «각 사진별로 다운로드도 할 수 있게 해줘»)
     카톡 안에서는 파일 저장이 안 되니(계약사항 받기와 같다) 그 주소를 휴대폰 브라우저로 연다 */
  async function saveOne() {
    const b = $('vOne'), i = vPos;
    b.disabled = true;
    b.textContent = '준비하는 중…';
    try {
      const r = await fetch(`${FN}?${KQ}&rtone=${i}&v=${ver}`);
      if (r.status === 409) { toast('사진이 새로 바뀌었습니다. 새로고침한 뒤 받아 주세요.'); return; }
      const j = r.ok ? await r.json() : null;
      if (!j || !j.url) throw new Error('link');
      const talk = /KAKAOTALK/i.test(navigator.userAgent);
      toast(talk ? '휴대폰 브라우저에서 받습니다' : `${files[i]} 받기를 시작합니다`);
      location.href = talk ? 'kakaotalk://web/openExternal?url=' + encodeURIComponent(j.url) : j.url;
    } catch { toast('지금은 받을 수 없습니다. 조금 뒤 다시 눌러 주세요.'); }
    finally { b.disabled = false; b.textContent = '이 사진 받기'; }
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
      else if (t.id === 'albBtn') askAlbum(t);
      else if (t.dataset.alb) { albN = Math.min(10, Math.max(1, albN + Number(t.dataset.alb))); renderAlbum(); }
      else if (t.dataset.copy) {
        try { await navigator.clipboard.writeText(t.dataset.copy); toast('계좌번호를 복사했습니다'); } catch { toast(t.dataset.copy); }
      } else if (t.dataset.cancel) {
        if (t.dataset.sure !== '1') { t.dataset.sure = '1'; t.textContent = '한 번 더 누르면 취소'; return; }
        try {
          if (t.dataset.kind === 'album') { await rpc(fnName('select_rt_album_cancel'), { ...keyArg(), p_seq: Number(t.dataset.cancel) }); await refresh(); toast('취소했습니다'); return; }
          await rpc('select_rt_add_cancel', { p_booking_id: bid, p_seq: Number(t.dataset.cancel) }); location.reload();
        }
        catch (e2) { toast(whyText(e2)); }
      }
    });
    $('vClose').addEventListener('click', () => closeViewer(false));
    if ($('vOne')) $('vOne').addEventListener('click', saveOne);
    $('vPrev').addEventListener('click', () => step(-1));
    $('vNext').addEventListener('click', () => step(1));
    $('vNote').addEventListener('input', () => {
      noteFor = files[vPos];
      fitNote();
      $('vNoteSaved').textContent = '';
      clearTimeout(noteT);
      noteT = setTimeout(flushNote, 700);
    });
    $('reviseBtn').addEventListener('click', sendRevise);
    $('sheetClose').addEventListener('click', () => closeSheet(false));
    $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(false); });
    $('agreeBox').addEventListener('change', () => { $('approveBtn').disabled = !$('agreeBox').checked; });
    $('approveBtn').addEventListener('click', () => approve());
    if ($('sureBox')) { $('sureBtn').addEventListener('click', () => approve(true)); $('sureNo').addEventListener('click', () => showSure(false)); }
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
