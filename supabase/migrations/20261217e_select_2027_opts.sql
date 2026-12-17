-- 웹 셀렉 — 2027년 예식부터 · 접수 때 빠른 작업 · 앨범 추가 (2026-12-17 대표 3619)
--
-- ① «26년은 이미 지금처럼 안내가 다 갔으니까 27년도 신부부터»
--    → 2026년 이전 예식은 state 'old' (셀렉 화면 대신 「셀렉 안내대로」). 예외는 private.select_allow 에 넣은 예약만
--      (대표 시험 링크 · 시험). 예외 목록은 「돌리는 도구」 로만 넣는다 — 예약 id 는 그 신부 페이지 열쇠라 저장소에 안 적는다
-- ② «셀렉에 빠른작업 옵션을 넣자 체크 박스로 체크 하고 입금하라고 계좌 안내 / 체크 하면 순서를 앞으로 자동으로
--    / 추가 페이지로 접수하면 위에 가격이랑 계좌번호 / 이대로 앨범 추가 옵션도 같이»
--    → private.select_opts (빠른 작업 · 앨범 추가 권수 · 추가 사진도 앨범에) — select_state 에 칸을 더하면
--      alter table 이 표를 잠가 고르는 것이 멈춰서 따로 둔다. 값은 select_info 로 돌려주고 select_opts_save 로 적는다.
--      가격은 여기 한 곳(private.select_prices)에서 — 화면·알림·관리자가 같은 수를 쓴다
-- ⚠ 예약(bookings)은 읽기만 한다.

create table if not exists private.select_allow (   -- 2026년 이전 예식인데도 웹 셀렉을 여는 예약 (시험)
  booking_id uuid primary key,
  why        text,
  at         timestamptz not null default now()
);

create table if not exists private.select_opts (
  booking_id   uuid primary key,
  fast         boolean not null default false,          -- ⚡ 빠른 작업 — 작업 순서 맨 앞
  fast_paid_at timestamptz,                              -- 관리자가 입금 확인 (보정 작업 단계에서 쓴다)
  albums_add   int not null default 0 check (albums_add between 0 and 10),   -- 앨범 추가 권수
  album_pages  boolean not null default true,           -- 40장 넘는 사진도 앨범에 넣기 (페이지 추가비)
  updated_at   timestamptz not null default now()
);

create or replace function private.select_prices()
returns jsonb language sql immutable as $$
  select jsonb_build_object('unit', 5000, 'fast', 100000, 'album', 50000, 'base', 40)
$$;

create or replace function private.select_ctx(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare b public.bookings; l public.dropbox_links; sent date; rule jsonb; st public.select_state; o private.select_opts; state text;
  today date := (now() at time zone 'Asia/Seoul')::date; allow boolean;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.status = '취소' then return jsonb_build_object('state', 'none'); end if;
  allow := b.wedding_date >= date '2027-01-01' or exists (select 1 from private.select_allow a where a.booking_id = p_booking_id);
  select * into l from public.dropbox_links where booking_id = p_booking_id order by created_at desc limit 1;
  select (min(ob.created_at) at time zone 'Asia/Seoul')::date into sent
    from private.alimtalk_outbox ob where ob.booking_id = p_booking_id and ob.template = 'E' and ob.status = 'completed';
  if sent is null and l.booking_id is not null then sent := (l.created_at at time zone 'Asia/Seoul')::date; end if;
  rule := private.select_rule(b.wedding_date, sent, today);
  select * into st from public.select_state where booking_id = p_booking_id;
  select * into o from private.select_opts where booking_id = p_booking_id;
  state := case
    when not allow then 'old'
    when not (coalesce(b.balance_paid, false) and b.download_link is not null) then 'wait'
    when st.submitted_at is not null then 'done'
    when l.booking_id is null then 'nofolder'
    when not (rule->>'open')::boolean then 'closed'
    else 'open' end;
  return jsonb_build_object('state', state, 'root', case when allow then l.path end, 'rule', rule,
    'wedding_date', b.wedding_date, 'albums', private.select_albums(p_booking_id),
    'picks', to_jsonb(coalesce(st.picks, '{}')), 'finals', to_jsonb(coalesce(st.finals, '{}')),
    'strength', st.strength, 'memo', st.memo, 'submitted_at', st.submitted_at, 'submit_n', coalesce(st.submit_n, 0),
    'fast', coalesce(o.fast, false), 'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true),
    'can_edit', state = 'done' and l.booking_id is not null and (rule->>'open')::boolean);
end $$;

create or replace function public.select_info(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); pr jsonb := private.select_prices();
begin
  if x->>'state' = 'none' then return null; end if;
  if x->>'state' = 'old' then return jsonb_build_object('state', 'old'); end if;
  return jsonb_build_object(
    'state', x->>'state', 'wedding_date', x->'wedding_date',
    'new_rule', x->'rule'->'new_rule', 'deadline', x->'rule'->'deadline', 'fee', x->'rule'->'fee',
    'base_count', pr->'base', 'unit', pr->'unit', 'fast_fee', pr->'fast', 'album_fee', pr->'album', 'albums', x->'albums',
    'picks', x->'picks', 'finals', x->'finals', 'strength', x->'strength', 'memo', x->'memo',
    'fast', x->'fast', 'albums_add', x->'albums_add', 'album_pages', x->'album_pages',
    'submitted_at', x->'submitted_at', 'submit_n', x->'submit_n', 'can_edit', x->'can_edit');
end $$;

-- 접수 창의 고르기 — 열려 있을 때만
create or replace function public.select_opts_save(p_booking_id uuid, p_fast boolean, p_albums_add int, p_album_pages boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id);
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if p_albums_add is null or p_albums_add < 0 or p_albums_add > 10 then raise exception 'select_bad_albums'; end if;
  insert into private.select_opts (booking_id, fast, albums_add, album_pages, updated_at)
    values (p_booking_id, coalesce(p_fast, false), p_albums_add, coalesce(p_album_pages, true), now())
    on conflict (booking_id) do update set fast = excluded.fast, albums_add = excluded.albums_add,
      album_pages = excluded.album_pages, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 접수 — 20261217c 그대로 + 알림에 ⚡ 빠른 작업 · 앨범 추가
create or replace function public.select_submit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); st public.select_state; o private.select_opts; n int; extra int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  select * into st from public.select_state where booking_id = p_booking_id for update;
  select * into o from private.select_opts where booking_id = p_booking_id;
  n := coalesce(cardinality(st.picks), 0);
  if n < 40 then raise exception 'select_too_few'; end if;
  if n > 400 then raise exception 'select_too_many'; end if;
  if st.strength is null then raise exception 'select_no_strength'; end if;
  update public.select_state set finals = picks, submitted_at = now(), updated_at = now(), submit_n = submit_n + 1,
    copy_status = 'queued', copy_attempts = 0, copy_started_at = null, copy_err = null
   where booking_id = p_booking_id;
  extra := greatest(n - 40, 0);
  perform private.otb_push(private.select_tag(p_booking_id) || case when st.submit_n >= 1 then '✏️ 셀렉 수정 접수' else '💗 셀렉 접수' end,
    private.select_who(p_booking_id) || ' · ' || n || '장' || case when extra > 0 then ' (추가 ' || extra || '장)' else '' end
      || ' · 보정 ' || st.strength
      || case when coalesce(o.fast, false) then ' · ⚡ 빠른 작업' else '' end
      || case when coalesce(o.albums_add, 0) > 0 then ' · 앨범 +' || o.albums_add || '권' else '' end, '/admin#select', null);
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- 복사 일 시작 — 20261217d 그대로 + 셀렉정보.txt 에 적을 빠른 작업 · 앨범 추가
create or replace function public.svc_select_job_start(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare st public.select_state; f private.select_files; b public.bookings; l public.dropbox_links; o private.select_opts; fin text[];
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
  select * into o from private.select_opts where booking_id = p_booking_id;
  fin := array(select p from unnest(st.finals) with ordinality u(p, o2)
               order by coalesce(array_position(f.files, p), 2147483647), o2);
  update public.select_state set copy_status = 'running', copy_attempts = copy_attempts + 1,
    copy_started_at = now(), copy_running_since = now()
   where booking_id = p_booking_id;
  return jsonb_build_object('ok', true, 'gen', st.submit_n, 'root', l.path, 'token', private.dbx_token(), 'picks', to_jsonb(fin),
    'dest', st.copy_dest, 'job', (select j.job from private.select_jobs j where j.booking_id = p_booking_id), 'wedding_date', b.wedding_date,
    'name', coalesce(nullif(btrim(b.bride_name), ''), nullif(btrim(b.contractor_name), ''), '신부님'),
    'strength', st.strength, 'memo', st.memo, 'submit_n', st.submit_n,
    'submitted_at', to_char(st.submitted_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
    'year', to_char(now() at time zone 'Asia/Seoul', 'YYYY'), 'demo', st.demo,
    'fast', coalesce(o.fast, false), 'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true),
    'albums', private.select_albums(p_booking_id));
end $$;

-- 관리자 목록 — 20261217a 그대로 + 빠른 작업 · 앨범 추가 (보정 작업 차례에 쓴다)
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
      'demo', s.demo, 'fast', coalesce(o.fast, false), 'fast_paid_at', o.fast_paid_at,
      'albums_add', coalesce(o.albums_add, 0), 'album_pages', coalesce(o.album_pages, true), 'albums', private.select_albums(s.booking_id),
      'sort', coalesce(s.submitted_at, s.updated_at)) x
    from public.select_state s join public.bookings b on b.id = s.booking_id
    left join private.select_opts o on o.booking_id = s.booking_id
    where s.submitted_at is not null or s.submit_n > 0 or cardinality(s.picks) > 0
    order by coalesce(s.submitted_at, s.updated_at) desc limit 60) q), '[]'::jsonb);
end $$;

revoke all on function public.select_opts_save(uuid, boolean, int, boolean) from public;
grant execute on function public.select_opts_save(uuid, boolean, int, boolean) to anon, authenticated;
revoke all on function private.select_prices() from public, anon, authenticated;
