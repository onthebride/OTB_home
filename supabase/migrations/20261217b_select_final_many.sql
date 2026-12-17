-- 웹 셀렉 — 장바구니에서 「전체 선택」 · 「전체 해제」 (2026-12-17 대표 3588 «장바구니 가서는 전체 선택 버튼 넣어줘»)
--
-- 여러 장을 한꺼번에 최종으로 고르거나 푼다.
--   p_on = true  → 최종에 넣는다 (장바구니에도 — 장바구니 1000장 · 최종 400장을 넘으면 통째로 거절)
--   p_on = false → 최종에서만 뺀다 (장바구니에는 남는다 — select_final 과 같다)
-- 그 예약 사진 목록에 없는 것은 조용히 뺀다. 열려 있을 때(open)만.
-- ⚠ 예약(bookings)은 읽기만 한다.

create or replace function public.select_final_many(p_booking_id uuid, p_keys text[], p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare x jsonb := private.select_ctx(p_booking_id); files text[]; good text[]; cur text[]; fin text[]; changed int;
begin
  if x->>'state' <> 'open' then raise exception 'select_closed:%', x->>'state'; end if;
  if coalesce(cardinality(p_keys), 0) > 1000 then raise exception 'select_too_many'; end if;
  files := coalesce(private.select_files_of(p_booking_id, x->>'root'), '{}');
  good := array(select distinct on (k) k from unnest(coalesce(p_keys, '{}')) with ordinality u(k, o) where k = any (files) order by k, o);
  insert into public.select_state (booking_id) values (p_booking_id) on conflict do nothing;
  select picks, finals into cur, fin from public.select_state where booking_id = p_booking_id for update;
  if p_on then
    changed := (select count(*) from unnest(good) g where not (g = any (fin)));
    cur := cur || array(select g from unnest(good) g where not (g = any (cur)));
    fin := fin || array(select g from unnest(good) g where not (g = any (fin)));
    if cardinality(cur) > 1000 or cardinality(fin) > 400 then raise exception 'select_too_many'; end if;
  else
    changed := (select count(*) from unnest(good) g where g = any (fin));
    fin := array(select f from unnest(fin) with ordinality u(f, o) where not (f = any (good)) order by o);
  end if;
  update public.select_state set picks = cur, finals = fin, updated_at = now() where booking_id = p_booking_id;
  return jsonb_build_object('changed', changed, 'n', cardinality(cur), 'f', cardinality(fin));
end $$;

revoke all on function public.select_final_many(uuid, text[], boolean) from public;
grant execute on function public.select_final_many(uuid, text[], boolean) to anon, authenticated;
