import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import {
  getActiveCustomerFlags, flagCustomer, clearCustomerFlag,
  type CustomerFlag, type FlagReason,
} from '@/services/wireless/customerFlags';

// One shared store for every component on screen (picker, customer list,
// ticket panel), so flagging a customer shows up everywhere at once and the
// table is fetched once, not per picker instance.
let flags: Map<string, CustomerFlag> = new Map();
let loadedFor: string | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

async function load(userId: string) {
  if (loadedFor === userId) return;
  if (inflight) return inflight;
  inflight = getActiveCustomerFlags()
    .then(list => {
      flags = new Map(list.map(f => [f.customerId, f]));
      loadedFor = userId;
      emit();
    })
    .catch(e => console.warn('[customerFlags] failed to load', e))
    .finally(() => { inflight = null; });
  return inflight;
}

export function useCustomerFlags() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  // Front desk only: receptionist + admin out of the box.
  const canView = isAdmin || (user?.permissions ?? []).includes('customers:flag');
  const [, setTick] = useState(0);

  useEffect(() => {
    const l = () => setTick(t => t + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  useEffect(() => {
    if (!user || !canView) {
      if (loadedFor) { flags = new Map(); loadedFor = null; emit(); }
      return;
    }
    if (loadedFor !== user.id) { loadedFor = null; load(user.id); }
  }, [user, canView]);

  const getFlag = (customerId: string | null | undefined) =>
    canView && customerId ? flags.get(customerId) ?? null : null;

  const flag = async (customerId: string, reason: FlagReason, note: string) => {
    const f = await flagCustomer(customerId, reason, note);
    flags = new Map(flags).set(customerId, f);
    emit();
  };

  const clear = async (customerId: string, clearNote: string) => {
    const f = flags.get(customerId);
    if (!f) return;
    await clearCustomerFlag(f.id, clearNote);
    const next = new Map(flags);
    next.delete(customerId);
    flags = next;
    emit();
  };

  return { getFlag, canView, canFlag: canView, canClear: isAdmin, flag, clear };
}
