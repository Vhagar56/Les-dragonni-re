import unittest
from verify_published_clan import check_published, wait_for_publication

class PublicationCheck(unittest.TestCase):
    def setUp(self):
        self.expected = {"members.json": {"updatedAt": "2026-12-22T17:00:00Z", "members": [{"tag": "#TEST"}]},
                         "wars.json": {"war": {"state": "warEnded"}},
                         "progress.json": {"#TEST": {"2026-12-22": 100}}}

    def test_exact_published_snapshots(self):
        self.assertEqual(check_published(self.expected, "https://example.test", lambda url, name, stamp: self.expected[name]), [])

    def test_mismatch_and_error_are_not_success(self):
        def read(url, name, stamp):
            if name == "wars.json":
                return {}
            if name == "progress.json":
                raise OSError("network")
            return self.expected[name]
        result = check_published(self.expected, "https://example.test", read)
        self.assertEqual(len(result), 2)
        self.assertTrue(result[0].startswith("wars.json"))
        self.assertTrue(result[1].startswith("progress.json"))

    def test_waits_until_cloudflare_publishes_all_three(self):
        clock = [0]
        def read(url, name, stamp):
            return {} if clock[0] < 8 else self.expected[name]
        def sleep(seconds):
            clock[0] += seconds
        self.assertEqual(wait_for_publication(self.expected, "https://example.test", 20, interval=4, fetch=read, now=lambda: clock[0], sleep=sleep), [])
        self.assertEqual(clock[0], 8)

    def test_stale_data_fails_after_bounded_wait(self):
        clock = [0]
        def sleep(seconds):
            clock[0] += seconds
        result = wait_for_publication(self.expected, "https://example.test", 12, interval=5, fetch=lambda *args: {}, now=lambda: clock[0], sleep=sleep)
        self.assertEqual(len(result), 3)
        self.assertEqual(clock[0], 12)

if __name__ == "__main__":
    unittest.main()
