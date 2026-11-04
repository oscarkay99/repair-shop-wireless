-- Manager can correct parts (edit, adjust stock) but never delete them.
--
-- Manager could view Inventory and add products (parts:view, parts:create)
-- but not change anything afterwards, so a typo in a name, color, price or
-- stock count couldn't be fixed. The Inventory page's edit pencil and +/-
-- buttons are gated on parts:edit (canEditPart in src/pages/inventory/page.tsx)
-- and the parts_update RLS policy requires it.
--
-- parts_delete also only required parts:edit, so it is tightened to refuse
-- the manager role; the UI hides the delete button for them as well.

begin;

alter table wireless.roles disable trigger trg_prevent_system_role_mutation;
alter table wireless.roles disable trigger trg_lock_builtin_roles;

update wireless.roles
set permissions = array_append(permissions, 'parts:edit'),
    updated_at = now()
where id = 'manager'
  and not ('parts:edit' = any(permissions));

alter table wireless.roles enable trigger trg_lock_builtin_roles;
alter table wireless.roles enable trigger trg_prevent_system_role_mutation;

drop policy parts_delete on wireless.parts;
create policy parts_delete on wireless.parts for delete to public
  using (wireless.has_permission('parts:edit') and wireless.current_user_role() <> 'manager');

commit;
