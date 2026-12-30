-- 똑같은 예약 신청이 또 들어오면 줄을 만들지 않고 «이미 접수됐으니 기다려 달라» 만 알린다.
-- 대표 4720 (2026-12-30) «다 같으면 접수되었으니 조금 기다려달라고 메세지 줄 수 있을까»
--   · 같은 번호·같은 예식일 + 적은 것이 모두 같음 → 막는다 (same: true, force 로도 안 들어간다)
--   · 같은 번호·같은 예식일인데 하나라도 다름 → 지금처럼 알리고 「그래도 새로 신청하기」 는 남긴다 (대표 2026-09-10 «빠져나갈길 두자»)
-- ⚠ 값(금액)은 안 견준다 — 가격이 바뀐 사이에 같은 것을 다시 넣어도 같은 신청이다.
-- 예약 줄은 안 건드린다. 새로 넣는 길(submit_booking_v2)만 바뀐다.

create or replace function private.same_submit(b public.bookings, payload jsonb, wish uuid[]) returns boolean
language sql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
  with t(k, v) as (select k, lower(regexp_replace(coalesce(payload->>k, ''), '\s', '', 'g')) from unnest(array[
      'contractor_name', 'contractor_email', 'wedding_venue', 'groom_name', 'bride_name']) k)
  select (select bool_and(v = lower(regexp_replace(coalesce(to_jsonb(b)->>k, ''), '\s', '', 'g'))) from t)
    and left(coalesce(b.wedding_time::text, ''), 5) = left(coalesce(payload->>'wedding_time', ''), 5)
    and coalesce(b.groom_phone, '') = coalesce(private.fmt_phone(nullif(payload->>'groom_phone', '')), '')
    and coalesce(b.bride_phone, '') = coalesce(private.fmt_phone(nullif(payload->>'bride_phone', '')), '')
    and coalesce(b.photographer, '기본') = coalesce(nullif(payload->>'photographer', ''), '기본')
    and coalesce(b.photo_usage_agree, false) = coalesce((payload->>'photo_usage_agree')::boolean, false)
    and b.pick_pin is not distinct from nullif(payload->>'pick_pin', '')::uuid
    and coalesce(b.pick_wish, '{}') = coalesce(wish, '{}')
    -- 고른 상품·옵션은 이름으로 견준다 (앨범 권수도 이름에 들어 있다). 지정 줄은 서버가 만드는 것이라 뺀다
    and (select coalesce(array_agg(x->>'name' order by x->>'name'), '{}') from jsonb_array_elements(case when jsonb_typeof(b.line_items) = 'array' then b.line_items else '[]' end) x where x->>'name' not like '작가 지정%')
      = (select coalesce(array_agg(x->>'name' order by x->>'name'), '{}') from jsonb_array_elements(case when jsonb_typeof(payload->'line_items') = 'array' then payload->'line_items' else '[]' end) x where x->>'name' not like '작가 지정%')
$$;
revoke all on function private.same_submit(public.bookings, jsonb, uuid[]) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_booking_v2(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  new_id uuid; li jsonb; tot int; ph text; wd date; dup_at timestamptz;
  wish uuid[]; pin uuid; pin_fee int; pin_name text;
begin
  /* ② 작가 우선순위 — 셋까지. 없는 사람·서브 전용·쉬는 분은 **조용히 걸러낸다**
       (약속이 아니라 희망이라 「안 됩니다」 할 자리가 아니다).
     ⚠ 차례가 뜻이다. ordinality 로 들어온 순서를 지킨다 */
  select array_agg(x order by ord) into wish from (
    select distinct on (x) x, ord from
      jsonb_array_elements_text(coalesce(payload->'pick_wish', '[]'::jsonb))
        with ordinality as e(x, ord)
     where x ~ '^[0-9a-f-]{36}$'
       and exists (select 1 from public.staff s where s.id = x::uuid
                    and coalesce(s.active,false) and coalesce(s.can_main,true)
                    and coalesce(s.accepting,true)
                    -- 대표는 우선순위로 못 고른다 (대표 2026-09-17 «우선순위에사 나는 빼자»)
                    and not coalesce(s.is_rep,false))
     order by x, ord
  ) t2;
  wish := (select array_agg(w order by o) from (
      select w, min(o) o from unnest(wish) with ordinality u(w, o) group by w) z);
  if wish is not null and cardinality(wish) > 3 then wish := wish[1:3]; end if;
  if nullif(payload->>'pick_pin','') is not null then wish := null; end if;   -- 견줄 때도 저장되는 모양으로

  -- ① 이미 들어온 것이 있나
  ph := private.fmt_phone(nullif(payload->>'contractor_phone',''));
  wd := nullif(payload->>'wedding_date','')::date;
  if ph is not null and wd is not null then
    /* 적은 것이 모두 같으면 «그래도 새로 신청하기» 로도 안 들어간다
       (대표 2026-12-30 «다 같으면 접수되었으니 조금 기다려달라고 메세지») */
    select b.created_at into dup_at from public.bookings b
     where b.contractor_phone = ph and b.wedding_date = wd
       and b.status in ('신규','확정')
       and private.same_submit(b, payload, wish)
     order by b.created_at limit 1;
    if dup_at is not null then
      return jsonb_build_object(
        'ok', false, 'reason', 'dup', 'same', true,
        'at', to_char(dup_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
        'at_txt', to_char(dup_at at time zone 'Asia/Seoul', 'FMMM"월" FMDD"일" HH24:MI'));
    end if;
  end if;
  -- 하나라도 다르면 알리고, 「그래도 새로 신청하기」(force) 로 지나갈 수 있다
  if not coalesce((payload->>'force')::boolean, false) and ph is not null and wd is not null then
    select b.created_at into dup_at from public.bookings b
     where b.contractor_phone = ph and b.wedding_date = wd
       and b.status in ('신규','확정')
     order by b.created_at limit 1;
    if dup_at is not null then
      return jsonb_build_object(
        'ok', false, 'reason', 'dup',
        'at', to_char(dup_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI'),
        'at_txt', to_char(dup_at at time zone 'Asia/Seoul', 'FMMM"월" FMDD"일" HH24:MI'));
    end if;
  end if;

  /* ③ 작가 지정 — 한 명. **돈을 받는 자리라 어긋나면 접수하지 않는다** */
  pin := nullif(payload->>'pick_pin','')::uuid;
  if pin is not null then
    select s.name,
           case when s.pick_fee is null
                then (private.pick_rules()->>'pin_default')::int else s.pick_fee end
      into pin_name, pin_fee
      from public.staff s
     where s.id = pin and coalesce(s.active,false) and coalesce(s.can_main,true)
       and coalesce(s.accepting,true) and coalesce(s.pick_fee, 1) <> 0;
    if pin_name is null then
      return jsonb_build_object('ok', false, 'reason', 'pin_gone');
    end if;
    -- 폼을 채우는 사이에 그날이 찼을 수 있다
    if wd is not null and (
         exists (select 1 from public.staff_busy sb where sb.staff_id = pin and sb.the_date = wd)
      or exists (select 1 from public.bookings b
                  where (b.assignee_id = pin or b.sub_assignee_id = pin)
                    and b.status <> '취소' and b.wedding_date = wd)) then
      return jsonb_build_object('ok', false, 'reason', 'pin_taken', 'name', pin_name);
    end if;
    wish := null;   -- 지정을 고르면 우선순위는 비운다 (대표 «자동으로 빠진다»)
  end if;

  /* ④ 값 — 지정 줄은 **서버가 다시 만든다.** 손님이 보낸 금액은 안 믿는다 */
  li := coalesce(payload->'line_items', '[]'::jsonb);
  li := coalesce((select jsonb_agg(x) from jsonb_array_elements(li) x
                   where x->>'name' not like '작가 지정%'), '[]'::jsonb);
  if pin is not null then
    li := li || jsonb_build_array(jsonb_build_object(
      'group', '옵션', 'name', '작가 지정 · ' || pin_name, 'price', pin_fee / 10000));
  end if;
  tot := coalesce(
    (select sum((it->>'price')::int) from jsonb_array_elements(li) it),
    nullif(payload->>'total_price','')::int);

  insert into public.bookings (
    agree_available, agree_terms,
    contractor_name, contractor_phone, contractor_email,
    wedding_date, wedding_time, wedding_venue,
    groom_name, groom_phone, bride_name, bride_phone,
    package, travel_fee,
    option_album, option_reception, option_pyebaek, option_part2,
    photographer, rep_designation, photo_usage_agree, total_price, line_items, custom_options,
    pick_wish, pick_pin, pick_fee_won
  ) values (
    coalesce((payload->>'agree_available')::boolean, false),
    coalesce((payload->>'agree_terms')::boolean, false),
    nullif(payload->>'contractor_name',''), nullif(payload->>'contractor_phone',''), nullif(payload->>'contractor_email',''),
    wd, nullif(payload->>'wedding_time',''), nullif(payload->>'wedding_venue',''),
    nullif(payload->>'groom_name',''), nullif(payload->>'groom_phone',''), nullif(payload->>'bride_name',''), nullif(payload->>'bride_phone',''),
    case when coalesce((payload->>'basic')::boolean, true) then '베이직(데이터형)' else null end,
    coalesce((payload->>'travel_fee')::boolean, false),
    coalesce((payload->>'option_album')::boolean, false),
    coalesce((payload->>'option_reception')::boolean, false),
    coalesce((payload->>'option_pyebaek')::boolean, false),
    coalesce((payload->>'option_part2')::boolean, false),
    coalesce(nullif(payload->>'photographer',''), '기본'),
    coalesce((payload->>'rep_designation')::boolean, false),
    coalesce((payload->>'photo_usage_agree')::boolean, false),
    tot,
    case when jsonb_array_length(li) > 0 then li else null end,
    coalesce(payload->'custom_options', '[]'::jsonb),
    wish, pin, pin_fee
  ) returning id into new_id;

  /* 지정은 돈을 받은 약속이라 **바로 그 작가로 배정한다** (대표 2026-09-17
       «지정은 바로 그 작가로 배정되게 해줘»).
     위에서 그날 비어 있는지 이미 확인했다. 배정되면 작가 캘린더에 알림이 남고
     3분 뒤 폰으로도 간다. 대표가 나중에 바꾸시면 배정 이력에 그대로 남는다.
     ⚠ INSERT 에 같이 넣지 않고 따로 UPDATE 하는 까닭 —
       배정 이력 트리거(trg_assignment_audit_upd)가 UPDATE 에만 걸려 있다 */
  if pin is not null then
    update public.bookings set assignee_id = pin where id = new_id;
  end if;

  perform private.otb_push('🔔 신규 예약',
    coalesce(nullif(payload->>'contractor_name',''),'')
    || coalesce(' · ' || nullif(payload->>'wedding_date',''), '')
    || coalesce(' · ' || nullif(payload->>'wedding_venue',''), '')
    -- 대표가 배정하실 때 알아야 할 것이라 알림에도 적는다
    || case when pin is not null then E'\n📌 작가 지정 — ' || pin_name || ' (바로 배정했습니다)'
            when wish is not null and cardinality(wish) > 0 then
              E'\n📋 우선순위 — ' || (select string_agg(s.name, ' · ' order by u.o)
                                      from unnest(wish) with ordinality u(w, o)
                                      join public.staff s on s.id = u.w)
            else '' end
    || case when coalesce((payload->>'force')::boolean, false) then E'\n(같은 번호·같은 예식일로 이미 있는데 그래도 넣으신 것)' else '' end,
    '/admin');
  return jsonb_build_object('ok', true, 'id', new_id);
end;
$function$;
