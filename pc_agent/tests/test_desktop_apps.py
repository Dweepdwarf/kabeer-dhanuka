import unittest
from unittest.mock import patch

import whatsapp_desktop as desktop


class DesktopAppBridgeTests(unittest.TestCase):
    def test_catalog_contains_requested_apps(self):
        ids = {item["id"] for item in desktop.list_supported_apps()["apps"]}
        self.assertTrue({"whatsapp", "discord", "telegram", "instagram", "x"}.issubset(ids))

    def test_process_matching_is_case_insensitive(self):
        class Proc:
            info = {"pid": 42, "name": "Discord.exe"}
        class FakePsutil:
            @staticmethod
            def process_iter(_attrs):
                return [Proc()]
            class NoSuchProcess(Exception): pass
            class AccessDenied(Exception): pass
        with patch.object(desktop, "psutil", FakePsutil):
            self.assertEqual(desktop._process_matches(("discord",))[0]["pid"], 42)

    def test_unknown_app_is_rejected(self):
        with self.assertRaises(ValueError):
            desktop.launch_app("not-an-app")

    def test_web_app_inspection_is_not_claimed(self):
        with self.assertRaises(ValueError):
            desktop.inspect_app_foreground("instagram")

    def test_whatsapp_status_does_not_claim_inbox_sync(self):
        state = desktop.get_status()
        self.assertFalse(state["capabilities"]["structured_inbox_sync"])
        self.assertFalse(state["capabilities"]["send_messages"])


if __name__ == "__main__":
    unittest.main()
