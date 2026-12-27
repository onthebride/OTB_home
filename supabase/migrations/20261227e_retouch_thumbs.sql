-- 올린 보정본 썸네일 — 관리자 「보정본 올리기」 · 「고친 사진 올리기」 칸 (2026-12-27 대표 4353 «이거 보정파일 올린거 썸네일 보여줄 수 있나?»)
-- 신부에게 보내기 전 사진도 봐야 해서 신부 화면 길(select-photos ?rt=)이 아니라 관리자 길로 따로 둔다.
-- 드롭박스에서 작은 그림만 받아 온다 (읽기만). 표·크론·예약은 안 건드린다.

-- 요청 — 셀렉 폴더 안 「보정본」 의 그 이름들만. 25장까지(드롭박스 한 번 한도) · 크게는 한 장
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
        'size', case when big then 'w1024h768' else 'w256h256' end, 'mode', 'bestfit') order by x.o)
      from jsonb_array_elements_text(p_names) with ordinality x(v, o))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json'),
    timeout_milliseconds := 30000) into req;
  return jsonb_build_object('req', req);
end $$;

-- 답 — 부른 차례 그대로 [base64 | null]. null = 아직 못 만든 것(막 올린 사진)·못 읽는 사진
create or replace function public.admin_retouch_thumb_res(p_req bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; body jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select h.status_code, h.content, h.error_msg into r from net._http_response h where h.id = p_req;
  if not found then return jsonb_build_object('pending', true); end if;
  if r.status_code is distinct from 200 then
    return jsonb_build_object('error', coalesce(r.status_code::text, r.error_msg, 'timeout'));
  end if;
  body := r.content::jsonb;
  return jsonb_build_object('items', coalesce((select jsonb_agg(case when x.e ->> '.tag' = 'success' then x.e ->> 'thumbnail' end order by x.o)
    from jsonb_array_elements(body -> 'entries') with ordinality x(e, o)), '[]'::jsonb));
end $$;

revoke all on function public.admin_retouch_thumb_req(uuid, jsonb, boolean) from public, anon;
revoke all on function public.admin_retouch_thumb_res(bigint) from public, anon;
grant execute on function public.admin_retouch_thumb_req(uuid, jsonb, boolean) to authenticated, service_role;
grant execute on function public.admin_retouch_thumb_res(bigint) to authenticated, service_role;

-- 폴더 목록에 판(rev)도 — 같은 이름으로 다시 올린 사진은 새 그림을 받게 · 「방금」 딱지
create or replace function public.admin_dbx_ls_res(p_req bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare st int; body jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select status_code, content::jsonb into st, body from net._http_response where id = p_req;
  if st is null then return jsonb_build_object('pending', true); end if;
  if st <> 200 then
    if body::text like '%not_found%' then return jsonb_build_object('missing', true); end if;
    return jsonb_build_object('error', coalesce(body->>'error_summary', st::text));
  end if;
  return jsonb_build_object(
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'name', e->>'name', 'path', e->>'path_display', 'dir', (e->>'.tag') = 'folder', 'rev', e->>'rev'))
      from jsonb_array_elements(body->'entries') e), '[]'::jsonb),
    'cursor', body->>'cursor',
    'more', coalesce((body->>'has_more')::boolean, false));
end$$;
