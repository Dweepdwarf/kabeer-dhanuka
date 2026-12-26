import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyDesktopActionIntent,
  executeDesktopIntent,
  getLiveControlCapabilities,
} from './appLaunchService.ts';
import { deleteTab } from '../browser/browserStore.ts';
import { engageKillSwitch, resetKillSwitch } from './killSwitch.ts';

describe('VISION Real-World App Launching & Computer Control', () => {
  it('recognizes all required natural-language app, folder, search, and switch intents', () => {
    const ig = classifyDesktopActionIntent('Open Instagram.');
    assert.ok(ig);
    assert.equal(ig.kind, 'open_app');
    assert.equal(ig.app?.id, 'instagram');
    assert.equal(ig.destination, 'auto');

    const yt = classifyDesktopActionIntent('Open YouTube');
    assert.equal(yt?.app?.id, 'youtube');

    const chrome = classifyDesktopActionIntent('Launch Chrome');
    assert.equal(chrome?.app?.id, 'chrome');

    const explorer = classifyDesktopActionIntent('Open File Explorer');
    assert.equal(explorer?.app?.id, 'explorer');

    const settings = classifyDesktopActionIntent('Open Settings');
    assert.equal(settings?.app?.id, 'settings');

    const spotify = classifyDesktopActionIntent('Open Spotify');
    assert.equal(spotify?.app?.id, 'spotify');

    const google = classifyDesktopActionIntent('Search for quantum physics on Google');
    assert.equal(google?.kind, 'open_url_search');
    assert.match(google?.url ?? '', /google\.com\/search\?q=quantum%20physics/);

    const igNotif = classifyDesktopActionIntent('Open Instagram and check my notifications');
    assert.equal(igNotif?.kind, 'open_app');
    assert.equal(igNotif?.app?.id, 'instagram');
    assert.equal(igNotif?.followUpGoal, 'check my notifications');

    const ytTut = classifyDesktopActionIntent('Open YouTube and search for a python tutorial');
    assert.equal(ytTut?.kind, 'open_url_search');
    assert.match(ytTut?.url ?? '', /youtube\.com\/results\?search_query=/);

    const downloads = classifyDesktopActionIntent('Open my Downloads folder');
    assert.equal(downloads?.kind, 'open_folder');
    assert.equal(downloads?.folder, 'downloads');

    const pcDest = classifyDesktopActionIntent('Open Instagram on my computer');
    assert.equal(pcDest?.destination, 'computer');

    const browserDest = classifyDesktopActionIntent('Open Instagram in VISION Browser');
    assert.equal(browserDest?.destination, 'vision_browser');

    const sw = classifyDesktopActionIntent('Switch to Chrome');
    assert.equal(sw?.kind, 'switch_window');
    assert.equal(sw?.app?.id, 'chrome');
  });

  it('ignores conversational questions and blocks unsafe schemes or arbitrary commands', () => {
    assert.equal(classifyDesktopActionIntent('How do I open Instagram on Windows?'), null);
    assert.equal(classifyDesktopActionIntent('What is File Explorer?'), null);
    assert.equal(classifyDesktopActionIntent('Open javascript:alert(1)'), null);
    assert.equal(classifyDesktopActionIntent('Open cmd.exe /c calc'), null);
    assert.equal(classifyDesktopActionIntent('Open powershell -Command whoami'), null);
  });

  it('reports live control capability states truthfully', () => {
    const caps = getLiveControlCapabilities('test_no_device_scope');
    assert.equal(caps.windowsCompanion.status, 'not_paired');
    assert.equal(caps.visionBrowser.status, 'available');
    assert.match(caps.promptSummary, /Integrated VISION Browser: AVAILABLE/);
    assert.match(caps.promptSummary, /NOT PAIRED/);
  });

  it('honestly reports disconnected state for native-only Windows apps and explicit PC target', async () => {
    const resFolder = await executeDesktopIntent('test_no_device_scope', 'Open my Downloads folder');
    assert.equal(resFolder.handled, true);
    assert.equal(resFolder.ok, false);
    assert.equal(resFolder.stage, 'disconnected');
    assert.match(resFolder.summary, /disconnected/i);

    const resPc = await executeDesktopIntent('test_no_device_scope', 'Open Instagram on my computer');
    assert.equal(resPc.handled, true);
    assert.equal(resPc.ok, false);
    assert.equal(resPc.stage, 'disconnected');
  });

  it('halts execution immediately when kill switch is engaged', async () => {
    engageKillSwitch('api', 'app launch test');
    try {
      const res = await executeDesktopIntent('test_no_device_scope', 'Open Instagram in VISION Browser');
      assert.equal(res.handled, true);
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'blocked');
    } finally {
      resetKillSwitch('app launch test done');
    }
  });

  it('opens web destinations directly in Chat-native browser when requested', async () => {
    const res = await executeDesktopIntent('test_no_device_scope', 'Open example.com in VISION Browser');
    try {
      assert.equal(res.handled, true);
      assert.equal(res.destinationUsed, 'vision_browser');
      assert.equal(res.openSection, 'chat_browser');
      assert.ok(res.browserTabId);
    } finally {
      if (res.browserTabId) deleteTab(res.browserTabId, { recordClosed: false });
    }
  });

  it('recognizes Chat-native multi-tab browser follow-up commands', async () => {
    assert.equal(classifyDesktopActionIntent('Open YouTube in another tab')?.openInNewTab, true);
    assert.equal(classifyDesktopActionIntent('Return to Instagram')?.kind, 'browser_switch_tab');
    assert.equal(classifyDesktopActionIntent('Switch back to YouTube')?.kind, 'browser_switch_tab');
    assert.equal(classifyDesktopActionIntent('Go to my profile')?.kind, 'browser_profile_nav');
    assert.equal(classifyDesktopActionIntent('Close this tab')?.kind, 'browser_close_tab');
    assert.equal(classifyDesktopActionIntent('Reopen closed tab')?.kind, 'browser_reopen_tab');
    assert.equal(classifyDesktopActionIntent('Pause automation')?.kind, 'browser_pause');
    assert.equal(classifyDesktopActionIntent('Resume automation')?.kind, 'browser_resume');
    assert.equal(classifyDesktopActionIntent('Clear website data')?.kind, 'browser_clear_data');
    assert.equal(classifyDesktopActionIntent('Log out of Instagram')?.kind, 'browser_clear_data');

    const scope = 'test_chat_browser_flow';
    const pause = await executeDesktopIntent(scope, 'Pause automation');
    assert.equal(pause.ok, true);
    assert.equal(pause.browserAction, 'pause');
    assert.equal(pause.openSection, 'chat_browser');

    const resume = await executeDesktopIntent(scope, 'Resume automation');
    assert.equal(resume.ok, true);
    assert.equal(resume.browserAction, 'resume');
  });
});
