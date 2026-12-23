import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRssOrAtomXml } from './newsFeed.ts';
import {
  buildConversationalNotificationSummary,
  dismissNotification,
  listUnifiedNotifications,
  markNotificationRead,
  pushNotification,
  updateNotificationPreferences,
} from './pcControl/systemMonitor.ts';

test('parseRssOrAtomXml parses RSS 2.0 items, decodes entities, and rejects javascript URLs', () => {
  const xml = `
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[Open AI &amp; Robotics &#39;Breakthrough&#39;]]></title>
        <link>https://example.com/ai-news</link>
        <description><![CDATA[<p>Clean summary &quot;here&quot;</p>]]></description>
        <pubDate>Mon, 22 Dec 2026 10:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Malicious Entry</title>
        <link>javascript:alert(1)</link>
        <description>Should be dropped</description>
      </item>
    </channel></rss>
  `;
  const items = parseRssOrAtomXml(xml, 'TestFeed', 'ai', 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Open AI & Robotics 'Breakthrough'");
  assert.equal(items[0].link, 'https://example.com/ai-news');
  assert.equal(items[0].summary, 'Clean summary "here"');
  assert.equal(items[0].source, 'TestFeed');
  assert.equal(items[0].topic, 'ai');
});

test('parseRssOrAtomXml parses Atom entries with href links', () => {
  const atom = `
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>Quantum Milestone</title>
        <link href="https://science.example.org/quantum" />
        <summary>Researchers reached lower error rates.</summary>
        <updated>2026-12-22T12:00:00Z</updated>
      </entry>
    </feed>
  `;
  const items = parseRssOrAtomXml(atom, 'AtomSource', 'science', 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://science.example.org/quantum');
  assert.equal(items[0].topic, 'science');
});

test('unified notifications support priority detection, read/dismiss, filtering, and honest summaries', () => {
  updateNotificationPreferences({
    quietHoursEnabled: false,
    enabledSources: {
      gmail: true,
      whatsapp: true,
      instagram: true,
      calendar: true,
      pc_agent: true,
      system: true,
    },
  });
  dismissNotification();

  const urgent = pushNotification({
    app: 'Gmail',
    source: 'gmail',
    title: 'Urgent deadline tomorrow',
    body: 'Submit your report before noon.',
  });
  const promo = pushNotification({
    app: 'Instagram',
    source: 'instagram',
    title: 'Someone liked your photo',
    body: 'Digest update',
  });

  assert.equal(urgent.priority, 'high');
  assert.equal(promo.priority, 'low');

  const gmailOnly = listUnifiedNotifications({ source: 'gmail' });
  assert.equal(gmailOnly.items.length, 1);
  assert.equal(gmailOnly.items[0].id, urgent.id);
  assert.equal(gmailOnly.totalUnread, 2);

  const summary = buildConversationalNotificationSummary({
    gmailConnected: true,
    whatsappConnected: false,
    instagramConnected: false,
    calendarConnected: false,
  });
  assert.match(summary.spokenSummary, /1 unread email/i);
  assert.match(summary.spokenSummary, /WhatsApp.*not connected/i);

  assert.equal(markNotificationRead(urgent.id), true);
  assert.equal(listUnifiedNotifications().totalUnread, 1);

  const cleared = dismissNotification(promo.id);
  assert.equal(cleared.ok, true);
  assert.equal(listUnifiedNotifications().items.length, 1);
  dismissNotification();
});
