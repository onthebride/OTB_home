-- 앨범 순서 지정하기 · 디지털 앨범을 모두에게 연다 (2026-12-29 대표 4714·4715 «모두에게 열어»)
-- 20261229c 에서 시험용(select_state.demo)에만 켜 두었던 스위치. 조건(앨범이 있고 · 보정본을 보낸 뒤)은 부르는 쪽에 그대로 있다.
-- 다시 시험용에만 보이게 하려면 20261229c 의 rt_layout_on 을 도로 넣는다
create or replace function private.rt_layout_on(p_key uuid) returns boolean
language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  select true
$$;
revoke all on function private.rt_layout_on(uuid) from public, anon, authenticated;
