-- Parts Used no longer take stock the moment they're added to a ticket.
-- Stock is deducted when the work is done (ticket reaches 'ready'), so a
-- ticket that's cancelled or backed out of before then never touches
-- inventory. A part added to a ticket that's already ready/completed is
-- deducted immediately, since the work is already done.
--
-- ticket_parts.stock_deducted records whether a row's quantity has come off
-- stock, so each row is deducted exactly once and a delete only restocks
-- what was actually deducted. Existing rows were deducted on insert under
-- the old behaviour, hence the temporary default of true (back-fills them
-- without an UPDATE) before the default is flipped to false for new rows.

alter table wireless.ticket_parts
  add column if not exists stock_deducted boolean not null default true;
alter table wireless.ticket_parts
  alter column stock_deducted set default false;

create or replace function wireless.deduct_part_stock()
returns trigger
language plpgsql
security definer
set search_path = wireless, public
as $$
begin
  if exists (
    select 1 from wireless.tickets t
    where t.id = new.ticket_id and t.status in ('ready', 'completed')
  ) then
    update wireless.parts
      set stock = greatest(0, stock - new.quantity), updated_at = now()
      where id = new.part_id;
    update wireless.ticket_parts set stock_deducted = true where id = new.id;
  end if;
  return new;
end;
$$;

create or replace function wireless.restore_part_stock()
returns trigger
language plpgsql
security definer
set search_path = wireless, public
as $$
begin
  if old.stock_deducted then
    update wireless.parts
      set stock = stock + old.quantity, updated_at = now()
      where id = old.part_id;
  end if;
  return old;
end;
$$;

-- When a ticket first reaches 'ready', deduct every part logged on it that
-- hasn't come off stock yet. Rows already deducted are skipped, so moving
-- ready -> completed (or back and forth) never deducts twice.
create or replace function wireless.deduct_ticket_parts_on_ready()
returns trigger
language plpgsql
security definer
set search_path = wireless, public
as $$
declare
  tp record;
begin
  for tp in
    select id, part_id, quantity from wireless.ticket_parts
    where ticket_id = new.id and part_id is not null and not stock_deducted
    for update
  loop
    update wireless.parts
      set stock = greatest(0, stock - tp.quantity), updated_at = now()
      where id = tp.part_id;
    update wireless.ticket_parts set stock_deducted = true where id = tp.id;
  end loop;
  return new;
end;
$$;

drop trigger if exists deduct_ticket_parts_on_ready on wireless.tickets;
create trigger deduct_ticket_parts_on_ready
  after update of status on wireless.tickets
  for each row
  when (new.status in ('ready', 'completed')
        and old.status is distinct from new.status)
  execute function wireless.deduct_ticket_parts_on_ready();
