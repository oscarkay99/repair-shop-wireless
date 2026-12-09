import type { Repair } from '@/types/repair';
import { hasConfirmedDiagnosisPayment } from '@/services/repairs';
import {
  addInvoiceItem, createInvoice, deleteInvoiceItem, getInvoiceForTicket,
  getInvoiceItems, updateInvoiceAmounts, updateInvoiceItem,
} from '@/services/wireless/invoices';

export interface AutoInvoiceContext {
  depositPaid: number;
  taxEnabled: boolean;
  vatRate: number;
  nhilGetfundRate: number;
  warrantyDays?: number;
}

// Auto-invoices a ticket the moment it has something billable, replacing the
// old "staff remembers to click Create Invoice" flow. Idempotent by design
// (safe to call more than once for the same status) — it always checks for
// an existing invoice on the ticket first:
//   - none yet -> create one
//   - one exists -> re-total it (covers a diagnosis fee invoiced at intake
//     that later grows into the full repair cost once the job reaches
//     'ready', or a diagnosis-only job reopened into a full repair; the
//     customer gets one updated invoice, not a second bill)
// The full-repair invoice line. A diagnosis -> repair ticket can carry an
// optional "part replaced" (set from Edit Ticket after the repair); it is
// never added to a diagnosis-fee-only line, since nothing was replaced there.
export function repairLineDescription(repair: Repair): string {
  const base = `${repair.device}: ${repair.issue}`;
  const part = repair.partReplaced?.trim();
  return part ? `${base} (Part replaced: ${part})` : base;
}

const DIAGNOSIS_LINE_PREFIX = 'Diagnosis fee:';

export async function ensureTicketInvoice(repair: Repair, ctx: AutoInvoiceContext): Promise<string | null> {
  if (!repair.ticketDbId || !repair.customerId) return null;

  const isDiagnosisOnly = repair.status === 'diagnosis_only_closed';
  const isCancelled = repair.status === 'cancelled';
  const isReady = repair.status === 'ready';
  // 'completed' is the repair after pickup: it bills exactly what Ready did.
  // It used to fall through to the intake branch below and shrink the
  // invoice back to the diagnosis fee whenever the ticket was opened.
  const isCompleted = repair.status === 'completed';
  const isRepairDone = isReady || isCompleted;
  const isStraightRepair = repair.jobType === 'straight_repair';
  const isAtIntake = !isDiagnosisOnly && !isCancelled && !isRepairDone;
  // A diagnosis fee is charged and paid the moment the ticket is created —
  // invoice it immediately rather than waiting for the job to reach a
  // terminal state, so there's always an invoice to track the ticket by
  // from day one, not just ones that eventually reach Ready.
  const isAtIntakeWithPaidDiagnosis = isAtIntake && hasConfirmedDiagnosisPayment(repair);
  // Straight repair never has a diagnosis fee (no diagnosis stage at all) —
  // nothing's actually been paid yet, but it still gets an unpaid invoice
  // for the quoted cost immediately, same tracking-from-day-one reasoning.
  const isAtIntakeStraightRepair = isAtIntake && isStraightRepair;

  if (!isDiagnosisOnly && !isCancelled && !isRepairDone && !isAtIntakeWithPaidDiagnosis && !isAtIntakeStraightRepair) return null;
  // A cancelled job only gets invoiced if a diagnosis fee was actually paid —
  // nothing changed hands otherwise, so there's nothing to bill.
  if (isCancelled && !hasConfirmedDiagnosisPayment(repair)) return null;

  // The diagnosis fee and the repair are separate charges. The quoted repair
  // cost is the repair alone (e.g. the screen), so once a diagnosis ticket
  // becomes a finished repair the invoice carries both lines and the paid
  // diagnosis fee is not eaten by the repair: 200 + 3000 = 3200, 200 paid,
  // 3000 due.
  const diagnosisFee = isStraightRepair ? 0 : (repair.diagnosisFee ?? 0);
  const repairCost = isRepairDone || isAtIntakeStraightRepair ? (repair.costNum ?? 0) : 0;
  const lines: { description: string; amount: number; isDiagnosis: boolean }[] = [];
  if (diagnosisFee > 0) {
    lines.push({ description: `${DIAGNOSIS_LINE_PREFIX} ${repair.device}, ${repair.issue}`, amount: diagnosisFee, isDiagnosis: true });
  }
  if (repairCost > 0) {
    lines.push({ description: repairLineDescription(repair), amount: repairCost, isDiagnosis: false });
  }
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  if (subtotal <= 0) return null;

  const vat = ctx.taxEnabled ? Math.round(subtotal * (ctx.vatRate / 100) * 100) / 100 : 0;
  const levy = ctx.taxEnabled ? Math.round(subtotal * (ctx.nhilGetfundRate / 100) * 100) / 100 : 0;
  const tax = vat + levy;
  const total = subtotal + tax;

  const existing = await getInvoiceForTicket(repair.ticketDbId);
  if (!existing) {
    const amountPaid = Math.min(ctx.depositPaid, total);
    const status = amountPaid >= total ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';
    const inv = await createInvoice({
      customer_id: repair.customerId,
      ticket_id: repair.ticketDbId,
      subtotal,
      tax,
      discount: 0,
      total,
      amount_paid: amountPaid,
      status,
      notes: `Ticket ${repair.id}`,
      warranty: isRepairDone, // only the finished repair itself carries warranty
      warranty_days: ctx.warrantyDays,
    }, lines.map(l => ({ description: l.description, quantity: 1, unit_price: l.amount, total_price: l.amount })));
    return inv.invoice_number;
  }

  // A collected job's invoice was settled at Ready and paid against at
  // pickup; never re-total it after the fact.
  if (isCompleted) return existing.invoice_number;

  // Re-totaling an existing invoice (e.g. a diagnosis-only job reopened into
  // a full repair) must never touch amount_paid/status from here — a payment
  // may already have been recorded directly against this invoice through the
  // normal Payments flow, and overwriting it with the ticket-level deposit
  // figure would silently erase that.
  const status = existing.amount_paid >= total ? 'paid' : existing.amount_paid > 0 ? 'partial' : 'unpaid';
  await updateInvoiceAmounts(existing.id, { subtotal, tax, total, status });

  // Sync the items to the lines above: the diagnosis line is recognised by
  // its prefix, anything else is the repair line. Invoices made before the
  // two-line split had a single item that was overwritten with the repair,
  // so the diagnosis line gets added back to those.
  const items = await getInvoiceItems(existing.id);
  const isDiagnosisItem = (description: string) => description.startsWith(DIAGNOSIS_LINE_PREFIX);
  const pool = { diagnosis: items.filter(i => isDiagnosisItem(i.description)), repair: items.filter(i => !isDiagnosisItem(i.description)) };
  for (const line of lines) {
    const match = (line.isDiagnosis ? pool.diagnosis : pool.repair).shift();
    const data = { description: line.description, unit_price: line.amount, total_price: line.amount };
    if (match) await updateInvoiceItem(match.id, data);
    else await addInvoiceItem(existing.id, { ...data, quantity: 1 });
  }
  for (const leftover of [...pool.diagnosis, ...pool.repair]) {
    await deleteInvoiceItem(leftover.id);
  }
  return existing.invoice_number;
}
