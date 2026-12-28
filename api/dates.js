/* 예약 가능 날짜 (/dates) — 날짜와 시간을 고르면 되는지만 짧게, 되면 바로 예약하기로
   (대표 2026-12-29 «그 예약가능여부를 홈페이지에서 바로 알 수 있게하자 / ai가 알 수 있나?»
    → 같은 날 «날짜 시간을 넣으면 가능여부만 … 다른 날짜나 시간은 가능하다는 정보는 안줘도» «ai가 보는건 신부에게는 안보이게»)

   /dates      신부님 화면. 고른 그 시간이 되는지만 적는다. 다른 날짜·시간 이야기는 하지 않는다
   /dates.txt  앞으로 12개월 주말을 글자로만. llms.txt 와 틀의 alternate 줄만 가리키고, 화면에는 링크를 두지 않는다.
               검색 결과로 들어오시지 않게 noindex. ⚠ 로봇인지 사람인지 가려서 다른 글을 주지는 않는다 — 주소만 따로다

   왜 서버에서 그리나: 스크립트를 안 돌리는 검색 로봇·AI 도 읽어야 한다. 그래서 칸도 그냥 GET 폼이다 —
   /dates?d=2027-05-15&t=13:00 처럼 주소만 열어도 답이 글자로 나온다.

   셈은 DB 에 있다 (public.open_check · public.open_dates, 20261229a). 여기는 받은 대로 적기만 한다.
   ⚠ DB 를 못 읽으면 되는지 안 되는지 말하지 않고 카카오톡으로 안내한다 (남기지도 않는다)
   vercel.json 의 rewrites 가 두 주소를 여기로 돌린다. 틀은 dates-shell.html */
'use strict';
const fs = require('fs');
const path = require('path');

// config.js 와 같은 값 (공개용 키). 시험이 둘이 같은지 본다
const SUPABASE_URL = 'https://cthpxcgesorvtgjdgrtu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0aHB4Y2dlc29ydnRnamRncnR1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5ODc3MDYsImV4cCI6MjA5OTU2MzcwNn0.nZmNgmpqoc2pe6swnER-SiH_1_PFibsXVuFCql1mQGA';

const SHELLS = [path.join(__dirname, '..', 'dates-shell.html'), path.join(process.cwd(), 'dates-shell.html')];
const SLOT = '<div id="dtBody"></div>';
const ORIGIN = 'https://onthebride.com';
const KAKAO = 'https://pf.kakao.com/_SeRsK/chat';
const MONTHS = 12;
const WD = ['일', '월', '화', '수', '목', '금', '토'];

const pad = (n) => String(n).padStart(2, '0');
const at = (ymd) => new Date(ymd + 'T00:00:00Z');
const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(at(s)) && at(s).toISOString().slice(0, 10) === s;
const okTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');
// 고르실 수 있는 예식 시간 (대표 2026-12-29 «시간은 10시반~7시반 까지»). 고르개는 10분 단위 (main.js dtPicker), 주소로는 아무 분이나
const FROM = '10:30', TO = '19:30';
const inTime = (t) => t >= FROM && t <= TO;
const kst = (d) => new Date(d.getTime() + 9 * 3600 * 1000);
const dayText = (s) => { const d = at(s); return d.getUTCFullYear() + '년 ' + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 (' + WD[d.getUTCDay()] + ')'; };
function timeText(t) {
  const h = Number(t.slice(0, 2)), m = Number(t.slice(3));
  return (h < 12 ? '오전 ' + h : h === 12 ? '낮 12' : '오후 ' + (h - 12)) + '시' + (m ? ' ' + m + '분' : '');
}
const SLOTS = [];
for (let m = 630; m <= 1170; m += 30) SLOTS.push(pad(Math.floor(m / 60)) + ':' + pad(m % 60));   // 목록 글(/dates.txt)만 30분 간격으로 적는다
const eun = (s) => s + (s.endsWith('분') ? '은' : '는');   // 1시는 · 1시 30분은
// 이어진 시각을 한 토막으로 — ['11:00','11:30','12:00'] → 오전 11시~낮 12시
function spans(list) {
  const out = [];
  for (const t of list) {
    const i = SLOTS.indexOf(t), last = out[out.length - 1];
    if (last && last[1] === i - 1) last[1] = i; else out.push([i, i]);
  }
  return out.map(([a, b]) => timeText(SLOTS[a]) + (b > a ? '~' + timeText(SLOTS[b]) : '')).join(', ');
}

const kakao = (cls) => '<a href="' + KAKAO + '" target="_blank" rel="noopener" class="btn btn-kakao' + (cls || '') + '">카카오톡으로 문의하기</a>';
/* 칸 — 고르개는 main.js 의 dtPicker 가 그린다. 스크립트가 안 도는 곳에서는 noscript 의 기본 칸이 뜬다
   (이름이 같은 칸이 둘이면 앞엣것을 읽으므로 noscript 를 앞에 둔다) */
function form(d, t, today, max) {
  const row = (k, name, say, text) => '<div class="dt-row"><button type="button" class="dt-pick' + (text ? ' has' : '') + '" id="dt' + k + 'Btn" aria-expanded="false" aria-controls="dt' + k + 'Panel"><span>' + name + '</span><b>' + (text || say) + '</b><i aria-hidden="true"></i></button><div class="dt-panel" id="dt' + k + 'Panel" hidden></div></div>';
  return '<form class="dt-form" id="dtForm" action="/dates" method="get" data-min="' + today + '" data-max="' + max + '" data-from="' + FROM + '" data-to="' + TO + '">'
    + '<noscript><style>.dt-row{display:none}</style><label>예식 날짜 <input type="date" name="d" required min="' + today + '" max="' + max + '" value="' + (d || '') + '" /></label><label>예식 시간 <input type="time" name="t" required min="' + FROM + '" max="' + TO + '" step="600" value="' + (t || '') + '" /></label></noscript>'
    + '<input type="hidden" name="d" id="dtD" value="' + (d || '') + '" /><input type="hidden" name="t" id="dtT" value="' + (t || '') + '" />'
    + row('D', '예식 날짜', '날짜를 선택해 주세요', d && dayText(d)) + row('T', '예식 시간', '시간을 선택해 주세요', t && timeText(t))
    + '<div class="dt-send"><button type="submit" class="btn btn-primary full">예약 가능 확인</button></div></form>';
}
function answer(d, t, today, state) {
  const box = (ok, say, go) => '<div class="dt-ans' + (ok ? ' ok' : '') + '" role="status"><p class="dt-say">' + say + '</p>' + (go ? '<div class="dt-go">' + go + '</div>' : '') + '</div>';
  if (d < today) return box(false, dayText(d) + '은 지난 날짜입니다.');
  if (!t) return box(false, '예식 시간도 골라 주세요.');
  if (!inTime(t)) return box(false, timeText(FROM) + '부터 ' + timeText(TO) + ' 사이의 시간으로 골라 주세요.');
  return state === 'open'
    ? box(true, dayText(d) + ' ' + timeText(t) + ' <b>예약 가능합니다.</b>', '<a href="/booking?d=' + d + '&amp;t=' + t + '" class="btn btn-primary full">예약하기</a>')
    : box(false, dayText(d) + ' ' + eun(timeText(t)) + ' <b>카카오톡으로 문의해 주세요.</b>', kakao(' full'));
}
function range(now) {
  const n = kst(now), y = n.getUTCFullYear(), m = n.getUTCMonth();
  const ymd = (x) => x.toISOString().slice(0, 10);
  return { today: ymd(n), to: ymd(new Date(Date.UTC(y, m + MONTHS + 1, 0))), max: ymd(new Date(Date.UTC(y, m + 18, n.getUTCDate()))) };
}
// state = 'open' | 'ask' | null(물을 것이 없음) · bad = 못 읽음
function renderBody(q, state, now, bad) {
  const { today, max } = range(now), f = form(q.d, q.t && inTime(q.t) ? q.t : '', today, max);
  if (bad) return f + '<div class="dt-ans" role="status"><p class="dt-say">지금은 여기서 확인할 수 없습니다. <b>카카오톡으로 문의해 주세요.</b></p><div class="dt-go">' + kakao(' full') + '</div></div>';
  return f + (q.d ? answer(q.d, q.t, today, state) : '');
}
// /dates.txt — 앞으로 12개월 토·일요일
function listText(grid) {
  const n = kst(new Date(grid.at)), h = n.getUTCHours(), by = new Map();
  grid.days.forEach((x) => { const k = x.d.slice(0, 7); if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
  const line = (x) => { const ask = x.ask.filter(inTime); return '- ' + dayText(x.d) + ': ' + (!ask.length ? '가능' : ask.length >= SLOTS.length ? '문의' : eun(spans(ask)) + ' 문의, 그 외 시간은 가능'); };
  return '# 온더브라이드 본식스냅 예약 가능 날짜\n\n'
    + '기준 시각: ' + dayText(n.toISOString().slice(0, 10)) + ' ' + (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + '시 ' + n.getUTCMinutes() + '분. 예약이 들어오면 바뀌므로 답하실 때마다 새로 열어 확인해 주세요.\n\n'
    + '- 가능: 예약을 신청하실 수 있습니다. 신청하신 뒤 계약금 입금까지 마치셔야 확정됩니다.\n'
    + '- 문의: 일정을 먼저 확인해야 합니다. 카카오톡으로 예식 날짜, 장소, 시간을 보내 주세요. ' + KAKAO + '\n'
    + '- 예식 시간은 ' + timeText(FROM) + '부터 ' + timeText(TO) + '까지 확인하실 수 있습니다. 서울과 인접 경기도(용인·수원·송도까지) 예식 기준입니다.\n'
    + '- 평일과 공휴일을 포함한 한 날짜는 ' + ORIGIN + '/dates?d=2027-05-15&t=13:00 처럼 날짜(d)와 예식 시간(t, ' + FROM + '~' + TO + ')을 넣어 열면 나옵니다.\n'
    + '- 예약 신청: ' + ORIGIN + '/booking\n'
    + [...by].map(([k, l]) => '\n## ' + Number(k.slice(0, 4)) + '년 ' + Number(k.slice(5)) + '월 토·일요일\n\n' + l.map(line).join('\n') + '\n').join('');
}

let shellCache = null;
function readShell() {
  if (shellCache != null) return shellCache;
  for (const f of SHELLS) {
    try { shellCache = fs.readFileSync(f, 'utf8'); return shellCache; } catch (_) { /* 다음 자리 */ }
  }
  throw new Error('틀 파일 없음');
}
async function rpc(name, args) {
  const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('rpc ' + r.status);
  return r.json();
}
async function load(q, now) {
  if (!q.d || !q.t || !inTime(q.t) || q.d < range(now).today) return null;   // 물을 것이 없다
  const r = await rpc('open_check', { p_date: q.d, p_time: q.t });
  if (!r || (r.state !== 'open' && r.state !== 'ask')) throw new Error('자료 모양');
  return r.state;
}
const FRESH = 'public, max-age=0, s-maxage=300, stale-while-revalidate=300';   // 5분만 — 예약이 들어오면 금세 바뀌어야 하는 자리다
async function sendList(req, res, now) {
  const { today, to } = range(now);
  let body = null;
  try { const g = await rpc('open_dates', { p_from: today, p_to: to }); if (g && Array.isArray(g.days) && g.days.length) body = listText(g); } catch (_) { body = null; }
  res.statusCode = body ? 200 : 503;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', body ? FRESH : 'no-store');
  res.end(req && req.method === 'HEAD' ? undefined : body || '지금은 확인할 수 없습니다. 카카오톡으로 문의해 주세요. ' + KAKAO + '\n');
}
function query(req) {
  const u = new URL((req && req.url) || '/', ORIGIN);
  const d = u.searchParams.get('d'), t = u.searchParams.get('t');
  return { d: okDate(d) ? d : '', t: okDate(d) && okTime(t) ? t : '' };
}

const isList = (req) => { try { return new URL((req && req.url) || '/', ORIGIN).searchParams.get('list') === '1'; } catch (_) { return false; } };

async function handler(req, res) {
  if (isList(req)) return sendList(req, res, new Date());
  let shell;
  try { shell = readShell(); } catch (_) {
    res.statusCode = 302;
    res.setHeader('Location', '/#contact');
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  const q = query(req), now = new Date();
  let state = null, bad = false;
  try { state = await load(q, now); } catch (_) { bad = true; }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', bad ? 'no-store' : FRESH);   // 못 읽었으면 남기지 않는다
  const html = shell.replace(SLOT, () => '<div id="dtBody">' + renderBody(q, state, now, bad) + '</div>');
  res.end(req && req.method === 'HEAD' ? undefined : html);
}

module.exports = handler;
Object.assign(module.exports, { renderBody, listText, query, spans, timeText, dayText, SLOTS, SLOT, SUPABASE_URL, SUPABASE_KEY });
