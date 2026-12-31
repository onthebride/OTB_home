// 신부 셀렉 화면의 사진 — 목록 · 썸네일 묶음 · 크게 보기 (2026-12-17, 대표 3535·3538 웹 셀렉)
//
// 썸네일은 어디에도 저장하지 않는다. 신부가 화면을 내리면 보이는 줄의 사진을 드롭박스에서 그때 받아 준다
// (잰 것: 25장 묶음 1.8초, 한 장 약 27KB, 예식 하나 3,835장을 8묶음씩 받으면 약 50초).
//
// 이 파일은 엣지 함수(index.ts, Deno)와 내 PC 미리보기(Node)가 같이 쓴다 — Deno·Node 둘 다 있는 것만 쓴다.
//
// ⚠ 드롭박스 접근 토큰은 응답에 절대 싣지 않는다. 경로도 신부가 보낸 것을 쓰지 않고,
//   그 예약의 공유 폴더(dropbox_links.path)를 읽어 만든 목록의 「번호」로만 받는다 — 다른 폴더는 못 본다.
// ⚠ 기한이 지나면(closed) 썸네일도 안 준다 (대표 3538 «기한 이후에는 썸네일로 셀렉 불가»).

export const CHUNK = 24;                  // 한 묶음 — 3·4·6·8칸 어디서나 줄이 딱 떨어지게
export const GRID_SIZE = 'w640h480';      // 바둑판 썸네일 (세로 사진도 폰 3칸에서 흐리지 않게)
export const BIG_SIZE = 'w2048h1536';     // 크게 보기
export const LARGE_SIZE = 'w3200h2400';   // 보정본 크게 — 화면 점이 촘촘하거나 손가락으로 키웠을 때 (sz=l, 2026-12-31 대표 4836)
export const MID_SIZE = 'w1024h768';      // 크게 보기 — 폰에서 가로 사진 (sz=m). 세로 사진은 512×768 이 되어 흐려서 안 쓴다
// 드롭박스 폴더 링크(우리가 만든 것) · zip 이 실제로 내려오는 곳 — 이 두 모양만 받아 이 모양만 돌려준다
const FOLDER_LINK = /^https:\/\/www\.dropbox\.com\/(?:scl\/fo|sh)\/[\w\-/%.]+\?(?:[\w\-=&%.]*&)?dl=1$/;
const ZIP_LINK = /^https:\/\/[\w\-]+\.dl\.dropboxusercontent\.com\/zip_download_get\//;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_MS = 24 * 3600 * 1000;        // 목록은 하루에 한 번만 다시 읽는다 (사진이 나중에 더해졌을 때)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const NOSTORE = { 'Cache-Control': 'no-store' };
const KEEP = { 'Cache-Control': 'private, max-age=604800' };   // 같은 묶음 주소(v 포함)는 일주일 그대로

const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra } });

const b64bytes = (s) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

// selRoot: 넣을 해 폴더 — 내 PC 시험에서만 /__연동시험__/ 아래로 바꾼다
// budgetMs: 복사 일 한 번에 드롭박스를 기다리는 한도 — 엣지 함수는 150초쯤에 끊긴다 (12/17 대표 시험 접수에서 2분 반 걸려 끊김)
export function makeHandler({ rpc, fetchImpl = fetch, secret = '', selRoot = (y) => '/' + y + ' 자동셀렉', budgetMs = 100000 }) {
  const dbx = async (token, ep, body, host = 'api') => {
    const r = await fetchImpl(`https://${host}.dropboxapi.com/2/${ep}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch { /* 드롭박스가 글자로 답할 때가 있다 */ }
    return { ok: r.ok, status: r.status, j, retry: r.headers.get('Retry-After') };
  };

  // 공유 폴더 안 JPG 전부 (RAW 폴더·맥 찌꺼기 ._ 파일은 뺀다) — 폴더, 이름 순
  async function listJpgs(token, root) {
    const pre = root.length + 1;
    const out = [];
    const take = (es) => {
      for (const e of es || []) {
        if (e['.tag'] !== 'file' || !/\.jpe?g$/i.test(e.name) || e.name.startsWith('._')) continue;
        out.push(e.path_display.slice(pre));
      }
    };
    let r = await dbx(token, 'files/list_folder', { path: root, recursive: true, limit: 2000 });
    if (!r.ok) throw new Error('list ' + r.status);
    take(r.j.entries);
    while (r.j.has_more) {
      r = await dbx(token, 'files/list_folder/continue', { cursor: r.j.cursor });
      if (!r.ok) throw new Error('list ' + r.status);
      take(r.j.entries);
    }
    const col = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    return out.sort(col.compare);
  }

  async function thumbs(token, root, paths, size) {
    const r = await dbx(token, 'files/get_thumbnail_batch', {
      entries: paths.map((p) => ({ path: root + '/' + p, format: 'jpeg', size, mode: 'bestfit' })),
    }, 'content');
    if (!r.ok) return { err: r.status, retry: r.retry };
    return { items: r.j.entries.map((e) => (e['.tag'] === 'success' ? e.thumbnail : null)) };
  }

  const busy = (t) => json({ error: 'busy' }, 503, { 'Retry-After': String(t || 3), ...NOSTORE });
  // 화면이 가진 목록 버전(v)이 지금 것과 다른가 — 숫자(옛 화면의 읽은 때)나 없음은 보지 않는다
  const changed = (u, x) => { const v = u.searchParams.get('v') || ''; return !!(v && !/^\d+$/.test(v) && x.ver && v !== x.ver); };

  /* ===== 접수 → 자동셀렉 폴더로 복사 (DB 가 ?job=1 로 부른다, 비밀 값 x-select-secret) =====
     관리자 셀렉 탭과 같은 규칙: 「/YYYY 자동셀렉/NNNN. YYMMDD-이름」, 번호는 그 해 폴더 안을 세어 다음 것.
     최종 JPG 와 같은 이름(확장자 뺀·NFC·대소문자 무시) RAW 를 함께 넣는다.
     수정 접수면 같은 폴더를 맞춘다 — 새로 고른 것만 더하고, 빠진 것은 지우지 않고 「빠진 사진」 폴더로 옮긴다.
     ⚠ 원본은 그 예약 공유 폴더(/온더브라이드 백업/…)에서만, 넣는 곳은 /YYYY 자동셀렉/ 아래만 */
  const RAWX = /\.(arw|cr3|cr2|nef|raf|rw2|orf|dng)$/i;
  const JPGX = /\.jpe?g$/i;
  const norm = (s) => String(s).normalize('NFC').toLowerCase();
  const baseOf = (n) => norm(n).replace(/\.[^.]+$/, '');
  const nameOf = (p) => String(p).split('/').pop();
  const dirOf = (p) => String(p).split('/').slice(0, -1).join('/');
  const SEL_NUM_RE = /^(\d{4})\s*\.\s*/;
  const INFO = '셀렉정보.txt';
  const OUT_DIR = '빠진 사진';
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  // 드롭박스 머리글(Dropbox-API-Arg)은 ASCII 만 받는다 — 한글은 \uXXXX 로
  const BS = String.fromCharCode(92);
  const hdrJson = (o) => JSON.stringify(o).replace(/[^ -~]/g, (ch) => BS + 'u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

  async function listAllIn(token, path, recursive) {
    const out = [];
    let r = await dbx(token, 'files/list_folder', { path, recursive, limit: 2000 });
    if (!r.ok) {
      if (r.j && /not_found/.test(JSON.stringify(r.j))) return null;
      throw new Error('list ' + r.status);
    }
    out.push(...r.j.entries);
    while (r.j.has_more) {
      r = await dbx(token, 'files/list_folder/continue', { cursor: r.j.cursor });
      if (!r.ok) throw new Error('list ' + r.status);
      out.push(...r.j.entries);
    }
    return out;
  }

  // 같은 이름 RAW 가 여럿이면(2인 촬영 등) JPG 와 폴더가 가장 많이 겹치는 것
  function rawFor(jpgRel, raws) {
    const list = raws.get(baseOf(nameOf(jpgRel))) || [];
    if (list.length <= 1) return list[0] || null;
    const a = dirOf(jpgRel).split('/');
    let best = list[0], score = -1;
    for (const r of list) {
      const b = dirOf(r).split('/');
      let k = 0;
      while (k < a.length && k < b.length && norm(a[k]) === norm(b[k])) k++;
      if (k > score) { score = k; best = r; }
    }
    return best;
  }

  // 드롭박스 묶음 복사·옮기기. deadline 을 넘기면 { pending, job } — 일은 드롭박스에서 마저 돈다.
  // 복사(autorename=false): 넣을 자리에 같은 이름이 이미 있으면 「충돌」 — 이어서 하다 겹친 것이니 된 것으로 센다 (사본을 늘리지 않는다)
  async function batchMove(token, ep, entries, deadline, autorename) {
    if (!entries.length) return { ok: 0, bad: 0 };
    let r = await dbx(token, ep, { entries, autorename });
    if (!r.ok) throw new Error(ep + ' ' + r.status);
    const check = ep.replace('_batch_v2', '_batch/check_v2');
    let job = r.j && r.j.async_job_id;   // in_progress 에는 번호가 안 실려 와서 받아 둔 것을 다시 쓴다
    while (r.j && r.j['.tag'] !== 'complete') {
      if (r.j.async_job_id) job = r.j.async_job_id;
      if (!job) throw new Error(ep + ' no_job');
      if (Date.now() > deadline) return { pending: true, job };
      await pause(1500);
      r = await dbx(token, check, { async_job_id: job });
      if (!r.ok) throw new Error(check + ' ' + r.status);
      if (r.j['.tag'] === 'failed') throw new Error(check + ' failed');
    }
    const es = (r.j && r.j.entries) || [];
    const good = (e) => e['.tag'] === 'success' || /conflict/.test(JSON.stringify(e));
    return { ok: es.filter(good).length, bad: es.filter((e) => !good(e)).length };
  }
  // 지난번에 걸어 둔 일이 어떤가 — 'in_progress' | 'complete' | 'failed' | 'unknown'(번호가 사라짐 등)
  async function jobState(token, job) {
    // 드롭박스 일 번호 자체에 ':' 가 들어 있다 (dbjid:AAD…) — 맨 앞 것에서만 자른다
    const j = String(job || '');
    const kind = j.slice(0, j.indexOf(':'));
    const id = j.slice(j.indexOf(':') + 1);
    if (!id || !['copy', 'move'].includes(kind)) return 'unknown';
    const r = await dbx(token, `files/${kind}_batch/check_v2`, { async_job_id: id });
    if (!r.ok || !r.j) return 'unknown';
    return ['in_progress', 'complete', 'failed'].includes(r.j['.tag']) ? r.j['.tag'] : 'unknown';
  }


  async function nextFolder(token, yroot) {
    const es = await listAllIn(token, yroot, false);
    if (!es) return '0001';
    const dirs = es.filter((e) => e['.tag'] === 'folder');
    let top = 0;
    for (const d of dirs) { const m = SEL_NUM_RE.exec(d.name); if (m) top = Math.max(top, Number(m[1]) || 0); }
    return String(Math.max(top, dirs.length) + 1).padStart(4, '0');
  }

  const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '신부님';

  function infoText(x, finals, missing) {
    const extra = Math.max(0, finals.length - 40);
    const lines = [
      '온더브라이드 웹 셀렉' + (x.submit_n > 1 ? ` (수정 접수 ${x.submit_n - 1}번째)` : ''),
      '예식일: ' + String(x.wedding_date || '').slice(0, 10),
      '접수: ' + (x.submitted_at || ''),
      `장수: ${finals.length}장` + (extra ? ` (40장 + 추가 ${extra}장)` : ''),
      '보정 강도: ' + (x.strength || '-'),
      // 접수 때 고른 것 (대표 3619) — 빠른 작업이면 작업 순서 맨 앞 · 앨범 추가
      ...(x.fast ? ['빠른 작업: 신청 (작업 순서 맨 앞)'] : []),
      ...(Number(x.albums_add) > 0 ? [`앨범 추가: ${x.albums_add}권 (앨범 모두 ${(Number(x.albums) || 0) + Number(x.albums_add)}권)`] : []),
      ...(extra && ((Number(x.albums) || 0) + (Number(x.albums_add) || 0)) > 0 ? ['추가 사진 앨범에 넣기: ' + (x.album_pages === false ? '아니오' : '예')] : []),
      '메모: ' + (x.memo ? String(x.memo).replace(/\r?\n/g, ' / ') : '-'),
      '',
      '최종 사진 (사진 차례)',
      ...finals.map((p) => nameOf(p)),
    ];
    if (missing.length) lines.push('', '못 찾은 파일', ...missing);
    return BOM + lines.join('\r\n') + '\r\n';
  }
  const BOM = String.fromCharCode(0xfeff);   // 윈도 메모장이 한글을 바로 읽게

  async function upload(token, path, text) {
    const r = await fetchImpl('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': hdrJson({ path, mode: 'overwrite', mute: true }) },
      body: new TextEncoder().encode(text),
    });
    if (!r.ok) throw new Error('upload ' + r.status);
  }

  async function runJob(b) {
    const x = await rpc('svc_select_job_start', { p_booking_id: b });
    if (!x || !x.ok) return { skipped: (x && x.why) || 'none' };
    const deadline = Date.now() + budgetMs;
    const done = (ok, o) => rpc('svc_select_job_done', { p_booking_id: b, p_gen: x.gen, p_ok: ok, p_dest: o.dest || null,
      p_jpg: o.jpg ?? null, p_raw: o.raw ?? null, p_moved: o.moved ?? null, p_missing: o.missing || [], p_err: o.err || null });
    // 드롭박스가 아직 옮기는 중 — 일 번호만 적고 손을 놓는다. 10분마다 도는 재시도가 다시 와서 마무리한다 (시도로 안 셈)
    const wait = async (job) => { await rpc('svc_select_job_wait', { p_booking_id: b, p_gen: x.gen, p_job: job }); return { waiting: job }; };
    try {
      if (!x.token) throw new Error('no_token');
      if (!/^\/온더브라이드 백업\//.test(x.root)) throw new Error('bad_root');
      // ⓪ 지난번에 걸어 둔 복사가 아직 돌면 또 기다린다 (그사이 새로 걸면 같은 사진을 두 번 옮긴다)
      if (x.job && (await jobState(x.token, x.job)) === 'in_progress') return await wait(x.job);
      const finals = x.picks || [];
      // ① 공유 폴더 전체 — JPG·RAW
      const all = (await listAllIn(x.token, x.root, true)) || [];
      const pre = x.root.length + 1;
      const files = all.filter((e) => e['.tag'] === 'file').map((e) => e.path_display.slice(pre));
      const jpgSet = new Map(files.filter((p) => JPGX.test(p)).map((p) => [norm(p), p]));
      const raws = new Map();
      for (const p of files) if (RAWX.test(p)) { const k = baseOf(nameOf(p)); if (!raws.has(k)) raws.set(k, []); raws.get(k).push(p); }
      const want = [];   // 넣어야 할 상대 경로
      const missing = [];
      for (const rel of finals) {
        const jp = jpgSet.get(norm(rel));
        if (!jp) { missing.push(nameOf(rel)); continue; }
        want.push(jp);
        const rw = rawFor(jp, raws);
        if (rw) want.push(rw); else missing.push(nameOf(jp).replace(/\.[^.]+$/, '') + ' (RAW)');
      }
      // ② 넣을 폴더 — 전에 넣은 곳이 있고 아직 있으면 거기, 아니면 새 번호
      // 대표 시험용(demo)은 진짜 자동셀렉이 아니라 /__연동시험__/ 아래로 (보정 쪽이 진짜 셀렉으로 알지 않게)
      const rootOf = x.demo ? (y) => '/__연동시험__' + selRoot(y) : selRoot;
      const yroot = rootOf(x.year);
      let dest = null;
      let have = [];
      // 해가 바뀌어 고쳐도 처음 넣은 폴더(지난해 자동셀렉)를 그대로 맞춘다 — 자동셀렉 바로 아래 폴더만
      const destRoot = x.dest ? x.dest.slice(0, x.dest.lastIndexOf('/')) : '';
      if (x.dest && (destRoot === yroot || destRoot === rootOf(destRoot.replace(/^.*\/(\d{4}) 자동셀렉$/, '$1')))) {
        const es = await listAllIn(x.token, x.dest, false);
        if (es) { dest = x.dest; have = es.filter((e) => e['.tag'] === 'file').map((e) => e.name); }
      }
      if (!dest) {
        const num = await nextFolder(x.token, yroot);
        const ymd = String(x.wedding_date || '').slice(2, 10).replace(/-/g, '');
        dest = `${yroot}/${num}. ${ymd}-${safeName(x.name)} 웹셀렉`;
      }
      // 정하자마자 적는다 — 끊겨도 다음 번이 새 번호 폴더를 또 만들지 않고 이 폴더를 맞춘다
      if (dest !== x.dest) await rpc('svc_select_job_dest', { p_booking_id: b, p_gen: x.gen, p_dest: dest });
      // ③ 맞추기 — 없는 것은 복사, 남는 것(사진만)은 「빠진 사진」으로 옮김
      const haveSet = new Set(have.map(norm));
      const wantNames = new Set(want.map((p) => norm(nameOf(p))));
      const toCopy = want.filter((p) => !haveSet.has(norm(nameOf(p))))
        .map((p) => ({ from_path: x.root + '/' + p, to_path: dest + '/' + nameOf(p) }));
      const toMove = have.filter((n) => (JPGX.test(n) || RAWX.test(n)) && !wantNames.has(norm(n)))
        .map((n) => ({ from_path: dest + '/' + n, to_path: dest + '/' + OUT_DIR + '/' + n }));
      // 셀렉정보.txt 먼저 — 사진이 들어가는 동안 끊겨도 무엇을 골랐는지는 폴더에 남는다
      await upload(x.token, dest + '/' + INFO, infoText(x, finals, missing));
      const m1 = await batchMove(x.token, 'files/move_batch_v2', toMove, deadline, true);
      if (m1.pending) return await wait('move:' + m1.job);
      const c1 = await batchMove(x.token, 'files/copy_batch_v2', toCopy, deadline, false);
      if (c1.pending) return await wait('copy:' + c1.job);
      if (c1.bad) {
        missing.push(`복사 안 된 파일 ${c1.bad}개`);
        await upload(x.token, dest + '/' + INFO, infoText(x, finals, missing));
      }
      const jpg = want.filter((p) => JPGX.test(p)).length;
      const raw = want.filter((p) => RAWX.test(p)).length;
      await done(true, { dest, jpg, raw, moved: m1.ok, missing });
      return { dest, copied: c1.ok, moved: m1.ok, missing: missing.length };
    } catch (e) {
      const err = String((e && e.message) || e).slice(0, 200);
      console.error('select-photos job', err);
      await done(false, { err }).catch(() => {});
      return { error: err };
    }
  }

  /* ===== 보정 뒤 사진 추가·교체 → 셀렉 폴더/추가N 으로 복사 (DB 가 ?job=1 몸에 round 를 실어 부른다) =====
     대표 3669 «추가는 수정처럼 / 입금 후 작업시작». 복사는 접수하자마자 해 두고(입금 전이어도), 작업은 입금 확인 뒤.
     최종 JPG 와 같은 이름 RAW 를 함께 넣는다 (runJob 과 같은 규칙). 작아서 한 번에 끝나지만, 드롭박스가 오래 걸리면
     queued 로 돌려 10분 뒤 재시도가 다시 부른다 — 이미 들어간 것은 충돌로 세어 두 번 넣지 않는다.
     ⚠ 원본은 그 예약 공유 폴더에서만, 넣는 곳은 자동셀렉 아래 셀렉 폴더의 「추가N」 만 */
  const ADD_DEST = /^\/(__연동시험__\/)?[0-9]{4} 자동셀렉\/[^/]+\/추가[0-9]+$/;
  function addInfoText(x, missing) {
    const mode = { pages: '앨범 페이지도 추가', swap: '이미 보정한 사진과 바꾸기 (앨범 장수 그대로)', none: '앨범에 안 넣음 (보정만)' }[x.album_mode] || '-';
    const lines = [
      '온더브라이드 보정 뒤 사진 추가·교체 (' + x.seq + '번째 요청)',
      '접수: ' + (x.created_at || ''),
      '장수: ' + x.n + '장 · 금액 ' + Number(x.cost || 0).toLocaleString('ko-KR') + '원 (입금 확인 뒤 작업)',
      '앨범: ' + mode,
      ...(x.album_mode === 'swap' && (x.swap_out || []).length ? ['앨범에서 뺄 보정본: ' + x.swap_out.join(', ')] : []),
      '',
      '새로 고른 사진',
      ...(x.files || []).map((p) => nameOf(p)),
    ];
    if (missing.length) lines.push('', '못 찾은 파일', ...missing);
    return BOM + lines.join('\r\n') + '\r\n';
  }
  async function runAdd(round) {
    const x = await rpc('svc_rt_add_start', { p_round: round });
    if (!x || !x.ok) return { skipped: (x && x.why) || 'none' };
    const deadline = Date.now() + budgetMs;
    const done = (ok, o) => rpc('svc_rt_add_done', { p_round: round, p_ok: ok, p_dest: o.dest || null, p_missing: o.missing || [], p_err: o.err || null });
    try {
      if (!x.token) throw new Error('no_token');
      if (!/^\/온더브라이드 백업\//.test(x.root)) throw new Error('bad_root');
      if (!ADD_DEST.test(x.dest)) throw new Error('bad_dest');
      const all = (await listAllIn(x.token, x.root, true)) || [];
      const pre = x.root.length + 1;
      const files = all.filter((e) => e['.tag'] === 'file').map((e) => e.path_display.slice(pre));
      const jpgSet = new Map(files.filter((p) => JPGX.test(p)).map((p) => [norm(p), p]));
      const raws = new Map();
      for (const p of files) if (RAWX.test(p)) { const k = baseOf(nameOf(p)); if (!raws.has(k)) raws.set(k, []); raws.get(k).push(p); }
      const want = [];
      const missing = [];
      for (const rel of x.files || []) {
        const jp = jpgSet.get(norm(rel));
        if (!jp) { missing.push(nameOf(rel)); continue; }
        want.push(jp);
        const rw = rawFor(jp, raws);
        if (rw) want.push(rw); else missing.push(nameOf(jp).replace(/\.[^.]+$/, '') + ' (RAW)');
      }
      // 정보 글 먼저 — 폴더도 이것으로 생긴다
      await upload(x.token, x.dest + '/추가정보.txt', addInfoText(x, missing));
      const toCopy = want.map((p) => ({ from_path: x.root + '/' + p, to_path: x.dest + '/' + nameOf(p) }));
      const c1 = await batchMove(x.token, 'files/copy_batch_v2', toCopy, deadline, false);
      if (c1.pending) { await done(false, { err: 'pending' }); return { pending: true }; }
      if (c1.bad) {
        missing.push(`복사 안 된 파일 ${c1.bad}개`);
        await upload(x.token, x.dest + '/추가정보.txt', addInfoText(x, missing));
      }
      await done(true, { dest: x.dest, missing });
      return { dest: x.dest, copied: c1.ok, missing: missing.length };
    } catch (e) {
      const err = String((e && e.message) || e).slice(0, 200);
      console.error('select-photos add', err);
      await done(false, { err }).catch(() => {});
      return { error: err };
    }
  }

  // 보정본 폴더 공유 링크 (신부 「보정본 모두 받기」) — 있으면 그것, 없으면 만든다. dl=1 이면 통째로 묶여 내려온다
  async function folderLink(token, path) {
    const r = await dbx(token, 'sharing/create_shared_link_with_settings', { path, settings: { access: 'viewer', allow_download: true } });
    let url = r.ok && r.j ? r.j.url : null;
    if (!url && r.j && /shared_link_already_exists/.test(JSON.stringify(r.j))) {
      url = (r.j.error && r.j.error.shared_link_already_exists && r.j.error.shared_link_already_exists.metadata
        && r.j.error.shared_link_already_exists.metadata.url) || null;
      if (!url) {
        const l = await dbx(token, 'sharing/list_shared_links', { path, direct_only: true });
        url = l.ok && l.j && l.j.links && l.j.links[0] ? l.j.links[0].url : null;
      }
    }
    if (!url) return null;
    return url.replace(/([?&])dl=0/, '$1dl=1') + (/[?&]dl=/.test(url) ? '' : (url.includes('?') ? '&' : '?') + 'dl=1');
  }

  /* 폴더 링크 → zip 으로 바로 가는 주소 (2026-12-28 대표 4459 «사파리에서 보정파일 받기 하면 드롭박스로 연결되면서 화면이 나가져 버리는데»)
     드롭박스는 브라우저가 폴더 링크를 열면 파일 대신 안내 페이지를 준다 → 우리 화면이 드롭박스로 넘어가 버렸다.
     브라우저가 아닌 이름으로 물으면 zip 주소로 넘겨주므로(302) 그 주소만 받아 온다 (1초). 못 얻으면 null — 화면은 예전 링크로 연다 */
  async function directZip(url) {
    if (!FOLDER_LINK.test(url)) return null;
    try {
      const r = await fetchImpl(url, { redirect: 'manual', headers: { 'User-Agent': 'zip-link/1.0' }, signal: AbortSignal.timeout(8000) });
      const to = r.headers.get('location') || '';
      if (r.body) r.body.cancel().catch(() => {});
      return r.status === 302 && ZIP_LINK.test(to) ? to : null;
    } catch { return null; }
  }

  return async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method === 'POST') {
      const u0 = new URL(req.url);
      // 관리자 「셀렉 파일 받기」 셋 — 이미 받은 폴더 링크를 zip 주소로 바꿔만 준다 (DB·토큰을 안 쓴다)
      if (u0.searchParams.has('direct')) {
        const t = await req.text();
        return json({ url: t.length > 1000 ? null : await directZip(t) }, 200, NOSTORE);
      }
      if (!u0.searchParams.has('job') || !secret || req.headers.get('x-select-secret') !== secret) return json({ error: 'forbidden' }, 403, NOSTORE);
      const body = await req.json().catch(() => ({}));
      const b0 = String(body.b || '');
      if (!UUID.test(b0)) return json({ error: 'bad' }, 400, NOSTORE);
      const rd = body.round == null ? null : Number(body.round);
      if (rd != null && !(Number.isInteger(rd) && rd > 0)) return json({ error: 'bad' }, 400, NOSTORE);
      const work = rd != null ? runAdd(rd) : runJob(b0);
      // 엣지에서는 바로 답하고 뒤에서 마저 한다 (DB 의 pg_net 이 오래 안 기다린다)
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) { EdgeRuntime.waitUntil(work); return json({ accepted: true }, 202, NOSTORE); }
      return json(await work, 200, NOSTORE);
    }
    if (req.method !== 'GET') return json({ error: 'method' }, 405, NOSTORE);
    const u = new URL(req.url);
    const b = u.searchParams.get('b') || '';
    // RAW 찾기 셀렉 보정본 (2026-12-23 대표 4083, DB 20261223d) — 예약 id 대신 폴더 열쇠 r. 열쇠로는 보정본 길(rt·rtbig·rtone·rtzip)만 열린다
    const rk = u.searchParams.get('r') || '';
    const isRaw = !b && UUID.test(rk);
    if (!UUID.test(b) && !isRaw) return json({ error: 'bad' }, 400, NOSTORE);
    const ctxFn = isRaw ? 'svc_rr_ctx' : 'svc_rt_ctx';
    const keyArg = isRaw ? { p_token: rk } : { p_booking_id: b };
    // 열쇠로는 보정본 길만 — 원본 셀렉 목록(list)·썸네일(c·i)·크게(big)는 DB 를 부르기 전에 막는다
    if (isRaw && u.searchParams.get('rt') == null && u.searchParams.get('rtbig') == null && u.searchParams.get('rtone') == null && !u.searchParams.has('rtzip')) return json({ error: 'bad' }, 400, NOSTORE);
    try {
      // ① 목록 — 처음 한 번은 드롭박스에서 읽어(8초쯤) 적어 두고, 그다음부터는 적어 둔 것
      if (u.searchParams.has('list')) {
        let x = await rpc('svc_select_ctx', { p_booking_id: b, p_from: 0, p_n: 20000 });
        if (!x || !x.ok) return json({ state: (x && x.state) || 'none' }, 403, NOSTORE);
        if (!x.token) return busy(30);
        const none = !x.listed_at || x.listed_root !== x.root;
        const old = !none && Date.now() - Date.parse(x.listed_at) > STALE_MS;
        if (none) {
          const files = await listJpgs(x.token, x.root);
          await rpc('svc_select_files_put', { p_booking_id: b, p_root: x.root, p_files: files });
          x = await rpc('svc_select_ctx', { p_booking_id: b, p_from: 0, p_n: 20000 });
        } else if (old) {
          // 드롭박스 목록 읽기는 5~8초 — 기다리게 하지 않는다. 바뀌었으면 ver 가 달라져 화면이 다시 받는다
          const later = listJpgs(x.token, x.root)
            .then((files) => rpc('svc_select_files_put', { p_booking_id: b, p_root: x.root, p_files: files }))
            .catch((e) => console.error('select-photos relist', String((e && e.message) || e).slice(0, 200)));
          if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(later);
        }
        return json({ v: x.ver || String(Date.parse(x.listed_at)), n: x.n, chunk: CHUNK, files: x.paths || [] }, 200, NOSTORE);
      }

      // ⓪ 보정본 (관리자가 「신부에게 보내기」를 누른 뒤에만) — rt=list 목록 · rt=1&i= 썸네일 · rtbig= 크게 · rtone= 한 장 받기 주소(원본 크기) · rtzip=1 모두 받기 링크
      const rtq = u.searchParams.get('rt');
      const rtbig = u.searchParams.get('rtbig');
      const rtone = u.searchParams.get('rtone');
      if (rtq != null || rtbig != null || rtone != null || u.searchParams.has('rtzip')) {
        if (rtq === 'list' || u.searchParams.has('rtzip')) {
          const x = await rpc(ctxFn, { ...keyArg, p_from: 0, p_n: 2000 });
          if (!x || !x.ok) return json({ state: (x && x.state) || 'none' }, 403, NOSTORE);
          if (rtq === 'list') return json({ v: x.ver, n: x.n, files: x.paths || [] }, 200, NOSTORE);
          if (!x.token) return busy(30);
          const link = await folderLink(x.token, x.dir);
          return link ? json({ url: link, direct: await directZip(link) }, 200, NOSTORE) : json({ error: 'link' }, 502, NOSTORE);
        }
        let args;
        if (rtbig != null || rtone != null) {
          const n = Number(rtbig != null ? rtbig : rtone || NaN);
          if (!Number.isInteger(n) || n < 0) return json({ error: 'bad' }, 400, NOSTORE);
          args = { ...keyArg, p_idx: [n] };
        } else {
          const idx = (u.searchParams.get('i') || '').split(',').map(Number);
          if (!idx.length || idx.length > CHUNK || !idx.every((n) => Number.isInteger(n) && n >= 0)) return json({ error: 'bad' }, 400, NOSTORE);
          args = { ...keyArg, p_idx: idx };
        }
        const x = await rpc(ctxFn, args);
        if (!x || !x.ok) return json({ state: (x && x.state) || 'none' }, 403, NOSTORE);
        if (!x.token) return busy(30);
        const v = u.searchParams.get('v') || '';
        if (v && v !== String(x.ver)) return json({ error: 'list_changed' }, 409, NOSTORE);
        const paths = (x.paths || []).filter(Boolean);
        if (!paths.length) return json({ error: 'none' }, 404, NOSTORE);
        // 사진 한 장 받기 (2026-12-28 대표 4460 «보정한건 그것만 받으면 되는데 다 받는 방법밖에 없네») — 몇 시간만 열리는 그 한 장 주소. 첨부로 내려와 화면이 안 넘어간다
        if (rtone != null) {
          const o = await dbx(x.token, 'files/get_temporary_link', { path: x.dir + '/' + paths[0] });
          if (o.ok && o.j && o.j.link) return json({ url: o.j.link }, 200, NOSTORE);
          return o.status === 429 ? busy(o.retry) : json({ error: 'dbx', status: o.status }, 502, NOSTORE);
        }
        if (rtbig != null) {
          // 보정본은 화질을 보는 자리라 언제나 2048 이상 — 예전 화면이 sz=m 을 붙여 와도 줄이지 않는다.
          // 3200 은 드롭박스 설명서에 없는 크기라, 안 되는 날이 오면 2048 로 물러선다 (바쁨 429 는 그대로 바쁨)
          let t = u.searchParams.get('sz') === 'l' ? await thumbs(x.token, x.dir, [paths[0]], LARGE_SIZE) : null;
          if (!t || (t.err ? t.err !== 429 : !t.items[0])) t = await thumbs(x.token, x.dir, [paths[0]], BIG_SIZE);
          if (t.err) return t.err === 429 ? busy(t.retry) : json({ error: 'dbx', status: t.err }, 502, NOSTORE);
          if (!t.items[0]) return json({ error: 'thumb' }, 502, NOSTORE);
          return new Response(b64bytes(t.items[0]), { status: 200, headers: { 'Content-Type': 'image/jpeg', ...CORS, ...KEEP } });
        }
        const t = await thumbs(x.token, x.dir, paths, GRID_SIZE);
        if (t.err) return t.err === 429 ? busy(t.retry) : json({ error: 'dbx', status: t.err }, 502, NOSTORE);
        return json({ items: t.items }, 200, t.items.every(Boolean) ? KEEP : { 'Cache-Control': 'private, max-age=60' });
      }

      if (isRaw) return json({ error: 'bad' }, 400, NOSTORE);   // 열쇠로는 원본 셀렉 길이 안 열린다
      // ② 썸네일 — c=묶음 번호(0부터, CHUNK 장씩) 또는 i=번호들(쉼표, CHUNK 장까지)
      const c = u.searchParams.get('c');
      const iq = u.searchParams.get('i');
      if (c != null || iq != null) {
        let args;
        if (c != null) {
          const ci = Number(c);
          if (!Number.isInteger(ci) || ci < 0) return json({ error: 'bad' }, 400, NOSTORE);
          args = { p_booking_id: b, p_from: ci * CHUNK, p_n: CHUNK };
        } else {
          const idx = iq.split(',').map(Number);
          if (!idx.length || idx.length > CHUNK || !idx.every((n) => Number.isInteger(n) && n >= 0)) return json({ error: 'bad' }, 400, NOSTORE);
          args = { p_booking_id: b, p_idx: idx };
        }
        const x = await rpc('svc_select_ctx', args);
        if (!x || !x.ok) return json({ state: (x && x.state) || 'none' }, 403, NOSTORE);
        if (!x.token) return busy(30);
        if (changed(u, x)) return json({ error: 'list_changed' }, 409, NOSTORE);
        const paths = (x.paths || []).filter(Boolean);
        if (!paths.length) return json({ items: [] }, 200, NOSTORE);
        const t = await thumbs(x.token, x.root, paths, GRID_SIZE);
        if (t.err) return t.err === 429 ? busy(t.retry) : json({ error: 'dbx', status: t.err }, 502, NOSTORE);
        const full = t.items.every(Boolean);
        return json({ items: t.items }, 200, full ? KEEP : { 'Cache-Control': 'private, max-age=60' });
      }

      // ③ 크게 보기 한 장 — 그림으로 바로
      const big = u.searchParams.get('big');
      if (big != null) {
        const n = Number(big);
        if (!Number.isInteger(n) || n < 0) return json({ error: 'bad' }, 400, NOSTORE);
        const x = await rpc('svc_select_ctx', { p_booking_id: b, p_idx: [n] });
        if (!x || !x.ok) return json({ state: (x && x.state) || 'none' }, 403, NOSTORE);
        if (!x.token) return busy(30);
        if (changed(u, x)) return json({ error: 'list_changed' }, 409, NOSTORE);
        const p = (x.paths || [])[0];
        if (!p) return json({ error: 'none' }, 404, NOSTORE);
        const t = await thumbs(x.token, x.root, [p], u.searchParams.get('sz') === 'm' ? MID_SIZE : BIG_SIZE);
        if (t.err) return t.err === 429 ? busy(t.retry) : json({ error: 'dbx', status: t.err }, 502, NOSTORE);
        if (!t.items[0]) return json({ error: 'thumb' }, 502, NOSTORE);
        return new Response(b64bytes(t.items[0]), { status: 200, headers: { 'Content-Type': 'image/jpeg', ...CORS, ...KEEP } });
      }
      return json({ error: 'what' }, 400, NOSTORE);
    } catch (e) {
      console.error('select-photos', String((e && e.message) || e).slice(0, 200));
      return json({ error: 'fail' }, 502, NOSTORE);
    }
  };
}
