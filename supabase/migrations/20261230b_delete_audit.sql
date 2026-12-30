-- 배정 없는 예약을 관리자에서 지워도 이력에 한 줄 남긴다.
-- 대표 4739 (2026-12-30) «응 해주고» ← 「관리자에서 직접 지우신 예약은 기록이 남아서 이 알림이 안 울리게 고칠까요」
--
-- 배정 이력 트리거(log_assignment_change)는 배정된 작가가 있을 때만 「예약 삭제」 를 남긴다.
-- 그래서 배정 전 예약을 지우면 자취가 없고, 다음 날 낮 12시 백업(booking_backup_run)이
-- 「까닭 없이 달라졌습니다」 를 울렸다 — 까닭을 아는 삭제인데 헛경보다.
--   · 관리자의 「삭제」(admin_delete_booking)만 기록을 남긴다. 다른 길로 사라진 예약은 지금처럼 울린다
--   · 백업·트리거는 안 고친다. 백업이 보던 「booking_deleted」 를 그대로 쓴다
--   · 한 시간 점검의 「배정이 풀린 예식 N건」 은 배정 칸의 줄만 센다 — 배정 없던 예약을 셋 지웠다고 울리면 또 헛경보다

create or replace function public.admin_delete_booking(p_id uuid)
returns void language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$ begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  -- 배정된 작가가 있으면 트리거가 남긴다. 없을 때만 여기서 남긴다 (두 줄이 되지 않게)
  insert into public.assignment_audit (booking_id, contractor_name, wedding_date, field, action)
  select b.id, b.contractor_name, b.wedding_date, 'booking', 'booking_deleted'
    from public.bookings b
   where b.id = p_id and b.assignee_id is null and b.sub_assignee_id is null;
  delete from public.bookings where id = p_id;  -- surveys/survey_refs는 cascade 삭제
end; $function$;

CREATE OR REPLACE FUNCTION private.assignment_health_check()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
AS $function$
declare cur record; prev record; msgs text[] := '{}'; cleared int;
begin
  select
    (select count(*) from public.bookings where status <> '취소' and wedding_date >= current_date) as upcoming_total,
    (select count(*) from public.bookings where status <> '취소' and wedding_date >= current_date and assignee_id is not null) as upcoming_assigned,
    (select count(*) from public.bookings where status <> '취소' and wedding_date >= current_date and sub_assignee_id is not null) as sub_assigned,
    -- ⚠ 경보는 이 둘로만 본다. 날짜·취소와 무관해서 시간이 지나도 안 줄어든다
    (select count(*) from public.bookings where assignee_id is not null) as assigned_all,
    (select count(*) from public.bookings where sub_assignee_id is not null) as sub_all,
    (select count(*) from public.staff where active) as staff_active,
    (select count(*) from public.assignment_checks) as checks_total
  into cur;

  -- 칸이 새로 생긴 뒤의 것만 견준다. 옛 줄에는 assigned_all 이 비어 있어 못 견준다
  select * into prev from private.health_snapshot
   where assigned_all is not null order by at desc limit 1;

  if prev is not null then
    if cur.assigned_all < prev.assigned_all then
      msgs := msgs || ('작가 배정 ' || (prev.assigned_all - cur.assigned_all) || '건 줄어듦 ('
                       || prev.assigned_all || '→' || cur.assigned_all || ')');
    end if;
    if cur.sub_all < prev.sub_all then
      msgs := msgs || ('서브 배정 ' || (prev.sub_all - cur.sub_all) || '건 줄어듦');
    end if;
    if cur.staff_active < prev.staff_active then
      msgs := msgs || ('활성 작가 ' || (prev.staff_active - cur.staff_active) || '명 줄어듦');
    end if;
    if cur.checks_total < prev.checks_total then
      msgs := msgs || ('작가 확인기록 ' || (prev.checks_total - cur.checks_total) || '건 줄어듦');
    end if;
  end if;

  /* 짧은 시간에 배정이 여러 건 풀린 경우(사고 신호). 한 건씩 재배정하는 정상 작업과 구분.
     ⚠ **예약 수**를 센다(distinct booking_id). 줄 수를 세면 한 예약을 붙였다 뗐다 하신
       것만으로 울린다 — 2026-08-31 에 실제로 그럴 뻔했다.
       지금도 배정이 남아 있는 예약은 빼지 않는다. 풀렸다가 다시 붙은 것도 봐야 하지만,
       그 사이에 알림이 나갔을 수 있어 «있었던 일» 로 세는 것이 맞다 */
  select count(distinct booking_id) into cleared from public.assignment_audit
   where action in ('clear', 'booking_deleted') and at > now() - interval '1 hour'
     and field in ('assignee_id', 'sub_assignee_id');   -- 배정이 없던 예약을 지운 줄(field 'booking')은 배정이 풀린 것이 아니다
  if cleared >= 3 then
    msgs := msgs || ('최근 1시간 배정이 풀린 예식 ' || cleared || '건');
  end if;

  insert into private.health_snapshot
    (upcoming_total, upcoming_assigned, sub_assigned, assigned_all, sub_all, staff_active, checks_total)
  values (cur.upcoming_total, cur.upcoming_assigned, cur.sub_assigned,
          cur.assigned_all, cur.sub_all, cur.staff_active, cur.checks_total);

  if array_length(msgs, 1) > 0 then
    perform private.otb_push('🚨 배정 데이터 이상', array_to_string(msgs, ' · ') || ' — 관리자에서 확인하세요.', '/admin');
  end if;

  return jsonb_build_object('ok', array_length(msgs, 1) is null, 'warnings', to_jsonb(msgs),
                            'assigned_all', cur.assigned_all,
                            'upcoming_assigned', cur.upcoming_assigned, 'staff_active', cur.staff_active);
end$function$;
