-- 이미 배정된 메인 작가께 — 커스텀 옵션(얼리스타트 같은)을 켜거나 끄면 폰 알림 (대표 2026-12-10 «1, 2, 3, 4 가자» 의 4번)
--
-- 대표가 옵션 줄의 「메인 작가에게 보이기」 를 켜면 작가 캘린더에는 바로 보이지만(2026-11-22) 폰은 안 울렸다.
-- 얼리스타트는 **도착 시각이 바뀌는** 일이라 작가가 캘린더를 안 열면 모르고 지나간다.
-- 날짜·시간·장소·촬영 옵션이 바뀔 때 가던 「📅 예식 내용이 바뀌었습니다」 에 그 줄을 같이 적는다.
--     1월 19일(화) 오후 12:30 · ○○홀 · 신부 ○○○
--     얼리스타트 30분 추가
--
--   · 이름만 간다. 금액은 안 간다 · 안 켠 옵션(플러스·할인·출장비)은 안 간다
--   · 메인 작가께만. 서브에게는 화면에도 안 보이는 것이다 (11-22 «얼리스타트는 메인만 하는거라 서브는 적용이 안되는거라고»)
--   · 이름이 같고 값·차례만 바뀐 저장, 아무것도 안 바꾼 저장에는 안 간다 (수정 창은 저장할 때마다 옵션을 통째로 다시 쓴다)
--   · 같은 저장에서 메인을 바꾸면 안 간다 — 새 분께는 배정 알림이 가고 옵션은 캘린더에서 보신다
--   · 지난 예식 · 취소된 예식 · 계약금 확인 전 지정 예약에는 안 간다 (예전 규칙 그대로)
--
-- ⚠ bookings 는 모든 UPDATE 에 이 트리거가 돈다. custom_options 가 그대로면 셈조차 안 한다.
-- ⚠ 운영 본문(2026-12-06 판)에서 네 자리만 바꿨다 (.backups/tests/pgrun/_1210_gen.mjs). 트리거는 그대로 — 다시 걸지 않는다.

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
  /* 대표가 「메인 작가에게 보이기」 를 켠 커스텀 옵션 — 붙거나 빠진 것 (대표 2026-12-10).
     ⚠ **메인 작가께만** 간다. 서브에게는 화면에도 안 보이는 것이다 (2026-11-22 «얼리스타트는 메인만 하는거라») */
  extra text[] := '{}'; was text[]; now_on text[]; o text; lines text[];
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

    /* 켜 둔 커스텀 옵션 (얼리스타트 같은). 이름만 견준다 — 값이나 안 켠 옵션(플러스·할인)이 바뀐 것은 알리지 않는다.
       ⚠ 메인이 그대로일 때만. 메인이 바뀌면 새 분께는 배정 알림이 가고 옵션은 캘린더에서 보신다
       ⚠ 취소된 예식·계약금 전 지정(작가에게 안 보이는 예식)은 알리지 않는다 */
    if new.custom_options is distinct from old.custom_options
       and new.assignee_id is not null and new.assignee_id is not distinct from old.assignee_id
       and coalesce(new.status, '') <> '취소'
       and not private.pick_hold(new.pick_pin, new.deposit_paid) then
      was    := array(select jsonb_array_elements_text(private.custom_shoot(old)));
      now_on := array(select jsonb_array_elements_text(private.custom_shoot(new)));
      foreach o in array now_on loop
        if not (o = any(was)) and not ((o || ' 추가') = any(extra)) then extra := extra || (o || ' 추가')::text; end if;
      end loop;
      foreach o in array was loop
        if not (o = any(now_on)) and not ((o || ' 빠짐') = any(extra)) then extra := extra || (o || ' 빠짐')::text; end if;
      end loop;
    end if;
  end if;

  if array_length(changed, 1) is null and array_length(extra, 1) is null then return new; end if;

  -- 바뀌기 전·후에 걸쳐 있는 작가 모두에게 (배정이 함께 바뀌었을 수도 있다)
  targets := array(select distinct x from unnest(array[
    old.assignee_id, old.sub_assignee_id, new.assignee_id, new.sub_assignee_id]) x
    where x is not null);

  ttl := case when new.status = '취소' then '❌ 예식이 취소되었습니다'
              else '📅 예식 내용이 바뀌었습니다' end;

  foreach who in array targets loop
    select name into nm from public.staff where id = who and coalesce(active, false);
    if nm is null then continue; end if;
    -- 켜 둔 커스텀 옵션 줄은 메인 작가께만 붙는다. 그것만 바뀌었으면 서브에게는 보낼 것이 없다
    lines := changed || (case when who = new.assignee_id then extra else '{}'::text[] end);
    if array_length(lines, 1) is null then continue; end if;
    msg := private.wedding_line(case when new.status = '취소' then old else new end)
           || E'\n' || array_to_string(lines, E'\n');

    -- ① 캘린더에 남긴다 — 폰 알림이 못 가도 이건 남는다
    insert into public.staff_notice(staff_id, booking_id, kind, title, body)
    values (who, new.id, case when new.status = '취소' then 'cancel' else 'change' end, ttl, msg);

    -- ② 폰으로도 보낸다
    perform private.otb_push(ttl, msg, '/staff-calendar?s=' || who::text, who);
  end loop;

  return new;
end$function$;
