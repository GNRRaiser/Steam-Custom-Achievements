"""Build both ZIPs from a copy of the plugin folder that holds saves, and check none are packed.
"Capture while I play" copies saves into recordings/, people send saves for research, and
source/private_terms.txt lists private words: none of that may reach either ZIP.
No dependencies beyond Python. Runs in a temporary copy, so the real folder is untouched.
"""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
FOLDER = 'steam-custom-achievements'
tracked = subprocess.run(['git', 'ls-files', '-z'], cwd=ROOT, capture_output=True, check=True).stdout.decode().split('\0')

SAVES = [
    'recordings/ac2/2026-12-25 10-00-00/1.save',
    'recordings/fallout3/Save 3 - Lone Wanderer.fos',
    'recordings/bully/BullyFile1',
    'recordings/bully/FileTableBully',
    'recordings/acb/OPTIONS',
    'recordings/me1/notes from a capture.txt',
    'recordings/fable3/hero1_herosave.bin',
    'saves/ACBROTHERHOODSAVEGAME0.SAV',
    'source/games/me2/Player1.prf',
    'Fallout3.esm',
    'custom-achievement-backups/old/plugin.json',
    '.ruff_cache/0.16.9/123',
]

# Built from parts, so this file (which the full ZIP packs) does not itself hold the private word.
TERM = 'Private' + 'Tester' + 'Name'

with tempfile.TemporaryDirectory() as temp:
    copy = Path(temp) / 'src'
    for name in filter(None, tracked):
        target = copy / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target)
    for name in SAVES:
        target = copy / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b'private save bytes')
    (copy / 'source/private_terms.txt').write_text(TERM + '\n', encoding='utf-8')

    for share in (False, True):
        output = Path(temp) / ('share.zip' if share else 'full.zip')
        subprocess.run([sys.executable, str(copy / 'source/package.py'), str(output)] + (['--share'] if share else []),
                       check=True, stdout=subprocess.DEVNULL)
        names = ZipFile(output).namelist()
        leaked = [n for n in names if any(n == f'{FOLDER}/{s}' for s in SAVES) or n.endswith('private_terms.txt')]
        assert not leaked, leaked
        recordings = [n for n in names if n.startswith(f'{FOLDER}/recordings/') and not n.endswith('/')]
        assert all(n.endswith('/README.txt') for n in recordings), recordings
        if not share:
            assert f'{FOLDER}/recordings/ac2/README.txt' in names and f'{FOLDER}/tests/test_acb.py' in names
    print('PASS neither ZIP packs captured saves, research saves, game files, backups or the private words file')

    # A private word inside a file that would be packed stops the build, in both kinds.
    readme = copy / 'backend/main.lua'
    readme.write_text(readme.read_text(encoding='utf-8') + '\n-- ' + TERM.lower() + '\n', encoding='utf-8')
    for share in (False, True):
        result = subprocess.run([sys.executable, str(copy / 'source/package.py'), str(Path(temp) / 'bad.zip')] + (['--share'] if share else []),
                                capture_output=True, text=True)
        assert result.returncode != 0 and 'main.lua' in result.stderr, result.stderr[-400:]
    print('PASS a private word in a packed file stops both kinds of ZIP')
