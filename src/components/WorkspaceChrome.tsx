import React from 'react';
import { ChevronRight, LogIn, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-react';
import type { NavSection } from '../types/jarvis';

type NavItem = {
  key: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

const groups: Array<{ label: string; keys: NavSection[] }> = [
  { label: 'Workspace', keys: ['home', 'chat', 'education', 'research'] },
  { label: 'Capabilities', keys: ['vision', 'spatial', 'automation', 'integrations', 'memory', 'tools'] },
  { label: 'System', keys: ['settings', 'diagnostics'] },
];

export function VisionMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path d="M20 3 37 12.5v15L20 37 3 27.5v-15L20 3Z" stroke="currentColor" strokeWidth="2" />
      <path d="m8 13 12 19 12-19M13 10l7 13 7-13" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function WorkspaceNavigation({
  items, section, collapsed, mobileOpen, account, authLoading, onNavigate, onCollapse,
  onMobileOpen, onSignIn, onSignOut,
}: {
  items: NavItem[];
  section: NavSection;
  collapsed: boolean;
  mobileOpen: boolean;
  account: string | null;
  authLoading: boolean;
  onNavigate: (section: NavSection) => void;
  onCollapse: () => void;
  onMobileOpen: (open: boolean) => void;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  const content = (compact: boolean, mobile: boolean) => (
    <>
      <div className={'vc-brand ' + (compact ? 'vc-brand-compact' : '')}>
        <button type="button" className="vc-brand-link" onClick={() => onNavigate('home')} aria-label="Vision home">
          <span className="vc-mark"><VisionMark /></span>
          {!compact && <span className="vc-brand-name">Vision <small>AI workspace</small></span>}
        </button>
        {!mobile && <button type="button" className="vc-icon-button vc-collapse" onClick={onCollapse}
          aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}>
          {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>}
      </div>
      <nav className="vc-nav" aria-label="Primary navigation">
        {groups.map((group) => (
          <div className="vc-nav-group" key={group.label}>
            {!compact && <div className="vc-nav-label">{group.label}</div>}
            {group.keys.map((key) => {
              const item = items.find((entry) => entry.key === key);
              if (!item) return null;
              const Icon = item.icon;
              const active = section === key || (key === 'chat' && section === 'conversations');
              return (
                <button type="button" key={key} className={'vc-nav-item ' + (active ? 'is-active ' : '') + (compact ? 'is-compact' : '')}
                  onClick={() => onNavigate(key)} aria-label={item.label} title={compact ? item.label : undefined}
                  aria-current={active ? 'page' : undefined}>
                  <Icon className="vc-nav-icon" />
                  {!compact && <span>{item.label}</span>}
                  {active && !compact && <span className="vc-active-dot" />}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="vc-account">
        <span className="vc-avatar">{account ? account.charAt(0).toUpperCase() : <VisionMark />}</span>
        {!compact && <span className="vc-account-text"><strong>{account || 'Local workspace'}</strong><small>{account ? 'Signed in' : 'Personal workspace'}</small></span>}
        <button type="button" className="vc-icon-button" disabled={authLoading} onClick={account ? onSignOut : onSignIn}
          aria-label={account ? 'Sign out' : 'Sign in'} title={account ? 'Sign out' : 'Sign in'}>
          {account ? <LogOut /> : <LogIn />}
        </button>
      </div>
    </>
  );
  return (
    <>
      <aside className={'vc-sidebar ' + (collapsed ? 'is-collapsed' : '')}>{content(collapsed, false)}</aside>
      <div className="vc-mobile-bar">
        <button type="button" className="vc-icon-button" onClick={() => onMobileOpen(!mobileOpen)} aria-label="Toggle navigation menu">
          {mobileOpen ? <X /> : <Menu />}
        </button>
        <span>Vision</span>
      </div>
      {mobileOpen && <div className="vc-mobile-overlay" onClick={() => onMobileOpen(false)}>
        <aside className="vc-mobile-drawer" onClick={(event) => event.stopPropagation()}>{content(false, true)}</aside>
      </div>}
    </>
  );
}

export function WorkspaceHeader({ label, online, onNewChat }: { label: string; online: boolean; onNewChat: () => void }) {
  return (
    <header className="vc-topbar">
      <div className="vc-breadcrumb"><span>Workspace</span><ChevronRight /><strong>{label}</strong></div>
      <div className="vc-top-actions">
        <span className="vc-connection"><i className={online ? '' : 'is-offline'} />{online ? 'Online' : 'Offline'}</span>
        <button type="button" className="vc-new-chat" onClick={onNewChat}><Plus /> <span>New chat</span></button>
      </div>
    </header>
  );
}
