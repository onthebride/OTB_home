-- 일반 예약을 작가 지정으로 바꾸기 (2026-12-09 대표 «일반으로 예약했다가 작가 지정으로 바꾸고 싶은 고객은 어떻게 해?»
--   → «만들어야해 배정하고 작가한테 바로 알림이가고 지정이라는것도 알려야하니까 커스텀으로 추가하는건 안되»)
--
-- 지금까지 지정(pick_pin)은 손님이 예약할 때(submit_booking_v2)만 들어갔다. 관리자에는 지우는 길(admin_cancel_pick)만 있었다.
-- 커스텀 옵션으로 돈만 넣으면 작가 캘린더의 📌·지정비, 계약금 전 숨김(pick_hold)이 다 빠진다 — 그래서 진짜 지정으로 넣는다.
--
-- 대표가 예약 상세에서 「지정으로 바꾸기」 → 작가 고르기 → 확인 을 누르면 한 번에
--   · 지정(pick_pin·pick_fee_won)과 지정 줄(「작가 지정 · 이름」)이 붙고 총액이 지정비만큼 오른다
--   · 우선순위(pick_wish)는 비운다 — 둘은 함께 못 둔다 (bookings_pick_one_way)
--   · 메인작가가 그 작가로 바뀐다 — ⚠ 배정이 바뀌는 자리다. 대표가 직접 누르시는 것이고,
--     UPDATE 라서 배정 이력(trg_assignment_audit_upd)에 그대로 남는다. 자동으로 비우는 길은 없다
--   · 메모에 한 줄 남긴다
--   · 작가님께 알림 — 「지정 촬영」 이라고 적어서 간다
--       새로 배정되면 assign_notify 가(제목 「📌 지정 촬영이 배정되었습니다」), 이미 그분이 메인이면
--       여기서 「📌 지정 촬영으로 바뀌었습니다」 를 남긴다. 둘 다 kind 'assign' 이라 홈의 「배정 확인」 이 그 알림을 본다.
--       빠지는 메인작가께는 지금처럼 「배정이 해제되었습니다」 가 간다
--   ⚠ 계약금 확인 전이면 지정 규칙 그대로(2026-12-06) 작가님께는 계약금 확인 때 간다 (pick_release_notify)
--
-- 고를 수 있는 작가는 손님 예약 폼과 같다 (pick_staff_list · submit_booking_v2):
--   활동 중 · 메인 가능 · 스케줄 받는 중 · 지정비 0 아님 · 그날 비어 있음(불가·일정 표시 없음, 다른 예식 없음).
--   다만 **이 예식 자체는** 「그날 다른 예식」 으로 세지 않는다 — 지금 메인인 분을 그대로 지정하는 일이 흔하다.
--   이 예식의 서브작가는 고를 수 없다 — 메인으로 옮기면 한 분이 두 자리가 된다. 서브를 먼저 바꾸시게 한다.
--
-- 함께 고치는 것: 지정 촬영 알림의 글 (assign_notify · pick_release_notify).
--   전에는 지정 예약도 「📌 새 예식이 배정되었습니다」 로만 가서 작가님이 지정인 줄 몰랐다.
--   pick_release_notify 의 「이미 보냈나」 는 지정이라고 적힌 알림만 센다 — 보통 예약일 때 받은 배정 알림은
--   지정을 알린 것이 아니다 (메인 그대로 지정으로 바뀌었는데 계약금 전이었던 경우).

/* ===== 그날 비어 있나 — 손님 폼과 같은 규칙. 비었으면 null, 아니면 까닭 =====
   ⚠ p_except: 이 예식 자신은 빼고 센다 */
create or replace function private.pick_busy_why(p_staff uuid, p_date date, p_except uuid)
returns text language sql stable
set search_path to 'public', 'pg_temp'
as $fn$
  select case
    when p_date is null then null
    when exists (select 1 from public.staff_busy sb
                  where sb.staff_id = p_staff and sb.the_date = p_date and sb.kind = 'off')
      then '촬영 불가로 표시'
    when exists (select 1 from public.staff_busy sb
                  where sb.staff_id = p_staff and sb.the_date = p_date)
      then '그날 일정 있음'
    when exists (select 1 from public.bookings b
                  where (b.assignee_id = p_staff or b.sub_assignee_id = p_staff)
                    and b.status <> '취소' and b.wedding_date = p_date
                    and b.id is distinct from p_except)
      then '그날 다른 촬영'
  end;
$fn$;
revoke all on function private.pick_busy_why(uuid, date, uuid) from public, anon, authenticated;

/* ===== 고를 수 있는 작가 목록 (관리자 화면의 고르개) ===== */
create or replace function public.admin_pick_choices(p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare b public.bookings;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into b from public.bookings where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_booking'); end if;
  return jsonb_build_object('ok', true, 'list', coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'is_rep', coalesce(s.is_rep, false),
        'fee', coalesce(s.pick_fee, (private.pick_rules()->>'pin_default')::int),
        -- 못 고르는 까닭. null 이면 고를 수 있다
        'why', case when s.id = b.sub_assignee_id then '이 예식 서브작가'
                    else private.pick_busy_why(s.id, b.wedding_date, b.id) end,
        'main', coalesce(s.id = b.assignee_id, false))
      order by s.name)
      from public.staff s
     where coalesce(s.active, false) and coalesce(s.can_main, true)
       and coalesce(s.accepting, true) and coalesce(s.pick_fee, 1) <> 0), '[]'::jsonb));
end$fn$;
revoke all on function public.admin_pick_choices(uuid) from public, anon;
grant execute on function public.admin_pick_choices(uuid) to authenticated, service_role;

/* ===== 지정으로 바꾸기 =====
   ⚠ line_items 의 price 는 **만원 단위**, pick_fee_won 은 원 단위다 (admin_cancel_pick 과 같다).
   ⚠ 총액은 줄에서 다시 센다 — 지정 취소(admin_cancel_pick)도 줄에서 센다. 둘이 같은 셈이어야 되돌릴 때 맞는다.
     줄이 아예 없던 예약이면 줄을 만들지 않고 총액에만 더한다 (지정 취소의 「줄 없음」 쪽이 그만큼 뺀다) */
create or replace function public.admin_set_pick(p_id uuid, p_staff uuid)
returns jsonb language plpgsql security definer
set search_path to 'public', 'private', 'pg_temp'
as $fn$
declare
  b public.bookings; s public.staff;
  fee int; li jsonb; has_li boolean; tot int; why text;
  was uuid; was_nm text; held boolean;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into b from public.bookings where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_booking'); end if;
  if b.status = '취소' then return jsonb_build_object('ok', false, 'reason', 'cancelled'); end if;
  if b.wedding_date is null or b.wedding_date < today then
    return jsonb_build_object('ok', false, 'reason', 'past');
  end if;
  if b.pick_pin is not null then
    return jsonb_build_object('ok', false, 'reason', 'already',
      'name', (select st.name from public.staff st where st.id = b.pick_pin));
  end if;

  select * into s from public.staff st
   where st.id = p_staff and coalesce(st.active, false) and coalesce(st.can_main, true)
     and coalesce(st.accepting, true) and coalesce(st.pick_fee, 1) <> 0;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_pickable'); end if;
  if p_staff = b.sub_assignee_id then
    return jsonb_build_object('ok', false, 'reason', 'is_sub', 'name', s.name);
  end if;
  why := private.pick_busy_why(p_staff, b.wedding_date, b.id);
  if why is not null then
    return jsonb_build_object('ok', false, 'reason', 'busy', 'why', why, 'name', s.name);
  end if;

  fee := coalesce(s.pick_fee, (private.pick_rules()->>'pin_default')::int);
  was := b.assignee_id;
  select st.name into was_nm from public.staff st where st.id = was;

  has_li := b.line_items is not null and jsonb_array_length(b.line_items) > 0;
  li := coalesce((select jsonb_agg(x) from jsonb_array_elements(coalesce(b.line_items, '[]'::jsonb)) x
                   where x->>'name' not like '작가 지정%'), '[]'::jsonb)
        || jsonb_build_array(jsonb_build_object(
             'group', '옵션', 'name', '작가 지정 · ' || s.name, 'price', fee / 10000));
  if has_li then
    tot := coalesce((select sum((it->>'price')::int) from jsonb_array_elements(li) it), 0);
  else
    tot := coalesce(b.total_price, 0) + fee / 10000;
  end if;

  update public.bookings set
    pick_pin = p_staff,
    pick_fee_won = fee,
    pick_wish = null,
    line_items = case when has_li then li else line_items end,
    total_price = tot,
    assignee_id = p_staff,
    admin_note = coalesce(nullif(admin_note, '') || E'\n', '')
      || to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')
      || ' 작가 지정으로 바꿈 — ' || s.name || ' · ' || to_char(fee, 'FM999,999') || '원 더함'
      || case when was is not null and was <> p_staff
              then ' (메인 ' || coalesce(was_nm, '(알 수 없는 작가)') || ' → ' || s.name || ')' else '' end
   where id = p_id
   returning * into b;

  /* 이미 그분이 메인이었으면 배정이 안 바뀌어 assign_notify 가 아무것도 안 보낸다 — 여기서 알린다.
     ⚠ 계약금 전이면 보내지 않는다 (지정 규칙). 계약금 확인 때 pick_release_notify 가 보낸다 */
  held := private.pick_hold(b.pick_pin, b.deposit_paid);
  if was = p_staff and not held then
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (p_staff, b.id, 'assign', '📌 지정 촬영으로 바뀌었습니다',
      private.wedding_line(b) || E'\n신부님이 작가님을 지정하셨습니다. 메인작가 그대로입니다.', null);
  end if;

  return jsonb_build_object('ok', true, 'name', s.name, 'fee', fee, 'total', tot,
    'was', was_nm, 'moved', (was is distinct from p_staff), 'held', held, 'b', to_jsonb(b));
end$fn$;
revoke all on function public.admin_set_pick(uuid, uuid) from public, anon;
grant execute on function public.admin_set_pick(uuid, uuid) to authenticated, service_role;

-- ── private.assign_notify — 20261206b 판에서 알림 글만 바꿨다 (지정이면 「지정 촬영」)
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
       한꺼번에 배정해도 크론이 한 통으로 묶어주므로 시끄럽지 않다
     ⚠ 신부님이 지정하신 메인작가께는 「지정 촬영」 이라고 적는다 (대표 2026-12-09 «지정이라는것도 알려야하니까»).
       지정비 금액은 안 적는다 — 폰 알림은 옆 사람도 본다. 금액은 캘린더의 📌 에서 보신다 */
  foreach who in array added loop
    select st.name into nm from public.staff st
      where st.id = who and coalesce(st.active, false);
    if nm is null then continue; end if;
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (who, new.id, 'assign',
      case when new.pick_pin = who and new.assignee_id = who
           then '📌 지정 촬영이 배정되었습니다' else '📌 새 예식이 배정되었습니다' end,
      line || E'\n' || (case when new.assignee_id = who then '메인작가' else '서브작가' end)
           || '로 배정되었습니다.'
           || case when new.pick_pin = who and new.assignee_id = who
                   then E'\n신부님이 작가님을 지정하신 촬영입니다.' else '' end, null);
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

-- ── private.pick_release_notify — 20261206b 판에서 알림 글과 「이미 보냈나」 만 바꿨다
create or replace function private.pick_release_notify()
returns trigger language plpgsql security definer
set search_path to 'private', 'public', 'pg_temp' as $function$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  line text; who uuid; nm text; pinned boolean;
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
    pinned := (new.pick_pin = who and new.assignee_id = who);
    /* 이미 받은 배정 알림이 있으면 또 안 보낸다 —
       같은 UPDATE 에서 배정도 바뀌었으면 assign_notify 가 먼저 보냈고(트리거는 이름 차례로 돈다),
       계약금을 껐다 다시 켠 때도 한 번이면 된다. 다만 그 뒤에 빠졌다(unassign) 다시 들어온 것이면 새로 보낸다.
       ⚠ 지정받은 메인작가는 **지정이라고 적힌** 알림만 센다 (2026-12-09).
         보통 예약일 때 받은 배정 알림은 지정을 알린 것이 아니다 —
         메인 그대로 지정으로 바뀌었는데 계약금 전이라 그때 못 알린 경우가 여기서 나간다 */
    if exists (select 1 from public.staff_notice n
                where n.booking_id = new.id and n.staff_id = who and n.kind = 'assign'
                  and (not pinned or n.title like '%지정%')
                  and n.created_at >= coalesce((select max(u.created_at) from public.staff_notice u
                                                 where u.booking_id = new.id and u.staff_id = who
                                                   and u.kind = 'unassign'), '-infinity'::timestamptz)) then
      continue;
    end if;
    insert into public.staff_notice(staff_id, booking_id, kind, title, body, pushed_at)
    values (who, new.id, 'assign',
      case when pinned then '📌 지정 촬영이 배정되었습니다' else '📌 새 예식이 배정되었습니다' end,
      line || E'\n' || (case when new.assignee_id = who then '메인작가' else '서브작가' end)
           || '로 배정되었습니다.'
           || case when pinned then E'\n신부님이 작가님을 지정하신 촬영입니다.' else '' end, null);
  end loop;
  return new;
end$function$;
revoke all on function private.pick_release_notify() from public, anon, authenticated;
