-- 홈페이지에서 예약 가능 여부 바로 확인 (2026-12-29 대표 4540 «그 예약가능여부를 홈페이지에서 바로 알 수 있게하자 / ai가 알 수 있나?»)
--   셈은 관리자 「날짜 조회」(admin_staff_availability)와 같다: 활동 중인 메인 작가 가운데 그 시간에 비는 분.
--   다른 점 둘 — 아직 배정 안 한 예약도 한 자리로 뺀다 · 시간을 안 적은 일정·예약은 그날 통째로 찬 것으로 본다 (손님에게 하는 말이라 덜 된다고 하는 쪽으로)
--   남는 자리가 3 이상이면 'open'(가능), 아니면 'ask'(카톡으로 문의). 예식이 2주 안이거나 1년 반 뒤면 'ask'.
--   ⚠ 손님 쪽 함수는 open·ask 만 준다. 몇 명이 되는지, 몇 건이 찼는지, 왜 문의인지는 안 싣는다
--   ⚠ 예약·배정은 읽기만 한다
create table if not exists private.open_ask (   -- 대표가 「문의」 로 돌려 둔 날
  the_date date primary key,
  made_at  timestamptz not null default now()
);
revoke all on private.open_ask from public, anon, authenticated;

-- 막힌 때 (자정부터의 분, lo < 예식 시각 < hi 이면 막힘) — 「날짜 조회」 의 private.busy_clash · private.too_close 와 같은 규칙을 한 번에 훑게 편 것.
--   한 칸씩 그 함수들을 부르면 1년치에 3초가 걸렸다. 둘이 같은 말을 하는지는 시험 opendates 가 견준다
--   staff 가 비어 있으면 아직 배정 안 한 예약
create or replace function private.open_blocks(p_from date, p_to date) returns table (d date, staff uuid, lo int, hi int)
language sql stable as $$
  select sb.the_date, sb.staff_id,
         case when x.whole then -1 when x.e is null then x.s - 240 else x.s - 120 end,
         case when x.whole then 9999 when x.e is null then x.s + 240 else x.e + case when x.e < x.s then 1440 else 0 end + 120 end
    from public.staff_busy sb
    cross join lateral (select sb.kind <> 'busy' or coalesce(sb.all_day, false) or coalesce(sb.at_time, '') = '' as whole,
                               private.min_of_day(nullif(sb.at_time, '')) as s, private.min_of_day(nullif(sb.end_time, '')) as e) x
   where sb.the_date between p_from and p_to
  union all
  select b.wedding_date, w.staff,
         case when coalesce(b.wedding_time, '') = '' then -1 else private.min_of_day(b.wedding_time) - 240 end,
         case when coalesce(b.wedding_time, '') = '' then 9999 else private.min_of_day(b.wedding_time) + 240 end
    from public.bookings b
    cross join lateral (select b.assignee_id as staff union all select b.sub_assignee_id where b.sub_assignee_id is not null) w
   where b.status <> '취소' and b.wedding_date between p_from and p_to
$$;
create or replace function private.open_mains() returns setof uuid
language sql stable as $$
  select s.id from public.staff s where s.active and coalesce(s.can_main, true) and coalesce(s.accepting, true)
$$;

-- 날짜 여럿의 시각마다 남는 메인 자리와 보일 말
create or replace function private.open_grid(p_from date, p_to date, p_times text[]) returns table (d date, t text, free int, state text)
language sql stable as $$
  with n as (select count(*)::int n from private.open_mains()),
  bl as (select b.* from private.open_blocks(p_from, p_to) b where b.staff is null or b.staff in (select private.open_mains())),
  g as (select x::date d from generate_series(p_from::timestamp, p_to::timestamp, '1 day') x),
  tm as (select t, private.min_of_day(t) m from unnest(p_times) t),
  used as (select bl.d, tm.t, count(distinct bl.staff)::int + count(*) filter (where bl.staff is null)::int u
             from bl join tm on tm.m > bl.lo and tm.m < bl.hi group by 1, 2),
  f as (select g.d, tm.t, n.n - coalesce(used.u, 0) as free from g cross join tm cross join n left join used on used.d = g.d and used.t = tm.t)
  select f.d, f.t, f.free, case
    when f.d <= (now() at time zone 'Asia/Seoul')::date + 14 then 'ask'
    when f.d > ((now() at time zone 'Asia/Seoul')::date + interval '18 months')::date then 'ask'
    when exists (select 1 from private.open_ask a where a.the_date = f.d) then 'ask'
    when f.free >= 3 then 'open'
    else 'ask' end
  from f
$$;

-- 예식 시각 칸: 오전 9시 ~ 오후 8시, 30분마다 (예약 폼과 같은 범위)
create or replace function private.open_slots() returns setof text
language sql immutable as $$
  select lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0') from generate_series(540, 1200, 30) m
$$;

-- 한 날 한 시간
create or replace function public.open_check(p_date date, p_time text) returns jsonb
language plpgsql stable security definer set search_path = public, private, pg_temp as $$
begin
  if p_date is null or p_date < (now() at time zone 'Asia/Seoul')::date then raise exception 'open_date'; end if;
  if coalesce(p_time, '') !~ '^(09|1[0-9]):[0-5][0-9]$' and coalesce(p_time, '') <> '20:00' then raise exception 'open_time'; end if;
  return jsonb_build_object('date', p_date, 'time', p_time, 'state', (select g.state from private.open_grid(p_date, p_date, array[p_time]) g), 'at', now());
end $$;

-- 날짜 여럿 — 날마다 「문의」 인 시각만 (비어 있으면 모든 시간 가능). p_all 이 아니면 토·일만
create or replace function public.open_dates(p_from date, p_to date, p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, private, pg_temp as $$
declare a date := greatest(p_from, (now() at time zone 'Asia/Seoul')::date); res jsonb;
begin
  if p_from is null or p_to is null or p_to - a > (case when p_all then 31 else 560 end) then raise exception 'open_range'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('d', x.d, 'ask', x.ask) order by x.d), '[]'::jsonb) into res from (
    select g.d, coalesce(jsonb_agg(g.t order by g.t) filter (where g.state = 'ask'), '[]'::jsonb) ask
    from private.open_grid(a, p_to, array(select private.open_slots())) g where p_all or extract(isodow from g.d) in (6, 7) group by g.d) x;
  return jsonb_build_object('at', now(), 'slots', (select count(*) from private.open_slots()), 'days', res);
end $$;

-- 관리자 「날짜 조회」 — 홈페이지에 지금 어떻게 보이나 · 그날을 「문의」 로 돌려 두기
create or replace function public.admin_open_state(p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, private, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return jsonb_build_object('date', p_date, 'forced', exists (select 1 from private.open_ask a where a.the_date = p_date),
    'near', p_date <= (now() at time zone 'Asia/Seoul')::date + 14, 'past', p_date < (now() at time zone 'Asia/Seoul')::date,
    'far', p_date > ((now() at time zone 'Asia/Seoul')::date + interval '18 months')::date,
    'ask', coalesce((select jsonb_agg(g.t order by g.t) from private.open_grid(p_date, p_date, array(select private.open_slots())) g where g.state = 'ask'), '[]'::jsonb),
    'slots', (select count(*) from private.open_slots()));
end $$;
create or replace function public.admin_open_ask(p_date date, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, private, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  if p_date is null then raise exception '날짜를 선택해 주세요'; end if;
  if p_on then insert into private.open_ask (the_date) values (p_date) on conflict do nothing;
  else delete from private.open_ask where the_date = p_date; end if;
  return public.admin_open_state(p_date);
end $$;

revoke all on function private.open_blocks(date, date), private.open_mains(), private.open_grid(date, date, text[]), private.open_slots() from public, anon, authenticated;
revoke all on function public.open_check(date, text), public.open_dates(date, date, boolean), public.admin_open_state(date), public.admin_open_ask(date, boolean) from public, anon, authenticated;
grant execute on function public.open_check(date, text), public.open_dates(date, date, boolean) to anon, authenticated;
grant execute on function public.admin_open_state(date), public.admin_open_ask(date, boolean) to authenticated;
