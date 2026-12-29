-- 「발주했음」 → 발주 탭 「발주 예정」 → 확인하면 발주 내역에 등록 (2026-12-29 대표 4662)
--
-- «발주 했음 누르면 발주 칸에 넣어줄래? 예식 날짜 성함 해서 발주 예정으로 새 발주 위에 띄워주고 내가 확인하면 자동발주 등록되게»
--   · 저절로 등록하지 않는다. 금액은 그 달 비용으로 빠지므로 대표가 눌러야 들어간다
--   · 등록하면 private.retouch_ship.order_id 에 그 발주를 적어 둔다 — 두 번 눌러도 한 번만 들어간다
--   · 발주 내역에서 지우면 order_id 가 비어 「발주 예정」 에 다시 올라온다. 필요 없으면 「빼기」 (order_skip)
--   · 이 기능 전에 「발주했음」 을 누른 분은 손으로 이미 넣으신 것이라 올리지 않는다 (시작선)
--   · 시험용은 확인해도 발주 내역에 안 넣는다 — 매입 숫자가 틀어진다
--   · 보정 상태·신부님 화면·예약·배정은 하나도 안 건드린다

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'retouch_ship' and column_name = 'order_id') then
    alter table private.retouch_ship
      add column order_id   text references public.album_orders(id) on delete set null,
      add column order_skip boolean not null default false;
    update private.retouch_ship p set order_skip = true where p.ordered_at is not null
       and not exists (select 1 from public.select_state s where s.booking_id = p.booking_id and s.demo);   -- 시험용은 바로 눌러 보실 수 있게
  end if;
end $$;

-- 「앨범」 탭과 같은 이름·권수·페이지 수를 쓴다 (admin_album_list 한 곳에서만 센다)
create or replace function public.admin_album_plans()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', q.x->>'key', 'name', q.x->>'name', 'day', q.x->>'day', 'customer', q.customer,
      'albums', q.x->'albums', 'pages', q.x->'layout'->'n', 'demo', q.x->'demo',
      'date', (q.ordered_at at time zone 'Asia/Seoul')::date,
      -- 손으로 먼저 넣으신 것이 있으면 알려 준다 (같은 이름 · 석 달 안)
      'dup', (select max(o.order_date) from public.album_orders o
               where btrim(o.customer) = q.customer and o.order_date > (q.ordered_at at time zone 'Asia/Seoul')::date - 90)
    ) order by q.ordered_at)
    from (select e.x, sp.ordered_at, btrim(coalesce(to_char((e.x->>'day')::date, 'MMDD') || ' ', '') || coalesce(e.x->>'name', '')) customer
            from jsonb_array_elements(public.admin_album_list()) e(x)
            join private.retouch_ship sp on sp.booking_id = (e.x->>'key')::uuid
           where sp.ordered_at is not null and sp.order_id is null and not sp.order_skip) q), '[]'::jsonb);
end $$;

create or replace function public.admin_album_plan_save(p_key uuid, p_customer text, p_date date, p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare sp private.retouch_ship; r jsonb;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  select * into sp from private.retouch_ship where booking_id = p_key for update;
  if not found then raise exception 'no_album'; end if;
  if sp.order_id is not null then return jsonb_build_object('ok', true, 'already', true, 'id', sp.order_id); end if;
  if sp.ordered_at is null then raise exception 'plan_gone'; end if;
  if exists (select 1 from public.select_state s where s.booking_id = p_key and s.demo) then
    update private.retouch_ship set order_skip = true where booking_id = p_key;
    return jsonb_build_object('ok', true, 'demo', true);
  end if;
  r := public.admin_album_order_save(null, p_customer, p_date, p_lines);   -- 이름·단가는 거기서 단가표로 다시 본다
  update private.retouch_ship set order_id = r->>'id', order_skip = false where booking_id = p_key;
  return r || jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_album_plan_skip(p_key uuid)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_ship set order_skip = true where booking_id = p_key and order_id is null;
  if not found then raise exception 'no_album'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 되돌렸다가 다시 「발주했음」 을 누르면 뺀 것도 다시 올라온다 · 발주 내역에 이미 있는지 같이 답한다
create or replace function public.admin_album_ordered(p_key uuid, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path to 'public', 'private', 'pg_temp' as $$
declare sp private.retouch_ship;
begin
  if auth.uid() is null then raise exception 'unauthorized'; end if;
  update private.retouch_ship set
      order_skip = case when p_on and ordered_at is null then false else order_skip end,
      ordered_at = case when p_on then coalesce(ordered_at, now()) end
   where booking_id = p_key returning * into sp;
  if not found then raise exception 'no_album'; end if;
  return jsonb_build_object('ok', true, 'ordered_at', sp.ordered_at, 'registered', sp.order_id is not null);
end $$;

-- ===== 권한 =====
do $$ declare f text; begin
  foreach f in array array['admin_album_plans()', 'admin_album_plan_save(uuid,text,date,jsonb)', 'admin_album_plan_skip(uuid)', 'admin_album_ordered(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
