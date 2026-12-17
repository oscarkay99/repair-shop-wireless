-- Customer "beware" flags: a red notice on a customer who has caused
-- trouble (payment disputes, abuse, suspected fraud), so whoever is at the
-- front desk knows to be careful if they come back or call.
--
-- Who can do what:
--   * see a flag   -> customers:flag (receptionist, admin). Front desk only:
--                     technicians and other roles never see it.
--   * set a flag   -> customers:flag
--   * clear a flag -> admin only
--   * delete       -> nobody; clearing keeps the row as history.
--
-- Kept in its own table, not as columns on wireless.customers, because RLS
-- hides rows, not columns: the customer portal and every staff role with
-- customers:view can read wireless.customers, and none of them may see this.

begin;

create table wireless.customer_flags (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references wireless.customers(id) on delete cascade,
  reason      text not null check (reason in (
                'payment_dispute', 'abusive', 'suspected_fraud', 'false_claims', 'other'
              )),
  note        text not null check (length(btrim(note)) > 0),
  flagged_by  uuid references wireless.profiles(id) on delete set null default auth.uid(),
  flagged_at  timestamptz not null default now(),
  cleared_by  uuid references wireless.profiles(id) on delete set null,
  cleared_at  timestamptz,
  clear_note  text,
  constraint customer_flags_cleared_consistent check ((cleared_at is null) = (cleared_by is null))
);

-- At most one active flag per customer.
create unique index customer_flags_one_active_idx
  on wireless.customer_flags (customer_id) where cleared_at is null;
create index customer_flags_customer_idx on wireless.customer_flags (customer_id);

alter table wireless.customer_flags enable row level security;

-- Default privileges grant anon ALL on new wireless tables; RLS already
-- stops it, but nobody logged out has any business here.
revoke all on wireless.customer_flags from anon;

create policy customer_flags_read on wireless.customer_flags for select to authenticated
  using (wireless.has_permission('customers:flag'));

-- A new flag is always active and always attributed to the person setting it.
create policy customer_flags_insert on wireless.customer_flags for insert to authenticated
  with check (
    wireless.has_permission('customers:flag')
    and flagged_by = auth.uid()
    and cleared_at is null
    and cleared_by is null
  );

-- Only admin clears (no one else gets an update path at all).
create policy customer_flags_clear on wireless.customer_flags for update to authenticated
  using (wireless.is_admin())
  with check (wireless.is_admin());

-- No delete policy: flags are history.

drop trigger if exists audit_customer_flags_changes on wireless.customer_flags;
create trigger audit_customer_flags_changes after insert or update or delete on wireless.customer_flags
  for each row execute procedure wireless.capture_audit_log();

-- Grant customers:flag to receptionist. Admin passes has_permission()
-- regardless of its array.
alter table wireless.roles disable trigger trg_prevent_system_role_mutation;
alter table wireless.roles disable trigger trg_lock_builtin_roles;

update wireless.roles
set permissions = array_append(permissions, 'customers:flag'),
    updated_at = now()
where id = 'receptionist'
  and not ('customers:flag' = any(permissions));

alter table wireless.roles enable trigger trg_lock_builtin_roles;
alter table wireless.roles enable trigger trg_prevent_system_role_mutation;

commit;
