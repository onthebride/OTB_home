-- 지정 예약은 계약금 확인 전엔 작가에게 안 보인다 (2026-12-06 대표 «이게 지정일 경우 계약 확정까지 되야
-- 작가 캘린더로 가야할거 같은데» → 두 안 중 «1번»)
--
-- 배정은 그대로 접수 때 바로 한다 (submit_booking_v2, 2026-09-17 허락받은 예외) — 그날은 그 작가로 잡아 둔다.
-- 바뀌는 것은 **작가 쪽에서 보이는 것**뿐이다. 계약금 확인 전에는
--   · 작가 캘린더(staff_calendar · shoot_items) · 폰 캘린더 구독(staff_cal_feed) · 이번 주 일정(staff_schedule)
--     · 할 일(staff_todo) · 내 기록 숫자(staff_stats) · 한 건 보기(staff_one) · 예식장 샘플(staff_gal_*)
--     에 안 나온다
--   · 배정 알림(assign_notify) · 바뀜/취소 알림(booking_change_notify) · 미리 알림(staff_remind_send)
--     · 월요일 체크 톡(staff_check_send_weekly · mark_weekly_sent) · 예식 전날 설문 톡(staff_survey_send_daily) 이 안 간다
--   · 계약금 전에 취소되면 작가는 아무것도 모른다
-- 계약금을 확인하는 순간 배정 알림이 그때 간다 (private.pick_release_notify)
--   → 홈 「배정 확인」 칸에도 그때 미확인으로 뜬다.
-- ⚠ 계약금 전에 대표가 지정을 취소하면(admin_cancel_pick) 보통 배정이 되어 캘린더에는 보이지만 알림은 안 보낸다 —
--   지정 취소는 「그 작가가 안 된다」 일 때 하는 것이라, 곧 작가를 바꾸실 사람에게 「배정되었습니다」 를 보내면 안 된다.
--
-- 그대로 두는 것:
--   · 그날은 잡혀 있다 — 다른 손님이 같은 작가를 지정 못 하고(submit_booking_v2·pick_staff_list),
--     작가가 그날 불가일을 넣으려 하면 「배정된 예식이 있는 날입니다. 대표에게 연락해 주세요」 로 막힌다(staff_busy_add*)
--   · 대표 화면은 그대로 다 보인다
--   · 대표가 직접 배정한 보통 예약은 계약금 전이어도 지금처럼 바로 보인다 — 이 규칙은 지정(pick_pin) 예약만
--
-- ⚠ 판정은 private.pick_hold 한 곳. 「지정이 있고 계약금이 아직」 이다.
-- ⚠ 고친 함수는 운영의 살아 있는 정의를 받아 그 자리만 바꿨다 (.backups/tests/pgrun/_pickhold_patch.mjs).

create or replace function private.pick_hold(p_pin uuid, p_dep boolean)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_pin is not null and not coalesce(p_dep, false)
$$;

-- ── private.shoot_items
CREATE OR REPLACE FUNCTION private.shoot_items(p_staff_id uuid, p_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_agg(jsonb_build_object(
          'booking_id', b.id, 'wedding_time', b.wedding_time, 'wedding_venue', b.wedding_venue,
          'role', case when b.assignee_id = p_staff_id then '메인' else '서브' end,
          'bride_name', b.bride_name, 'groom_name', b.groom_name,
          -- ⚠ 연락처는 예식 2주 전부터만. 날짜 칸과 같은 규칙이라야 한다
          'bride_phone', case when b.wedding_date <= current_date + 14 then b.bride_phone end,
          'groom_phone', case when b.wedding_date <= current_date + 14 then b.groom_phone end,
          -- 상품 (대표 2026-08-31). 서브는 상품과 무관하게 하는 일이 같다
          'product', case when b.assignee_id = p_staff_id
                          then coalesce(nullif(regexp_replace(coalesce(b.package,''), '\s*\(.*\)\s*', '', 'g'), ''), '베이직')
                          else '서브촬영' end,
          /* 신부님이 나를 지정하신 촬영인가 (대표 2026-09-19).
             ⚠ pick_pin 은 언제나 메인이다 — 서브로 들어가신 분께는 안 붙는다.
             ⚠ 받으실 돈은 서버가 셈해서 보낸다. 화면에서 다시 셈하면 수수료를
               다시 떼기로 하실 때 두 군데를 고쳐야 하고 한쪽이 남는다 */
          'pick_mine', (b.pick_pin is not null and b.pick_pin = p_staff_id),
          'pick_pay_won', case when b.pick_pin = p_staff_id
                               then private.pick_staff_pay(b.pick_fee_won) end,
          -- 촬영 옵션만. 앨범·출장·대표지정은 넣지 않는다.
          -- 다만 대표가 「작가에게도 보이기」를 켠 커스텀 옵션(얼리스타트 같은)은 뒤에 붙는다 (2026-11-22)
          'opts', (select coalesce(jsonb_agg(x), '[]'::jsonb) from unnest(array_remove(array[
                     case when coalesce(b.option_reception, false) then '연회장 인사촬영' end,
                     case when coalesce(b.option_pyebaek, false) then '폐백촬영' end,
                     case when coalesce(b.option_part2, false) then '2부 촬영' end,
                     case when b.photographer = '2인 촬영' then '2인 촬영' end], null)) x)
                   || private.custom_shoot(b, p_staff_id),
          -- 설문을 냈으면 카드에서 바로 열 수 있게 (대표 «오른쪽에 설문보는 버튼도 넣어줘»)
          'has_survey', exists(select 1 from public.surveys sv where sv.booking_id = b.id),
          -- 블로그·SNS 에 올려도 되는지 (대표 요청 2026-08-28)
          'photo_usage_agree', coalesce(b.photo_usage_agree, false))
          -- 같이 가는 작가 (대표 2026-09-05). 없으면 아무 칸도 안 붙는다
          || private.peer_of(b, p_staff_id)
          order by b.wedding_time)
        from public.bookings b
        where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
          and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date = p_day
$function$;

-- ── public.staff_calendar
CREATE OR REPLACE FUNCTION public.staff_calendar(p_staff_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  st public.staff; res jsonb; nd date;
  today date := (now() at time zone 'Asia/Seoul')::date;
  upto  date;   -- 어디까지 보여줄까 (아래 설명)
begin
  select * into st from public.staff where id = p_staff_id;
  if not found then return null; end if;
  if p_to < p_from or p_to > p_from + 400 then raise exception 'bad range'; end if;

  -- 가장 가까운 「날」
  select min(b.wedding_date) into nd from public.bookings b
   where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
     and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
     and b.wedding_date >= today;

  -- 예식은 «이틀 전부터» 보인다. 다만 이틀 안에 아무것도 없는 분도 있으니
  -- 가장 가까운 날 하나는 언제나 나오게 둔다 (그래서 greatest 다)
  upto := greatest(nd, today + 2);

  select jsonb_build_object(
    'staff_name', st.name,
    'staff_photo', st.photo_url,
    'from', p_from, 'to', p_to,
    -- 다음 촬영 — 첫째 날은 그대로, 그 뒤 이틀 안의 날은 more 에. 보고 있는 달과는 무관하다
    'next', case when nd is null then null else jsonb_build_object(
      'wedding_date', nd,
      'days', (nd - today),
      'items', private.shoot_items(p_staff_id, nd),
      -- 첫째 날 다음으로 오는 날들 (오늘+2 까지). 없으면 빈 목록
      'more', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'wedding_date', dd.wd,
                 'days', (dd.wd - today),
                 'items', private.shoot_items(p_staff_id, dd.wd)) order by dd.wd)
        from (select distinct b2.wedding_date as wd
              from public.bookings b2
              where (b2.assignee_id = p_staff_id or b2.sub_assignee_id = p_staff_id)
                and b2.status <> '취소' and not private.pick_hold(b2.pick_pin, b2.deposit_paid)
                and b2.wedding_date > nd and b2.wedding_date <= upto) dd), '[]'::jsonb)) end,
    'bookings', coalesce((select jsonb_agg(x order by x->>'wedding_date', x->>'wedding_time') from (
        select jsonb_build_object(
          'booking_id', b.id, 'wedding_date', b.wedding_date, 'wedding_time', b.wedding_time,
          'wedding_venue', b.wedding_venue,
          'role', case when b.assignee_id = p_staff_id then '메인' else '서브' end,
          'bride_name', b.bride_name, 'groom_name', b.groom_name,
          -- 연락처는 예식 2주 전부터 예식 뒤 한 달까지 (대표 2026-11-02 «지난것도 한달은 보여주게»). survey_view 와 같은 자
          'bride_phone', case when b.wedding_date <= current_date + 14 and b.wedding_date >= (current_date - interval '1 month')::date then b.bride_phone end,
          'groom_phone', case when b.wedding_date <= current_date + 14 and b.wedding_date >= (current_date - interval '1 month')::date then b.groom_phone end,
          /* 신부님이 나를 지정하신 촬영인가 (대표 2026-09-19).
             ⚠ pick_pin 은 언제나 메인이다 — 서브로 들어가신 분께는 안 붙는다.
             ⚠ 받으실 돈은 서버가 셈해서 보낸다. 화면에서 다시 셈하면 수수료를
               다시 떼기로 하실 때 두 군데를 고쳐야 하고 한쪽이 남는다 */
          'pick_mine', (b.pick_pin is not null and b.pick_pin = p_staff_id),
          'pick_pay_won', case when b.pick_pin = p_staff_id
                               then private.pick_staff_pay(b.pick_fee_won) end,
          'option_reception', b.option_reception, 'option_pyebaek', b.option_pyebaek,
          'option_part2', b.option_part2, 'photographer', b.photographer, 'rep_designation', b.rep_designation,
          -- 대표가 「작가에게도 보이기」를 켠 커스텀 옵션 이름 (2026-11-22)
          'custom_shoot', private.custom_shoot(b, p_staff_id),
          -- 신부가 촬영 설문을 냈는지. 냈으면 캘린더에서 바로 열 수 있게 한다
          'has_survey', exists(select 1 from public.surveys s where s.booking_id = b.id),
          'photo_usage_agree', coalesce(b.photo_usage_agree, false)
        ) || private.peer_of(b, p_staff_id) as x
        from public.bookings b
        where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
          and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date between p_from and p_to) t), '[]'::jsonb),
    'busy', coalesce((select jsonb_agg(jsonb_build_object(
          'id', sb.id, 'the_date', sb.the_date, 'kind', sb.kind,
          'at_time', sb.at_time, 'end_time', sb.end_time, 'place', sb.place, 'note', sb.note,
          'title', sb.title, 'all_day', sb.all_day, 'group_id', sb.group_id, 'span', sb.span,
          -- 묶음이면 전체가 언제부터 언제까지인지 (달력 범위 밖까지 포함해서 센다)
          'g_from', g.g_from, 'g_to', g.g_to, 'g_n', g.g_n,
          -- 쭉 이어지는 묶음이면 첫날 시작·마지막날 종료 (화면이 한 줄로 그린다)
          'g_at', g.g_at, 'g_end', g.g_end)
          order by sb.the_date, sb.all_day desc, sb.at_time)
        from public.staff_busy sb
        left join lateral (
          select min(o.the_date) g_from, max(o.the_date) g_to, count(*)::int g_n,
                 (array_agg(o.at_time order by o.the_date) filter (where o.at_time is not null))[1] g_at,
                 (array_agg(o.end_time order by o.the_date desc) filter (where o.end_time is not null))[1] g_end
          from public.staff_busy o
          where o.group_id = sb.group_id and o.staff_id = sb.staff_id
        ) g on sb.group_id is not null
        where sb.staff_id = p_staff_id and sb.the_date between p_from and p_to), '[]'::jsonb)
  ) into res;
  return res;
end$function$;

-- ── public.staff_cal_feed
CREATE OR REPLACE FUNCTION public.staff_cal_feed(p_token text, p_client text DEFAULT 'other'::text, p_ua text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  sid uuid;
  today date := (now() at time zone 'Asia/Seoul')::date;
  cl text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return null; end if;
  select f.staff_id into sid from private.staff_cal_feed f where f.token = p_token;
  if sid is null then return null; end if;

  cl := case when p_client in ('google', 'apple', 'naver') then p_client else 'other' end;
  insert into private.staff_cal_fetch as x (staff_id, client, last_ua) values (sid, cl, left(p_ua, 200))
  on conflict (staff_id, client) do update set last_at = now(), n = x.n + 1, last_ua = left(p_ua, 200);

  return jsonb_build_object('events', coalesce((
    select jsonb_agg(jsonb_build_object(
             /* 일정 번호 — 예약 번호를 그대로 쓰지 않는다. 예약 번호는 신부님 포털 열쇠다.
                구독한 일정은 구글·애플·네이버 서버에 남으므로 거기 열쇠가 남으면 안 된다.
                늘 같은 값이라야 시각이 바뀐 일정이 새 일정이 아니라 같은 일정으로 잡힌다 */
             'id', md5('otb-cal:' || b.id::text),
             'date', b.wedding_date,
             'time', b.wedding_time,
             'venue', b.wedding_venue,
             'role', case when b.assignee_id = sid then '메인' else '서브' end,
             'reception', coalesce(b.option_reception, false),
             'pyebaek', coalesce(b.option_pyebaek, false),
             'part2', coalesce(b.option_part2, false),
             'two', coalesce(b.photographer = '2인 촬영', false),
             -- 대표가 「작가에게도 보이기」를 켠 커스텀 옵션 이름 (2026-11-22)
             'extra', private.custom_shoot(b, sid),
             'pick', coalesce(b.pick_pin = sid, false),
             'rep', coalesce(b.rep_designation, false),
             'peer_role', pr.peer->>'peer_role',
             'peer_name', pr.peer->>'peer_name',
             -- 신랑신부 이름 (대표 2026-11-02 «신랑신부 이름 넣어»). 연락처는 여전히 안 싣는다
             'groom', nullif(trim(b.groom_name), ''),
             'bride', nullif(trim(b.bride_name), ''))
           order by b.wedding_date, b.wedding_time)
    from public.bookings b
    cross join lateral (select private.peer_of(b, sid) as peer) pr
    where (b.assignee_id = sid or b.sub_assignee_id = sid)
      and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and b.wedding_date >= today - 60), '[]'::jsonb));
end$function$;

-- ── public.staff_schedule
CREATE OR REPLACE FUNCTION public.staff_schedule(p_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st public.staff; arr jsonb; mon date;
begin
  select * into st from public.staff where id = p_staff_id;
  if not found then return null; end if;
  mon := current_date - ((extract(dow from current_date)::int + 6) % 7);   -- 가장 최근 월요일
  select coalesce(jsonb_agg(x order by (x->>'wedding_date'), (x->>'wedding_time')), '[]'::jsonb) into arr
  from (
    select jsonb_build_object(
      'booking_id', b.id,
      'role', case when b.assignee_id = p_staff_id then '메인' else '서브' end,
      'wedding_date', b.wedding_date, 'wedding_time', b.wedding_time, 'wedding_venue', b.wedding_venue,
      'bride_name', b.bride_name, 'bride_phone', b.bride_phone,
      'groom_name', b.groom_name, 'groom_phone', b.groom_phone,
      'option_reception', b.option_reception, 'option_pyebaek', b.option_pyebaek, 'option_part2', b.option_part2,
      'option_album', b.option_album, 'photographer', b.photographer, 'rep_designation', b.rep_designation, 'custom_options', b.custom_options,
      'custom_shoot', private.custom_shoot(b, p_staff_id),
      'package', b.package,
      'has_survey', exists(select 1 from public.surveys s where s.booking_id = b.id),
      'sub_name',  (select s2.name  from public.staff s2 where s2.id = b.sub_assignee_id and b.assignee_id = p_staff_id and b.photographer = '2인 촬영'),
      'sub_phone', (select s2.phone from public.staff s2 where s2.id = b.sub_assignee_id and b.assignee_id = p_staff_id and b.photographer = '2인 촬영'),
      'chk', (select jsonb_build_object('attend', c.attend, 'arrival', c.arrival, 'options', c.options,
                                        'note', c.note, 'checked_at', c.checked_at,
                                        'survey_ack_at', c.survey_ack_at,
                                        'done', public.check_done(b.id, p_staff_id))
              from public.assignment_checks c where c.booking_id = b.id and c.staff_id = p_staff_id)
    ) as x
    from public.bookings b
    where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
      and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and b.wedding_date >= current_date
      and b.wedding_date between mon + 3 and mon + 9
  ) t;
  return jsonb_build_object('staff_name', st.name, 'schedule', arr,
                            'week_from', mon + 3, 'week_to', mon + 9);
end$function$;

-- ── public.staff_todo
CREATE OR REPLACE FUNCTION public.staff_todo(p_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  items jsonb;
  /* ⚠ 2026-08-31 대표 «알림톡링크는 그냥 두자 나중에 / 캘린더는 월요일체크 설문 체크는
       그냥 확인에 띄우지 말고».
     알림톡 링크를 캘린더로 넘기지 않기로 했으므로, 체크는 알림톡이 데려가는 그 페이지에서
     한다. 캘린더에도 띄우면 같은 일이 두 군데 있는 셈이라 어디서 해야 하는지 헷갈린다.
     **셈하는 길은 그대로 살려 뒀다** — 나중에 합칠 때 이 한 줄만 true 로 바꾸면 된다.
     (화면도 이미 check·survey 를 그릴 줄 안다) */
  SHOW_WEDDING constant boolean := false;
begin
  if not exists (select 1 from public.staff where id = p_staff_id and coalesce(active,false)) then
    raise exception 'staff not found';
  end if;

  /* ⚠ 예식 한 줄(private.wedding_line)은 **여기서** 만든다. 아래에서 m.*::bookings 로
       되돌리려 하면 «cannot cast type record to bookings» 로 터진다 — is_main 을 하나
       더 붙이는 순간 그 줄은 더 이상 bookings 가 아니다 */
  with mine as (
    select b.id, b.wedding_date, b.check_sent_at, b.sub_check_sent_at, b.alimtalk_sent,
           (b.assignee_id = p_staff_id) as is_main,
           private.wedding_line(b) as line
    from public.bookings b
    where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
      and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date >= today
  ),
  /* ① 월요일 체크 — 참석·도착·옵션.
     ⚠ 「보낸 것」만 센다. 안 보낸 예식까지 세면 다음 달 것이 전부 할 일로 뜬다
       (월요일 톡이 나가면 그 주 예식에 도장이 찍힌다 — 20260831a) */
  chk as (
    select 'check'::text as kind, m.id as booking_id, null::bigint as notice_id,
           m.wedding_date as day, 0 as pri,
           '예식 확인이 필요해요' as title,
           m.line as body,
           (case when m.is_main then '메인' else '서브' end) as role,
           null::text as at
    from mine m
    where SHOW_WEDDING
      and (case when m.is_main then m.check_sent_at else m.sub_check_sent_at end) is not null
      and not public.check_done(m.id, p_staff_id)
  ),
  /* ② 예식 전 신부 설문 확인 — 설문 톡(T)을 받은 사람만.
     설문이 실제로 들어온 예식만 (안 들어왔으면 볼 것이 없다) */
  sv as (
    select 'survey'::text, m.id, null::bigint,
           m.wedding_date, 1,
           '신부님 설문을 확인해 주세요',
           m.line,
           (case when m.is_main then '메인' else '서브' end),
           null::text
    from mine m
    where SHOW_WEDDING
      and (coalesce(m.alimtalk_sent, '{}'::jsonb) -> ('T:' || p_staff_id::text)) is not null
      and exists (select 1 from public.surveys s where s.booking_id = m.id)
      and not exists (select 1 from public.assignment_checks c
                       where c.booking_id = m.id and c.staff_id = p_staff_id
                         and c.survey_ack_at is not null)
  ),
  /* ③ 안 읽은 알림 — 배정·변경·취소·공지·자동멈춤이 다 여기로 온다.
     읽은 것은 「지난 소식」으로 내려간다 (staff_notices 가 준다) */
  nt as (
    select 'notice'::text, n.booking_id, n.id,
           null::date, 2,
           n.title, n.body, null::text,
           to_char(n.created_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI')
    from public.staff_notice n
    where n.staff_id = p_staff_id and n.read_at is null
  ),
  all_ as (select * from chk union all select * from sv union all select * from nt)
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', kind, 'booking_id', booking_id, 'notice_id', notice_id,
           'day', day, 'title', title, 'body', body, 'role', role, 'at', at)
         -- 예식이 가까운 것부터. 날짜가 없는 알림은 뒤로 보내고 최근 것부터
         order by pri, day nulls last, notice_id desc nulls last), '[]'::jsonb)
    into items from all_;

  return jsonb_build_object('n', jsonb_array_length(items), 'items', items);
end$function$;

-- ── public.staff_stats
CREATE OR REPLACE FUNCTION public.staff_stats(p_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  st public.staff;
  today date := (now() at time zone 'Asia/Seoul')::date;
  res jsonb; venues jsonb; fb jsonb; said jsonb; subs jsonb;
begin
  select * into st from public.staff where id = p_staff_id;
  if not found then return null; end if;

  with raw as (
    select 0 as src, private.venue_canon(b.wedding_venue) as vkey,
           b.wedding_venue as venue, b.wedding_date as d
    from public.bookings b
    where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and coalesce(nullif(trim(b.wedding_venue), ''), '') <> ''
      and p_staff_id in (b.assignee_id, b.sub_assignee_id)
    union all
    select 1, private.venue_canon_key(h.venue_key), h.venue, h.shot_on
    from public.staff_history h
    where h.staff_id = p_staff_id
  ),
  uniq as (select distinct on (vkey, d) * from raw order by vkey, d, src),
  per as (
    select vkey, (array_agg(venue order by d desc))[1] as venue,
           count(*) filter (where d <  today) as been,
           count(*) filter (where d >= today) as booked
    from uniq group by vkey
  )
  select jsonb_build_object(
    'shots',  coalesce((select sum(been)   from per), 0),
    'booked', coalesce((select sum(booked) from per), 0),
    'venues', coalesce((select count(*)    from per where been > 0), 0),
    'first',  (select min(d) from uniq where d < today),
    'last',   (select max(d) from uniq where d < today)
  ) into res;

  with raw as (
    select 0 as src, private.venue_canon(b.wedding_venue) as vkey,
           b.wedding_venue as venue, b.wedding_date as d
    from public.bookings b
    where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and coalesce(nullif(trim(b.wedding_venue), ''), '') <> ''
      and p_staff_id in (b.assignee_id, b.sub_assignee_id)
    union all
    select 1, private.venue_canon_key(h.venue_key), h.venue, h.shot_on
    from public.staff_history h where h.staff_id = p_staff_id
  ),
  uniq as (select distinct on (vkey, d) * from raw order by vkey, d, src)
  select coalesce(jsonb_agg(t order by t.n desc, t.venue), '[]'::jsonb) into venues
  from (
    select (array_agg(venue order by d desc))[1] as venue, count(*)::int as n
    from uniq where d < today group by vkey order by count(*) desc limit 10) t;

  with f as (
    select fb.*, private.fb_score(fb.*) as score
    from public.feedback fb where fb.staff_id = p_staff_id
  ),
  tgt as (
    select count(*) as n from public.bookings b
    where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.assignee_id = p_staff_id
      and b.wedding_date is not null and b.wedding_date < today
  )
  select jsonb_build_object(
    'n',        (select count(*) from f),
    'score',    (select round(avg(score)::numeric, 1)     from f),
    'overall',  (select round(avg(overall)::numeric, 1)   from f),
    'rec',      (select round(avg(recommend)::numeric, 1) from f),
    'target',   (select n from tgt),
    'rate',     (select case when (select n from tgt) = 0 then null
                       else least(100, round(100.0 * (select count(*) from f) / (select n from tgt))) end),
    'late',     (select count(*) from f where arrival <> 'ontime')
  ) into fb;

  select jsonb_build_object('n', count(*), 'avg', round(avg(sub_stars)::numeric, 1))
    into subs from public.feedback where sub_staff_id = p_staff_id and sub_stars is not null;

  -- 신부님 이름을 넣는다 (대표 요청 2026-08-26). 번호·이메일은 여전히 안 낸다
  select coalesce(jsonb_agg(t order by t.wedding_date desc nulls last), '[]'::jsonb) into said
  from (
    select b.wedding_date, b.wedding_venue,
           coalesce(nullif(trim(b.bride_name), ''), nullif(trim(b.contractor_name), '')) as bride_name,
           f.overall, f.recommend, f.arrival,
           nullif(trim(coalesce(f.message, '')), '')  as message,
           nullif(trim(coalesce(f.next_req, '')), '') as next_req,
           (f.sub_staff_id = p_staff_id) as as_sub,
           case when f.sub_staff_id = p_staff_id then f.sub_stars else null end as sub_stars
    from public.feedback f
    join public.bookings b on b.id = f.booking_id
    where (f.staff_id = p_staff_id or f.sub_staff_id = p_staff_id)
      and (coalesce(f.message, '') <> '' or coalesce(f.next_req, '') <> '')) t;

  return jsonb_build_object(
    'ok', true, 'staff_name', st.name, 'today', today,
    'shot', res, 'venues', venues, 'fb', fb, 'sub', subs, 'said', said);
end$function$;

-- ── public.staff_one
CREATE OR REPLACE FUNCTION public.staff_one(p_booking_id uuid, p_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare st public.staff; b public.bookings;
begin
  select * into st from public.staff where id = p_staff_id;
  if not found then return null; end if;
  select * into b from public.bookings
    where id = p_booking_id and (assignee_id = p_staff_id or sub_assignee_id = p_staff_id) and status <> '취소' and not private.pick_hold(pick_pin, deposit_paid);
  if not found then return null; end if;
  return jsonb_build_object('staff_name', st.name, 'schedule', jsonb_build_array(jsonb_build_object(
    'booking_id', b.id,
    'role', case when b.assignee_id = p_staff_id then '메인' else '서브' end,
    'wedding_date', b.wedding_date, 'wedding_time', b.wedding_time, 'wedding_venue', b.wedding_venue,
    'bride_name', b.bride_name, 'bride_phone', b.bride_phone,
    'groom_name', b.groom_name, 'groom_phone', b.groom_phone,
    'option_reception', b.option_reception, 'option_pyebaek', b.option_pyebaek, 'option_part2', b.option_part2,
    'option_album', b.option_album, 'photographer', b.photographer, 'rep_designation', b.rep_designation, 'custom_options', b.custom_options,
    'custom_shoot', private.custom_shoot(b, p_staff_id),
    'package', b.package,
    'has_survey', exists(select 1 from public.surveys s where s.booking_id = b.id),
    'sub_name',  (select s2.name  from public.staff s2 where s2.id = b.sub_assignee_id and b.assignee_id = p_staff_id and b.photographer = '2인 촬영'),
    'sub_phone', (select s2.phone from public.staff s2 where s2.id = b.sub_assignee_id and b.assignee_id = p_staff_id and b.photographer = '2인 촬영'),
    'chk', (select jsonb_build_object('attend', c.attend, 'arrival', c.arrival, 'options', c.options,
                                      'note', c.note, 'checked_at', c.checked_at,
                                      'survey_ack_at', c.survey_ack_at,
                                      'done', public.check_done(b.id, p_staff_id))
            from public.assignment_checks c where c.booking_id = b.id and c.staff_id = p_staff_id)
  )));
end$function$;

-- ── public.staff_gal_counts
CREATE OR REPLACE FUNCTION public.staff_gal_counts(p_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare today date := (now() at time zone 'Asia/Seoul')::date; res jsonb;
begin
  if not private.gal_sample_on(p_staff_id) then return '{}'::jsonb; end if;
  with bk as (
    select b.id, b.wedding_venue from public.bookings b
    where (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
      and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date >= today
      and coalesce(b.wedding_venue, '') <> ''
  ),
  pr as (select * from private.venue_gal_pairs(array(select distinct bk.wedding_venue from bk))),
  n as (
    select pr.venue_in, count(*)::int as n
    from pr join public.gallery g on g.venue = pr.gal_venue
    group by pr.venue_in
  )
  select coalesce(jsonb_object_agg(bk.id, n.n), '{}'::jsonb) into res
  from bk join n on n.venue_in = bk.wedding_venue;
  return res;
end$function$;

-- ── public.staff_gal_samples
CREATE OR REPLACE FUNCTION public.staff_gal_samples(p_staff_id uuid, p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare bk public.bookings; today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if not private.gal_sample_on(p_staff_id) then return jsonb_build_object('ok', false); end if;
  select * into bk from public.bookings b
   where b.id = p_booking_id
     and (b.assignee_id = p_staff_id or b.sub_assignee_id = p_staff_id)
     and b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date >= today;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'venue', bk.wedding_venue, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('image_url', g.image_url, 'venue', g.venue)
                     order by g.created_at desc, g.id)
    from public.gallery g
    where g.venue in (select p.gal_venue from private.venue_gal_pairs(array[bk.wedding_venue]) p)),
    '[]'::jsonb));
end$function$;

-- ── private.staff_remind_send
CREATE OR REPLACE FUNCTION private.staff_remind_send(p_dry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  now_kst timestamp := (now() at time zone 'Asia/Seoul');
  today   date := now_kst::date;
  hh      int  := extract(hour from now_kst)::int;
  r record; it record; n int := 0; rows_ jsonb := '[]'::jsonb;
  ttl text; msg text; whenw text; lines text[]; refs text[];
begin
  for r in
    select st.id as staff_id, st.name, a.ahead, (today + a.ahead) as d
      from public.staff st
      cross join lateral unnest(st.remind_ahead) as a(ahead)
     where coalesce(st.active, false)
       and extract(hour from st.remind_at)::int = hh
  loop
    whenw := case r.ahead when 0 then '오늘' when 1 then '내일' when 2 then '모레'
                          else r.ahead || '일 뒤' end;

    lines := '{}'; refs := '{}';
      for it in
        -- ① 우리 예식
        select 'b:' || b.id::text as ref,
               coalesce(public.fmt_ktime(b.wedding_time), '시간 미정')
               || coalesce(' · ' || nullif(b.wedding_venue, ''), '')
               || case when b.assignee_id = r.staff_id then '' else ' (서브)' end as line
          from public.bookings b
         where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid) and b.wedding_date = r.d
           and r.staff_id in (b.assignee_id, b.sub_assignee_id)
        union all
        -- ② 작가님이 적어두신 일정. 제목·메모는 안 싣는다
        select 'p:' || sb.id::text,
               private.busy_label(sb, '')
          from public.staff_busy sb
         where sb.staff_id = r.staff_id and sb.the_date = r.d
        order by 2
      loop
        if exists (select 1 from private.staff_remind_log g
                    where g.staff_id = r.staff_id and g.the_date = r.d
                      and g.ref = it.ref and g.ahead = r.ahead) then
          continue;
        end if;
        lines := lines || it.line;
        refs  := refs  || it.ref;
      end loop;

      if array_length(lines, 1) is null then continue; end if;

      ttl := '📅 ' || whenw || ' 일정이 있어요';
      msg := to_char(r.d, 'MM월 DD일') || '(' ||
             (array['일','월','화','수','목','금','토'])[extract(dow from r.d)::int + 1] || ')'
             || E'\n' || array_to_string(lines, E'\n');

      rows_ := rows_ || jsonb_build_object('staff', r.name, 'ahead', r.ahead,
                                           'date', r.d, 'n', array_length(lines, 1));
      n := n + 1;
      if not p_dry then
        insert into public.staff_notice(staff_id, booking_id, kind, title, body)
        values (r.staff_id, null, 'remind', ttl, msg);
        perform private.otb_push(ttl, msg, '/staff-calendar?s=' || r.staff_id::text, r.staff_id);
        insert into private.staff_remind_log(staff_id, the_date, ref, ahead)
        select r.staff_id, r.d, x, r.ahead from unnest(refs) x
        on conflict do nothing;
      end if;
  end loop;

  return jsonb_build_object('ok', true, 'dry', p_dry, 'hour', hh, 'sent', n, 'rows', rows_);
end$function$;

-- ── private.staff_check_send_weekly
CREATE OR REPLACE FUNCTION private.staff_check_send_weekly(p_dry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  d0 date := date_trunc('week', (now() at time zone 'Asia/Seoul')::date)::date;  -- 이번 주 월요일
  r record; n int := 0; vars jsonb; out_rows jsonb := '[]'::jsonb; n_mark int := 0; m int;
begin
  if not p_dry and exists (select 1 from private.send_hold h where h.kind = 'S' and h.on_date = d0) then
    return jsonb_build_object('ok', true, 'held', true, 'week_of', d0, 'n', 0);
  end if;

  for r in
    -- 메인·서브 가릴 것 없이 «이번 주에 나갈 사람» 이면 받는다.
    -- 한 작가가 이번 주에 세 건이어도 한 통만 간다 (버튼을 누르면 다 보인다)
    select st.id, st.name, st.phone, count(*) as n_wed, min(b.wedding_date) as first_wed
    from public.bookings b
    join public.staff st on st.id in (b.assignee_id, b.sub_assignee_id)
    where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and b.wedding_date >= d0 and b.wedding_date < d0 + 7
      and coalesce(st.active, false)
      and coalesce(st.phone, '') <> ''
      -- 대표를 걸러내지 않는 것은 일부러다 (대표 요청 2026-08-25 «나한테도 톡 주고»).
      -- 본인도 찍으러 나가니 이번 주 일정을 같은 방식으로 받는 게 맞다
      --
      -- 이번 주에 이미 보냈으면 다시 안 보낸다 (크론이 두 번 돌아도 안전하게)
      and not exists (
        select 1 from private.alimtalk_outbox o
        where o.template = 'S' and o.phone = st.phone
          and o.created_at >= (d0::timestamp at time zone 'Asia/Seoul'))
    group by st.id, st.name, st.phone
    order by st.name
  loop
    out_rows := out_rows || jsonb_build_object(
      'staff', r.name, 'phone', right(r.phone, 4), 'weddings', r.n_wed, 'first', r.first_wed);
    if not p_dry then
      vars := jsonb_build_object('#{작가명}', coalesce(r.name, ''), '#{작가ID}', r.id::text);
      perform private.alimtalk_dispatch(null, 'S', r.phone, vars);
      /* 폰 알림도 같이 (대표 2026-09-28 «지금 월요일 체크는 핸드폰 알림 안나가?» → «작가 캘린더»).
         ⚠⚠ 알림함 줄은 안 만든다 — 확인 칸의 「확인 완료」 는 예식마다 세 가지를 체크하는 것이라
           (staff_todo 의 check 갈래) 「확인했어요」 하나짜리 줄을 더하면 누를 것이 둘이 된다.
           이건 종을 울리는 것뿐이고, 할 일은 확인 칸에 그대로 있다.
         ⚠ 기기를 등록 안 하신 분께는 그냥 안 간다. 알림톡은 그대로 받으신다 */
      perform private.otb_push(
        '📅 이번 주 촬영 ' || r.n_wed || '건',
        to_char(r.first_wed, 'MM월 DD일') || '부터 · 캘린더 「확인」 칸에서 확인 부탁드려요',
        '/staff-calendar?s=' || r.id::text, r.id);
      -- ★ 여기가 이번에 더한 것 — 그 주 예식들에 «체크 요청이 나갔다» 를 남긴다.
      --   이게 없으면 admin_unconfirmed() 가 이 건들을 아예 안 문다
      select private.mark_weekly_sent(r.id, d0, now()) into m;
      n_mark := n_mark + m;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'dry', p_dry, 'held', false, 'week_of', d0,
    'n', n, 'marked', n_mark, 'rows', out_rows);
end$function$;

-- ── private.mark_weekly_sent
CREATE OR REPLACE FUNCTION private.mark_weekly_sent(p_staff_id uuid, p_week date, p_at timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'pg_temp'
AS $function$
declare a int; b int;
begin
  -- ⚠ 배정은 안 건드린다. 이미 찍힌 것도 안 덮는다
  update public.bookings x set check_sent_at = p_at
   where x.assignee_id = p_staff_id and x.status <> '취소' and not private.pick_hold(x.pick_pin, x.deposit_paid)
     and x.wedding_date >= p_week and x.wedding_date < p_week + 7
     and x.check_sent_at is null;
  get diagnostics a = row_count;

  update public.bookings x set sub_check_sent_at = p_at
   where x.sub_assignee_id = p_staff_id and x.status <> '취소' and not private.pick_hold(x.pick_pin, x.deposit_paid)
     and x.wedding_date >= p_week and x.wedding_date < p_week + 7
     and x.sub_check_sent_at is null;
  get diagnostics b = row_count;

  return a + b;
end$function$;

-- ── private.staff_survey_send_daily
CREATE OR REPLACE FUNCTION private.staff_survey_send_daily(p_dry boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  d0 date := (now() at time zone 'Asia/Seoul')::date;        -- 오늘(보내는 날)
  d1 date := (now() at time zone 'Asia/Seoul')::date + 1;    -- 내일 예식
  r record; n int := 0; vars jsonb; line text; has_sv boolean; out_rows jsonb := '[]'::jsonb;
begin
  -- 대표가 오늘은 안 보내기로 했으면 여기서 끝낸다 (다음 날은 다시 나간다)
  if not p_dry and exists (select 1 from private.send_hold h where h.kind = 'T' and h.on_date = d0) then
    return jsonb_build_object('ok', true, 'held', true, 'for_date', d1, 'n', 0);
  end if;

  for r in
    -- 메인과 서브에게 각각 간다. 두 분이 가는 예식이면 둘 다 신부 설문을 봐야 한다.
    -- 보냈다는 표시는 «T:<작가ID>» 로 남긴다 — 손 버튼(admin_send_staff_survey)과 같은 열쇠라
    -- 손으로 먼저 보냈으면 자동으로 또 가지 않는다.
    -- 예약은 b.* 로 풀지 말고 «b» 통째로 들고 다닌다 — private.wedding_line 이 bookings 형을
    -- 받는데, 다른 칸과 섞어 편 record 는 그 형으로 못 바꾼다 (coerce_record_to_complex)
    select b as bk, st.id as staff_id, st.name as staff_name, st.phone as staff_phone
    from public.bookings b
    join public.staff st on st.id in (b.assignee_id, b.sub_assignee_id)
    where b.status <> '취소' and not private.pick_hold(b.pick_pin, b.deposit_paid)
      and b.wedding_date = d1
      and coalesce(st.phone, '') <> ''
      and (coalesce(b.alimtalk_sent, '{}'::jsonb) -> ('T:' || st.id::text)) is null
    order by st.name
  loop
    -- 설문이 아직이면 그렇다고 적어 보낸다 (손 버튼과 같은 문장)
    has_sv := exists (select 1 from public.surveys sv where sv.booking_id = (r.bk).id);
    line := private.wedding_line(r.bk) || case when has_sv then '' else ' (설문 미작성)' end;
    out_rows := out_rows || jsonb_build_object(
      'staff', r.staff_name, 'phone', right(r.staff_phone, 4), 'line', line,
      'link', '/survey-view?b=' || (r.bk).id::text || '&s=' || r.staff_id::text);
    if not p_dry then
      vars := jsonb_build_object(
        '#{작가명}', coalesce(r.staff_name, ''),
        '#{예식정보}', line,
        -- 여기에 «&s=<작가ID>» 를 같이 실어야 열었을 때 확인 단추가 뜬다 (위 설명 참고)
        '#{예약ID}', (r.bk).id::text || '&s=' || r.staff_id::text);
      perform private.alimtalk_dispatch((r.bk).id, 'T', r.staff_phone, vars);
      update public.bookings
         set alimtalk_sent = coalesce(alimtalk_sent, '{}'::jsonb)
             || jsonb_build_object('T:' || r.staff_id::text, to_jsonb(now()))
       where id = (r.bk).id;
      /* 폰 알림도 같이 (대표 2026-09-28 «예식전에도 알림톡과 캘린더 알림 가게해줘»).
         ⚠⚠ 잠금화면에 **신부님 성함을 싣지 않는다.** line 에는 들어 있지만
           폰 알림은 옆 사람도 본다 — 시각·예식장까지만 (미리 알림과 같은 규칙).
         ⚠ 알림함 줄은 안 만든다 — 확인 칸에 그 예식의 설문 줄이 이미 있다 */
      perform private.otb_push(
        '📋 내일 예식 · 확인 부탁드려요',
        coalesce(public.fmt_ktime((r.bk).wedding_time), '시간 미정')
          || coalesce(' · ' || nullif((r.bk).wedding_venue, ''), '')
          || case when has_sv then ' · 캘린더 「확인」 칸에서 신부님 설문을 보실 수 있어요'
                  else ' · 신부님 설문은 아직이에요' end,
        '/staff-calendar?s=' || r.staff_id::text, r.staff_id);
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'dry', p_dry, 'held', false, 'for_date', d1, 'n', n, 'rows', out_rows);
end$function$;

-- ── private.assign_notify
CREATE OR REPLACE FUNCTION private.assign_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'pg_temp'
AS $function$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  line text;
  -- 한 사람에게 두 번 알리지 않는다 (메인에서 서브로 옮겨도 «배정» 한 번)
  added uuid[] := '{}';
  gone  uuid[] := '{}';
  who uuid; nm text;
begin
  -- 지난 예식·취소된 예식은 알릴 것이 없다
  if new.wedding_date is null or new.wedding_date < today then return new; end if;
  if new.status = '취소' then return new; end if;

  if tg_op = 'INSERT' then
    added := array_remove(array[new.assignee_id, new.sub_assignee_id], null);
  else
    if new.assignee_id is distinct from old.assignee_id then
      if new.assignee_id is not null then added := added || new.assignee_id; end if;
      if old.assignee_id is not null then gone := gone || old.assignee_id; end if;
    end if;
    if new.sub_assignee_id is distinct from old.sub_assignee_id then
      if new.sub_assignee_id is not null then added := added || new.sub_assignee_id; end if;
      if old.sub_assignee_id is not null then gone := gone || old.sub_assignee_id; end if;
    end if;
  end if;

  -- 메인↔서브로 자리만 바뀐 사람은 «빠짐» 이 아니다
  gone := array(select x from unnest(gone) x where not (x = any(added)));
  added := array(select distinct x from unnest(added) x);

  /* 지정 예약은 계약금 확인 전엔 작가에게 알리지 않는다 (대표 2026-12-06
       «이게 지정일 경우 계약 확정까지 되야 작가 캘린더로 가야할거 같은데»).
     새로 들어온 사람은 지금(new) 기준, 빠진 사람은 그 전(old) 기준 — 본 적 없는 예식에서 빠졌다고 알리지 않는다.
     계약금이 들어와 보이게 되는 순간의 배정 알림은 private.pick_release_notify 가 보낸다 */
  if private.pick_hold(new.pick_pin, new.deposit_paid) then added := '{}'; end if;
  if tg_op = 'UPDATE' then
    if private.pick_hold(old.pick_pin, old.deposit_paid) then gone := '{}'; end if;
  end if;

  if array_length(added, 1) is null and array_length(gone, 1) is null then return new; end if;
  line := private.wedding_line(new);

  /* pushed_at 을 null 로 넣으면 3분 뒤 크론이 모아서 폰으로 보낸다.
     ⚠ 2026-08-31 까지는 대표만 빼고 있었다. 대표 «내 스케줄 배정했는데 알림이 안가는거 같아»
       로 되돌렸다 — 대표도 작가로 나가시고, 배정하는 일과 폰에서 확인하는 일은 다르다.
       한꺼번에 배정해도 크론이 한 통으로 묶어주므로 시끄럽지 않다 */
  foreach who in array added loop
    select st.name into nm from public.staff st
      where st.id = who and coalesce(st.active, false);
    if nm is null then continue; end if;
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (who, new.id, 'assign', '📌 새 예식이 배정되었습니다',
      line || E'\n' || (case when new.assignee_id = who then '메인작가' else '서브작가' end)
           || '로 배정되었습니다.', null);
  end loop;

  foreach who in array gone loop
    select st.name into nm from public.staff st
      where st.id = who and coalesce(st.active, false);
    if nm is null then continue; end if;
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (who, new.id, 'unassign', '↩ 배정이 해제되었습니다',
      line || E'\n스케줄이 취소되었습니다.', null);
  end loop;

  return new;
end$function$;

-- ── private.booking_change_notify
CREATE OR REPLACE FUNCTION private.booking_change_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'pg_temp'
AS $function$
declare
  changed text[] := '{}';
  msg text; who uuid; nm text; ttl text;
  targets uuid[];
  -- 옵션 칸 이름 → 손님·작가가 부르는 이름
  opt_names text[] := array['연회장 인사촬영', '폐백촬영', '2부 촬영'];
  olds boolean[]; news boolean[]; i int;
begin
  -- 지난 예식은 알릴 것이 없다
  if coalesce(new.wedding_date, old.wedding_date) < (now() at time zone 'Asia/Seoul')::date then
    return new;
  end if;

  /* 지정 예약은 계약금 확인 전엔 작가가 본 적이 없다 (대표 2026-12-06) — 바뀌었다·취소됐다 알릴 것도 없다.
     보이게 되는 순간의 배정 알림은 private.pick_release_notify 가 보낸다 */
  if private.pick_hold(old.pick_pin, old.deposit_paid) then return new; end if;

  if new.status = '취소' and old.status is distinct from '취소' then
    changed := changed || '취소되었습니다'::text;
  else
    if new.wedding_date is distinct from old.wedding_date then
      changed := changed || ('날짜 ' || to_char(old.wedding_date, 'MM/DD') || ' → '
                             || to_char(new.wedding_date, 'MM/DD'))::text;
    end if;
    if new.wedding_time is distinct from old.wedding_time then
      changed := changed || ('시간 ' || coalesce(public.fmt_ktime(old.wedding_time), '-') || ' → '
                             || coalesce(public.fmt_ktime(new.wedding_time), '-'))::text;
    end if;
    if coalesce(nullif(trim(new.wedding_venue), ''), '') is distinct from coalesce(nullif(trim(old.wedding_venue), ''), '') then
      changed := changed || ('장소 ' || coalesce(old.wedding_venue, '-') || ' → '
                             || coalesce(new.wedding_venue, '-'))::text;
    end if;

    -- 촬영이 길어지는 옵션. 붙었는지 떨어졌는지를 그대로 적는다
    olds := array[coalesce(old.option_reception,false), coalesce(old.option_pyebaek,false), coalesce(old.option_part2,false)];
    news := array[coalesce(new.option_reception,false), coalesce(new.option_pyebaek,false), coalesce(new.option_part2,false)];
    for i in 1..3 loop
      if olds[i] is distinct from news[i] then
        changed := changed || (opt_names[i] || (case when news[i] then ' 추가' else ' 빠짐' end))::text;
      end if;
    end loop;

    -- 1인 ↔ 2인 촬영도 그날 판이 달라진다
    if coalesce(new.photographer,'') is distinct from coalesce(old.photographer,'') then
      changed := changed || ('촬영 ' || coalesce(nullif(old.photographer,''), '-') || ' → '
                             || coalesce(nullif(new.photographer,''), '-'))::text;
    end if;
  end if;

  if array_length(changed, 1) is null then return new; end if;

  -- 바뀌기 전·후에 걸쳐 있는 작가 모두에게 (배정이 함께 바뀌었을 수도 있다)
  targets := array(select distinct x from unnest(array[
    old.assignee_id, old.sub_assignee_id, new.assignee_id, new.sub_assignee_id]) x
    where x is not null);

  ttl := case when new.status = '취소' then '❌ 예식이 취소되었습니다'
              else '📅 예식 내용이 바뀌었습니다' end;

  foreach who in array targets loop
    select name into nm from public.staff where id = who and coalesce(active, false);
    if nm is null then continue; end if;
    msg := private.wedding_line(case when new.status = '취소' then old else new end)
           || E'\n' || array_to_string(changed, E'\n');

    -- ① 캘린더에 남긴다 — 폰 알림이 못 가도 이건 남는다
    insert into public.staff_notice(staff_id, booking_id, kind, title, body)
    values (who, new.id, case when new.status = '취소' then 'cancel' else 'change' end, ttl, msg);

    -- ② 폰으로도 보낸다
    perform private.otb_push(ttl, msg, '/staff-calendar?s=' || who::text, who);
  end loop;

  return new;
end$function$;

-- 숨겨 두던 지정 예약이 작가에게 보이게 된 순간 배정 알림을 그때 보낸다
create or replace function private.pick_release_notify()
returns trigger language plpgsql security definer
set search_path to 'private', 'public', 'pg_temp' as $function$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  line text; who uuid; nm text;
begin
  -- 지정 예약의 계약금이 지금 막 들어온 때만.
  -- ⚠ 지정 취소(pick_pin 이 비는 것)로 보이게 된 때는 안 보낸다 — 그 작가가 안 된다고 해서 취소하신 것이다
  if not (old.pick_pin is not null and new.pick_pin is not null
          and not coalesce(old.deposit_paid, false) and coalesce(new.deposit_paid, false)) then return new; end if;
  -- 지난 예식·취소된 예식은 알릴 것이 없다 (assign_notify 와 같다)
  if new.wedding_date is null or new.wedding_date < today then return new; end if;
  if new.status = '취소' then return new; end if;

  line := private.wedding_line(new);
  foreach who in array array_remove(array[new.assignee_id, new.sub_assignee_id], null) loop
    select st.name into nm from public.staff st
      where st.id = who and coalesce(st.active, false);
    if nm is null then continue; end if;
    /* 이미 받은 배정 알림이 있으면 또 안 보낸다 —
       같은 UPDATE 에서 배정도 바뀌었으면 assign_notify 가 먼저 보냈고(트리거는 이름 차례로 돈다),
       계약금을 껐다 다시 켠 때도 한 번이면 된다. 다만 그 뒤에 빠졌다(unassign) 다시 들어온 것이면 새로 보낸다 */
    if exists (select 1 from public.staff_notice n
                where n.booking_id = new.id and n.staff_id = who and n.kind = 'assign'
                  and n.created_at >= coalesce((select max(u.created_at) from public.staff_notice u
                                                 where u.booking_id = new.id and u.staff_id = who
                                                   and u.kind = 'unassign'), '-infinity'::timestamptz)) then
      continue;
    end if;
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (who, new.id, 'assign', '📌 새 예식이 배정되었습니다',
      line || E'\n' || (case when new.assignee_id = who then '메인작가' else '서브작가' end)
           || '로 배정되었습니다.', null);
  end loop;
  return new;
end$function$;
revoke all on function private.pick_release_notify() from public, anon, authenticated;

drop trigger if exists trg_pick_release on public.bookings;
create trigger trg_pick_release after update of deposit_paid on public.bookings
  for each row execute function private.pick_release_notify();
