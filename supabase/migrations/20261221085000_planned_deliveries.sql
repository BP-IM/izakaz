begin;

-- Match the source key types on this installation (UUID or numeric).
do $$
declare
  rid_type text;
  oid_type text;
begin
  select pg_catalog.format_type(atttypid, atttypmod) into strict rid_type
    from pg_catalog.pg_attribute
    where attrelid = 'public.restaurants'::regclass and attname = 'id' and not attisdropped;
  select pg_catalog.format_type(atttypid, atttypmod) into strict oid_type
    from pg_catalog.pg_attribute
    where attrelid = 'public.orders'::regclass and attname = 'id' and not attisdropped;
  execute format($ddl$
    create table public.planned_deliveries (
      id uuid primary key default gen_random_uuid(),
      restaurant_id %s not null references public.restaurants(id) on delete cascade,
      supplier text not null check (supplier in ('Cola','ABL')),
      delivery_date date not null,
      reference text not null default '' check (length(reference) <= 120),
      items jsonb not null,
      status text not null default 'planned' check (status in ('planned','cancelled')),
      linked_order_id %s references public.orders(id),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $ddl$, rid_type, oid_type);
end $$;

create index planned_deliveries_forecast_idx
  on public.planned_deliveries (restaurant_id, supplier, delivery_date)
  where status = 'planned' and linked_order_id is null;

create unique index planned_deliveries_linked_order_idx
  on public.planned_deliveries (linked_order_id) where linked_order_id is not null;

alter table public.planned_deliveries enable row level security;
revoke all on public.planned_deliveries from anon, authenticated;
grant select, insert, update on public.planned_deliveries to authenticated;

create policy planned_deliveries_read on public.planned_deliveries for select to authenticated
  using (exists (select 1 from public.restaurant_members m
    where m.user_id = (select auth.uid()) and m.restaurant_id = planned_deliveries.restaurant_id and m.is_active is true));
create policy planned_deliveries_insert on public.planned_deliveries for insert to authenticated
  with check (exists (select 1 from public.restaurant_members m
    where m.user_id = (select auth.uid()) and m.restaurant_id = planned_deliveries.restaurant_id and m.is_active is true));
create policy planned_deliveries_update on public.planned_deliveries for update to authenticated
  using (exists (select 1 from public.restaurant_members m
    where m.user_id = (select auth.uid()) and m.restaurant_id = planned_deliveries.restaurant_id and m.is_active is true))
  with check (exists (select 1 from public.restaurant_members m
    where m.user_id = (select auth.uid()) and m.restaurant_id = planned_deliveries.restaurant_id and m.is_active is true));

create function public.validate_planned_delivery() returns trigger
language plpgsql set search_path = '' as $$
declare
  line jsonb;
  pid text;
  qty numeric;
  pack numeric;
  checked jsonb := '[]'::jsonb;
  seen text[] := '{}';
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.restaurant_id is distinct from old.restaurant_id
       or new.created_at is distinct from old.created_at then
      raise exception 'Нельзя менять ресторан или идентификатор плана.';
    end if;
  end if;
  if new.linked_order_id is not null then
    if new.status <> 'planned' or not exists (
      select 1 from public.orders o
        where o.id = new.linked_order_id and o.restaurant_id = new.restaurant_id
          and o.supplier::text = new.supplier and o.status::text = 'confirmed'
          and o.delivery_date = new.delivery_date
    ) then
      raise exception 'Выберите подтверждённый заказ этого ресторана, поставщика и даты.';
    end if;
  end if;
  new.updated_at := now();
  -- Linking/cancelling does not depend on current catalog or overwrite snapshots.
  if tg_op = 'UPDATE' then
    if new.items = old.items and new.supplier = old.supplier then
      return new;
    end if;
  end if;
  if jsonb_typeof(new.items) is distinct from 'array' then
    raise exception 'Добавьте товары в поставку.';
  end if;
  if jsonb_array_length(new.items) not between 1 and 200 then
    raise exception 'Укажите от 1 до 200 позиций.';
  end if;
  for line in select value from jsonb_array_elements(new.items)
  loop
    pid := line->>'product_id';
    if pid is null or pid = any(seen) or jsonb_typeof(line->'cases') is distinct from 'number' then
      raise exception 'Товар отсутствует, повторяется или количество не задано.';
    end if;
    qty := (line->>'cases')::numeric;
    if qty < 1 or qty > 100000 or qty <> trunc(qty) then
      raise exception 'Количество коробок должно быть целым числом от 1 до 100 000.';
    end if;
    select pp.units_per_case into pack
      from public.products p
      join public.restaurant_products rp on rp.product_id = p.id
      join public.product_packaging pp on pp.product_id = p.id
      where p.id::text = pid and rp.restaurant_id = new.restaurant_id
        and rp.is_active is true and p.is_active is true
        and lower(trim(p.supplier::text)) = lower(new.supplier);
    if pack is null or pack <= 0 then
      raise exception 'Товар недоступен для ресторана/поставщика или не настроена коробка.';
    end if;
    seen := array_append(seen, pid);
    checked := checked || jsonb_build_array(jsonb_build_object(
      'product_id', pid, 'cases', qty, 'units_per_case', pack
    ));
  end loop;
  new.items := checked;
  return new;
end;
$$;

create trigger validate_planned_delivery
before insert or update on public.planned_deliveries
for each row execute function public.validate_planned_delivery();

commit;
