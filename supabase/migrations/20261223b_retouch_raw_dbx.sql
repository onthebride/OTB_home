-- 보정 작업 RAW 찾기 셀렉 — 기록(dropbox_copy_log)이 아니라 드롭박스 「YYYY 자동셀렉」 폴더를 그대로 따른다
-- (대표 2026-12-23 4059 «보정작업에 ○○○부터 ○○○ 자동셀렉 목록에 없어 / 그리고 셀렉 파일 받기가 안되네»)
--
-- 20261223a 는 기록의 폴더 길로 줄을 만들었다. 그 뒤 대표가 드롭박스에서 폴더 이름을 바꾸거나(앞에 번호) 옮긴 것이
-- 28개 있어 「셀렉 파일 받기」 가 path/not_found 로 안 됐고, 지금은 없는 「2026 셀렉파일」 줄 4개가 맨 위에 떠 있었다.
-- 이제:
--   · 줄 = 지금 드롭박스 「/YYYY 자동셀렉」 바로 아래 폴더 (10분마다 맞춤 — cron otb-raw-sync, pg_net list_folder)
--   · 폴더는 드롭박스 폴더 id 로 붙잡는다 — 이름을 바꾸거나 옮겨도 같은 줄 · 상태도 그대로
--   · 받기 링크도 id 로 만든다 (이름이 바뀐 직후여도 받아진다)
--   · 올라간 날(마감 기준) = 짝지은 기록의 처음 복사한 때. 기록이 없으면 폴더 안 파일이 처음 올라간 때(server_modified)
--   · 짝짓기: 같은 길 → 아니면 이름 열쇠(앞 「NNNN.」·「YYMMDD-」 떼고 띄어쓰기·밑줄 무시)가 같은 기록 폴더가 하나뿐일 때
--   · 폴더가 자동셀렉에서 사라지면 줄도 빠진다 (gone_at — 지우지 않음, 상태는 남는다)
-- ⚠ 예약·배정은 안 건드린다. dropbox_copy_log 는 읽기만. 드롭박스에는 읽기(list_folder)와 받기 링크만.

-- 상태 표를 폴더 id 로 다시 만든다 — 20261223a 표는 비어 있어야 한다 (상태가 하나라도 적혔으면 멈춘다)
do $$ begin
  if to_regclass('private.retouch_raw') is not null and exists (select 1 from private.retouch_raw) then
    raise exception 'private.retouch_raw 에 상태가 있다 — 옮기는 길을 따로 만들어야 한다';
  end if;
end $$;
drop function if exists public.admin_retouch_raw_status(text, text);
drop function if exists public.admin_retouch_raw_link_req(text);
drop function if exists private.raw_folder_ok(text);
drop table if exists private.retouch_raw;

create table private.raw_folders (
  dbx_id text primary key,          -- 드롭박스 폴더 id ('id:…') — 이름을 바꾸거나 옮겨도 그대로
  path text not null,               -- 지금 길 (path_display)
  name text not null,               -- 지금 이름
  first_at timestamptz,             -- 올라간 날 (마감 기준)
  booking_id uuid,                  -- 짝지은 기록에 예약이 있으면
  log_dest text,                    -- 짝지은 기록의 길
  seen_at timestamptz not null default now(),
  gone_at timestamptz               -- 자동셀렉에서 사라진 때 (다시 보이면 null)
);
revoke all on private.raw_folders from public, anon, authenticated;

create table private.retouch_raw (
  dbx_id text primary key,
  status text not null default 'wait' check (status in ('wait', 'working', 'done')),
  started_at timestamptz,
  done_at timestamptz,
  updated_at timestamptz not null default now()
);
revoke all on private.retouch_raw from public, anon, authenticated;

-- 드롭박스에 보낸 읽기 요청 (pg_net) — 다음 번에 답을 거둔다
create table private.raw_sync (
  req bigint primary key,
  kind text not null check (kind in ('top', 'files')),
  top text,                         -- kind=top : '/2026 자동셀렉'
  dbx_id text,                      -- kind=files: 올라간 날을 잴 폴더
  fired_at timestamptz not null default now(),
  done_at timestamptz,
  result text
);
revoke all on private.raw_sync from public, anon, authenticated;

-- 이름 열쇠 — 앞 「NNNN.」 번호 · 「YYMMDD-」 · 띄어쓰기·밑줄을 떼고 NFC·소문자
create or replace function private.raw_key(p text)
returns text language sql immutable set search_path to 'pg_temp' as $$
  select regexp_replace(regexp_replace(regexp_replace(lower(normalize(coalesce(p, ''), NFC)),
    '^[0-9]{4}\.\s*', ''), '^[0-9]{6}-', ''), '[\s_]+', '', 'g')
$$;

-- 폴더 이름 → 예식일. 「(NNNN. )YYMMDD-」 · 이름 안의 「YYYY.MM.DD」 · 「(NNNN. )YYMMDD 」 차례로. 못 읽으면 null
create or replace function private.raw_folder_day(p_seg text)
returns date language plpgsql immutable set search_path to 'pg_temp' as $$
declare s text; m text[];
begin
  s := substring(p_seg from '^(?:[0-9]{4}\.\s*)?([0-9]{6})-');
  if s is not null then return make_date(2000 + substr(s, 1, 2)::int, substr(s, 3, 2)::int, substr(s, 5, 2)::int); end if;
  m := regexp_match(p_seg, '(20[0-9]{2})[.\-_ ]?([01][0-9])[.\-_ ]?([0-3][0-9])');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  s := substring(p_seg from '^(?:[0-9]{4}\.\s*)?([0-9]{6})(?![0-9])');
  if s is not null then return make_date(2000 + substr(s, 1, 2)::int, substr(s, 3, 2)::int, substr(s, 5, 2)::int); end if;
  return null;
exception when others then return null;
end $$;

-- 폴더 이름 → 보이는 이름. 앞 번호·날짜와 신부가 붙인 날짜를 뗀다 (다 떼서 비면 원래 이름)
create or replace function private.raw_folder_name(p text)
returns text language sql immutable set search_path to 'pg_temp' as $$
  select coalesce(nullif(regexp_replace(regexp_replace(regexp_replace(p,
    '^[0-9]{4}\.\s*', ''), '^[0-9]{6}-', ''), '^(20)?[0-9]{2}[.\-_]?[0-9]{2}[.\-_]?[0-9]{2}[ _.\-]*', ''), ''), p)
$$;

create or replace function private.raw_tops()
returns text[] language sql stable set search_path to 'pg_temp' as $$
  select array_agg('/' || y || ' 자동셀렉' order by y)
    from generate_series(2026, extract(year from now() at time zone 'Asia/Seoul')::int + 1) y
$$;

-- 새로 본 폴더에 기록을 짝짓는다 (올라간 날 · 예약)
create or replace function private.raw_match()
returns int language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare f record; d text; k int; n int := 0;
begin
  for f in select * from private.raw_folders where log_dest is null and gone_at is null loop
    select min(l.dest) into d from public.dropbox_copy_log l where normalize(lower(l.dest), NFC) = normalize(lower(f.path), NFC);
    if d is null then
      select min(l.dest), count(distinct l.dest) into d, k from public.dropbox_copy_log l
       where l.dest ~ '^/[0-9]{4} 자동셀렉/[^/]+$' and private.raw_key(split_part(l.dest, '/', 3)) = private.raw_key(f.name);
      if k > 1 then d := null; end if;   -- 같은 열쇠 기록이 둘 이상이면 고르지 않는다 (파일 올린 때로 잰다)
    end if;
    if d is not null then
      update private.raw_folders set log_dest = d,
        first_at = coalesce(first_at, (select min(l.created_at) from public.dropbox_copy_log l where l.dest = d)),
        booking_id = coalesce(booking_id, (select (array_agg(l.booking_id order by l.created_at) filter (where l.booking_id is not null))[1]
                                             from public.dropbox_copy_log l where l.dest = d))
       where dbx_id = f.dbx_id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 드롭박스에 읽기 요청을 보낸다 — 자동셀렉 맨 위 폴더들 + 올라간 날을 아직 모르는 폴더(파일 목록)
create or replace function private.raw_sync_fire()
returns int language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; t text; req bigint; f record; n int := 0;
begin
  tok := private.dbx_token();
  if tok is null then return 0; end if;
  if not exists (select 1 from private.raw_sync where kind = 'top' and done_at is null and fired_at > now() - interval '5 minutes') then
    foreach t in array private.raw_tops() loop
      select net.http_post(url := 'https://api.dropboxapi.com/2/files/list_folder',
        body := jsonb_build_object('path', t, 'limit', 2000),
        headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
      insert into private.raw_sync (req, kind, top) values (req, 'top', t);
      n := n + 1;
    end loop;
  end if;
  for f in select r.dbx_id from private.raw_folders r
            where r.first_at is null and r.gone_at is null
              and not exists (select 1 from private.raw_sync s where s.kind = 'files' and s.dbx_id = r.dbx_id and s.done_at is null)
            limit 20 loop
    select net.http_post(url := 'https://api.dropboxapi.com/2/files/list_folder',
      body := jsonb_build_object('path', f.dbx_id, 'limit', 2000),
      headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
    insert into private.raw_sync (req, kind, dbx_id) values (req, 'files', f.dbx_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- 받은 답을 거둔다 — 폴더 목록을 맞추고(새 것 넣고 · 이름 바뀐 것 고치고 · 없어진 것 gone) 올라간 날을 적는다
create or replace function private.raw_sync_collect()
returns int language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare s record; st int; body jsonb; e jsonb; ids text[]; n int := 0;
begin
  for s in select * from private.raw_sync where done_at is null order by fired_at loop
    select r.status_code, case when r.content ~ '^\s*\{' then r.content::jsonb end into st, body from net._http_response r where r.id = s.req;
    if st is null then
      if s.fired_at < now() - interval '30 minutes' then update private.raw_sync set done_at = now(), result = 'lost' where req = s.req; end if;
      continue;
    end if;
    if s.kind = 'top' then
      if st = 200 and body ? 'entries' then
        ids := '{}';
        for e in select * from jsonb_array_elements(body->'entries') loop
          if e->>'.tag' = 'folder' then
            ids := ids || (e->>'id');
            insert into private.raw_folders (dbx_id, path, name, seen_at, gone_at)
            values (e->>'id', e->>'path_display', e->>'name', now(), null)
            on conflict (dbx_id) do update set path = excluded.path, name = excluded.name, seen_at = now(), gone_at = null;
          end if;
        end loop;
        if not coalesce((body->>'has_more')::boolean, false) then
          update private.raw_folders set gone_at = now()
           where gone_at is null and normalize(lower(path), NFC) like normalize(lower(s.top), NFC) || '/%' and not (dbx_id = any(ids));
        end if;
        perform private.raw_match();
        update private.raw_sync set done_at = now(), result = 'ok ' || coalesce(array_length(ids, 1), 0) where req = s.req;
      elsif st = 409 and coalesce(body->>'error_summary', '') like 'path/not_found%' then
        update private.raw_folders set gone_at = now() where gone_at is null and normalize(lower(path), NFC) like normalize(lower(s.top), NFC) || '/%';
        update private.raw_sync set done_at = now(), result = 'none' where req = s.req;
      else
        update private.raw_sync set done_at = now(), result = 'err ' || st where req = s.req;
      end if;
    else
      if st = 200 and body ? 'entries' then
        update private.raw_folders set first_at = coalesce(first_at,
            (select min((x->>'server_modified')::timestamptz) from jsonb_array_elements(body->'entries') x where x->>'.tag' = 'file'), seen_at)
         where dbx_id = s.dbx_id;
      else
        update private.raw_folders set first_at = coalesce(first_at, seen_at) where dbx_id = s.dbx_id;   -- 못 읽으면 처음 본 때
      end if;
      update private.raw_sync set done_at = now(), result = 'files ' || st where req = s.req;
    end if;
    n := n + 1;
  end loop;
  delete from private.raw_sync where done_at < now() - interval '2 days';
  return n;
end $$;

-- 줄로 쓰는 폴더인가 — 사라지지 않음 · 시험(__) 아님 · 웹 셀렉 아님
create or replace function private.raw_folder_ok(p_id text)
returns boolean language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select exists (select 1 from private.raw_folders f
    where f.dbx_id = p_id and f.gone_at is null and f.name !~ '__' and f.name !~ ' 웹셀렉$'
      and not exists (select 1 from public.select_state s where normalize(lower(s.copy_dest), NFC) = normalize(lower(f.path), NFC)))
$$;

create or replace function public.admin_retouch_raw_list()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'first_at') nulls last, x->>'folder') from (
    select jsonb_build_object(
      'id', f.dbx_id, 'folder', f.path, 'booking_id', f.booking_id,
      'name', coalesce(nullif(b.bride_name, ''), nullif(b.contractor_name, ''), private.raw_folder_name(f.name)),
      'day', coalesce(b.wedding_date, private.raw_folder_day(split_part(f.log_dest, '/', 3)), private.raw_folder_day(f.name)),
      'first_at', f.first_at, 'seen_at', f.seen_at,
      'jpg', (select sum(l.n_uploaded) from public.dropbox_copy_log l where l.dest = f.log_dest),
      'raw', (select sum(l.n_files) from public.dropbox_copy_log l where l.dest = f.log_dest),
      'status', coalesce(r.status, 'wait'), 'started_at', r.started_at, 'done_at', r.done_at) x
    from private.raw_folders f
    left join public.bookings b on b.id = f.booking_id
    left join private.retouch_raw r on r.dbx_id = f.dbx_id
    where private.raw_folder_ok(f.dbx_id) and (b.id is null or b.status <> '취소')) q), '[]'::jsonb);
end $$;

-- 작업 시작(working) · 작업 멈춤(wait) · 작업 끝(done) · 되돌리기(wait)
create or replace function public.admin_retouch_raw_status(p_id text, p_status text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_status is null or p_status not in ('wait', 'working', 'done') then raise exception 'bad_status'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  insert into private.retouch_raw (dbx_id, status, started_at, done_at, updated_at)
  values (p_id, p_status, case when p_status = 'working' then now() end, case when p_status = 'done' then now() end, now())
  on conflict (dbx_id) do update set
    status = excluded.status,
    started_at = case when excluded.status = 'working' then coalesce(private.retouch_raw.started_at, now()) else private.retouch_raw.started_at end,
    done_at = case when excluded.status = 'done' then now() end,
    updated_at = now();
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- 셀렉 파일 받기 — 폴더 id 로 공유 링크 (응답은 웹 셀렉과 같은 admin_retouch_link_res)
create or replace function public.admin_retouch_raw_link_req(p_id text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text; req bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    body := jsonb_build_object('path', p_id, 'settings', jsonb_build_object('access', 'viewer', 'allow_download', true)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  return jsonb_build_object('req', req);
end $$;

do $$ declare f text; begin
  foreach f in array array['private.raw_key(text)', 'private.raw_folder_day(text)', 'private.raw_folder_name(text)', 'private.raw_tops()',
    'private.raw_match()', 'private.raw_sync_fire()', 'private.raw_sync_collect()', 'private.raw_folder_ok(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['admin_retouch_raw_list()', 'admin_retouch_raw_status(text,text)', 'admin_retouch_raw_link_req(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- 10분마다 — 앞서 보낸 요청의 답을 거두고, 새로 보낸다
do $$ begin
  if exists (select 1 from cron.job where jobname = 'otb-raw-sync') then perform cron.unschedule('otb-raw-sync'); end if;
end $$;
select cron.schedule('otb-raw-sync', '*/10 * * * *', 'select private.raw_sync_collect(); select private.raw_sync_fire();');
