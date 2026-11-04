-- Manager could view Inventory and add new products (parts:view, parts:create)
-- but not change anything afterwards, so a typo in a name, color, price or
-- stock count couldn't be corrected. The Inventory page's edit pencil and
-- the +/- stock buttons are gated on parts:edit (canEditPart in
-- src/pages/inventory/page.tsx), and the parts_update RLS policy requires it.
update wireless.roles
set permissions = array_append(permissions, 'parts:edit')
where id = 'manager'
  and not ('parts:edit' = any(permissions));

-- Manager may correct parts but not delete them. parts_delete required only
-- parts:edit, so granting edit would also have granted delete.
drop policy parts_delete on wireless.parts;
create policy parts_delete on wireless.parts for delete to public
  using (wireless.has_permission('parts:edit') and wireless.current_user_role() <> 'manager');
