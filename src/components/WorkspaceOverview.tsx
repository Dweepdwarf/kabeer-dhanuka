import React, { useState } from 'react';
import {
  ArrowRight, ArrowUp, BookOpen, Boxes, CircleDot, Cpu, Eye, Layers3,
  MessageSquare, Network, Orbit, SlidersHorizontal, Sparkles,
} from 'lucide-react';
import type { ConversationThread, NavSection } from '../types/jarvis';

const workspaces = [
  { section: 'chat', title: 'Chat', description: 'Think, write and ask questions', icon: MessageSquare, tone: 'aqua' },
  { section: 'education', title: 'Learning', description: 'Explore lessons and study plans', icon: BookOpen, tone: 'blue' },
  { section: 'vision', title: 'Vision', description: 'Work with visual context', icon: Eye, tone: 'violet' },
  { section: 'spatial', title: 'Spatial studio', description: 'Explore interactive 3D space', icon: Orbit, tone: 'indigo' },
  { section: 'automation', title: 'Automation', description: 'Run and manage workflows', icon: Cpu, tone: 'amber' },
  { section: 'integrations', title: 'Integrations', description: 'Manage connected services', icon: Network, tone: 'rose' },
] as const;

function CoreIllustration() {
  return (
    <svg className="vc-core-art" viewBox="0 0 440 300" fill="none" aria-hidden="true">
      <defs>
        <radialGradient id="vc-halo">
          <stop stopColor="#52e4d2" stopOpacity=".34" />
          <stop offset="1" stopColor="#52e4d2" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="vc-ball" cx=".32" cy=".24" r=".8">
          <stop stopColor="#c4fff2" />
          <stop offset=".23" stopColor="#60dfd3" />
          <stop offset=".55" stopColor="#168c9a" />
          <stop offset=".82" stopColor="#174769" />
          <stop offset="1" stopColor="#101f42" />
        </radialGradient>
        <linearGradient id="vc-ring" x1="60" y1="70" x2="365" y2="240" gradientUnits="userSpaceOnUse">
          <stop stopColor="#75f0da" stopOpacity=".15" />
          <stop offset=".5" stopColor="#b5fff0" stopOpacity=".85" />
          <stop offset="1" stopColor="#6c8cff" stopOpacity=".3" />
        </linearGradient>
        <clipPath id="vc-ball-clip"><circle cx="222" cy="147" r="68" /></clipPath>
      </defs>
      <ellipse cx="222" cy="150" rx="185" ry="135" fill="url(#vc-halo)" />
      <g stroke="#77c9dc" strokeOpacity=".13">
        <path d="M29 149h386M222 15v265M58 69l330 160M57 229 388 69" strokeDasharray="3 7" />
        <ellipse cx="222" cy="150" rx="174" ry="101" />
        <ellipse cx="222" cy="150" rx="151" ry="86" />
      </g>
      <g stroke="url(#vc-ring)" strokeWidth="1.2">
        <ellipse cx="222" cy="150" rx="161" ry="56" transform="rotate(-23 222 150)" />
        <ellipse cx="222" cy="150" rx="145" ry="64" transform="rotate(27 222 150)" />
        <ellipse cx="222" cy="150" rx="119" ry="87" transform="rotate(-43 222 150)" />
      </g>
      <circle cx="222" cy="147" r="68" fill="url(#vc-ball)" />
      <g clipPath="url(#vc-ball-clip)" stroke="#c2fff2" strokeOpacity=".32" strokeWidth=".8" transform="rotate(-20 222 147)">
        {[16, 30, 44, 56, 65].map((r) => <ellipse key={r} cx="222" cy="147" rx={r} ry="68" />)}
        {[-53, -39, -22, 0, 22, 39, 53].map((y) => <ellipse key={y} cx="222" cy={147 + y} rx={Math.sqrt(68 * 68 - y * y)} ry="11" />)}
      </g>
      <circle cx="222" cy="147" r="68" stroke="#a4fff0" strokeOpacity=".65" />
      <g fill="#91f9e2">
        <circle cx="79" cy="187" r="3" /><circle cx="350" cy="102" r="3" />
        <circle cx="307" cy="229" r="2.5" /><circle cx="115" cy="76" r="2" />
      </g>
      <g stroke="#80d9d7" strokeOpacity=".6">
        <path d="M58 108h10m-5-5v10M368 205h10m-5-5v10M322 42h8m-4-4v8" />
      </g>
    </svg>
  );
}

export function WorkspaceOverview({
  name, online, cameraActive, threads, generating, onNavigate, onSend, onSelectThread, onCoreControls,
}: {
  name: string | null;
  online: boolean;
  cameraActive: boolean;
  threads: ConversationThread[];
  generating: boolean;
  onNavigate: (section: NavSection) => void;
  onSend: (text: string) => void;
  onSelectThread: (id: string) => void;
  onCoreControls: () => void;
}) {
  const [draft, setDraft] = useState('');
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = name?.trim().split(' ')[0].split('@')[0];
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || generating) return;
    onSend(draft.trim());
    setDraft('');
  };
  return (
    <div className="vc-overview">
      <div className="vc-overview-inner">
        <div className="vc-welcome">
          <div>
            <div className="vc-eyebrow"><span /> PERSONAL WORKSPACE</div>
            <h1>{greeting}{firstName ? ', ' + firstName : ''}</h1>
            <p>Choose a workspace or start a conversation.</p>
          </div>
          <button type="button" className="vc-secondary vc-core-button" onClick={onCoreControls}>
            <SlidersHorizontal /> Core controls
          </button>
        </div>

        <section className="vc-hero" aria-label="Ask Vision">
          <div className="vc-hero-content">
            <div className="vc-hero-label"><Sparkles /> VISION ASSISTANT</div>
            <h2>What can I help with?</h2>
            <p>Ask a question, explore an idea, or get a task started.</p>
            <form className="vc-prompt" onSubmit={submit}>
              <input value={draft} onChange={(event) => setDraft(event.target.value)}
                placeholder="Message Vision…" aria-label="Message Vision" maxLength={12000} />
              <button type="submit" disabled={!draft.trim() || generating} aria-label="Send message"><ArrowUp /></button>
            </form>
          </div>
          <CoreIllustration />
        </section>

        <section className="vc-section">
          <div className="vc-section-heading">
            <div><div className="vc-eyebrow">EXPLORE</div><h2>Workspaces</h2></div>
          </div>
          <div className="vc-workspace-grid">
            {workspaces.map(({ section, title, description, icon: Icon, tone }) => (
              <button type="button" key={section} className="vc-workspace-card" onClick={() => onNavigate(section)}>
                <span className={'vc-tile-icon ' + tone}><Icon /></span>
                <span className="vc-tile-copy"><strong>{title}</strong><small>{description}</small></span>
                <ArrowRight className="vc-tile-arrow" />
              </button>
            ))}
          </div>
        </section>

        <div className="vc-bottom-grid">
          <section className="vc-panel">
            <div className="vc-panel-heading"><div><div className="vc-eyebrow">PICK UP WHERE YOU LEFT OFF</div><h2>Recent conversations</h2></div>
              <button type="button" className="vc-text-link" onClick={() => onNavigate('chat')}>View all <ArrowRight /></button>
            </div>
            {threads.length ? <div className="vc-thread-list">
              {threads.slice(0, 3).map((thread) => (
                <button type="button" key={thread.id} className="vc-thread" onClick={() => onSelectThread(thread.id)}>
                  <span className="vc-thread-icon"><MessageSquare /></span>
                  <span><strong>{thread.title}</strong><small>{thread.preview || 'Conversation'}</small></span>
                  <ArrowRight className="vc-thread-arrow" />
                </button>
              ))}
            </div> : <p className="vc-empty">Your conversations will appear here.</p>}
          </section>
          <section className="vc-panel">
            <div className="vc-panel-heading"><div><div className="vc-eyebrow">AT A GLANCE</div><h2>Workspace status</h2></div></div>
            <div className="vc-status-list">
              <div><span><CircleDot /> Network</span><strong className={online ? 'vc-good' : 'vc-muted'}>{online ? 'Online' : 'Offline'}</strong></div>
              <div><span><Eye /> Camera</span><strong className={cameraActive ? 'vc-good' : 'vc-muted'}>{cameraActive ? 'Active' : 'Inactive'}</strong></div>
              <button type="button" onClick={() => onNavigate('diagnostics')}><span><Layers3 /> Diagnostics</span><ArrowRight /></button>
              <button type="button" onClick={() => onNavigate('memory')}><span><Boxes /> Memory</span><ArrowRight /></button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
