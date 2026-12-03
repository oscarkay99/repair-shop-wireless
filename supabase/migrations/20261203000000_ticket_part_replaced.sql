-- Optional "Part replaced" on a diagnosis -> repair ticket, filled in from
-- Edit Ticket once the customer approves the repair and the job is done.
-- Free text, never required: a customer may decline after diagnosis, in
-- which case nothing was replaced. When set, it is appended to the repair
-- line on the ticket's invoice (not on a diagnosis-fee-only invoice).
-- No stock impact: inventory is still deducted only through Parts Used.
alter table wireless.tickets add column if not exists part_replaced text;
