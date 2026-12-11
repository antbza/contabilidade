import threading
import unittest
import urllib.error
import urllib.request

from contabil_agent import escuta


class ServerTest(unittest.TestCase):
    def serve(self, allowed):
        self.pokes = []
        server = escuta.make_server("127.0.0.1", 0, allowed, lambda: self.pokes.append(1))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}"

    def status(self, url, method="POST"):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=5) as r:
                return r.status
        except urllib.error.HTTPError as exc:
            return exc.code

    def test_post_from_the_box_pokes_once(self):
        base = self.serve("127.0.0.1")
        self.assertEqual(self.status(base + "/verificar"), 204)
        self.assertEqual(len(self.pokes), 1)

    def test_other_address_is_refused(self):
        base = self.serve("10.0.0.163")
        self.assertEqual(self.status(base + "/verificar"), 403)
        self.assertEqual(self.pokes, [])

    def test_other_path_or_method_runs_nothing(self):
        base = self.serve("127.0.0.1")
        self.assertEqual(self.status(base + "/outra"), 404)
        self.assertEqual(self.status(base + "/verificar", "GET"), 501)
        self.assertEqual(self.pokes, [])


class RunnerTest(unittest.TestCase):
    def test_many_pokes_become_one_run(self):
        runs = []
        runner = escuta.Runner(lambda: runs.append(1), min_interval=0)
        for _ in range(5):
            runner.poke()
        self.assertTrue(runner.loop_once(timeout=0))
        self.assertFalse(runner.loop_once(timeout=0))
        self.assertEqual(len(runs), 1)

    def test_poke_during_a_run_runs_again(self):
        runs = []
        def run():
            runs.append(1)
            if len(runs) == 1:
                runner.poke()

        runner = escuta.Runner(run, min_interval=0)
        runner.poke()
        runner.loop_once(timeout=0)
        runner.loop_once(timeout=0)
        self.assertEqual(len(runs), 2)

    def test_failure_does_not_stop_the_loop(self):
        def boom():
            raise OSError("x")

        runner = escuta.Runner(boom, min_interval=0)
        runner.poke()
        with self.assertLogs("contabil_agent", "ERROR"):
            self.assertTrue(runner.loop_once(timeout=0))


if __name__ == "__main__":
    unittest.main()
