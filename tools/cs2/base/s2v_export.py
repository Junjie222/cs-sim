"""One run of Source 2 Viewer over the installed game, shared by export-base.py and export-team-clips.py."""
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cs2_game import archives_named, missing_message  # noqa: E402


def export(s2v, game, filters, options, out):
    """It leaves an exceptions.txt where it runs, so it runs in the output folder."""
    out.mkdir(parents=True, exist_ok=True)
    run = subprocess.run([str(s2v), '-i', str(game / 'pak01_dir.vpk'), '-f', ','.join(filters), '-d', *options, '-o', str(out)],
                         capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=out)
    log = run.stdout + run.stderr
    missing = archives_named(game, log)
    if missing:
        raise SystemExit(missing_message(missing))
    if run.returncode:
        raise SystemExit(f'Source 2 Viewer stopped with code {run.returncode}:\n{log[-2000:]}')
