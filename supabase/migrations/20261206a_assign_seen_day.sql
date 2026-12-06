-- 작가가 배정을 확인한 뒤 하루 동안은 홈 「배정 확인」 칸에 ✓ 확인함 으로 남긴다
-- (2026-12-06 대표 «지정 들어간건 홈에 배정확인이 안뜨네?» → «응 하루만 보이게 해줘»)
--
-- 지금까지 그 칸은 **아직 안 누른 것만** 띄웠다. 지정 예약은 접수와 동시에 배정·알림이 가서
-- 계약금을 확인하실 즈음엔 작가가 이미 눌러 둔 일이 많다 — 그러면 칸에 한 번도 안 뜨고
-- 「안 간 건가?」 로 보인다.
--
--   main_seen_hrs · sub_seen_hrs   누른 지 몇 시간 됐나 (눌렀을 때만, 안 눌렀으면 칸이 없다)
--
-- ⚠ 시간은 서버가 센다 — 브라우저 시계로 재면 기기 시계가 틀어진 만큼 어긋난다 (main_hrs 와 같은 까닭).
-- ⚠ 그 밖의 칸·뜻은 그대로다. 살아 있는 정의(20260908a 와 같음)에 두 칸만 더했다.

create or replace function public.admin_assign_ack()
returns jsonb language plpgsql stable security definer
set search_path to 'public', 'private', 'pg_temp' as $$
declare res jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;

  select coalesce(jsonb_object_agg(t.bid, t.v), '{}'::jsonb) into res
  from (
    select b.id::text as bid,
           jsonb_strip_nulls(jsonb_build_object(
             'main_sent', (m.id is not null),
             'main_ok',   (m.read_at is not null),
             -- 언제 눌렀는지. 「어제 눌렀네」 가 보이면 물어볼 일이 없다
             'main_at',   to_char(m.read_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'),
             -- 보낸 지 몇 시간 됐나. 하루가 넘도록 안 누르면 홈에서 알린다
             -- (대표 2026-09-08 «하루이상 확인이 안되는거는 홈에서 알려줘»)
             'main_hrs',  case when m.read_at is null and m.id is not null
                               then floor(extract(epoch from (now() - m.created_at)) / 3600)::int end,
             -- 누른 지 몇 시간 됐나. 하루 안이면 홈에 ✓ 확인함 으로 남긴다 (대표 2026-12-06 «하루만 보이게»)
             'main_seen_hrs', case when m.read_at is not null
                               then floor(extract(epoch from (now() - m.read_at)) / 3600)::int end,
             'sub_sent',  (s.id is not null),
             'sub_ok',    (s.read_at is not null),
             'sub_at',    to_char(s.read_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI'),
             'sub_hrs',   case when s.read_at is null and s.id is not null
                               then floor(extract(epoch from (now() - s.created_at)) / 3600)::int end,
             'sub_seen_hrs', case when s.read_at is not null
                               then floor(extract(epoch from (now() - s.read_at)) / 3600)::int end)) as v
      from public.bookings b
      -- 그 사람에게 간 **마지막** 배정 알림. 배정을 바꾸면 새로 가므로 마지막 것이 지금 것이다
      left join lateral (
        select n.id, n.read_at, n.created_at from public.staff_notice n
         where n.booking_id = b.id and n.staff_id = b.assignee_id and n.kind = 'assign'
         order by n.created_at desc limit 1) m on b.assignee_id is not null
      left join lateral (
        select n.id, n.read_at, n.created_at from public.staff_notice n
         where n.booking_id = b.id and n.staff_id = b.sub_assignee_id and n.kind = 'assign'
         order by n.created_at desc limit 1) s on b.sub_assignee_id is not null
     -- 알림이 나간 것만. 안 나간 것은 「확인 안 함」이 아니라 「물어본 적 없음」이다
     where m.id is not null or s.id is not null
  ) t;

  return res;
end$$;
revoke all on function public.admin_assign_ack() from public, anon;
grant execute on function public.admin_assign_ack() to authenticated;
