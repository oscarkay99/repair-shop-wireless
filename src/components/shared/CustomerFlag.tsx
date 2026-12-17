import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { useCustomerFlags } from '@/hooks/useCustomerFlags';
import { FLAG_REASONS, type FlagReason, type CustomerFlag } from '@/services/wireless/customerFlags';
import { useToast } from '@/contexts/ToastContext';
import { errMessage } from '@/utils/errors';

const RED = '#dc2626';
const RED_BG = 'rgba(220,38,38,0.10)';
const RED_BORDER = 'rgba(220,38,38,0.45)';

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Small red pill next to a name. Renders nothing unless the customer is
 *  flagged and the current user is front desk. */
export function CustomerFlagBadge({ customerId }: { customerId: string | null | undefined }) {
  const { getFlag } = useCustomerFlags();
  const f = getFlag(customerId);
  if (!f) return null;
  return (
    <span
      title={`${FLAG_REASONS[f.reason]}: ${f.note}`}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide flex-shrink-0"
      style={{ background: RED, color: '#fff' }}
    >
      <AlertTriangle className="w-3 h-3" /> Beware
    </span>
  );
}

function FlagBody({ f }: { f: CustomerFlag }) {
  return (
    <>
      <p className="text-xs font-bold flex items-center gap-1.5" style={{ color: RED }}>
        <AlertTriangle className="w-3.5 h-3.5" /> Beware: {FLAG_REASONS[f.reason]}
      </p>
      <p className="text-xs mt-1 whitespace-pre-wrap" style={{ color: 'hsl(var(--foreground))' }}>{f.note}</p>
      <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--muted-foreground))' }}>
        Flagged by {f.flaggedByName} on {fmtDate(f.flaggedAt)}
      </p>
    </>
  );
}

/** Red notice block, read-only. For the ticket panel and pickers. */
export function CustomerFlagNotice({ customerId }: { customerId: string | null | undefined }) {
  const { getFlag } = useCustomerFlags();
  const f = getFlag(customerId);
  if (!f) return null;
  return (
    <div role="alert" className="rounded-xl px-3 py-2.5" style={{ background: RED_BG, border: `1px solid ${RED_BORDER}` }}>
      <FlagBody f={f} />
    </div>
  );
}

/** Notice plus controls, for the customer profile: front desk can flag,
 *  only admin can clear. */
export function CustomerFlagSection({ customerId, customerName }: { customerId: string; customerName: string }) {
  const { getFlag, canFlag, canClear, flag, clear } = useCustomerFlags();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'flag' | 'clear' | null>(null);
  const f = getFlag(customerId);
  if (!canFlag) return null;

  return (
    <>
      {f ? (
        <div role="alert" className="rounded-xl px-3 py-2.5" style={{ background: RED_BG, border: `1px solid ${RED_BORDER}` }}>
          <FlagBody f={f} />
          {canClear && (
            <button
              onClick={() => setMode('clear')}
              className="mt-2 text-[11px] font-semibold underline"
              style={{ color: RED }}
            >
              Clear flag
            </button>
          )}
        </div>
      ) : (
        <button
          onClick={() => setMode('flag')}
          className="w-full flex items-center justify-center gap-1.5 h-8 rounded-lg text-xs font-semibold transition-colors"
          style={{ border: `1px solid ${RED_BORDER}`, color: RED, background: 'transparent' }}
        >
          <AlertTriangle className="w-3.5 h-3.5" /> Flag customer
        </button>
      )}

      {mode && (
        <FlagModal
          mode={mode}
          customerName={customerName}
          onClose={() => setMode(null)}
          onSubmit={async (reason, note) => {
            try {
              if (mode === 'flag') { await flag(customerId, reason, note); showToast('Customer flagged'); }
              else { await clear(customerId, note); showToast('Flag cleared'); }
              setMode(null);
            } catch (e) {
              showToast(errMessage(e), 'error');
            }
          }}
        />
      )}
    </>
  );
}

function FlagModal({ mode, customerName, onClose, onSubmit }: {
  mode: 'flag' | 'clear';
  customerName: string;
  onClose: () => void;
  onSubmit: (reason: FlagReason, note: string) => Promise<void>;
}) {
  const [reason, setReason] = useState<FlagReason>('payment_dispute');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const isFlag = mode === 'flag';
  const canSubmit = !saving && (!isFlag || note.trim().length > 0);

  const fieldStyle = { background: 'hsl(var(--muted))', border: '1px solid hsl(var(--border))', color: 'hsl(var(--foreground))' };

  return createPortal(
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={onClose}>
      <form
        className="w-full max-w-sm rounded-2xl p-5 space-y-4"
        style={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }}
        onClick={e => e.stopPropagation()}
        onSubmit={async e => {
          e.preventDefault();
          if (!canSubmit) return;
          setSaving(true);
          try { await onSubmit(reason, note); } finally { setSaving(false); }
        }}
      >
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold" style={{ color: 'hsl(var(--foreground))' }}>
            {isFlag ? `Flag ${customerName}` : `Clear flag on ${customerName}`}
          </p>
          <button type="button" onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded-lg" style={{ background: 'hsl(var(--muted))' }}>
            <X className="w-3.5 h-3.5" style={{ color: 'hsl(var(--muted-foreground))' }} />
          </button>
        </div>

        {isFlag && (
          <>
            <p className="text-xs" style={{ color: 'hsl(var(--muted-foreground))' }}>
              Front desk will see a red warning whenever this customer is picked. Only an admin can remove it.
            </p>
            <div>
              <label className="text-xs mb-1 block" style={{ color: 'hsl(var(--muted-foreground))' }}>Reason *</label>
              <select value={reason} onChange={e => setReason(e.target.value as FlagReason)}
                className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={fieldStyle}>
                {(Object.keys(FLAG_REASONS) as FlagReason[]).map(r => (
                  <option key={r} value={r}>{FLAG_REASONS[r]}</option>
                ))}
              </select>
            </div>
          </>
        )}

        <div>
          <label className="text-xs mb-1 block" style={{ color: 'hsl(var(--muted-foreground))' }}>
            {isFlag ? 'What happened? *' : 'Reason for clearing (optional)'}
          </label>
          <textarea
            value={note}
            onChange={e => setNote(e.target.value)}
            rows={3}
            required={isFlag}
            placeholder={isFlag ? 'Stick to facts, e.g. "Refused to pay GHS 300 balance on ticket #1234, 12 Dec"' : ''}
            className="w-full px-3 py-2 rounded-xl text-sm outline-none resize-none"
            style={fieldStyle}
          />
          {isFlag && (
            <p className="text-[10px] mt-1" style={{ color: 'hsl(var(--muted-foreground))' }}>
              Keep it factual. Customers can ask to see what is recorded about them.
            </p>
          )}
        </div>

        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className="h-8 px-3 rounded-lg text-xs font-semibold"
            style={{ border: '1px solid hsl(var(--border))', color: 'hsl(var(--foreground))' }}>
            Cancel
          </button>
          <button type="submit" disabled={!canSubmit} className="h-8 px-3 rounded-lg text-xs font-semibold text-white disabled:opacity-40"
            style={{ background: RED }}>
            {saving ? 'Saving…' : isFlag ? 'Flag customer' : 'Clear flag'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
