-- 폴더 목록에 올린 시각도 (2026-12-28 대표 4453 «수정올릴때 썸네일은 수정해서 올린사진만 보이게 해줘»)
--
-- 「수정 요청」 의 「고친 사진 올리기」 칸은 보정본 폴더에 있는 사진을 다 보여 줬다.
-- 「수정 시작」 을 누른 뒤에 올린 것만 가리려면 드롭박스에 올라간 시각(server_modified)이 있어야 한다.
-- 바뀐 것은 답에 'at' 한 칸이 느는 것뿐이다 (폴더면 null). 나머지는 20261227e 그대로.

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
        'name', e->>'name', 'path', e->>'path_display', 'dir', (e->>'.tag') = 'folder', 'rev', e->>'rev', 'at', e->>'server_modified'))
      from jsonb_array_elements(body->'entries') e), '[]'::jsonb),
    'cursor', body->>'cursor',
    'more', coalesce((body->>'has_more')::boolean, false));
end$$;
