import React from 'react';
import { Globe, GraduationCap, MessageSquare } from 'lucide-react';
import type { ConversationThread, PendingSensitiveMemory } from '../../types/jarvis';
import type { EducationWorkspaceTab } from '../../types/education';
import { ChatInterface } from '../ChatInterface';
import { EducationWorkspace } from '../education/EducationWorkspace';
import { BrowserWorkspace } from './BrowserWorkspace';

interface ChatWorkspaceProps {
  mode: 'chat' | 'learning';
  onModeChange: (mode: 'chat' | 'learning') => void;
  threads: ConversationThread[];
  activeThreadId: string;
  isGenerating: boolean;
  liveStatusStage?: string | null;
  pendingSensitive?: PendingSensitiveMemory[];
  onApprovePending?: (index: number) => Promise<void>;
  onDismissPending?: (index: number) => void;
  onSelectThread: (id: string) => void;
  onCreateThread: () => void;
  onRenameThread?: (id: string, title: string) => void;
  onDeleteThread: (id: string) => void;
  onSendMessage: (text: string) => void;
  onFollowUpPrompt?: (prompt: string) => void;
  onStopGeneration?: () => void;
  onRegenerateLast?: () => void;
  onOpenSettings?: () => void;
  activeProviderLabel?: string | null;
  educationTab: EducationWorkspaceTab;
  educationSubjectId: string | null;
  educationPendingPrompt: string | null;
  onConsumeEducationPrompt: () => void;
  browserPanelOpen?: boolean;
  browserPanelExpanded?: boolean;
  browserFocusTabId?: string | null;
  onToggleBrowserPanel?: (open?: boolean) => void;
  onToggleBrowserExpanded?: () => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  mode,
  onModeChange,
  threads,
  activeThreadId,
  isGenerating,
  liveStatusStage,
  pendingSensitive = [],
  onApprovePending,
  onDismissPending,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
  onSendMessage,
  onFollowUpPrompt,
  onStopGeneration,
  onRegenerateLast,
  onOpenSettings,
  activeProviderLabel,
  educationTab,
  educationSubjectId,
  educationPendingPrompt,
  onConsumeEducationPrompt,
  browserPanelOpen = false,
  browserPanelExpanded = false,
  browserFocusTabId = null,
  onToggleBrowserPanel,
  onToggleBrowserExpanded,
}) => {
  const showSplitBrowser = mode === 'chat' && browserPanelOpen;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#050507]">
      {/* Unified Chat / Learning Switcher Bar */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#07070A] px-5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onModeChange('chat')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition ${
              mode === 'chat'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <MessageSquare className={`h-3.5 w-3.5 ${mode === 'chat' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            <span>Conversation</span>
          </button>
          <button
            type="button"
            onClick={() => onModeChange('learning')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition ${
              mode === 'learning'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <GraduationCap className={`h-3.5 w-3.5 ${mode === 'learning' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            <span>Learning</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mode === 'chat' && onToggleBrowserPanel && (
            <button
              type="button"
              onClick={() => onToggleBrowserPanel(!browserPanelOpen)}
              title={browserPanelOpen ? 'Hide browser panel (keeps tabs & session)' : 'Show browser panel'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition ${
                browserPanelOpen
                  ? 'border-violet-500/40 bg-violet-600/15 text-violet-200'
                  : 'border-white/[0.08] bg-transparent text-[#8B8B96] hover:border-white/[0.18] hover:text-[#E4E4EA]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{browserPanelOpen ? 'Hide Browser' : 'Browser'}</span>
            </button>
          )}
          <span className="hidden text-[11.5px] text-[#6E6E7A] md:inline">
            {mode === 'learning'
              ? 'Subjects, documents, quizzes & revision'
              : 'Say “Open Instagram” to browse inside Chat'}
          </span>
        </div>
      </div>

      {/* Main workspace area */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === 'chat' ? (
          showSplitBrowser ? (
            <div className="flex h-full w-full flex-col lg:flex-row overflow-hidden">
              {!browserPanelExpanded && (
                <div className="min-h-[42%] flex-1 lg:min-h-0 lg:w-[48%] lg:flex-none border-b lg:border-b-0 lg:border-r border-white/[0.08] overflow-hidden">
                  <ChatInterface
                    threads={threads}
                    activeThreadId={activeThreadId}
                    isGenerating={isGenerating}
                    liveStatusStage={liveStatusStage}
                    pendingSensitive={pendingSensitive}
                    onApprovePending={onApprovePending}
                    onDismissPending={onDismissPending}
                    onSelectThread={onSelectThread}
                    onCreateThread={onCreateThread}
                    onRenameThread={onRenameThread}
                    onDeleteThread={onDeleteThread}
                    onSendMessage={onSendMessage}
                    onFollowUpPrompt={onFollowUpPrompt}
                    onStopGeneration={onStopGeneration}
                    onRegenerateLast={onRegenerateLast}
                    onOpenSettings={onOpenSettings}
                    activeProviderLabel={activeProviderLabel}
                    onOpenEducation={() => onModeChange('learning')}
                  />
                </div>
              )}
              <div className={`min-h-0 flex-1 overflow-hidden ${browserPanelExpanded ? 'w-full' : ''}`}>
                <BrowserWorkspace
                  embedded
                  expanded={browserPanelExpanded}
                  focusTabId={browserFocusTabId}
                  onToggleExpand={onToggleBrowserExpanded}
                  onClosePanel={() => onToggleBrowserPanel?.(false)}
                />
              </div>
            </div>
          ) : (
            <ChatInterface
              threads={threads}
              activeThreadId={activeThreadId}
              isGenerating={isGenerating}
              liveStatusStage={liveStatusStage}
              pendingSensitive={pendingSensitive}
              onApprovePending={onApprovePending}
              onDismissPending={onDismissPending}
              onSelectThread={onSelectThread}
              onCreateThread={onCreateThread}
              onRenameThread={onRenameThread}
              onDeleteThread={onDeleteThread}
              onSendMessage={onSendMessage}
              onFollowUpPrompt={onFollowUpPrompt}
              onStopGeneration={onStopGeneration}
              onRegenerateLast={onRegenerateLast}
              onOpenSettings={onOpenSettings}
              activeProviderLabel={activeProviderLabel}
              onOpenEducation={() => onModeChange('learning')}
            />
          )
        ) : (
          <EducationWorkspace
            open
            embedded
            initialTab={educationTab}
            initialSubjectId={educationSubjectId}
            initialPrompt={educationPendingPrompt}
            onConsumeInitialPrompt={onConsumeEducationPrompt}
            onClose={() => onModeChange('chat')}
          />
        )}
      </div>
    </div>
  );
};
