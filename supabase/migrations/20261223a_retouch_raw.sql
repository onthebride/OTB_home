-- 보정 작업에 「RAW 찾기」 로 올린 셀렉도 넣는다
-- (대표 2026-12-23 «우리 자동으로 올라간 목록들 보정 작업에 넣을 수 있어?» → «들어간것중에 아직 시작한게 없거든 /
--  올라간 날짜 기준으로 납품 마감일 잴 수 있나?»)
--
-- 폴더 하나 = 한 줄. 목록은 public.dropbox_copy_log(관리자 「RAW 찾기」 가 남기는 기록)에서 그때그때 만든다 —
-- 새로 RAW 찾기를 하면 저절로 들어온다. 상태(기다림 · 작업 중 · 작업 끝)만 private.retouch_raw 에 적는다 (없으면 기다림).
-- 마감은 화면에서 잰다: 그 폴더에 처음 올린 때(first_at) + 130일.
-- 빼는 것: 시험 폴더(이름에 __) · 웹 셀렉 폴더(select_state.copy_dest — 그쪽은 private.retouch 로 이미 보정 작업에 있다) ·
--          취소된 예약에 이어진 폴더.
-- 신부에게 보내기 · 수정 요청 · 최종 승인은 웹 셀렉(27년 예식)만 — 이 줄들은 작업 시작 · 작업 끝 · 셀렉 파일 받기뿐.
-- ⚠ 예약(bookings)·배정은 안 건드린다. dropbox_copy_log 도 읽기만 한다.

create table if not exists private.retouch_raw (
  folder text primary key,             -- dropbox_copy_log.dest 그대로 ('/YYYY 자동셀렉/…')
  status text not null default 'wait' check (status in ('wait', 'working', 'done')),
  started_at timestamptz,
  done_at timestamptz,
  updated_at timestamptz not null default now()
);
revoke all on private.retouch_raw from public, anon, authenticated;

-- 폴더 이름 앞 「YYMMDD-」 (번호 「NNNN. 」 가 앞에 붙기도 한다) → 예식일. 날짜가 아니면 null
create or replace function private.raw_folder_day(p_seg text)
returns date language plpgsql immutable set search_path to 'pg_temp' as $$
declare s text := substring(p_seg from '^(?:[0-9]{4}\. )?([0-9]{6})-');
begin
  if s is null then return null; end if;
  return make_date(2000 + substr(s, 1, 2)::int, substr(s, 3, 2)::int, substr(s, 5, 2)::int);
exception when others then return null;
end $$;
revoke all on function private.raw_folder_day(text) from public, anon, authenticated;

-- RAW 찾기 셀렉이 맞는 폴더인가 — 셀렉 폴더 두 곳 바로 아래 · 시험 아님 · 웹 셀렉 아님 · 기록에 있음
create or replace function private.raw_folder_ok(p_folder text)
returns boolean language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select p_folder ~ '^/[0-9]{4} (자동셀렉|셀렉파일)/[^/]+$'
     and p_folder !~ '__'
     and p_folder !~ ' 웹셀렉$'
     and not exists (select 1 from public.select_state s where s.copy_dest = p_folder)
     and exists (select 1 from public.dropbox_copy_log l where l.dest = p_folder)
$$;
revoke all on function private.raw_folder_ok(text) from public, anon, authenticated;

create or replace function public.admin_retouch_raw_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'first_at')) from (
    select jsonb_build_object(
      'folder', g.dest,
      'booking_id', g.booking_id,
      -- 이름: 예약이 이어져 있으면 예약의 신부(없으면 계약자), 아니면 폴더 이름에서 앞 번호·날짜를 뗀 것.
      -- 신부가 보낸 폴더 이름 앞에도 날짜가 또 붙어 있는 일이 많다 (「250824_」 「25.10.25 」 「20251011」) — 그것도 뗀다
      'name', coalesce(nullif(b.bride_name, ''), nullif(b.contractor_name, ''),
                       nullif(regexp_replace(regexp_replace(g.seg, '^([0-9]{4}\. )?[0-9]{6}-', ''),
                                             '^(20)?[0-9]{2}\.?[0-9]{2}\.?[0-9]{2}[ _.-]*', ''), ''), g.seg),
      'day', coalesce(b.wedding_date, private.raw_folder_day(g.seg)),
      'first_at', g.first_at, 'last_at', g.last_at, 'batches', g.n,
      'jpg', g.jpg, 'raw', g.raw,
      'status', coalesce(r.status, 'wait'), 'started_at', r.started_at, 'done_at', r.done_at) x
    from (select l.dest, split_part(l.dest, '/', 3) seg, min(l.created_at) first_at, max(l.created_at) last_at, count(*) n,
                 coalesce(sum(l.n_uploaded), 0) jpg, coalesce(sum(l.n_files), 0) raw,
                 (array_agg(l.booking_id order by l.created_at) filter (where l.booking_id is not null))[1] booking_id
            from public.dropbox_copy_log l
           where l.dest ~ '^/[0-9]{4} (자동셀렉|셀렉파일)/[^/]+$'
             and l.dest !~ '__'
             and l.dest !~ ' 웹셀렉$'
             and not exists (select 1 from public.select_state s where s.copy_dest = l.dest)
           group by l.dest) g
    left join public.bookings b on b.id = g.booking_id
    left join private.retouch_raw r on r.folder = g.dest
    where b.id is null or b.status <> '취소') q), '[]'::jsonb);
end $$;

-- 작업 시작(working) · 작업 멈춤(wait) · 작업 끝(done) · 되돌리기(wait)
create or replace function public.admin_retouch_raw_status(p_folder text, p_status text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_status is null or p_status not in ('wait', 'working', 'done') then raise exception 'bad_status'; end if;
  if not private.raw_folder_ok(p_folder) then raise exception 'no_folder'; end if;
  insert into private.retouch_raw (folder, status, started_at, done_at, updated_at)
  values (p_folder, p_status, case when p_status = 'working' then now() end, case when p_status = 'done' then now() end, now())
  on conflict (folder) do update set
    status = excluded.status,
    started_at = case when excluded.status = 'working' then coalesce(private.retouch_raw.started_at, now()) else private.retouch_raw.started_at end,
    done_at = case when excluded.status = 'done' then now() end,
    updated_at = now();
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- 셀렉 파일 받기 — 그 폴더 공유 링크 요청 (응답은 웹 셀렉과 같은 admin_retouch_link_res)
create or replace function public.admin_retouch_raw_link_req(p_folder text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; req bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not private.raw_folder_ok(p_folder) then raise exception 'no_folder'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    body := jsonb_build_object('path', p_folder, 'settings', jsonb_build_object('access', 'viewer', 'allow_download', true)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  return jsonb_build_object('req', req);
end $$;

do $$ declare f text; begin
  foreach f in array array['admin_retouch_raw_list()', 'admin_retouch_raw_status(text,text)', 'admin_retouch_raw_link_req(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
