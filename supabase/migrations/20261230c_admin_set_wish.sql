-- 관리자가 예약 상세에서 작가 우선순위(1·2·3순위)를 바꾼다.
-- 대표 4739 (2026-12-30) «혹시 작가 우선순위 바꿀 수 있나?» → 4747 «그냥 관리자에서 바꾸기 하자 우선순위»
--
-- 지금까지 우선순위(pick_wish)는 손님이 예약할 때(submit_booking_v2)만 들어갔고, 바꾸는 길이 없었다.
--   · 고를 수 있는 분은 손님 예약 폼과 같다 — 활동 중 · 메인 가능 · 받는 중 · 대표 제외. 셋까지, 차례가 뜻이다
--     (이미 적혀 있던 분은 지금 안 받으셔도 그대로 둘 수 있다 — 다른 자리를 바꾸다 저절로 빠지지 않게)
--   · 우선순위는 약속이 아니라 참고다 — **배정·금액은 안 건드린다.** 작가님께 알림도 안 간다
--   · 그날 다른 촬영이 있는 분도 고를 수 있다(손님 폼과 같다). 까닭만 옆에 보여 준다
--   · 지정(pick_pin)한 예약에는 못 넣는다 (bookings_pick_one_way)
--   · 바꾼 것은 메모에 한 줄 남긴다

create or replace function public.admin_wish_choices(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare b public.bookings;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into b from public.bookings where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_booking'); end if;
  return jsonb_build_object('ok', true, 'wish', to_jsonb(coalesce(b.pick_wish, '{}'::uuid[])), 'list', coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name,
        -- 옆에 적는 말. 못 고르게 막는 것이 아니다
        'note', case when s.id = b.assignee_id then '지금 메인작가'
                     when s.id = b.sub_assignee_id then '이 예식 서브작가'
                     when not (coalesce(s.active, false) and coalesce(s.accepting, true)) then '지금은 안 받는 작가님'
                     else private.pick_busy_why(s.id, b.wedding_date, b.id) end)
      order by s.name)
      from public.staff s
     where s.id = any(coalesce(b.pick_wish, '{}'::uuid[]))
        or (coalesce(s.active, false) and coalesce(s.can_main, true) and coalesce(s.accepting, true)
            and not coalesce(s.is_rep, false))), '[]'::jsonb));
end$fn$;
revoke all on function public.admin_wish_choices(uuid) from public, anon;
grant execute on function public.admin_wish_choices(uuid) to authenticated, service_role;

create or replace function public.admin_set_wish(p_id uuid, p_wish uuid[])
returns jsonb language plpgsql security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  b public.bookings; w uuid[]; was uuid[]; bad uuid; was_nm text; now_nm text;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_booking'); end if;
  if b.status = '취소' then return jsonb_build_object('ok', false, 'reason', 'cancelled'); end if;
  if b.wedding_date is null or b.wedding_date < (now() at time zone 'Asia/Seoul')::date then
    return jsonb_build_object('ok', false, 'reason', 'past');
  end if;
  if b.pick_pin is not null then return jsonb_build_object('ok', false, 'reason', 'pinned'); end if;

  was := coalesce(b.pick_wish, '{}'::uuid[]);
  -- 같은 분이 두 번 오면 앞엣것만. 차례를 지킨다
  w := coalesce((select array_agg(x order by o) from (
    select x, min(o) o from unnest(coalesce(p_wish, '{}'::uuid[])) with ordinality u(x, o)
     where x is not null group by x) z), '{}'::uuid[]);
  if cardinality(w) > 3 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  select x into bad from unnest(w) x
   where not (x = any(was))
     and not exists (select 1 from public.staff s where s.id = x
                      and coalesce(s.active, false) and coalesce(s.can_main, true)
                      and coalesce(s.accepting, true) and not coalesce(s.is_rep, false))
   limit 1;
  if bad is not null then
    return jsonb_build_object('ok', false, 'reason', 'not_pickable',
      'name', (select s.name from public.staff s where s.id = bad));
  end if;
  if w = was then return jsonb_build_object('ok', true, 'same', true, 'b', to_jsonb(b)); end if;

  select string_agg(coalesce(s.name, '(알 수 없는 작가)'), ' · ' order by u.o) into was_nm
    from unnest(was) with ordinality u(x, o) left join public.staff s on s.id = u.x;
  select string_agg(coalesce(s.name, '(알 수 없는 작가)'), ' · ' order by u.o) into now_nm
    from unnest(w) with ordinality u(x, o) left join public.staff s on s.id = u.x;

  update public.bookings set
    pick_wish = case when cardinality(w) = 0 then null else w end,
    admin_note = coalesce(nullif(admin_note, '') || E'\n', '')
      || to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')
      || ' 작가 우선순위 바꿈 — ' || coalesce(was_nm, '없음') || ' → ' || coalesce(now_nm, '없음')
   where id = p_id
   returning * into b;
  return jsonb_build_object('ok', true, 'b', to_jsonb(b));
end$fn$;
revoke all on function public.admin_set_wish(uuid, uuid[]) from public, anon;
grant execute on function public.admin_set_wish(uuid, uuid[]) to authenticated, service_role;
