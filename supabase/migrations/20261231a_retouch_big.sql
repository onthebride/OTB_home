-- 관리자 「보정본」 크게 보기를 1024 → 2048 로 (2026-12-31 대표 4836 «웹으로 보정파일 보는게 화질 이슈가 있네»)
-- 바뀌는 것은 크게 볼 때의 크기 하나. 작은 그림(256)·권한·폴더는 그대로. 표·크론·예약은 안 건드린다.
create or replace function public.admin_retouch_thumb_req(p_booking_id uuid, p_names jsonb, p_big boolean default false)
returns jsonb language plpgsql security definer set search_path = public, private, pg_temp as $$
declare tok text; n int; nm text; dest text; req bigint; big boolean := coalesce(p_big, false);
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_names is null or jsonb_typeof(p_names) <> 'array' then raise exception 'bad_names'; end if;
  n := jsonb_array_length(p_names);
  if n = 0 or n > (case when big then 1 else 25 end) then raise exception 'bad_names'; end if;
  for nm in select * from jsonb_array_elements_text(p_names) loop
    if nm is null or nm like '%/%' or nm like '%\\%' or nm !~* '\.(jpe?g|png)$' then
      raise exception '파일 이름이 올바르지 않습니다: %', nm;
    end if;
  end loop;
  dest := private.retouch_dest(p_booking_id) || '/보정본';
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  select net.http_post(url := 'https://content.dropboxapi.com/2/files/get_thumbnail_batch',
    body := jsonb_build_object('entries', (select jsonb_agg(jsonb_build_object('path', dest || '/' || x.v, 'format', 'jpeg',
        'size', case when big then 'w2048h1536' else 'w256h256' end, 'mode', 'bestfit') order by x.o)
      from jsonb_array_elements_text(p_names) with ordinality x(v, o))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json'),
    timeout_milliseconds := 30000) into req;
  return jsonb_build_object('req', req);
end $$;
