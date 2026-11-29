-- 작가가 설문을 확인할 때 신부에게 남기는 말 (2026-11-29 대표 «작가가 설문 확인 할때 버튼만 누르는것 말고도
-- 신부에게 하고싶은 말 메모로 남길 수 있게 하자 / 뭐 잘 진행해드리겠습니다 같은 메모»)
--
--   assignment_checks.survey_memo     작가가 신부에게 남긴 말 (200자까지, 없으면 null)
--   assignment_checks.survey_memo_at  남기거나 고친 때
--
--   survey_ack(예약, 작가, 말)         확인 단추를 누르면서 말도 같이. 말 인자는 없어도 된다(옛 화면도 그대로 눌림)
--                                      · 인자를 아예 안 보내면(null) 이미 있는 말은 그대로 둔다
--                                      · 빈 글자("")를 보내면 말을 지운다
--   survey_memo(예약, 작가, 말)        확인한 뒤에 말만 새로 남기거나 고치거나 지운다 (확인 시각은 안 바뀐다)
--   survey_view                       작가 화면에 이미 남긴 말을 같이 준다 (ack_memo)
--   portal_booking_info               신부 화면의 담당 작가 칸에 메인·서브가 남긴 말을 싣는다.
--                                      ⚠ 담당 작가를 이름으로 보여 주는 때(예식 7일 전부터)에만, 지금 담당인 작가 것만
--   admin_booking_checks              대표 화면에 작가가 남긴 말을 같이 준다
--
-- ⚠ 신부에게 나가는 글이다. 화면은 모두 esc() 로 찍는다. 길이·제어문자는 서버가 한 곳(private.survey_memo_clean)에서 거른다.
-- ⚠ 알림톡·푸시는 안 나간다 — 신부가 예약 확인 페이지를 열어야 보인다.

alter table public.assignment_checks add column if not exists survey_memo text;
alter table public.assignment_checks add column if not exists survey_memo_at timestamptz;
alter table public.assignment_checks drop constraint if exists assignment_checks_survey_memo_len;
alter table public.assignment_checks
  add constraint assignment_checks_survey_memo_len check (survey_memo is null or char_length(survey_memo) <= 200);

-- 말을 깨끗이 한다: 제어문자 빼고 · 빈 줄 둘 넘게 이어지면 하나로 · 앞뒤 공백 빼고 · 200자
create or replace function private.survey_memo_clean(p text)
returns text language sql immutable set search_path = pg_catalog as $fn$
  select nullif(btrim(left(btrim(
    regexp_replace(regexp_replace(coalesce(p, ''), '[\r\x01-\x08\x0b\x0c\x0e-\x1f]', '', 'g'), '\n{3,}', E'\n\n', 'g'),
    E' \t\n'), 200), E' \t\n'), '');
$fn$;

-- 확인 단추. 옛 두 인자 판은 지운다 (같은 이름이 둘이면 인자 둘로 부를 때 어느 것인지 헷갈린다)
drop function if exists public.survey_ack(uuid, uuid);
create or replace function public.survey_ack(p_booking_id uuid, p_staff_id uuid, p_memo text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $fn$
declare m text;
begin
  if p_booking_id is null or p_staff_id is null then raise exception 'bad request'; end if;
  if not exists(select 1 from public.bookings
                 where id = p_booking_id and status <> '취소'
                   and (assignee_id = p_staff_id or sub_assignee_id = p_staff_id)) then
    raise exception 'not assigned';
  end if;
  m := private.survey_memo_clean(p_memo);
  insert into public.assignment_checks (booking_id, staff_id, survey_ack_at, survey_memo, survey_memo_at)
  values (p_booking_id, p_staff_id, now(), m, case when m is not null then now() end)
  on conflict (booking_id, staff_id) do update set
    survey_ack_at = now(),
    survey_memo    = case when p_memo is null then public.assignment_checks.survey_memo    else excluded.survey_memo    end,
    survey_memo_at = case when p_memo is null then public.assignment_checks.survey_memo_at else excluded.survey_memo_at end;
  return jsonb_build_object('ok', true, 'at', now(),
    'memo', (select c.survey_memo from public.assignment_checks c
              where c.booking_id = p_booking_id and c.staff_id = p_staff_id));
end$fn$;
revoke all on function public.survey_ack(uuid, uuid, text) from public;
grant execute on function public.survey_ack(uuid, uuid, text) to anon, authenticated;

-- 확인한 뒤에 말만 남기거나 고친다. 확인 시각은 안 건드린다
create or replace function public.survey_memo(p_booking_id uuid, p_staff_id uuid, p_memo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $fn$
declare m text;
begin
  if p_booking_id is null or p_staff_id is null then raise exception 'bad request'; end if;
  if not exists(select 1 from public.bookings
                 where id = p_booking_id and status <> '취소'
                   and (assignee_id = p_staff_id or sub_assignee_id = p_staff_id)) then
    raise exception 'not assigned';
  end if;
  m := private.survey_memo_clean(p_memo);
  insert into public.assignment_checks (booking_id, staff_id, survey_memo, survey_memo_at)
  values (p_booking_id, p_staff_id, m, case when m is not null then now() end)
  on conflict (booking_id, staff_id) do update set
    survey_memo = excluded.survey_memo, survey_memo_at = excluded.survey_memo_at;
  return jsonb_build_object('ok', true, 'memo', m);
end$fn$;
revoke all on function public.survey_memo(uuid, uuid, text) from public;
grant execute on function public.survey_memo(uuid, uuid, text) to anon, authenticated;

-- 작가 화면: 이미 남긴 말을 같이 준다
CREATE OR REPLACE FUNCTION public.survey_view(p_booking_id uuid, p_staff_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare b public.bookings; s public.surveys; refs jsonb; base jsonb; mine jsonb := '{}'::jsonb;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return null; end if;

  -- 배정된 작가가 열었으면 확인 단추를 붙일 수 있게 알려준다
  if p_staff_id is not null
     and exists(select 1 from public.bookings x where x.id = p_booking_id and x.status <> '취소'
                  and (x.assignee_id = p_staff_id or x.sub_assignee_id = p_staff_id)) then
    mine := jsonb_build_object(
      'can_ack', true,
      'staff_name', (select name from public.staff where id = p_staff_id),
      'ack_at', (select c.survey_ack_at from public.assignment_checks c
                  where c.booking_id = p_booking_id and c.staff_id = p_staff_id),
      -- 신부에게 남긴 말 (2026-11-29)
      'ack_memo', (select c.survey_memo from public.assignment_checks c
                    where c.booking_id = p_booking_id and c.staff_id = p_staff_id));
  end if;

  base := jsonb_build_object(
    'contractor_name', b.contractor_name,
    /* 연락처는 **예식 2주 전부터 예식 뒤 한 달까지** (대표 2026-09-18 «맞추자» · 2026-11-02 «지난것도 한달은 보여주게»).
       staff_calendar 와 같은 자를 쓴다 — 같은 자료를 두 화면이 다른 규칙으로 내주면
       한쪽을 막아도 다른 쪽이 열려 있다. 이름은 그대로 낸다 */
    'bride_name', b.bride_name,
    'bride_phone', case when b.wedding_date <= current_date + 14 and b.wedding_date >= (current_date - interval '1 month')::date then b.bride_phone end,
    'groom_name', b.groom_name,
    'groom_phone', case when b.wedding_date <= current_date + 14 and b.wedding_date >= (current_date - interval '1 month')::date then b.groom_phone end,
    'wedding_date', b.wedding_date, 'wedding_time', b.wedding_time, 'wedding_venue', b.wedding_venue,
    'option_reception', b.option_reception, 'option_pyebaek', b.option_pyebaek,
    'option_part2', b.option_part2, 'option_album', b.option_album,
    'travel_fee', b.travel_fee, 'photographer', b.photographer, 'rep_designation', b.rep_designation,
    -- 대표가 「작가에게도 보이기」를 켠 커스텀 옵션 이름 (2026-11-22)
    'custom_shoot', private.custom_shoot(b, p_staff_id));

  select * into s from public.surveys where booking_id = p_booking_id;
  if not found then
    return base || jsonb_build_object('has_survey', false) || mine;
  end if;
  select coalesce(jsonb_agg(data_url order by sort), '[]'::jsonb) into refs
    from public.survey_refs where booking_id = p_booking_id;
  return base || mine || jsonb_build_object(
    'has_survey', true,
    'agree_check', s.agree_check,
    'priority', s.priority, 'prop_ring', s.prop_ring, 'bride_room_req', s.bride_room_req,
    'prog_items', s.prog_items, 'bridal_focus', s.bridal_focus,
    'wonpan_first', s.wonpan_first, 'wonpan_light', s.wonpan_light,
    'extra_req', s.extra_req, 'etc_req', s.etc_req,
    'updated_at', s.updated_at, 'refs', refs);
end$function$;
revoke all on function public.survey_view(uuid, uuid) from public;
grant execute on function public.survey_view(uuid, uuid) to anon, authenticated;

-- 신부 화면: 담당 작가 칸에 작가가 남긴 말을 싣는다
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
      'reward', case when e.requester_id = p_booking_id then e.reward else e.partner_reward end) j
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
    'review', case when rv.id is null then null else
      jsonb_build_object('link', rv.link, 'reward', rv.reward, 'status', rv.status) end
  );
end$function$;
revoke all on function public.portal_booking_info(uuid) from public;
grant execute on function public.portal_booking_info(uuid) to anon, authenticated;

-- 대표 화면: 작가가 남긴 말을 같이 준다
CREATE OR REPLACE FUNCTION public.admin_booking_checks(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare res jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'staff', s.name, 'attend', c.attend, 'arrival', c.arrival, 'options', c.options,
    'note', c.note, 'checked_at', c.checked_at,
    'survey_ack_at', c.survey_ack_at,
    'survey_memo', c.survey_memo, 'survey_memo_at', c.survey_memo_at,
    'done', public.check_done(c.booking_id, c.staff_id))), '[]'::jsonb) into res
  from public.assignment_checks c
  join public.staff s on s.id = c.staff_id
  where c.booking_id = p_booking_id;
  return res;
end$function$;
revoke all on function public.admin_booking_checks(uuid) from public, anon;
grant execute on function public.admin_booking_checks(uuid) to authenticated;
