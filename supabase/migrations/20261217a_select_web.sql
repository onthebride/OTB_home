-- 웹 셀렉 — 신부가 「내 예약 확인 → 사진 셀렉하기」(/select?b=<예약 id>) 에서 고르고 접수한다
-- (2026-12-16 대표 3535 «사진 셀렉 기능이 있으면 좋겠어 … 5000장도 넘는 jpg 를 빠르게 띄우고 셀렉하게
--  / 셀렉접수를 하면 로우파일을 드롭박스에 저장하고 셀렉 목록 저장하고», 3538·3540 기한 규칙,
--  2026-12-17 3561 «접수 수정도 할 수 있게 / 일단 장바구니 넣고 최종적으로 고를 수 있게
--  / 다운로드 한 파일 업로드 하면 그거 골라서 썸네일 보여주고 장바구니 넣고 확정할 수 있게»)
--
-- 고르는 길
--   · ♡ = 장바구니 (picks) — 장수 제한 없이 담아 두는 곳
--   · ✓ = 최종 (finals) — 늘 장바구니 안에 있다. 40장 이상이어야 접수된다
--   · 받아서 고른 분: 고른 파일을 끌어다 놓으면 화면이 파일 이름만 읽어 목록에서 찾고 select_add 로 장바구니에 담는다
--   · 썸네일은 저장하지 않는다 — 엣지 함수 select-photos 가 볼 때마다 드롭박스에서 받아 준다
--     (2026-12-17 잰 것: 25장 묶음 1.8초, 예식 하나 3,835장 약 50초)
--
-- 기한 (3540)
--   · 2027년 예식부터: 원본 링크 보낸 날(알림톡 E 처음 보낸 날)부터 6개월, 지나면 10만원
--   · 그 전 예식: 예식일부터 1년, 지나면 20만원 (select-guide 그대로)
--   기한이 지나면 썸네일로는 못 고른다. 접수 수정도 기한 안에서만
--
-- 접수하면 (select_submit)
--   ① 목록을 굳힌다 (submitted_at) — 그 뒤로는 못 바꾼다. 「접수 수정」(select_edit)을 누르면 다시 열린다
--   ② 대표 폰 알림 + 관리자 홈 한 줄 (private.otb_push) — 처음은 「💗 셀렉 접수」, 다시 내면 「✏️ 셀렉 수정 접수」
--   ③ 엣지 함수 select-photos 에 일을 넘긴다 (?job=1). 최종 JPG 와 같은 이름 RAW 를
--      「/YYYY 자동셀렉/NNNN. YYMMDD-이름 웹셀렉」 으로 복사하고 「셀렉정보.txt」(목록·보정 강도·메모)를 함께 넣는다.
--      번호·폴더 규칙은 관리자 셀렉 탭과 같다 (그 해 폴더 안을 세어 다음 번호, 연도는 접수한 해).
--      수정 접수면 같은 폴더에 새로 고른 것만 더하고, 빠진 것은 지우지 않고 그 안 「빠진 사진」 폴더로 옮긴다.
--   ④ 복사가 안 끝났으면 10분마다 다시 넘긴다 (세 번까지). 그래도 안 되면 대표에게 알린다.
--
-- ⚠ public.select_* 는 예약 id(링크)만 있으면 누구나 부른다 (portal_booking_info 와 같은 방식).
--   이름·연락처는 돌려주지 않는다. 고른 것은 그 예약의 사진 목록 안의 것만 받는다.
-- ⚠ public.svc_select_* 는 엣지 함수(service_role) 전용 — 드롭박스 접근 토큰을 돌려주므로 anon 에게 절대 열지 않는다.
-- ⚠ 예약(bookings)은 읽기만 한다.

create table if not exists public.select_state (
  booking_id        uuid primary key references public.bookings(id),
  picks             text[] not null default '{}',   -- 장바구니 ♡ — 공유 폴더 안 상대 경로 (예: JPG/M4200526.JPG), 담은 순서
  finals            text[] not null default '{}',   -- 최종 ✓ — 늘 picks 안에 있다
  strength          text check (strength in ('강', '중', '약')),
  memo              text check (char_length(memo) <= 1000),
  updated_at        timestamptz not null default now(),
  submitted_at      timestamptz,                    -- 있으면 접수된 상태 (수정을 누르면 비운다)
  submit_n          int not null default 0,         -- 몇 번 접수했나 (2부터는 수정 접수)
  copy_status       text check (copy_status in ('queued', 'running', 'done', 'failed')),
  copy_gen          int,                            -- 몇 번째 접수를 복사했나
  copy_attempts     int not null default 0,
  copy_started_at   timestamptz,
  copy_running_since timestamptz,                   -- 엣지 함수가 지금 하고 있다 (둘이 같이 돌지 않게)
  copy_dest         text,                           -- 넣은 폴더 — 수정 접수 때 같은 폴더를 맞춘다
  copy_jpg          int,
  copy_raw          int,
  copy_moved        int,
  copy_missing      text[],
  copy_err          text,
  copy_at           timestamptz,
  -- 대표 시험용 (2026-12-17 대표 «예시로 셀렉할 수 있게») — 내가 SQL 로만 켠다.
  -- 켜져 있으면 복사는 /__연동시험__/ 아래로, 알림 제목 앞에 [시험], 복사 기록(dropbox_copy_log)에 안 남긴다
  demo              boolean not null default false
);
alter table public.select_state enable row level security;   -- 정책 없음 = anon·authenticated 는 직접 못 읽는다
revoke all on public.select_state from anon, authenticated;

-- 공유 폴더의 JPG 목록 (드롭박스에서 읽는 데 8초쯤 걸려 한 번 읽어 둔다)
create table if not exists private.select_files (
  booking_id uuid primary key,
  root       text not null,          -- 읽을 때의 공유 폴더 (dropbox_links.path) — 바뀌면 다시 읽는다
  files      text[] not null,        -- root 안 상대 경로, 정렬된 차례
  listed_at  timestamptz not null default now()
);

-- 기한 판정 — 날짜만 받아 계산한다 (시험에서 날짜를 바꿔 넣어 볼 수 있게)
create or replace function private.select_rule(p_wedding date, p_link_sent date, p_today date)
returns jsonb language sql immutable as $$
  select case
    when p_wedding >= date '2027-01-01' then jsonb_build_object(
      'new_rule', true, 'base', p_link_sent,
      'deadline', (p_link_sent + interval '6 months')::date,
      'fee', 10,
      'open', p_link_sent is not null and p_today <= (p_link_sent + interval '6 months')::date)
    else jsonb_build_object(
      'new_rule', false, 'base', p_wedding,
      'deadline', (p_wedding + interval '1 year')::date,
      'fee', 20,
      'open', p_wedding is not null and p_today <= (p_wedding + interval '1 year')::date)
  end
$$;

-- 앨범 권수 — 스페셜 1권 + 앨범 추가 옵션 권수 + 이벤트(짝꿍·후기) 보상으로 받은 앨범
create or replace function private.select_albums(p_booking_id uuid)
returns int language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare b public.bookings; n int := 0; it jsonb;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return 0; end if;
  if coalesce(b.package, '') like '스페셜%' then n := n + 1; end if;
  for it in select * from jsonb_array_elements(coalesce(public.booking_options_struct(b.id), '[]'::jsonb)) loop
    if coalesce(it->>'name', '') like '%앨범%' then n := n + coalesce((it->>'qty')::int, 1); end if;
  end loop;
  n := n + (select count(*) from public.event_buddy e
             where e.status = 'approved'
               and ((e.requester_id = p_booking_id and e.reward = '앨범') or (e.partner_id = p_booking_id and e.partner_reward = '앨범')));
  n := n + (select count(*) from public.event_review r where r.booking_id = p_booking_id and r.status = 'approved' and r.reward = '앨범');
  return n;
end $$;

-- 지금 이 예약의 셀렉 상태 — 화면도 엣지 함수도 이것 하나로 판정한다
--   state: none(예약 없음·취소) · wait(원본 아직) · nofolder(폴더를 모름 — 예전 방식으로) · open · closed(기한 지남) · done(접수함)
create or replace function private.select_ctx(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings; l public.dropbox_links; sent date; rule jsonb; st public.select_state; state text;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.status = '취소' then return jsonb_build_object('state', 'none'); end if;
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  select (min(o.created_at) at time zone 'Asia/Seoul')::date into sent
    from private.alimtalk_outbox o where o.booking_id = p_booking_id and o.template = 'E' and o.status = 'completed';
  if sent is null and l.booking_id is not null then sent := (l.created_at at time zone 'Asia/Seoul')::date; end if;
  rule := private.select_rule(b.wedding_date, sent, today);
  select * into st from public.select_state where booking_id = p_booking_id;
  state := case
    when not (coalesce(b.balance_paid, false) and b.download_link is not null) then 'wait'
    when st.submitted_at is not null then 'done'
    when l.booking_id is null then 'nofolder'
    when not (rule->>'open')::boolean then 'closed'
    else 'open' end;
  return jsonb_build_object('state', state, 'root', l.path, 'rule', rule,
    'wedding_date', b.wedding_date, 'albums', private.select_albums(p_booking_id),
    'picks', to_jsonb(coalesce(st.picks, '{}')), 'finals', to_jsonb(coalesce(st.finals, '{}')),
    'strength', st.strength, 'memo', st.memo, 'submitted_at', st.submitted_at, 'submit_n', coalesce(st.submit_n, 0),
    'can_edit', state = 'done' and l.booking_id is not null and (rule->>'open')::boolean);
end $$;

-- 목록 안의 사진인가 — 고르는 함수마다 쓴다
create or replace function private.select_files_of(p_booking_id uuid, p_root text)
returns text[] language sql stable security definer set search_path to 'private', 'pg_temp' as $$
  select f.files from private.select_files f where f.booking_id = p_booking_id and f.root is not distinct from p_root
$$;

-- ===== 신부 화면이 부르는 것 (anon) =====
create or replace function public.select_info(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if x->>'state' = 'none' then return null; end if;
  return jsonb_build_object(
    'state', x->>'state', 'wedding_date', x->'wedding_date',
    'new_rule', x->'rule'->'new_rule', 'deadline', x->'rule'->'deadline', 'fee', x->'rule'->'fee',
    'base_count', 40, 'unit', 5000, 'albums', x->'albums',
    'picks', x->'picks', 'finals', x->'finals', 'strength', x->'strength', 'memo', x->'memo',
    'submitted_at', x->'submitted_at', 'submit_n', x->'submit_n', 'can_edit', x->'can_edit');
end $$;

-- ♡ 장바구니 담기·빼기 — 바로 저장 (이어서 고를 수 있게). 빼면 최종에서도 빠진다
create or replace function public.select_toggle(p_booking_id uuid, p_key text, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); cur text[]; fin text[];
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if not (p_key = any (coalesce(private.select_files_of(p_booking_id, x->>'root'), '{}'))) then raise exception 'select_bad_key'; end if;
  insert into public.select_state (booking_id) values (p_booking_id) on conflict do nothing;
  select picks, finals into cur, fin from public.select_state where booking_id = p_booking_id for update;
  if p_on and not (p_key = any (cur)) then
    if cardinality(cur) >= 1000 then raise exception 'select_too_many'; end if;
    cur := cur || p_key;
  elsif not p_on then
    cur := array_remove(cur, p_key);
    fin := array_remove(fin, p_key);
  end if;
  update public.select_state set picks = cur, finals = fin, updated_at = now() where booking_id = p_booking_id;
  return jsonb_build_object('n', cardinality(cur), 'f', cardinality(fin));
end $$;

-- ✓ 최종 고르기·빼기 — 고르면 장바구니에도 들어간다. 빼도 장바구니에는 남는다
create or replace function public.select_final(p_booking_id uuid, p_key text, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); cur text[]; fin text[];
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if not (p_key = any (coalesce(private.select_files_of(p_booking_id, x->>'root'), '{}'))) then raise exception 'select_bad_key'; end if;
  insert into public.select_state (booking_id) values (p_booking_id) on conflict do nothing;
  select picks, finals into cur, fin from public.select_state where booking_id = p_booking_id for update;
  if p_on then
    if not (p_key = any (fin)) then
      if cardinality(fin) >= 400 then raise exception 'select_too_many'; end if;
      fin := fin || p_key;
    end if;
    if not (p_key = any (cur)) then
      if cardinality(cur) >= 1000 then raise exception 'select_too_many'; end if;
      cur := cur || p_key;
    end if;
  else
    fin := array_remove(fin, p_key);
  end if;
  update public.select_state set picks = cur, finals = fin, updated_at = now() where booking_id = p_booking_id;
  return jsonb_build_object('n', cardinality(cur), 'f', cardinality(fin));
end $$;

-- 여러 장 한꺼번에 장바구니로 (받은 파일을 끌어다 놓았을 때). p_final 이면 최종에도.
-- 목록에 없는 것은 조용히 빼고 넣은 수를 돌려준다
create or replace function public.select_add(p_booking_id uuid, p_keys text[], p_final boolean default false)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); files text[]; good text[]; cur text[]; fin text[]; added int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if coalesce(cardinality(p_keys), 0) > 1000 then raise exception 'select_too_many'; end if;
  files := coalesce(private.select_files_of(p_booking_id, x->>'root'), '{}');
  good := array(select distinct on (k) k from unnest(p_keys) with ordinality u(k, o) where k = any (files) order by k, o);
  insert into public.select_state (booking_id) values (p_booking_id) on conflict do nothing;
  select picks, finals into cur, fin from public.select_state where booking_id = p_booking_id for update;
  added := (select count(*) from unnest(good) g where not (g = any (cur)));
  cur := cur || array(select g from unnest(good) g where not (g = any (cur)));
  if cardinality(cur) > 1000 then raise exception 'select_too_many'; end if;
  if p_final then
    fin := fin || array(select g from unnest(good) g where not (g = any (fin)));
    if cardinality(fin) > 400 then raise exception 'select_too_many'; end if;
  end if;
  update public.select_state set picks = cur, finals = fin, updated_at = now() where booking_id = p_booking_id;
  return jsonb_build_object('added', added, 'found', cardinality(good), 'n', cardinality(cur), 'f', cardinality(fin));
end $$;

-- 보정 강도 · 메모 저장
create or replace function public.select_save(p_booking_id uuid, p_strength text, p_memo text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if p_strength is not null and p_strength not in ('강', '중', '약') then raise exception 'select_bad_strength'; end if;
  insert into public.select_state (booking_id, strength, memo, updated_at)
    values (p_booking_id, p_strength, nullif(left(btrim(coalesce(p_memo, '')), 1000), ''), now())
    on conflict (booking_id) do update set strength = excluded.strength, memo = excluded.memo, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 엣지 함수에 복사 일을 넘긴다 — 푸시와 같은 비밀 값(PUSH_SECRET)을 쓴다. 주소는 푸시 함수 옆자리
create or replace function private.select_job_fire(p_booking_id uuid)
returns bigint language plpgsql security definer set search_path to 'private', 'public', 'extensions', 'pg_temp' as $$
declare sec text; url text; req bigint;
begin
  select val into sec from private.solapi where key = 'push_secret';
  select val into url from private.solapi where key = 'push_url';
  if sec is null or url is null then return null; end if;
  url := regexp_replace(url, '/otb-push.*$', '/select-photos') || '?job=1';
  select net.http_post(
    url := url,
    body := jsonb_build_object('b', p_booking_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-select-secret', sec),
    timeout_milliseconds := 30000
  ) into req;
  return req;
exception when others then return null;
end $$;

-- 대표 알림에 쓰는 이름 한 줄
create or replace function private.select_who(p_booking_id uuid)
returns text language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce(nullif(btrim(b.bride_name), ''), b.contractor_name, '') || ' · ' || to_char(b.wedding_date, 'YY.MM.DD') || ' 예식'
    from public.bookings b where b.id = p_booking_id
$$;

-- 알림 제목 앞머리 — 시험용이면 [시험]
create or replace function private.select_tag(p_booking_id uuid)
returns text language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select case when coalesce((select s.demo from public.select_state s where s.booking_id = p_booking_id), false) then '[시험] ' else '' end
$$;

-- 접수 — 최종 40장 이상 · 보정 강도가 있어야 한다
create or replace function public.select_submit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); st public.select_state; n int; extra int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  select * into st from public.select_state where booking_id = p_booking_id for update;
  n := coalesce(cardinality(st.finals), 0);
  if n < 40 then raise exception 'select_too_few'; end if;
  if st.strength is null then raise exception 'select_no_strength'; end if;
  update public.select_state set submitted_at = now(), updated_at = now(), submit_n = submit_n + 1,
    copy_status = 'queued', copy_attempts = 0, copy_started_at = null, copy_err = null
   where booking_id = p_booking_id;
  extra := greatest(n - 40, 0);
  perform private.otb_push(private.select_tag(p_booking_id) || case when st.submit_n >= 1 then '✏️ 셀렉 수정 접수' else '💗 셀렉 접수' end,
    private.select_who(p_booking_id) || ' · ' || n || '장' || case when extra > 0 then ' (추가 ' || extra || '장)' else '' end
      || ' · 보정 ' || st.strength, '/admin#select', null);
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- 접수 수정 — 기한 안에서만. 고른 것은 그대로 두고 다시 고를 수 있게 연다 (대표에게 알림: 작업 들어가기 전에 아시게)
create or replace function public.select_edit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if not coalesce((x->>'can_edit')::boolean, false) then raise exception 'select_cannot_edit:%', x->>'state'; end if;
  update public.select_state set submitted_at = null, updated_at = now() where booking_id = p_booking_id;
  perform private.otb_push(private.select_tag(p_booking_id) || '✏️ 셀렉 수정 중', private.select_who(p_booking_id) || ' · 신부님이 접수를 고치고 있어요 (다시 접수하면 알려드려요)', '/admin#select', null);
  return jsonb_build_object('ok', true);
end $$;

-- ===== 엣지 함수(select-photos)가 부르는 것 (service_role 만) =====
-- 썸네일을 보여도 되는 때(open·done)만 폴더와 토큰을 준다.
-- p_from 을 주면 그 구간(0부터 p_n 장), p_idx 를 주면 그 번호들(0부터)의 경로도 같이 준다
create or replace function public.svc_select_ctx(p_booking_id uuid, p_from int default null, p_n int default null, p_idx int[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); f private.select_files; part text[];
begin
  if x->>'state' not in ('open', 'done') then return jsonb_build_object('ok', false, 'state', x->>'state'); end if;
  select * into f from private.select_files where booking_id = p_booking_id;
  if p_from is not null and f.booking_id is not null then
    part := f.files[greatest(p_from, 0) + 1 : greatest(p_from, 0) + least(greatest(coalesce(p_n, 24), 1), 20000)];
  elsif p_idx is not null and f.booking_id is not null then
    part := array(select f.files[i + 1] from unnest(p_idx[1:25]) with ordinality as u(i, o) order by o);
  end if;
  return jsonb_build_object('ok', true, 'state', x->>'state', 'root', x->>'root', 'token', private.dbx_token(),
    'listed_root', f.root, 'listed_at', f.listed_at, 'n', coalesce(cardinality(f.files), 0), 'paths', to_jsonb(part));
end $$;

create or replace function public.svc_select_files_put(p_booking_id uuid, p_root text, p_files text[])
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if x->>'state' not in ('open', 'done') or p_root is distinct from x->>'root' then raise exception 'select_closed'; end if;
  insert into private.select_files (booking_id, root, files, listed_at) values (p_booking_id, p_root, coalesce(p_files, '{}'), now())
    on conflict (booking_id) do update set root = excluded.root, files = excluded.files, listed_at = now();
  return jsonb_build_object('ok', true, 'n', cardinality(p_files));
end $$;

-- 복사 시작 — 접수돼 있고, 지금 다른 것이 돌고 있지 않고, 이번 접수를 아직 안 했을 때만.
-- 최종 사진은 사진 차례(목록 차례)로 준다. 전에 넣은 폴더가 있으면 dest 로 알려 같은 폴더를 맞추게 한다
create or replace function public.svc_select_job_start(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; f private.select_files; b public.bookings; l public.dropbox_links; fin text[];
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null or st.submitted_at is null then return jsonb_build_object('ok', false, 'why', 'not_submitted'); end if;
  if st.copy_running_since > now() - interval '10 minutes' then return jsonb_build_object('ok', false, 'why', 'running'); end if;
  if st.copy_status = 'done' and st.copy_gen = st.submit_n then return jsonb_build_object('ok', false, 'why', 'done'); end if;
  select * into b from public.bookings where id = p_booking_id;
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  if l.path is null or l.path not like '/온더브라이드 백업/%' then
    update public.select_state set copy_status = 'failed', copy_err = 'no_folder' where booking_id = p_booking_id;
    return jsonb_build_object('ok', false, 'why', 'no_folder');
  end if;
  select * into f from private.select_files where booking_id = p_booking_id;
  fin := array(select p from unnest(st.finals) with ordinality u(p, o)
               order by coalesce(array_position(f.files, p), 2147483647), o);
  update public.select_state set copy_status = 'running', copy_attempts = copy_attempts + 1,
    copy_started_at = now(), copy_running_since = now()
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true, 'gen', st.submit_n, 'root', l.path, 'token', private.dbx_token(), 'picks', to_jsonb(fin),
    'dest', st.copy_dest, 'wedding_date', b.wedding_date,
    'name', coalesce(nullif(btrim(b.bride_name), ''), nullif(btrim(b.contractor_name), ''), '신부님'),
    'strength', st.strength, 'memo', st.memo, 'submit_n', st.submit_n,
    'submitted_at', to_char(st.submitted_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
    'year', to_char(now() at time zone 'Asia/Seoul', 'YYYY'), 'demo', st.demo);
end $$;

-- 복사 끝 — 결과를 적는다. 그사이 다시 접수됐으면(gen 이 지났으면) 한 번 더 넘긴다. 잘못됐으면 대표에게 알린다
create or replace function public.svc_select_job_done(p_booking_id uuid, p_gen int, p_ok boolean, p_dest text,
  p_jpg int, p_raw int, p_moved int, p_missing text[], p_err text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; stale boolean;
begin
  select * into st from public.select_state where booking_id = p_booking_id for update;
  if st.booking_id is null then return jsonb_build_object('ok', false); end if;
  stale := st.submitted_at is not null and p_gen is distinct from st.submit_n;
  if p_ok then
    update public.select_state set copy_running_since = null, copy_dest = p_dest, copy_jpg = p_jpg, copy_raw = p_raw,
      copy_moved = p_moved, copy_missing = coalesce(p_missing, '{}'), copy_err = null, copy_at = now(), copy_gen = p_gen,
      copy_status = case when stale then 'queued' else 'done' end,
      copy_attempts = case when stale then 0 else copy_attempts end
     where booking_id = p_booking_id;
    if not st.demo then   -- 시험용은 「최근에 복사한 것」에 안 남긴다
      insert into public.dropbox_copy_log (booking_id, dest, n_files, n_uploaded) values (p_booking_id, p_dest, coalesce(p_raw, 0), coalesce(p_jpg, 0));
    end if;
    if not stale and coalesce(cardinality(p_missing), 0) > 0 then
      perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 — 못 찾은 파일', private.select_who(p_booking_id) || ' · ' || cardinality(p_missing)
        || '개를 못 찾았어요 (관리자 셀렉 탭)', '/admin#select', null);
    end if;
    if stale then perform private.select_job_fire(p_booking_id); end if;
  else
    update public.select_state set copy_running_since = null, copy_err = left(coalesce(p_err, '?'), 300),
      copy_status = case when stale then 'queued' when st.copy_attempts >= 3 then 'failed' else 'queued' end,
      copy_attempts = case when stale then 0 else copy_attempts end
     where booking_id = p_booking_id;
    if not stale and st.copy_attempts >= 3 then
      perform private.otb_push(private.select_tag(p_booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(p_booking_id) || ' · 관리자 셀렉 탭에서 「다시 복사」를 눌러 주세요', '/admin#select', null);
    end if;
  end if;
  return jsonb_build_object('ok', true, 'stale', stale);
end $$;

-- 10분마다: 넘긴 일이 안 끝났으면 다시 넘긴다 (세 번까지)
create or replace function private.select_job_retry()
returns int language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare r record; n int := 0;
begin
  for r in select booking_id, copy_attempts from public.select_state
            where submitted_at is not null
              and ((copy_status = 'queued' and coalesce(copy_started_at, submitted_at) < now() - interval '3 minutes')
                or (copy_status = 'running' and copy_running_since < now() - interval '10 minutes'))
  loop
    if r.copy_attempts >= 3 then
      update public.select_state set copy_status = 'failed', copy_running_since = null, copy_err = coalesce(copy_err, 'timeout')
       where booking_id = r.booking_id;
      perform private.otb_push(private.select_tag(r.booking_id) || '⚠ 셀렉 복사 안 됨', private.select_who(r.booking_id) || ' · 관리자 셀렉 탭에서 「다시 복사」를 눌러 주세요', '/admin#select', null);
    else
      perform private.select_job_fire(r.booking_id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ===== 관리자 =====
create or replace function public.admin_select_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'sort') desc) from (
    select jsonb_build_object(
      'id', s.booking_id, 'name', coalesce(nullif(b.bride_name, ''), b.contractor_name), 'day', b.wedding_date,
      'cart', cardinality(s.picks), 'n', cardinality(s.finals), 'strength', s.strength, 'memo', s.memo,
      'submitted_at', s.submitted_at, 'submit_n', s.submit_n, 'updated_at', s.updated_at,
      'copy_status', s.copy_status, 'copy_dest', s.copy_dest, 'copy_jpg', s.copy_jpg, 'copy_raw', s.copy_raw,
      'copy_moved', s.copy_moved, 'copy_missing', s.copy_missing, 'copy_err', s.copy_err, 'copy_at', s.copy_at,
      'demo', s.demo, 'sort', coalesce(s.submitted_at, s.updated_at)) x
    from public.select_state s join public.bookings b on b.id = s.booking_id
    where s.submitted_at is not null or s.submit_n > 0 or cardinality(s.picks) > 0
    order by coalesce(s.submitted_at, s.updated_at) desc limit 60) q), '[]'::jsonb);
end $$;

create or replace function public.admin_select_recopy(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.select_state set copy_status = 'queued', copy_attempts = 0, copy_started_at = null,
    copy_running_since = null, copy_err = null, copy_gen = null
   where booking_id = p_booking_id and submitted_at is not null;
  if not found then raise exception '접수된 셀렉이 없습니다'; end if;
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true);
end $$;

-- 접수 되돌리기 (관리자) — 기한과 상관없이 다시 고를 수 있게 연다. 이미 복사된 폴더는 건드리지 않는다
create or replace function public.admin_select_reopen(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update public.select_state set submitted_at = null, updated_at = now() where booking_id = p_booking_id and submitted_at is not null;
  if not found then raise exception '접수된 셀렉이 없습니다'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- ===== 권한 =====
revoke all on function private.select_rule(date, date, date) from public, anon, authenticated;
revoke all on function private.select_albums(uuid) from public, anon, authenticated;
revoke all on function private.select_ctx(uuid) from public, anon, authenticated;
revoke all on function private.select_files_of(uuid, text) from public, anon, authenticated;
revoke all on function private.select_job_fire(uuid) from public, anon, authenticated;
revoke all on function private.select_who(uuid) from public, anon, authenticated;
revoke all on function private.select_tag(uuid) from public, anon, authenticated;
revoke all on function private.select_job_retry() from public, anon, authenticated;
revoke all on function public.select_info(uuid) from public;
revoke all on function public.select_toggle(uuid, text, boolean) from public;
revoke all on function public.select_final(uuid, text, boolean) from public;
revoke all on function public.select_add(uuid, text[], boolean) from public;
revoke all on function public.select_save(uuid, text, text) from public;
revoke all on function public.select_submit(uuid) from public;
revoke all on function public.select_edit(uuid) from public;
grant execute on function public.select_info(uuid) to anon, authenticated;
grant execute on function public.select_toggle(uuid, text, boolean) to anon, authenticated;
grant execute on function public.select_final(uuid, text, boolean) to anon, authenticated;
grant execute on function public.select_add(uuid, text[], boolean) to anon, authenticated;
grant execute on function public.select_save(uuid, text, text) to anon, authenticated;
grant execute on function public.select_submit(uuid) to anon, authenticated;
grant execute on function public.select_edit(uuid) to anon, authenticated;
revoke all on function public.svc_select_ctx(uuid, int, int, int[]) from public, anon, authenticated;
revoke all on function public.svc_select_files_put(uuid, text, text[]) from public, anon, authenticated;
revoke all on function public.svc_select_job_start(uuid) from public, anon, authenticated;
revoke all on function public.svc_select_job_done(uuid, int, boolean, text, int, int, int, text[], text) from public, anon, authenticated;
grant execute on function public.svc_select_ctx(uuid, int, int, int[]) to service_role;
grant execute on function public.svc_select_files_put(uuid, text, text[]) to service_role;
grant execute on function public.svc_select_job_start(uuid) to service_role;
grant execute on function public.svc_select_job_done(uuid, int, boolean, text, int, int, int, text[], text) to service_role;
revoke all on function public.admin_select_list() from public, anon;
revoke all on function public.admin_select_recopy(uuid) from public, anon;
revoke all on function public.admin_select_reopen(uuid) from public, anon;
grant execute on function public.admin_select_list() to authenticated;
grant execute on function public.admin_select_recopy(uuid) to authenticated;
grant execute on function public.admin_select_reopen(uuid) to authenticated;

-- 10분마다 다시 넘기기
select cron.unschedule(jobid) from cron.job where jobname = 'otb-select-copy-retry';
select cron.schedule('otb-select-copy-retry', '*/10 * * * *', 'select private.select_job_retry()');
