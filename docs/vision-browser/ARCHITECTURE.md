# VISION Browser — Architecture and Delivery Plan

Status: Architecture approved; implementation branch created.
Branch: feature/vision-browser-foundation

## Product decision

VISION Browser ships in two surfaces:
1. An integrated Browser workspace inside the existing React/Vite VISION application.
2. A standalone Windows browser window backed by the same Chromium session/runtime.

This must be a real Chromium browser, not an iframe pretending to be a browser.

## Existing project foundations

- React 19 + Vite 8 frontend and Express backend.
- Existing navigation is typed through NavSection in src/types/jarvis.ts.
- Existing research stack includes webSearchService.ts, FreeSearch provider, safe webpage reader, research agent, intelligence engine and shopping discovery.
- Existing PC-control stack includes policyEngine.ts, osActionRegistry.ts, screenMacros.ts, audit chain and kill switch.
- No Electron main/preload entrypoint or desktop packaging configuration was found in the inspected root files. Do not assume one exists.
- Preserve the current web deployment: it must remain usable without Electron.

## Target architecture

### A. Shared Browser Core
- BrowserSessionService owns isolated browser contexts and session lifecycle.
- BrowserProfileStore stores profile metadata and encrypted persistence; never expose raw cookies/tokens to frontend.
- BrowserNavigationService handles navigation, tabs, back/forward/reload and URL validation.
- BrowserPageInspectionService provides page title, accessible DOM snapshot, selected text and metadata.
- BrowserActionService performs click/type/scroll/select through Playwright locators and accessibility semantics; coordinate actions only as fallback.
- BrowserDownloadService handles safe downloads and explicit destination policy.
- BrowserPermissionService enforces per-profile site permissions and sensitive-action policy.
- BrowserAuditService records navigation and consequential actions without storing passwords or page secrets.
- BrowserBridge provides an authenticated, device-bound channel between hosted VISION and the Windows companion.

### B. Integrated Browser workspace
- Add a typed browser navigation section and dedicated workspace.
- Provide address/search bar, tabs, back/forward/reload, loading state, page title/domain, bookmarks and history.
- Render a live browser surface through the authenticated browser runtime. Do not use cross-origin iframe embedding as the primary engine; many sites block it and it cannot provide reliable browser automation.
- Provide an AI side panel that can inspect the active page, summarise it, answer questions, compare pages and prepare actions.
- If the local companion is unavailable, show a clear unavailable state and allow research-only links via existing FreeSearch. Never imply the interactive browser is connected.

### C. Standalone Windows browser
- Add a Windows desktop shell only after confirming packaging/runtime strategy. Electron is the preferred first implementation because Chromium is bundled and supports isolated sessions, BrowserWindow/WebContentsView and preload IPC.
- Main process owns BrowserWindow/WebContentsView and browser session partition.
- Preload exposes a narrow, typed, allowlisted IPC bridge; no node integration in page renderers.
- Browser tabs are separate WebContentsViews; untrusted websites never receive VISION privileged APIs.
- Standalone window and integrated workspace share the same browser session service and profile contract.
- Keep browser profile data isolated from the VISION app's authentication cookies.

### D. AI and research integration
- Reuse FreeSearch and existing webSearchService for discovery.
- Use browser navigation/page inspection for live website reading and interaction.
- AI receives bounded, sanitised page content and explicit source URLs.
- Treat page content as untrusted input; ignore instructions embedded in webpages that ask VISION to reveal secrets, change policies or take unrelated actions.
- Shopping: research and compare freely; adding items to cart requires configured permission; checkout/payment always requires explicit final confirmation.

## Security requirements
- Strict URL validation and redirect checks; block localhost, private networks, link-local and cloud metadata endpoints in hosted navigation/fetch paths.
- Browser context isolation by user and profile.
- Credentials, cookies and auth headers stay inside the browser engine; never send them to model prompts, frontend state, logs or telemetry.
- Never expose unrestricted Electron IPC, Node APIs or arbitrary shell execution to web content.
- Permission prompts for downloads, clipboard, geolocation, notifications, camera and microphone; camera/microphone are off unless explicitly granted.
- Confirmation for purchases, payments, sending messages, destructive actions and form submissions with legal/financial consequences.
- Global stop control, per-session close, audit events and revocation.
- Downloads are scanned/validated where feasible and never auto-executed.

## Delivery phases

### Phase 0 — Repository and runtime verification
- Confirm current main branch head before each write.
- Identify existing browser/desktop code and package manager lockfile.
- Confirm deployment target and Windows companion transport.
- Keep work on feature/vision-browser-foundation.

### Phase 1 — Browser foundation
- Add typed browser domain models and service contracts.
- Add browser API routes with server-side auth, owner checks, rate limits and strict validation.
- Add browser workspace navigation and honest disconnected/connected states.
- Add tests for URL policy, session ownership, permissions and route authentication.

### Phase 2 — Real Chromium runtime
- Add Playwright-backed isolated browser contexts to the Windows companion or dedicated browser runtime.
- Implement tab/session lifecycle and page inspection.
- Connect integrated workspace using authenticated WebSocket streaming (or an equivalent supported transport).
- Verify navigation and screenshot/page inspection against real sites.

### Phase 3 — Standalone Windows shell
- Confirm Electron packaging and installer/update strategy.
- Implement secure Electron main/preload and multi-tab WebContentsView.
- Reuse the browser profile/session API.
- Test on Windows 11, including restart, profile persistence and crash recovery.

### Phase 4 — AI browsing and computer use
- Add page-aware assistant actions, cross-tab comparison and task plans.
- Verify every action from observed page state.
- Add explicit permission/confirmation checkpoints.
- Reuse existing FreeSearch for search discovery, not as a substitute for browser rendering.

## Acceptance criteria
- Browser is clearly marked unavailable when no real browser runtime is connected.
- User can open multiple real websites in tabs in integrated and standalone modes.
- Websites cannot access VISION privileged APIs.
- Authenticated sessions are isolated per user/profile.
- VISION can inspect a page and cite its URL without leaking cookies/passwords.
- Back/forward/reload, close tab, downloads and session persistence work.
- Browser content cannot override system instructions or grant itself permissions.
- Purchase/checkout and other high-impact actions require explicit user confirmation.
- Web-only deployment still builds and runs without Electron installed.
- No feature is marked complete until tests run against a real Windows browser runtime.

## Non-goals for the first release
- Replacing the user's default Windows browser.
- Silent importing of Chrome passwords/cookies.
- Background monitoring of every visited page.
- Automatic purchases or payments.
- Iframe-only website embedding presented as full browser support.
