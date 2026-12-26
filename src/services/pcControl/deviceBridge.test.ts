import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authenticateDeviceToken,
  cancelCommandForScope,
  completePairing,
  createPairingCode,
  listDevicesForScope,
  queueCompanionCommand,
  revokeDevice,
  transitionCommandState,
} from './deviceBridge.ts';
import { engageKillSwitch, resetKillSwitch } from './killSwitch.ts';

const OWNER_A = 'user_test_companion_owner_a';
const OWNER_B = 'user_test_companion_owner_b';

test('Companion pairing is single-use, isolates devices across users, and supports revocation', () => {
  const issued = createPairingCode(OWNER_A, 'Work Laptop');
  assert.ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(issued.code));

  const paired = completePairing({
    pairingCode: issued.code,
    name: 'Work Laptop',
    platform: 'windows',
  });
  assert.equal(paired.ok, true);
  if (!paired.ok) return;

  // Replay of same pairing code must fail
  const replay = completePairing({ pairingCode: issued.code, name: 'Attacker PC' });
  assert.equal(replay.ok, false);

  // Auth succeeds with real token, fails with wrong token
  assert.ok(authenticateDeviceToken(paired.device.deviceId, paired.deviceToken));
  assert.equal(authenticateDeviceToken(paired.device.deviceId, 'wrong-token'), null);

  // Cross-user isolation: Owner B cannot list or revoke Owner A's device
  assert.equal(
    listDevicesForScope(OWNER_B).some((d) => d.deviceId === paired.device.deviceId),
    false,
  );
  assert.equal(revokeDevice(OWNER_B, paired.device.deviceId), false);

  // Owner A can revoke and token immediately fails
  assert.equal(revokeDevice(OWNER_A, paired.device.deviceId), true);
  assert.equal(authenticateDeviceToken(paired.device.deviceId, paired.deviceToken), null);
});

test('Command state machine enforces risk gates, replay prevention, monotonic transitions, and kill switch', () => {
  resetKillSwitch();
  const issued = createPairingCode(OWNER_A, 'Test PC');
  const paired = completePairing({ pairingCode: issued.code, name: 'Test PC', platform: 'windows' });
  assert.equal(paired.ok, true);
  if (!paired.ok) return;
  const deviceId = paired.device.deviceId;

  try {
    // Cross-user command rejected
    const cross = queueCompanionCommand({
      scopeKey: OWNER_B,
      deviceId,
      actionId: 'window.open_app',
      inputs: { app: 'notepad' },
    });
    assert.equal(cross.ok, false);

    // BLOCKED action rejected permanently even with userApproved
    const blocked = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'security.bypass_lock_screen',
      inputs: {},
      userApproved: true,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'ACTION_BLOCKED');

    // HIGH-risk action requires explicit user approval
    const needsApproval = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'file.delete',
      inputs: { path: 'temp.txt' },
      userApproved: false,
    });
    assert.equal(needsApproval.ok, false);
    if (!needsApproval.ok) assert.equal(needsApproval.code, 'APPROVAL_REQUIRED');

    // Valid LOW-risk command queues and transitions cleanly
    const q1 = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'window.open_app',
      inputs: { app: 'notepad' },
      commandIdOverride: 'cmd_test_replay_unique_1',
    });
    assert.equal(q1.ok, true);
    if (!q1.ok) return;

    // Duplicate commandId rejected (replay protection)
    const dup = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'window.open_app',
      inputs: { app: 'notepad' },
      commandIdOverride: 'cmd_test_replay_unique_1',
    });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.code, 'REPLAY_DETECTED');

    assert.equal(transitionCommandState(q1.command.commandId, 'SENT').ok, true);
    assert.equal(transitionCommandState(q1.command.commandId, 'RECEIVED').ok, true);
    assert.equal(transitionCommandState(q1.command.commandId, 'EXECUTING').ok, true);
    assert.equal(
      transitionCommandState(q1.command.commandId, 'COMPLETED', {
        verification: { verified: true, detail: 'Window detected.' },
      }).ok,
      true,
    );
    // Cannot regress after terminal state
    assert.equal(transitionCommandState(q1.command.commandId, 'EXECUTING').ok, false);

    // Cancel flow on second command
    const q2 = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'window.open_app',
      inputs: { app: 'chrome' },
    });
    assert.equal(q2.ok, true);
    if (q2.ok) {
      assert.equal(cancelCommandForScope(OWNER_A, q2.command.commandId).ok, true);
    }

    // Kill switch blocks new commands
    engageKillSwitch('api', 'unit test');
    const halted = queueCompanionCommand({
      scopeKey: OWNER_A,
      deviceId,
      actionId: 'window.open_app',
      inputs: { app: 'notepad' },
    });
    assert.equal(halted.ok, false);
    if (!halted.ok) assert.equal(halted.code, 'KILL_SWITCH_ENGAGED');
  } finally {
    resetKillSwitch();
    revokeDevice(OWNER_A, deviceId);
  }
});
