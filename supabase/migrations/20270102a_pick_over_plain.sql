-- 지정이 들어오면 일반 배정과 바꿀 수 있게 (2027-01-02 대표 «지정이면 기존 스케줄이랑 바꿔야할거 같은데» ·
--   «지정으로 예약이 들어오면 나한테 그냥 알려줘 / 그리고 스케줄을 바꾸고 계약카톡을 눌러서 보내게»)
--
-- 지금까지는 그날 다른 예식이 하나라도 있는 작가님은 지정 목록에서 빠지고 접수도 안 됐다 (pin_taken).
-- 이제 **일반 배정**만 있으면 지정을 받는다. 서브로 들어간 날도 같다 (대표 «서브로 들어간날도 지정할 수 있게 해야지»). 지정은 돈을 받은 약속이고 일반 배정은 누구라고 약속한 것이 아니다.
--
-- ⚠⚠ 먼저 있던 예식의 배정은 **여기서 바꾸지 않는다.** 배정은 대표가 바꿀 때만 바뀐다 (절대 규칙 2).
--   대표 폰 알림에 「그날 이미 배정된 예식」 을 같이 적고, 홈 「신규 예약」 에서 대표가 「바꾸기」 를 누르신다.
--
-- 그대로 못 고르는 날 (private.pick_day_ok)
--   · 작가님이 적어두신 일정·촬영불가가 있다
--   · 이미 지정받은 예식이 있다 (옛 「대표 지정」 도)
--   · 일반 배정(메인·서브)이 있는데 예식이 2주 안이다 — 연락처가 나가 이미 이야기를 시작하셨을 수 있다 (연락처 보이는 날과 같은 자)
--
-- 두 번 돌려도 된다. 예약 줄은 하나도 안 건드린다.

create or replace function private.pick_day_ok(p_staff uuid, p_date date)
returns boolean
language sql
stable
set search_path to 'public', 'pg_temp'
as $function$
  select not exists (select 1 from public.staff_busy sb
                      where sb.staff_id = p_staff and sb.the_date = p_date)
     and not exists (select 1 from public.bookings b
                      where b.wedding_date = p_date and b.status <> '취소'
                        and ((b.assignee_id = p_staff
                              and (b.pick_pin = p_staff or coalesce(b.rep_designation, false)))
                             or (p_staff in (b.assignee_id, b.sub_assignee_id)
                                 and p_date <= (now() at time zone 'Asia/Seoul')::date + 14)))
$function$;
revoke all on function private.pick_day_ok(uuid, date) from public, anon, authenticated;

-- ── 예약 폼의 작가 목록 — 그날 지정을 받는 분
CREATE OR REPLACE FUNCTION public.pick_staff_list(p_wedding_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  with r as (select private.pick_rules() j),
  base as (
    select s.id, s.name,
      case when s.pick_fee is null then (select (j->>'pin_default')::int from r)
           else s.pick_fee end as fee,
      s.pick_fee as own_fee,
      coalesce(s.is_rep, false) as is_rep,
      (select round(avg(private.fb_score(f.*)), 1) from public.feedback f where f.staff_id = s.id) as score,
      (select count(*)::int from public.feedback f where f.staff_id = s.id) as n,
      /* 우리와 찍은 횟수 — private.pick_eligible 의 n_shot 과 같은 셈이다 */
      ((select count(*) from public.bookings b
         where b.assignee_id = s.id and b.status <> '취소'
           and b.wedding_date < (now() at time zone 'Asia/Seoul')::date)
     + (select count(*) from public.staff_history h
         where h.staff_id = s.id and not coalesce(h.as_sub, false)))::int as took,
      coalesce((select jsonb_agg(g.image_url order by g.sort, g.id)
                  from (select image_url, sort, id from public.gallery
                         where staff_id = s.id and image_url is not null
                         order by sort, id limit 10) g), '[]'::jsonb) as shots,
      /* 그날 지정을 받나 — private.pick_day_ok (접수할 때도 같은 것을 본다).
         날짜를 안 주면 아무도 안 뺀다 (아직 안 고르신 것이다) */
      (p_wedding_date is null
       or private.pick_day_ok(s.id, p_wedding_date)
      ) as free_that_day
    from public.staff s
    where coalesce(s.active, false)
      and coalesce(s.can_main, true)          -- 서브 전용은 안 나온다 (대표 «서브는 빼고»)
      and coalesce(s.accepting, true)          -- 쉬는 중인 분도 안 나온다
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name,
      'fee', fee,
      -- 지정을 고를 수 있나. 0 으로 두신 분은 아예 못 고른다
      'can_pin', (coalesce(own_fee, 1) <> 0) and free_that_day,
      /* 우선순위로 고를 수 있나 — 대표는 빠진다 (대표 2026-09-17 «우선순위에사 나는 빼자»).
         앞으로 오는 예식의 43%를 이미 맡고 계셔서 무료 1순위까지 받으면 더 쏠린다.
         그리고 홈 글이 «대표 지정의 차이는 확정에 있습니다» 라고 말한다 —
         대표님을 원하시면 지정으로 확정하시는 것이 원래 이야기다.
         ⚠ 지정(can_pin)에서는 안 뺀다. 아무것도 안 고르신 손님께는 그대로 랜덤 배정된다 */
      'can_wish', not is_rep,
      /* 지정 목록에서 이름 옆에 「(대표)」를 적는다 (대표 2026-09-18
         «작가 지정에만 내이름 옆에 (대표) 라고 적어줘»).
         ⚠ 우선순위 목록에는 대표님이 안 나오니 이 표시는 지정에서만 보인다 */
      'is_rep', is_rep,
      'score', score, 'n', n,
      'took', took,
      'shots', shots)
    -- ★ 차례는 **섞는다** (대표 2026-09-17 «그냥 랜덤으로 하자»)
    order by random())
    , '[]'::jsonb)
  from base;
$function$;

-- ── 접수 — 같은 판정 + 대표 알림에 그날 다른 예식
CREATE OR REPLACE FUNCTION public.submit_booking_v2(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  new_id uuid; li jsonb; tot int; ph text; wd date; dup_at timestamptz;
  wish uuid[]; pin uuid; pin_fee int; pin_name text;
  clash text;   -- 지정한 작가님의 그날 다른 예식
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
    if wd is not null and not private.pick_day_ok(pin, wd) then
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
    /* 그날 그 작가님께 일반 배정으로 이미 잡힌 예식 (대표 2027-01-02 «지정으로 예약이 들어오면 나한테 그냥 알려줘
       그리고 스케줄을 바꾸고 계약카톡을 눌러서 보내게»). ⚠ 여기서 바꾸지 않는다 — 대표가 홈에서 바꾸신다 */
    select string_agg(coalesce(public.fmt_ktime(o.wedding_time), '시간 미정')
                      || coalesce(' ' || nullif(o.wedding_venue, ''), '')
                      || case when o.assignee_id = pin then '' else ' (서브)' end, ' / ' order by o.wedding_time)
      into clash
      from public.bookings o
     where o.id <> new_id and o.status <> '취소' and o.wedding_date = wd and pin in (o.assignee_id, o.sub_assignee_id);
  end if;

  perform private.otb_push('🔔 신규 예약',
    coalesce(nullif(payload->>'contractor_name',''),'')
    || coalesce(' · ' || nullif(payload->>'wedding_date',''), '')
    || coalesce(' · ' || nullif(payload->>'wedding_venue',''), '')
    -- 대표가 배정하실 때 알아야 할 것이라 알림에도 적는다
    || case when pin is not null then E'\n📌 작가 지정 — ' || pin_name || ' (바로 배정했습니다)'
                 || coalesce(E'\n⚠ 그날 이미 배정된 예식 — ' || clash
                             || E'\n작가를 바꾸신 뒤 계약안내를 보내 주세요', '')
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

-- ── 홈페이지 날짜 확인 — 바꾸시기 전까지 자리를 하나 더 센다
CREATE OR REPLACE FUNCTION private.open_blocks(p_from date, p_to date)
 RETURNS TABLE(d date, staff uuid, lo integer, hi integer)
 LANGUAGE sql
 STABLE
AS $function$
  select sb.the_date, sb.staff_id,
         case when x.whole then -1 when x.e is null then x.s - 240 else x.s - 120 end,
         case when x.whole then 9999 when x.e is null then x.s + 240 else x.e + case when x.e < x.s then 1440 else 0 end + 120 end
    from public.staff_busy sb
    cross join lateral (select sb.kind <> 'busy' or coalesce(sb.all_day, false) or coalesce(sb.at_time, '') = '' as whole,
                               private.min_of_day(nullif(sb.at_time, '')) as s, private.min_of_day(nullif(sb.end_time, '')) as e) x
   where sb.the_date between p_from and p_to
  union all
  /* 지정이 들어와 그 작가님이 시간이 붙는 예식 둘에 걸려 있으면, 먼저 있던 일반 배정은 다른 분이 맡아야 한다.
     그래서 「아직 안 정해진 예식」 처럼 한 자리를 더 센다 (2027-01-02) — 안 그러면 대표가 바꾸시기 전까지 자리가 하나 더 남아 보인다 */
  select b.wedding_date,
         case when b.pick_pin is distinct from w.staff
               and exists (select 1 from public.bookings p
                            where p.id <> b.id and p.status <> '취소' and p.wedding_date = b.wedding_date
                              and p.pick_pin = w.staff and p.assignee_id = w.staff
                              and private.too_close(p.wedding_time, b.wedding_time))
              then null else w.staff end,
         case when coalesce(b.wedding_time, '') = '' then -1 else private.min_of_day(b.wedding_time) - 240 end,
         case when coalesce(b.wedding_time, '') = '' then 9999 else private.min_of_day(b.wedding_time) + 240 end
    from public.bookings b
    cross join lateral (select b.assignee_id as staff union all select b.sub_assignee_id where b.sub_assignee_id is not null) w
   where b.status <> '취소' and b.wedding_date between p_from and p_to
$function$;
