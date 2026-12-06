-- 짝꿍 — 손님이 신청을 취소할 수 있게 · 순서를 안 보게 · 새 예약 고객에게 마감일을 미리 알리게
-- (2026-12-07 대표 «짝궁 취소버튼 넣어줘 / 지금은 승인 신청 넣고 취소하는건 없지? / 그리고 2번 짝궁을 먼저 할 수 있지?
--   일주일 내 해야해서 사전에 안내가 되야할거 같아» — 손님이 「짝꿍 1번과 2번 순서를 바꿀 수 있을까요?」 하고 물었다)
--
-- 1. 손님 취소 — public.buddy_cancel(짝꿍 id, 내 예약 id)
--    · 상대가 아직 확인 안 한 신청(waiting)은 보낸 분만 (받은 분은 이미 있는 「아니에요」 로 거절)
--    · 서로 확인해 관리자 승인을 기다리는 것(matched)은 두 분 다
--    · 승인된 것(approved)은 안 된다 — 혜택이 이미 들어갔다. 대표가 관리자 화면에서 끈다
--    · 줄은 안 지우고 status = 'canceled' 로 둔다 (관리자 「취소」 와 같다)
-- 2. 순서를 안 본다 — 예전(2026-11-09)에는 「두 번째로 맺는 분」 이 새 예약 고객이어야 해서,
--    새 예약 고객과 먼저 맺으면 오래된 분과는 영영 못 맺었다. 이제 「두 분 중 한 분은 새 예약 고객」.
--    새 예약 고객 = 예약한 날부터 일주일 안 (한국 날짜, 7일째까지) — 그대로.
--    이미 맺은 짝꿍은 「맺을 때」 상대가 새 예약 고객이었는지로 본다.
-- 3. 손님 페이지 안내 — portal_booking_info 가 짝꿍마다 partner_new, 손님마다 buddy_new_until 을 더 준다.
--
-- ⚠ 그대로 두는 것: 두 분까지 · 같은 두 분은 한 번 · 관리자 직접 넣기·승인은 안 막는다 · 이미 맺은 짝꿍은 안 건드린다
-- ⚠ 고친 함수는 운영의 살아 있는 정의를 받아 그 자리만 바꿨다 (.backups/tests/pgrun/_buddyorder_patch.mjs).

-- 그 예약이 그때 「새 예약 고객」 이었나 — 예약한 날부터 일주일 안 (한국 날짜로 센다, 7일째까지)
create or replace function private.buddy_new_on(p_booking uuid, p_at timestamptz)
returns boolean language sql stable set search_path = pg_catalog, public as $$
  select coalesce((select (p_at at time zone 'Asia/Seoul')::date - (b.created_at at time zone 'Asia/Seoul')::date <= 7
                     from public.bookings b where b.id = p_booking), false)
$$;
revoke all on function private.buddy_new_on(uuid, timestamptz) from public, anon, authenticated;

-- 지금 맺고 있는 짝꿍 가운데 「맺을 때 상대가 새 예약 고객」 인 것이 있나
-- (관리자가 직접 넣은 짝꿍은 상대가 없다 — 새 예약 고객으로 안 친다)
create or replace function private.buddy_has_new(p_booking uuid)
returns boolean language sql stable set search_path = pg_catalog, public as $$
  select exists (select 1 from public.event_buddy e
    where e.status in ('waiting','matched','approved')
      and (e.requester_id = p_booking or e.partner_id = p_booking)
      and private.buddy_new_on(case when e.requester_id = p_booking then e.partner_id else e.requester_id end, e.created_at))
$$;
revoke all on function private.buddy_has_new(uuid) from public, anon, authenticated;

-- 손님이 짝꿍 신청을 취소한다 (승인 전까지만)
create or replace function public.buddy_cancel(p_buddy_id uuid, p_booking uuid)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare bd public.event_buddy;
begin
  perform pg_advisory_xact_lock(hashtext('public.event_buddy'));
  select * into bd from public.event_buddy where id = p_buddy_id;
  if not found then raise exception '짝꿍 정보를 찾을 수 없어요'; end if;
  if p_booking is null or (bd.requester_id is distinct from p_booking and bd.partner_id is distinct from p_booking) then
    raise exception 'unauthorized';
  end if;
  if bd.status = 'approved' then
    raise exception '승인된 짝꿍은 여기서 취소할 수 없어요. 카카오톡 채널로 문의해 주세요';
  end if;
  if bd.status not in ('waiting','matched') then raise exception '이미 취소된 짝꿍이에요'; end if;
  -- 상대가 아직 확인 안 한 신청은 보낸 분만 — 받은 분은 「아니에요」 로 거절한다
  if bd.status = 'waiting' and bd.requester_id is distinct from p_booking then
    raise exception '받으신 신청은 「아니에요」 를 눌러 거절해 주세요';
  end if;
  update public.event_buddy set status = 'canceled' where id = p_buddy_id;
  return jsonb_build_object('ok', true);
end$function$;
revoke all on function public.buddy_cancel(uuid, uuid) from public;
grant execute on function public.buddy_cancel(uuid, uuid) to anon, authenticated, service_role;

-- ── public.buddy_register
CREATE OR REPLACE FUNCTION public.buddy_register(p_requester uuid, p_partner_name text, p_partner_date date, p_reward text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare pid uuid; cnt int; my_n int; their_n int;
begin
  if not exists(select 1 from public.bookings where id = p_requester) then raise exception 'booking not found'; end if;
  -- 두 분이 같은 때 눌러 세 번째가 끼어들지 않게 줄을 세운다 (짝꿍 신청은 드물다)
  perform pg_advisory_xact_lock(hashtext('public.event_buddy'));
  -- 본인이 이미 두 분과 맺었는지
  select count(*) into my_n from public.event_buddy where status in ('waiting','matched','approved')
     and (requester_id = p_requester or partner_id = p_requester);
  if my_n >= 2 then
    raise exception '짝꿍은 두 분까지 맺으실 수 있어요';
  end if;
  -- 상대 예약 찾기 (예식일 + 계약자명). 취소된 예약은 빼고 본다
  select count(*) into cnt from public.bookings
   where wedding_date = p_partner_date and contractor_name = p_partner_name and status is distinct from '취소';
  if cnt = 0 then raise exception '상대 예약을 찾을 수 없어요. 예식일과 계약자명을 확인해주세요'; end if;
  if cnt > 1 then raise exception '동일 정보의 예약이 여러 건이라 자동 매칭이 어려워요. 관리자에게 문의해주세요'; end if;
  select id into pid from public.bookings
   where wedding_date = p_partner_date and contractor_name = p_partner_name and status is distinct from '취소' limit 1;
  if pid = p_requester then raise exception '본인은 짝꿍이 될 수 없어요'; end if;
  -- 같은 두 분은 한 번만 (누가 먼저 신청했든)
  if exists(select 1 from public.event_buddy where status in ('waiting','matched','approved')
            and ((requester_id = p_requester and partner_id = pid) or (requester_id = pid and partner_id = p_requester))) then
    raise exception '이미 짝꿍으로 맺으신 분이에요';
  end if;
  -- 상대가 이미 두 분과 맺었는지
  select count(*) into their_n from public.event_buddy where status in ('waiting','matched','approved')
     and (requester_id = pid or partner_id = pid);
  if their_n >= 2 then
    raise exception '상대 분은 이미 짝꿍을 두 분과 맺으셨어요';
  end if;
  -- 짝꿍을 두 분 맺으면 그중 한 분은 새 예약 고객 — 예약한 날부터 일주일 안 (대표 2026-11-09).
  -- 순서는 안 본다 (대표 2026-12-07 «2번 짝궁을 먼저 할 수 있지?») — 새 예약 고객과 먼저 맺고
  -- 오래된 분과 나중에 맺어도 된다. 이미 맺은 한 분이 「맺을 때 새 예약 고객」 이었으면 이번 분은 누구라도 된다.
  -- 판정은 private.buddy_new_on · private.buddy_has_new 두 곳 (손님 페이지 안내도 같은 것을 쓴다)
  if my_n = 1 and not private.buddy_new_on(pid, now()) and not private.buddy_has_new(p_requester) then
    raise exception '짝꿍을 두 분 맺으시려면 한 분은 예약하신 지 일주일 이내인 신규 예약 고객이어야 해요';
  end if;
  if their_n = 1 and not private.buddy_new_on(p_requester, now()) and not private.buddy_has_new(pid) then
    raise exception '상대 분께는 이번이 두 번째 짝꿍이에요. 두 분 중 한 분은 예약하신 지 일주일 이내인 신규 예약 고객이어야 해요';
  end if;
  insert into public.event_buddy(requester_id, partner_id, partner_name, partner_date, reward, status)
    values (p_requester, pid, p_partner_name, p_partner_date, nullif(p_reward,''), 'waiting');
  return jsonb_build_object('ok', true);
end$function$;

-- ── public.portal_booking_info
CREATE OR REPLACE FUNCTION public.portal_booking_info(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$

declare b public.bookings; bd public.event_buddy; rv public.event_review;
  has_s boolean; total int; buddy jsonb; pname text; buddies jsonb := '[]'::jsonb; bx record;
  my_reward text; my_role text; rewards jsonb := '[]'::jsonb; discount int := 0; eff_total int;
  photog jsonb; reveal boolean; pm_name text; pm_phone text; ps_name text; ps_phone text;
  sv_open boolean; sv_from date; pm_memo text; ps_memo text;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return null; end if;
  select exists(select 1 from public.surveys where booking_id = p_booking_id) into has_s;

  -- 예식 전 설문은 예식 한 달 전부터 열어준다 (대표 요청 2026-08-22).
  -- 너무 일찍 물으면 그때 정해지지 않은 것들이라 다시 고쳐야 한다.
  -- 이미 낸 분은 언제든 고칠 수 있게 계속 열어둔다.
  sv_from := b.wedding_date - 30;
  sv_open := b.wedding_date is null or has_s or current_date >= sv_from;

  -- 담당 작가: 예식 일주일 전부터만 공개 (그 전엔 숨김)
  reveal := b.wedding_date is not null and b.wedding_date <= (current_date + 7);
  if reveal then
    select name, phone into pm_name, pm_phone from public.staff where id = b.assignee_id;
    -- 작가가 설문 확인 때 신부에게 남긴 말 (2026-11-29 대표 «신부에게 하고싶은 말 메모»). 지금 담당인 작가 것만
    select c.survey_memo into pm_memo from public.assignment_checks c where c.booking_id = b.id and c.staff_id = b.assignee_id;
    -- 서브작가는 2인 촬영일 때만 노출 (2인→기본 변경 후 잔존 sub_assignee_id 방지)
    if b.photographer = '2인 촬영' then
      select name, phone into ps_name, ps_phone from public.staff where id = b.sub_assignee_id;
      select c.survey_memo into ps_memo from public.assignment_checks c where c.booking_id = b.id and c.staff_id = b.sub_assignee_id;
    end if;
  end if;
  photog := jsonb_build_object('reveal', reveal, 'main_name', pm_name, 'main_phone', pm_phone, 'sub_name', ps_name, 'sub_phone', ps_phone,
    'main_memo', pm_memo, 'sub_memo', ps_memo);
  total := coalesce(b.total_price, 0);

  -- 짝꿍 상태 — 최근 1건(buddy)은 캐시된 옛 화면용. 전부는 아래 buddies (2026-10-08 짝꿍 두 번까지)
  select * into bd from public.event_buddy
   where status in ('waiting','matched','approved')
     and (requester_id = p_booking_id or partner_id = p_booking_id)
   order by created_at desc limit 1;
  if not found then
    buddy := jsonb_build_object('state','none');
  elsif bd.requester_id = p_booking_id then
    select contractor_name into pname from public.bookings where id = bd.partner_id;
    my_role := 'requester'; my_reward := bd.reward;
    buddy := jsonb_build_object('state',
      case bd.status when 'waiting' then 'sent_waiting' when 'matched' then 'matched' else 'approved' end,
      'partner_name', coalesce(pname, bd.partner_name), 'reward', my_reward, 'id', bd.id);
  else  -- partner_id = me
    select contractor_name into pname from public.bookings where id = bd.requester_id;
    my_role := 'partner'; my_reward := bd.partner_reward;
    buddy := jsonb_build_object('state',
      case bd.status when 'waiting' then 'incoming_confirm' when 'matched' then 'matched' else 'approved' end,
      'partner_name', pname, 'reward', my_reward, 'id', bd.id);
  end if;

  -- 맺은 짝꿍 전부 — 맺은 차례대로 (대표 2026-10-08 «짝궁 2번까지»)
  select coalesce(jsonb_agg(x.j order by x.created_at, x.id), '[]'::jsonb) into buddies
  from (
    select e.created_at, e.id, jsonb_build_object(
      'id', e.id,
      'my_role', case when e.requester_id = p_booking_id then 'requester' else 'partner' end,
      'state', case
        when e.status = 'approved' then 'approved'
        when e.status = 'matched' then 'matched'
        when e.requester_id = p_booking_id then 'sent_waiting'
        else 'incoming_confirm' end,
      'partner_name', case when e.requester_id = p_booking_id
        then coalesce((select o.contractor_name from public.bookings o where o.id = e.partner_id), e.partner_name)
        else (select o.contractor_name from public.bookings o where o.id = e.requester_id) end,
      'reward', case when e.requester_id = p_booking_id then e.reward else e.partner_reward end,
      -- 맺을 때 상대가 새 예약 고객이었나 — 그러면 다음 짝꿍은 누구라도 된다 (대표 2026-12-07)
      'partner_new', private.buddy_new_on(case when e.requester_id = p_booking_id then e.partner_id else e.requester_id end,
                                          e.created_at)) j
    from public.event_buddy e
    where e.status in ('waiting','matched','approved')
      and (e.requester_id = p_booking_id or e.partner_id = p_booking_id)
  ) x;

  select * into rv from public.event_review where booking_id = p_booking_id;

  -- 승인된 이벤트 혜택만 금액/옵션에 반영
  -- 짝꿍은 승인된 것 전부 (두 분까지) — 한 분마다 혜택 하나
  for bx in
    select case when e.requester_id = p_booking_id then e.reward else e.partner_reward end as rw
    from public.event_buddy e
    where e.status = 'approved' and (e.requester_id = p_booking_id or e.partner_id = p_booking_id)
    order by e.created_at, e.id
  loop
    if bx.rw is not null then
      rewards := rewards || jsonb_build_object('type','짝꿍','reward', bx.rw);
      if bx.rw = '할인' then discount := discount + 1; end if;
    end if;
  end loop;
  if rv.id is not null and rv.status = 'approved' and rv.reward is not null then
    rewards := rewards || jsonb_build_object('type','후기','reward', rv.reward);
    if rv.reward = '할인' then discount := discount + 1; end if;
  end if;
  eff_total := total - discount;

  return jsonb_build_object(
    'contractor_name', b.contractor_name,
    'wedding_date', b.wedding_date,
    'wedding_time', public.fmt_ktime(b.wedding_time),
    'wedding_venue', b.wedding_venue,
    'package', b.package,
    'items', public.booking_options_struct(b.id),
    'total_price', total,
    'event_rewards', rewards,
    'discount', discount,
    'effective_total', eff_total,
    'deposit', 10,
    'balance', eff_total - 10,
    'deposit_paid', coalesce(b.deposit_paid, false),
    'balance_paid', coalesce(b.balance_paid, false),
    -- 원본 다운로드: 잔금 입금 확인 시에만 링크 노출(서버측 게이트)
    'download_ready', (coalesce(b.balance_paid, false) and b.download_link is not null),
    'download_link', case when coalesce(b.balance_paid, false) then b.download_link else null end,
    'status', b.status,
    'survey_done', has_s,
    'survey_open', sv_open,
    'survey_open_at', sv_from,
    'photographer', photog,
    'buddy', buddy || jsonb_build_object('my_role', my_role),
    'buddies', buddies,
    'buddy_max', 2,
    -- 이 손님이 「새 예약 고객」 인 마지막 날 (예약한 날 + 7, 한국 날짜) — 지났으면 null.
    -- 손님 페이지가 미리 알린다 (대표 2026-12-07 «일주일 내 해야해서 사전에 안내가 되야할거 같아»)
    'buddy_new_until', case when private.buddy_new_on(b.id, now())
                            then ((b.created_at at time zone 'Asia/Seoul')::date + 7)::text end,
    'review', case when rv.id is null then null else
      jsonb_build_object('link', rv.link, 'reward', rv.reward, 'status', rv.status) end
  );
end$function$;
