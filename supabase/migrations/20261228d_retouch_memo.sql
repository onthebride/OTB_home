-- 보정 작업 목록에 대표 메모 (2026-12-28 대표 4525 «보정목록에 내가 메모할 수 있게 좀 해줘»)
--   줄마다 하나. key = 예약 id(웹 셀렉) 또는 폴더 열쇠(RAW 찾기). 관리자 함수 둘로만 읽고 쓴다 —
--   신부님 화면이 부르는 함수(select_info · raw_rt_info)에는 안 실린다. 비우면 줄을 지운다
create table if not exists private.retouch_memo (
  key        uuid primary key,
  body       text not null check (char_length(body) between 1 and 1000),
  updated_at timestamptz not null default now()
);
revoke all on private.retouch_memo from public, anon, authenticated;

create or replace function public.admin_rt_memos() returns jsonb
language plpgsql stable security definer set search_path = public, private, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_object_agg(m.key, m.body) from private.retouch_memo m), '{}'::jsonb);
end $$;

create or replace function public.admin_rt_memo_save(p_key uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
declare t text := btrim(coalesce(p_body, ''), E' \n\r\t');
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if not exists (select 1 from private.raw_folders f where f.rt_key = p_key) and not exists (select 1 from private.retouch r where r.booking_id = p_key) then
    raise exception '목록에 없는 줄입니다';
  end if;
  if char_length(t) > 1000 then raise exception '1000자까지 적을 수 있습니다'; end if;
  if t = '' then
    delete from private.retouch_memo where key = p_key;
  else
    insert into private.retouch_memo (key, body) values (p_key, t)
      on conflict (key) do update set body = excluded.body, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_rt_memos(), public.admin_rt_memo_save(uuid, text) from public, anon;
grant execute on function public.admin_rt_memos(), public.admin_rt_memo_save(uuid, text) to authenticated;
