import json
import unittest
from datetime import datetime, timedelta, timezone

from contabil_agent import impressora

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)


def content(*texts):
    return json.dumps([{"t": t} for t in texts])


class FakeCloud:
    def __init__(self, jobs):
        self.jobs = jobs
        self.states = []

    def pending_prints(self):
        return list(self.jobs.items())

    def set_print_state(self, job_id, estado, mensagem="", clear=False):
        self.states.append((job_id, estado, mensagem, clear))


def job(age=timedelta(0), conteudo=None):
    return {"criadoEm": NOW - age, "conteudo": conteudo or content("oi")}


class RenderTest(unittest.TestCase):
    def test_accents_and_cut(self):
        data = impressora.render(content("ação"))
        self.assertIn("ação".encode("cp850"), data)
        self.assertTrue(data.endswith(b"\x1dVB\x00"))

    def test_commands_from_the_cloud_are_dropped(self):
        data = impressora.render(content("a\x1bp\x00\x19b\x1dVc"))
        self.assertIn(b"apbVc\n", data)

    def test_black_bar_and_giant_value(self):
        data = impressora.render(json.dumps([{"t": "SAIDA", "i": True},
                                             {"t": "9" * 30, "s": "x", "c": True}]))
        self.assertIn(b"\x1dB\x01" + b"SAIDA".center(24) + b"\n\x1dB\x00", data)
        self.assertIn(b"\x1d!\x22\x1dB\x00" + b"9" * 16 + b"\n", data)

    def test_line_never_exceeds_the_paper(self):
        data = impressora.render(content("x" * 100))
        self.assertIn(b"x" * 24 + b"\n", data)
        self.assertNotIn(b"x" * 25, data)

    def test_invalid_content(self):
        for bad in ("", "{}", "[]", "[1]", '[{"x": 1}]'):
            with self.assertRaises(impressora.PrinterError):
                impressora.render(bad)


class QueueTest(unittest.TestCase):
    def test_prints_oldest_first_and_clears_content(self):
        cloud = FakeCloud({"novo": job(), "velho": job(timedelta(minutes=5))})
        sent = []
        impressora.process_queue(cloud, sent.append, NOW)
        self.assertEqual(len(sent), 2)
        self.assertEqual(cloud.states[0], ("velho", "imprimindo", "", False))
        self.assertEqual(cloud.states[1], ("velho", "impresso", "", True))

    def test_printer_failure_is_reported(self):
        def broken(_):
            raise impressora.PrinterError("sem papel")

        cloud = FakeCloud({"a": job()})
        impressora.process_queue(cloud, broken, NOW)
        self.assertEqual(cloud.states[-1], ("a", "erro", "sem papel", False))

    def test_old_job_is_not_printed(self):
        cloud = FakeCloud({"a": job(timedelta(hours=25))})
        sent = []
        impressora.process_queue(cloud, sent.append, NOW)
        self.assertEqual(sent, [])
        self.assertEqual(cloud.states[0][1], "erro")


if __name__ == "__main__":
    unittest.main()
