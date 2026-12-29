-- 상대 예약이 취소되면 짝꿍 상대에게 안내글 (대표 2026-12-29 «그냥 취소되면 상대방에 예약취소로 짝궁 취소됨 안내글을 넣자»)
-- 짝꿍은 전부터 예약 취소와 함께 풀렸다(trg_cancel_buddy). 다만 왜 풀렸는지 안 적어서 손님 페이지에서는 그냥 없어진 것으로만 보였다.
--
-- 바뀌는 것 넷
--  · event_buddy 에 칸 넷 — canceled_from(풀리기 전 상태) · canceled_by(취소된 예약) · canceled_at · gone_hidden_at(손님이 안내를 지운 때)
--  · cancel_buddy_on_booking_cancel — 풀 때 그 셋을 같이 적는다. 푸는 규칙은 그대로
--  · portal_booking_info — buddies_gone 한 칸을 더 준다. 나머지는 운영 정의 그대로
--  · buddy_gone_hide — 손님이 안내글을 지운다 (대표 «저 안내글은 지울수도 있게 해줘 보고나서는 지워도 되니까»). 안내만 숨기고 줄은 남는다
-- 이 앞에 풀린 것은 까닭을 안 적어 두었으니 안 보인다 (시작선).
-- 옛 화면은 이 칸을 안 읽으니 DB 를 먼저 올려도 된다. 시험: .backups/tests/pgrun/buddygone.test.mjs
alter table public.event_buddy
  add column if not exists canceled_from text,
  add column if not exists canceled_by uuid,
  add column if not exists canceled_at timestamptz,
  add column if not exists gone_hidden_at timestamptz;

CREATE OR REPLACE FUNCTION public.cancel_buddy_on_booking_cancel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.status = '취소' and (old.status is distinct from '취소') then
    update public.event_buddy set status = 'canceled', canceled_from = status, canceled_by = new.id, canceled_at = now()
      where status in ('waiting','matched','approved')
        and (requester_id = new.id or partner_id = new.id);
  end if;
  return new;
end$function$;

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
      -- 상대 예식일 (대표 2026-12-22 «그리고 상대방 예식날짜도 표시») — 지금 예약에 적힌 날. 이름과 같은 길로 읽는다
      'partner_date', case when e.requester_id = p_booking_id
        then coalesce((select o.wedding_date from public.bookings o where o.id = e.partner_id), e.partner_date)
        else (select o.wedding_date from public.bookings o where o.id = e.requester_id) end,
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
    -- 계약사항 문서 (2026-12-13 대표 «그 신부 페이지 에서 계약사항 다운받기 넣자») — 접수일 · 계약금 확인일, 한국 날짜.
    -- 계약금을 확인하지 않았으면 확인일은 비운다 (확인을 되돌린 줄에 옛 시각이 남아 있어도 안 보인다)
    'booked_at', (b.created_at at time zone 'Asia/Seoul')::date::text,
    'deposit_paid_at', case when coalesce(b.deposit_paid, false) and b.deposit_paid_at is not null
                            then (b.deposit_paid_at at time zone 'Asia/Seoul')::date::text end,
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
    -- 상대 예약이 취소되어 풀린 짝꿍 (대표 2026-12-29 «취소되면 상대방에 예약취소로 짝궁 취소됨 안내글을 넣자»).
    -- 풀린 까닭이 적힌 것만 (canceled_by — 손님·관리자가 직접 취소한 것은 비어 있다). 취소한 본인에게는 안 나간다.
    -- 취소를 되돌렸으면(o.status) 안 보인다. 같은 분이 두 번이면 마지막 것 하나
    'buddies_gone', (select coalesce(jsonb_agg(g.j order by g.canceled_at, g.id), '[]'::jsonb) from (
      select distinct on (o.id) e.id, e.canceled_at, jsonb_build_object(
        'id', e.id, 'partner_name', o.contractor_name,
        'reward', case when e.requester_id = p_booking_id then e.reward else e.partner_reward end,
        'was', e.canceled_from,
        'canceled_on', (e.canceled_at at time zone 'Asia/Seoul')::date::text) j
      from public.event_buddy e join public.bookings o on o.id = e.canceled_by
      where e.status = 'canceled' and e.gone_hidden_at is null and o.status = '취소' and o.id <> p_booking_id
        and ((e.requester_id = p_booking_id and e.partner_id = o.id) or (e.partner_id = p_booking_id and e.requester_id = o.id))
      order by o.id, e.canceled_at desc) g),
    -- 이 손님이 「새 예약 고객」 인 마지막 날 (예약한 날 + 7, 한국 날짜) — 지났으면 null.
    -- 손님 페이지가 미리 알린다 (대표 2026-12-07 «일주일 내 해야해서 사전에 안내가 되야할거 같아»)
    'buddy_new_until', case when private.buddy_new_on(b.id, now())
                            then ((b.created_at at time zone 'Asia/Seoul')::date + 7)::text end,
    'review', case when rv.id is null then null else
      jsonb_build_object('link', rv.link, 'reward', rv.reward, 'status', rv.status) end
  );
end$function$;

-- 안내글 지우기 — 예약 취소로 풀린 짝꿍의 남은 분만. 같은 분과 두 번 풀렸으면 앞엣것도 같이 숨긴다 (안 그러면 지운 뒤 옛 안내가 올라온다).
-- 짝꿍 상태·혜택은 안 건드린다. 지운 뒤에 또 풀리면 새 안내는 뜬다
CREATE OR REPLACE FUNCTION public.buddy_gone_hide(p_buddy_id uuid, p_booking uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare bd public.event_buddy;
begin
  select * into bd from public.event_buddy where id = p_buddy_id;
  if not found then raise exception '짝꿍 정보를 찾을 수 없어요'; end if;
  if p_booking is null or (bd.requester_id is distinct from p_booking and bd.partner_id is distinct from p_booking)
     or bd.status <> 'canceled' or bd.canceled_by is null or bd.canceled_by = p_booking then
    raise exception 'unauthorized';
  end if;
  update public.event_buddy set gone_hidden_at = now()
   where status = 'canceled' and canceled_by = bd.canceled_by and gone_hidden_at is null
     and (requester_id = p_booking or partner_id = p_booking);
  return jsonb_build_object('ok', true);
end$function$;
revoke all on function public.buddy_gone_hide(uuid, uuid) from public;
grant execute on function public.buddy_gone_hide(uuid, uuid) to anon, authenticated, service_role;
