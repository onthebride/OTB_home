-- 보정 작업 RAW 찾기 — 넣자마자 목록에 (대표 2026-12-23 4143 «로우찾기해서 올렸는데 보정목록에 너무 늦게뜨던데»)
--
-- 늦던 까닭: cron otb-raw-sync 가 10분마다 「앞서 물은 답 거두기 → 새로 묻기」 를 한다.
--   그래서 폴더를 넣은 직후면 다음 10분에 묻고, 그 다음 10분에 거둬 최대 20분
--   (12/23 22:40·22:44 에 넣은 0152·0153 → 22:50 에 묻고 23:00 에 들어감).
-- 고침:
--   ① RAW 찾기 기록(dropbox_copy_log)이 들어오는 순간 그 해 「YYYY 자동셀렉」 을 바로 묻는다 (trg_raw_copy_sync)
--      — 기록은 복사·올리기가 끝난 뒤에 들어오므로 그때 물으면 새 폴더가 답에 든다
--   ② 관리자 화면이 보정 목록을 읽기 전에 답을 거둔다 (admin_retouch_raw_collect) — 10분 cron 을 안 기다린다
--      ⚠ cron 을 1분마다로 하지 않는다 — 실행 기록(cron.job_run_details)이 쌓인다 (2026-08-28 3분 작업 하나가 기록의 73%)
--   ③ 거두기가 겹쳐 돌아도(cron · 화면) 같은 답을 두 번 안 거둔다 (for update skip locked)
--   ④ 늦게 온 옛 답이 그 뒤에 물은 답보다 나중에 거둬져도 새 폴더를 「사라짐」으로 안 적는다
-- 예약·배정·기록은 안 건드린다. 기록 표에 트리거 하나 — 쓰는 것은 pg_net 요청 한 줄과 raw_sync 한 줄뿐,
-- 그것도 실패하면 조용히 넘어간다 (목록 맞추기 때문에 RAW 찾기 기록이 막히면 안 된다)

create or replace function private.raw_sync_collect()
returns int language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare s record; st int; body jsonb; e jsonb; ids text[]; n int := 0;
begin
  for s in select * from private.raw_sync where done_at is null order by fired_at for update skip locked loop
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
        -- ④ 이 답보다 뒤에 물은 답을 이미 거뒀으면 「사라짐」 은 그 답에 맡긴다
        if not coalesce((body->>'has_more')::boolean, false)
           and not exists (select 1 from private.raw_sync n2 where n2.kind = 'top' and n2.top = s.top and n2.fired_at > s.fired_at
                             and n2.done_at is not null and n2.result like 'ok %') then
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
revoke all on function private.raw_sync_collect() from public, anon, authenticated;

-- ① 기록이 들어오면 그 해 맨 위 폴더를 바로 묻는다
create or replace function private.raw_copy_sync()
returns trigger language plpgsql security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare t text; tok text; req bigint;
begin
  if new.dest is null or new.dest !~ '^/[0-9]{4} 자동셀렉/[^/]+$' then return null; end if;
  t := '/' || split_part(new.dest, '/', 2);
  if not (t = any(private.raw_tops())) then return null; end if;
  begin
    -- 한 번에 기록이 여러 줄 들어와도 한 번만 묻는다 (같은 트랜잭션 = 같은 now())
    if exists (select 1 from private.raw_sync s where s.kind = 'top' and s.top = t and s.fired_at = now()) then return null; end if;
    tok := private.dbx_token();
    if tok is null then return null; end if;
    select net.http_post(url := 'https://api.dropboxapi.com/2/files/list_folder',
      body := jsonb_build_object('path', t, 'limit', 2000),
      headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
    insert into private.raw_sync (req, kind, top) values (req, 'top', t);
  exception when others then
    null;   -- 목록 맞추기 때문에 RAW 찾기 기록이 막히면 안 된다
  end;
  return null;
end $$;
revoke all on function private.raw_copy_sync() from public, anon, authenticated;
drop trigger if exists trg_raw_copy_sync on public.dropbox_copy_log;
create trigger trg_raw_copy_sync after insert on public.dropbox_copy_log
  for each row execute function private.raw_copy_sync();

-- ② 화면이 목록을 읽기 전에 부른다 — 와 있는 답만 거둔다 (드롭박스에 새로 묻지 않는다)
create or replace function public.admin_retouch_raw_collect()
returns int language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return private.raw_sync_collect();
end $$;
revoke all on function public.admin_retouch_raw_collect() from public, anon;
grant execute on function public.admin_retouch_raw_collect() to authenticated;
