/**
 * VISION Education Mode — Reusable Chat Upload Bar & Drag-and-Drop Zone.
 *
 * Used in:
 *  - `ConversationDrawer.tsx` (normal chat slide-over)
 *  - `ChatInterface.tsx` (full chat view)
 *  - `EducationWorkspace.tsx` (centered teaching conversation)
 *
 * Shows live async processing cards (`reading`, `ocr`, `indexed`, `failed`),
 * file name, type, page count, and explicit warnings on unreadable pages / OCR failures.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  X,
} from 'lucide-react';
import type { ChatUploadItem } from '../../types/education';
import {
  removeChatUploadChip,
  subscribeChatUploads,
  uploadEducationFile,
} from '../../services/education/educationClient';

const ACCEPTED_EXTENSIONS =
  '.pdf,.docx,.pptx,.xlsx,.xls,.txt,.md,.markdown,.csv,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff';

interface ChatUploadBarProps {
  subjectId?: string | null;
  collectionId?: string | null;
  onUploaded?: (docId: string, fileName: string) => void;
  onError?: (message: string) => void;
  compact?: boolean;
}

function docIcon(type: ChatUploadItem['type']) {
  if (type === 'image') return ImageIcon;
  if (type === 'xlsx' || type === 'csv') return FileSpreadsheet;
  return FileText;
}

function statusLabel(item: ChatUploadItem): string {
  if (item.status === 'reading') return 'Reading';
  if (item.status === 'ocr') return 'Running OCR';
  if (item.status === 'indexed') {
    return item.pageCount > 0 ? `Indexed · ${item.pageCount}p` : 'Indexed';
  }
  return 'Failed';
}

export const ChatUploadButton: React.FC<{
  subjectId?: string | null;
  collectionId?: string | null;
  onUploaded?: (docId: string, fileName: string) => void;
  onError?: (message: string) => void;
  label?: string;
  className?: string;
}> = ({ subjectId, collectionId, onUploaded, onError, label, className }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        try {
          const doc = await uploadEducationFile(file, {
            subjectId: subjectId ?? null,
            collectionId: collectionId ?? null,
            showInChatBar: true,
          });
          onUploaded?.(doc.id, doc.name);
        } catch (err) {
          onError?.(err instanceof Error ? err.message : `Failed to upload ${file.name}`);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPTED_EXTENSIONS}
        className="hidden"
        onChange={(e) => {
          void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        title="Attach notes, PDF, DOCX, PPTX, XLSX, CSV, TXT, MD, or scanned image"
        aria-label="Attach study document"
        className={
          className ??
          'flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 text-[#A1A1AA] transition hover:border-[#DC2626]/45 hover:text-[#F2F2F5] disabled:opacity-50'
        }
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" /> : <Paperclip className="h-3.5 w-3.5" />}
        {label ? <span className="text-[11.5px] font-medium whitespace-nowrap">{label}</span> : null}
      </button>
    </>
  );
};

export const ChatUploadChips: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const [items, setItems] = useState<ChatUploadItem[]>([]);

  useEffect(() => {
    return subscribeChatUploads(setItems);
  }, []);

  if (items.length === 0) return null;

  return (
    <div className={`flex flex-wrap gap-2 ${compact ? 'mb-2' : 'mb-2.5'}`}>
      {items.map((item) => {
        const Icon = docIcon(item.type);
        const isWorking = item.status === 'reading' || item.status === 'ocr';
        const isFailed = item.status === 'failed';
        const hasWarning = item.unreadablePages.length > 0 || item.warnings.length > 0;

        return (
          <div
            key={item.id}
            className={`flex max-w-[280px] items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
              isFailed
                ? 'border-red-500/35 bg-red-950/30 text-red-100'
                : hasWarning
                  ? 'border-amber-500/30 bg-amber-950/20 text-amber-100'
                  : 'border-white/[0.09] bg-[#111116] text-[#E4E4EA]'
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {isWorking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EF4444]" />
              ) : isFailed ? (
                <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
              ) : hasWarning ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Icon className="h-3 w-3 shrink-0 text-[#8B8B96]" />
                <span className="truncate font-medium">{item.name}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10.5px] text-[#9A9AA6] tabular-nums">
                <span className="uppercase">{item.type}</span>
                <span aria-hidden="true">·</span>
                <span className={isFailed ? 'text-red-300' : item.status === 'indexed' ? 'text-emerald-300' : 'text-[#D4D4DC]'}>
                  {statusLabel(item)}
                </span>
              </div>
              {isFailed && item.errorMessage && (
                <p className="mt-0.5 text-[10.5px] leading-snug text-red-200/90 line-clamp-2">
                  {item.errorMessage}
                </p>
              )}
              {!isFailed && item.unreadablePages.length > 0 && (
                <p className="mt-0.5 text-[10.5px] leading-snug text-amber-200/90">
                  Unreadable page(s): {item.unreadablePages.slice(0, 6).join(', ')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => removeChatUploadChip(item.id)}
              aria-label={`Remove ${item.name}`}
              className="mt-0.5 shrink-0 rounded p-0.5 text-[#71717A] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

export const ChatDropZone: React.FC<ChatUploadBarProps & { children: React.ReactNode; className?: string }> = ({
  subjectId,
  collectionId,
  onUploaded,
  onError,
  children,
  className,
}) => {
  const [dragging, setDragging] = useState(false);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        const doc = await uploadEducationFile(file, {
          subjectId: subjectId ?? null,
          collectionId: collectionId ?? null,
          showInChatBar: true,
        });
        onUploaded?.(doc.id, doc.name);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : `Failed to upload ${file.name}`);
      }
    }
  };

  return (
    <div
      className={`relative ${className ?? ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {children}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border border-dashed border-[#DC2626] bg-[#140709]/92 text-[12.5px] font-medium text-red-100">
          Drop notes, PDF, DOCX, PPTX, XLSX, or scanned images to index
        </div>
      )}
    </div>
  );
};
