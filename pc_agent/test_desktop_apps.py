"""Unit tests for the safe desktop-app bridge (no real apps are launched)."""
import unittest
from unittest.mock import patch

import whatsapp_desktop as desktop


class DesktopCatalogTests(unittest.TestCase):
    def test_expected_apps_are_allowlisted(self):
        self.assertEqual(
            {"whatsapp", "discord", "telegram", "instagram", "x", "twitter"},
            set(desktop.APP_CATALOG),
        )

    def test_web_apps_are_not_claimed_to_have_ui_inspection(self):
        for app_id in ("instagram", "x", "twitter"):
            with self.assertRaisesRegex(ValueError, "browser"):
                desktop.inspect_app_foreground(app_id)

    def test_unknown_app_is_rejected(self):
        with self.assertRaises(ValueError):
            desktop.launch_app("unknown-malicious-app")

    def test_catalog_reports_no_inbox_sync_or_send_capability(self):
        with patch.object(desktop, "_whatsapp_processes", return_value=[]):
            status = desktop.get_status()
        self.assertFalse(status["capabilities"]["structured_inbox_sync"])
        self.assertFalse(status["capabilities"]["background_message_sync"])
        self.assertFalse(status["capabilities"]["send_messages"])


if __name__ == "__main__":
    unittest.main()
