import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmDialogRequest {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface WorkspaceConfirmModalProps {
  request: ConfirmDialogRequest | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const WorkspaceConfirmModal: React.FC<WorkspaceConfirmModalProps> = ({
  request,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ws-confirm-title"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0E0E14] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                request.destructive
                  ? 'border-red-500/30 bg-red-500/10 text-red-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h3 id="ws-confirm-title" className="text-[15px] font-medium text-[#F2F2F5]">
              {request.title}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-lg p-1 text-[#7A7A86] hover:bg-white/[0.06] hover:text-[#F2F2F5] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-[13px] leading-relaxed text-[#A1A1AA]">
          {request.description}
        </p>

        {request.details && request.details.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-xl border border-white/[0.06] bg-[#08080B] px-3.5 py-2.5 text-[12px] text-[#C4C4CE]">
            {request.details.map((item, idx) => (
              <li key={idx} className="truncate">
                • {item}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-white/[0.1] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#D4D4DC] hover:border-white/[0.2] disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-[12px] font-medium transition-colors disabled:opacity-50 ${
              request.destructive
                ? 'bg-red-500 text-white hover:bg-red-400'
                : 'bg-[#F2F2F5] text-[#050507] hover:bg-white'
            }`}
          >
            {busy ? 'Working…' : request.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
};
