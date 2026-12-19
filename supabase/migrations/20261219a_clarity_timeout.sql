-- 클래리티(방문자 행동)가 12/12 뒤로 6일째 안 들어온 것 (2026-12-19 대표 3807 «통계도 다시 봐줘» 보다가 찾음)
--
-- ═══ 무엇이 일어났나 ═══
-- clarity_fetch() 가 pg_net 으로 클래리티에 요청을 보낸다. pg_net 은 따로 안 정하면 **5초**만 기다린다.
-- 12/13 부터 클래리티 답이 5초를 넘겨, 받기 전에 끊겼다.
--   12/19 09:30 실제 요청 123583: timed_out = true · 「HTTP Request/Response time: 4549ms」 + 연결 450ms = 5,001ms 에서 끊김
-- 끊긴 답은 status_code 가 비어 있어서 clarity_collect() 가 「답이 없다」 로만 적었다 —
-- 늦어서 끊긴 것인지, 아예 안 간 것인지 화면에서 갈라 볼 수 없었다.
--
-- ═══ 고침 ═══
-- ① 기다리는 시간을 30초로 (timeout_milliseconds). 나머지는 그대로.
-- ② 끊긴 것이면 「늦게 답해 끊겼다」 로 따로 적는다 — 다음에 또 늦어지면 바로 그 말이 보이게.
-- ⚠ 지난 6일치는 되살릴 수 없다. 클래리티는 최근 1~3일만 내주고, 3일을 고르면 날별로 안 나누고 합쳐서 준다.
-- ⚠ 토큰은 그대로다 (표에서 읽는다 — 이 파일에 비밀 없음).

create or replace function private.clarity_fetch()
 returns bigint
 language plpgsql
 security definer
 set search_path to 'private', 'public', 'pg_temp'
as $function$
declare tok text; req bigint;
begin
  select val into tok from private.clarity where key = 'token';
  if tok is null then return null; end if;
  select net.http_get(
    url := 'https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1',
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok),
    timeout_milliseconds := 30000          -- 5초(기본)로는 12/13 부터 끊겼다
  ) into req;
  insert into private.clarity (key, val) values ('last_req', req::text)
    on conflict (key) do update set val = excluded.val;
  return req;
end$function$;

create or replace function private.clarity_collect()
 returns date
 language plpgsql
 security definer
 set search_path to 'private', 'public', 'pg_temp'
as $function$
declare rid bigint; st int; body jsonb; d date; tmo boolean;
begin
  select val::bigint into rid from private.clarity where key = 'last_req';
  if rid is null then
    insert into private.clarity (key, val) values ('last_error', '보낸 기록이 없다 @ ' || now())
      on conflict (key) do update set val = excluded.val;
    return null;
  end if;

  select status_code, content::jsonb, timed_out into st, body, tmo from net._http_response where id = rid;

  if st is null then
    -- 끊긴 것(timed_out)과 아예 없는 것(6시간 뒤 지워짐·안 감)을 갈라 적는다
    insert into private.clarity (key, val)
      values ('last_error', case when coalesce(tmo, false)
                                 then '클래리티가 늦게 답해 끊겼다 (요청 ' || rid || ', 30초) @ ' || now()
                                 else '답이 없다 (요청 ' || rid || ') @ ' || now() end)
      on conflict (key) do update set val = excluded.val;
    delete from private.clarity where key = 'last_req';   -- 붙들고 있어봐야 소용없다
    return null;
  end if;

  if st <> 200 then
    insert into private.clarity (key, val) values ('last_error', st || ' @ ' || now())
      on conflict (key) do update set val = excluded.val;
    delete from private.clarity where key = 'last_req';
    return null;
  end if;

  d := private.clarity_store(body);
  delete from private.clarity where key = 'last_req';
  delete from private.clarity where key = 'last_error';    -- 잘 됐으면 지운다
  return d;
exception when others then
  insert into private.clarity (key, val) values ('last_error', sqlerrm || ' @ ' || now())
    on conflict (key) do update set val = excluded.val;
  return null;
end$function$;
