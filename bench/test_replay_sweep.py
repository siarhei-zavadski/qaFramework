"""Run with python3 -B bench/test_replay_sweep.py."""
import hashlib
from pathlib import Path
import tempfile
import unittest

if __package__:
    from .replay_sweep import ROOT, verify_files
else:
    from replay_sweep import ROOT, verify_files


class WorkingTreeReplay(unittest.TestCase):
    def test_line_endings_must_match_recorded_bytes(self):
        generated = ROOT / "generated"
        generated.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=generated) as directory:
            path = Path(directory) / "guide.md"
            name = path.relative_to(ROOT).as_posix()
            lf = b"First\nSecond\n"
            crlf = b"First\r\nSecond\r\n"
            for recorded, changed in [(lf, crlf), (crlf, lf)]:
                with self.subTest(recorded=recorded):
                    files = {name: {"sha256": hashlib.sha256(recorded).hexdigest()}}
                    probes = {"line endings": [name, recorded.decode("utf-8")]}
                    path.write_bytes(recorded)
                    verify_files(files, None, probes, working_tree=True)
                    path.write_bytes(changed)
                    with self.assertRaisesRegex(ValueError, "Changed instructions"):
                        verify_files(files, None, probes, working_tree=True)


if __name__ == "__main__":
    unittest.main()
