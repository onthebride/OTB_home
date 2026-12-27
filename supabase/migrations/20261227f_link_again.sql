-- 셀렉 파일 받기 — 두 번째부터 안 되던 것 (2026-12-27 대표 4378 «다운로드가 안되거든?»)
--
-- 드롭박스는 이미 링크가 있는 폴더에 «만들기» 를 부르면 409 shared_link_already_exists 만 주고 주소는 안 준다
-- (설정을 같이 보낼 때. 20260820d 에서 원본 링크는 이렇게 고쳤는데 셀렉 파일 받기 셋은 옛 방식이었다).
-- 그래서 어느 폴더든 한 번 받은 뒤에는 「받기 링크를 못 만들었어요」 로 끝났다.
--
-- 고친 것 — 「이미 있다」 면 그 폴더의 링크 목록을 물어 있는 주소를 쓴다. 화면(admin.js)은 그대로다:
--   같은 요청 번호로 계속 물으면 pending → 주소. 어느 폴더였는지는 private.dbx_link_asks 에 적어 둔다 (하루 뒤 치움).
--   대상: 웹 셀렉 · RAW 찾기 셀렉 · 추가 사진 받기
-- 링크를 새로 만들 때는 전과 같이 보기 전용(viewer)이다.

create table if not exists private.dbx_link_asks (
  req      bigint primary key,          -- 만들기 요청 (화면이 들고 있는 번호)
  path     text not null,               -- 폴더 경로 또는 id
  list_req bigint,                      -- 이미 있다고 해서 보낸 목록 요청
  at       timestamptz not null default now()
);
revoke all on table private.dbx_link_asks from public, anon, authenticated;

create or replace function private.dbx_link_ask(p_path text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare tok text := private.dbx_token(); req bigint;
begin
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  delete from private.dbx_link_asks where at < now() - interval '1 day';
  select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings',
    body := jsonb_build_object('path', p_path, 'settings', jsonb_build_object('access', 'viewer', 'allow_download', true)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
  insert into private.dbx_link_asks as t (req, path) values (req, p_path)
    on conflict on constraint dbx_link_asks_pkey do update set path = excluded.path, list_req = null, at = now();
  return jsonb_build_object('req', req);
end $$;

-- 웹 셀렉 — 셀렉 폴더
create or replace function public.admin_retouch_link_req(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return private.dbx_link_ask(private.retouch_dest(p_booking_id));
end $$;

-- RAW 찾기 셀렉 — 폴더 id
create or replace function public.admin_retouch_raw_link_req(p_id text)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not private.raw_folder_ok(p_id) then raise exception 'no_folder'; end if;
  return private.dbx_link_ask(p_id);
end $$;

-- 추가 사진 — 셀렉 폴더/추가N
create or replace function public.admin_rt_round_link_req(p_id bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare d text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select copy_dest into d from private.retouch_rounds where id = p_id and kind = 'add' and copy_status = 'done';
  if d is null or d !~ '^/(__연동시험__/)?[0-9]{4} 자동셀렉/[^/]+/추가[0-9]+$' then raise exception '추가 사진 복사가 아직 안 끝났습니다'; end if;
  return private.dbx_link_ask(d);
end $$;

-- 답 — 만들었으면 그 주소, 이미 있으면 목록에서 찾은 주소 (보기 전용 · 누구나 여는 것부터)
create or replace function public.admin_retouch_link_res(p_req bigint)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare a private.dbx_link_asks; st int; raw text; msg text; body jsonb; link text; tok text; r2 bigint;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into a from private.dbx_link_asks where req = p_req for update;
  select status_code, content, error_msg into st, raw, msg from net._http_response where id = coalesce(a.list_req, p_req);
  if not found then return jsonb_build_object('pending', true); end if;
  if st is null then return jsonb_build_object('error', coalesce(msg, '드롭박스가 응답하지 않았습니다')); end if;
  body := private.rt_try_json(raw);

  if a.list_req is not null then
    if st = 200 then
      select l->>'url' into link from jsonb_array_elements(coalesce(body->'links', '[]'::jsonb)) l
       where coalesce((l #>> '{link_permissions,allow_download}')::boolean, true)
       order by (l #>> '{link_permissions,link_access_level,.tag}') is not distinct from 'viewer' desc,
                (l #>> '{link_permissions,resolved_visibility,.tag}') is not distinct from 'public' desc
       limit 1;
    end if;
    if link is null then return jsonb_build_object('error', '이미 있는 링크를 찾지 못했습니다. 「드롭박스에서 열기」 로 받아 주세요'); end if;
    return jsonb_build_object('url', link);
  end if;

  if st = 200 then link := body->>'url';
  elsif body #>> '{error,.tag}' = 'shared_link_already_exists' then
    link := body #>> '{error,shared_link_already_exists,metadata,url}';
    if link is null and a.req is not null then
      tok := private.dbx_token();
      if tok is null then return jsonb_build_object('error', '드롭박스 연결이 끊겼습니다. 잠시 후 다시 눌러 주세요'); end if;
      select net.http_post(url := 'https://api.dropboxapi.com/2/sharing/list_shared_links',
        body := jsonb_build_object('path', a.path, 'direct_only', true),
        headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into r2;
      update private.dbx_link_asks set list_req = r2 where req = p_req;
      return jsonb_build_object('pending', true);
    end if;
  end if;
  if link is null then return jsonb_build_object('error', coalesce(body->>'error_summary', st::text)); end if;
  return jsonb_build_object('url', link);
end $$;

-- ===== 권한 =====
revoke all on function private.dbx_link_ask(text) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['admin_retouch_link_req(uuid)', 'admin_retouch_raw_link_req(text)', 'admin_rt_round_link_req(bigint)', 'admin_retouch_link_res(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
