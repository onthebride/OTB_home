-- 웹 셀렉 — 장바구니가 곧 셀렉 · 목록 버전 (2026-12-17)
--
-- ① 대표 3598 «장바구니에 최종을 따로 고를 필요없겠다 / 다시 카트를 누르면 빠지면 되겠네 / 접수 누르면 접수되는걸로»
--    → 접수는 장바구니(picks) 그대로. 접수할 때 finals = picks 로 적어 둔다 (복사 일·관리자 목록은 finals 를 본다).
--      40장 미만·400장 넘음·보정 강도 없음은 그대로 막는다.
--    (select_final · select_final_many 는 화면에서 안 쓰지만 그대로 둔다 — 지우면 열려 있는 옛 화면이 깨진다)
-- ② 대표 3595 «썸네일도 더 빨리» → 사진 목록에 버전(ver = 목록 글자의 md5 앞 12자).
--    엣지 함수가 하루 지난 목록을 먼저 내주고 뒤에서 새로 읽는다. 그사이 목록이 바뀌면 화면이 가진 버전과 달라지니
--    썸네일 요청에 버전을 실어 보내고, 다르면 화면이 목록을 다시 받는다 (번호가 어긋난 사진을 보여주지 않게).
--    목록이 그대로면 버전도 그대로라 브라우저에 받아 둔 썸네일을 다음 날에도 쓴다.
-- ⚠ 예약(bookings)은 읽기만 한다.

create or replace function public.svc_select_ctx(p_booking_id uuid, p_from int default null, p_n int default null, p_idx int[] default null)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); f private.select_files; part text[];
begin
  if x->>'state' not in ('open', 'done') then return jsonb_build_object('ok', false, 'state', x->>'state'); end if;
  select * into f from private.select_files where booking_id = p_booking_id;
  if p_from is not null and f.booking_id is not null then
    part := f.files[greatest(p_from, 0) + 1 : greatest(p_from, 0) + least(greatest(coalesce(p_n, 24), 1), 20000)];
  elsif p_idx is not null and f.booking_id is not null then
    part := array(select f.files[i + 1] from unnest(p_idx[1:25]) with ordinality as u(i, o) order by o);
  end if;
  return jsonb_build_object('ok', true, 'state', x->>'state', 'root', x->>'root', 'token', private.dbx_token(),
    'listed_root', f.root, 'listed_at', f.listed_at, 'n', coalesce(cardinality(f.files), 0), 'paths', to_jsonb(part),
    'ver', case when f.booking_id is null then null else left(md5(f.root || chr(10) || array_to_string(f.files, chr(10))), 12) end);
end $$;

-- 접수 — 장바구니 40장 이상 · 400장까지 · 보정 강도가 있어야 한다. 접수한 그대로를 finals 에 적는다
create or replace function public.select_submit(p_booking_id uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); st public.select_state; n int; extra int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  select * into st from public.select_state where booking_id = p_booking_id for update;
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
      || ' · 보정 ' || st.strength, '/admin#select', null);
  perform private.select_job_fire(p_booking_id);
  return jsonb_build_object('ok', true, 'n', n);
end $$;
