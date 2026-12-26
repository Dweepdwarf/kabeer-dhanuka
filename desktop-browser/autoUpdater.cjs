/**
 * VISION Browser — Optional Safe Auto-Updater & Privacy-Safe Crash Logger.
 *
 * - Auto-updater activates ONLY in packaged builds (`app.isPackaged`) when the
 *   user opts in via `autoUpdateEnabled` or `VISION_AUTO_UPDATE=1` AND
 *   `electron-updater` is installed.
 * - Crash/error logger writes sanitized metadata locally inside `userData/logs/`
 *   and strips URL query strings, cookies, authorization headers, and tokens.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SENSITIVE_KEY_RE = /(cookie|token|secret|password|auth|session|key|credential)/i;

function sanitizeText(input) {
  let out = String(input || '');
  // Strip query strings and fragments from any URLs in error messages/stacks
  out = out.replace(/(https?:\/\/[^\s?#]+)[?#][^\s)]*/gi, '$1?[redacted]');
  // Strip Bearer tokens or key=value secrets
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]');
  out = out.replace(/([a-zA-Z0-9_-]*(?:token|secret|password|key|cookie)[a-zA-Z0-9_-]*)=([^\s&;]+)/gi, '$1=[redacted]');
  return out.slice(0, 2000);
}

function createCrashLogger(userDataDir, options = {}) {
  let enabled = Boolean(options.enabled);
  const logDir = path.join(userDataDir, 'logs');
  const logFile = path.join(logDir, 'vision-browser-errors.ndjson');

  function setEnabled(next) {
    enabled = Boolean(next);
  }

  function record(kind, errorOrMessage, meta) {
    if (!enabled) return;
    try {
      fs.mkdirSync(logDir, { recursive: true });
      const safeMeta = {};
      if (meta && typeof meta === 'object') {
        for (const [k, v] of Object.entries(meta)) {
          if (SENSITIVE_KEY_RE.test(k)) continue;
          safeMeta[k] = sanitizeText(v).slice(0, 240);
        }
      }
      const message =
        errorOrMessage instanceof Error
          ? `${errorOrMessage.name}: ${errorOrMessage.message}`
          : String(errorOrMessage || '');
      const stack = errorOrMessage instanceof Error && errorOrMessage.stack
        ? sanitizeText(errorOrMessage.stack)
        : undefined;
      const line = JSON.stringify({
        ts: new Date().toISOString(),
        kind: sanitizeText(kind).slice(0, 64),
        message: sanitizeText(message),
        stack,
        meta: safeMeta,
      });
      // Keep file bounded (~512KB)
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) {
        fs.renameSync(logFile, path.join(logDir, 'vision-browser-errors.prev.ndjson'));
      }
      fs.appendFileSync(logFile, `${line}\n`, 'utf8');
    } catch {
      // Never crash the browser from logger failures
    }
  }

  return { record, setEnabled, isEnabled: () => enabled, logFile };
}

function initAutoUpdater({ app, crashLogger, onStatus }) {
  const send = (status) => {
    if (typeof onStatus === 'function') {
      try {
        onStatus(status);
      } catch {
        // ignore
      }
    }
  };

  if (!app.isPackaged) {
    send({ state: 'dev_mode', message: 'Auto-updates run only in packaged Windows builds.' });
    return { checkNow: async () => ({ ok: false, reason: 'dev_mode' }) };
  }

  if (process.env.VISION_AUTO_UPDATE !== '1') {
    send({ state: 'disabled', message: 'Auto-update is opt-in (set VISION_AUTO_UPDATE=1).' });
    return { checkNow: async () => ({ ok: false, reason: 'disabled' }) };
  }

  let autoUpdater = null;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    send({ state: 'unavailable', message: 'Install electron-updater to enable automatic updates.' });
    return { checkNow: async () => ({ ok: false, reason: 'unavailable' }) };
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => send({ state: 'checking', message: 'Checking for updates...' }));
  autoUpdater.on('update-available', (info) =>
    send({ state: 'available', version: info && info.version, message: `Update ${info && info.version} available.` }),
  );
  autoUpdater.on('update-not-available', () => send({ state: 'up_to_date', message: 'VISION Browser is up to date.' }));
  autoUpdater.on('error', (err) => {
    crashLogger.record('auto_updater_error', err);
    send({ state: 'error', message: 'Update check failed.' });
  });
  autoUpdater.on('update-downloaded', (info) =>
    send({
      state: 'downloaded',
      version: info && info.version,
      message: `Update ${info && info.version} ready to install on restart.`,
    }),
  );

  return {
    checkNow: async () => {
      try {
        const res = await autoUpdater.checkForUpdates();
        return { ok: true, version: res && res.updateInfo ? res.updateInfo.version : null };
      } catch (err) {
        crashLogger.record('auto_updater_check_failed', err);
        return { ok: false, reason: 'check_failed' };
      }
    },
  };
}

module.exports = { createCrashLogger, initAutoUpdater, sanitizeText };
