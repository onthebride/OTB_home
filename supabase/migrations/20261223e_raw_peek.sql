-- RAW 찾기 — 같은 사진인지 확인하려고 RAW 파일 앞부분만 읽는 임시 링크
-- (대표 2026-12-23 4123·4127 «올린jpg와 raw파일이 같은 사진인지 자체적으로 확인할 수 있는 방법이 있나?» «그냥 바로 넣어줘»)
--
-- 관리자 화면이 JPG(대표 PC 에 있는 것)와 RAW(드롭박스 백업) 양쪽의 촬영 정보(찍은 시각 · 1/100초 · 모델 · 일련번호)를 견준다.
-- RAW 는 한 장에 수십 MB 라 통째로 받지 않고, 임시 링크로 맨 앞 256KB 만 읽는다 (드롭박스 임시 링크는 Range · CORS 를 받는다 — 12/23 재 봄).
--   · 토큰은 DB 밖으로 안 나간다. 화면이 받는 것은 4시간짜리 그 파일 하나의 읽기 링크뿐
--   · 백업 폴더(/온더브라이드 백업/) 안의 RAW 파일만 — 다른 폴더·다른 형식은 링크를 안 낸다
--   · 한 번에 8개까지 (드롭박스가 한꺼번에 많이 받으면 429 로 막는다 — 12/23 30개 한꺼번에 보냈더니 17개가 막힘)
--   · 응답은 admin_dbx_up_res 를 같이 쓴다 (body 의 link 를 그대로 돌려준다)
--   · 읽기만 한다 — 옮기기·지우기·쓰기 없음. 예약·배정은 안 건드린다

create or replace function public.admin_dbx_peek_req(p_paths jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, private, pg_temp as $fn$
declare tok text; n int; p text; req bigint; out jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_paths is null or jsonb_typeof(p_paths) <> 'array' then raise exception 'bad_paths'; end if;
  select count(*) into n from jsonb_array_elements_text(p_paths);
  if n = 0 then raise exception 'bad_paths'; end if;
  if n > 8 then raise exception '한 번에 8장까지만 됩니다'; end if;
  for p in select * from jsonb_array_elements_text(p_paths) loop
    if p is null or p not like '/온더브라이드 백업/%' or p like '%/../%' or p like '%/./%'
       or p !~* '\.(arw|cr3|cr2|nef|raf|rw2|orf|dng|srw|pef)$' then
      raise exception '백업 폴더 안의 RAW 파일만 읽을 수 있습니다';
    end if;
  end loop;
  tok := private.dbx_token();
  if tok is null then return jsonb_build_object('error', '드롭박스 연결이 준비되지 않았습니다.'); end if;
  for p in select * from jsonb_array_elements_text(p_paths) loop
    select net.http_post(url := 'https://api.dropboxapi.com/2/files/get_temporary_link',
      body := jsonb_build_object('path', p),
      headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Content-Type', 'application/json')) into req;
    out := out || jsonb_build_object('name', p, 'req', req);
  end loop;
  return jsonb_build_object('reqs', out);
end$fn$;
revoke all on function public.admin_dbx_peek_req(jsonb) from public, anon;
grant execute on function public.admin_dbx_peek_req(jsonb) to authenticated;
