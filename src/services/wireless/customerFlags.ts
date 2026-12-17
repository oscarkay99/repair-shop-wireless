import { isSupabaseConfigured, db, supabase } from '@/services/supabase';

// A "beware" notice on a customer (see 20261217000000_customer_flags.sql).
// RLS only returns rows to roles with customers:flag (front desk + admin);
// everyone else simply gets an empty list.

export const FLAG_REASONS = {
  payment_dispute: 'Payment dispute',
  abusive: 'Abusive behaviour',
  suspected_fraud: 'Suspected fraud / stolen device',
  false_claims: 'Disputed repair / false claims',
  other: 'Other',
} as const;

export type FlagReason = keyof typeof FLAG_REASONS;

export interface CustomerFlag {
  id: string;
  customerId: string;
  reason: FlagReason;
  note: string;
  flaggedByName: string;
  flaggedAt: string;
}

type Row = {
  id: string;
  customer_id: string;
  reason: FlagReason;
  note: string;
  flagged_at: string;
  flagger: { name: string } | null;
};

const SELECT = 'id, customer_id, reason, note, flagged_at, flagger:profiles!customer_flags_flagged_by_fkey(name)';

function normalize(r: Row): CustomerFlag {
  return {
    id: r.id,
    customerId: r.customer_id,
    reason: r.reason,
    note: r.note,
    flaggedByName: r.flagger?.name || 'Unknown',
    flaggedAt: r.flagged_at,
  };
}

let localStore: CustomerFlag[] = [];

/** Active (not cleared) flags only. */
export async function getActiveCustomerFlags(): Promise<CustomerFlag[]> {
  if (!isSupabaseConfigured) return [...localStore];
  const { data, error } = await db
    .from('customer_flags')
    .select(SELECT)
    .is('cleared_at', null);
  if (error) throw error;
  return ((data ?? []) as unknown as Row[]).map(normalize);
}

export async function flagCustomer(customerId: string, reason: FlagReason, note: string): Promise<CustomerFlag> {
  if (!isSupabaseConfigured) {
    const f: CustomerFlag = { id: crypto.randomUUID(), customerId, reason, note, flaggedByName: 'You', flaggedAt: new Date().toISOString() };
    localStore = [...localStore.filter(x => x.customerId !== customerId), f];
    return f;
  }
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await db
    .from('customer_flags')
    .insert({ customer_id: customerId, reason, note: note.trim(), flagged_by: auth.user?.id })
    .select(SELECT)
    .single();
  if (error) {
    if (error.code === '23505') throw new Error('This customer is already flagged.');
    throw error;
  }
  return normalize(data as unknown as Row);
}

/** Admin only (enforced by RLS). Keeps the row as history. */
export async function clearCustomerFlag(flagId: string, clearNote: string): Promise<void> {
  if (!isSupabaseConfigured) {
    localStore = localStore.filter(f => f.id !== flagId);
    return;
  }
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await db
    .from('customer_flags')
    .update({ cleared_at: new Date().toISOString(), cleared_by: auth.user?.id, clear_note: clearNote.trim() || null })
    .eq('id', flagId)
    .select('id');
  if (error) throw error;
  // RLS turns a non-admin update into "0 rows", not an error.
  if (!data?.length) throw new Error('Only an admin can clear a flag.');
}
