"""The website and README state how many achievements each game has and how many unlock
automatically. Those numbers are written by hand (source/site.py GAME_INFO, README.md), so
check them against the built plugin. Also check the Lua string writer in source/build.py.
Optional developer dependency for the Lua check: pip install lupa.
"""
import ast
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
bundle = (ROOT / '.millennium/Dist/index.js').read_text(encoding='utf-8')
start = bundle.index('const GAMES = ') + len('const GAMES = ')
games, _ = json.JSONDecoder().raw_decode(bundle, start)
built = {}
for game in games:
    built[game['slug']] = {
        'appId': game['appId'],
        'auto': sum(1 for a in game['achievements'] if a.get('automatic')),
        'listed': len(game['achievements']),
    }

# source/site.py GAME_INFO automatic counts.
site = ast.parse((ROOT / 'source/site.py').read_text(encoding='utf-8'))
info = next(ast.literal_eval(node.value) for node in site.body
            if isinstance(node, ast.Assign) and any(getattr(t, 'id', None) == 'GAME_INFO' for t in node.targets))
assert set(info) == set(built), (sorted(info), sorted(built))
for slug, values in info.items():
    assert values['auto'] == built[slug]['auto'], (slug, values['auto'], built[slug]['auto'])
print('PASS the website\'s automatic counts match the built plugin for all', len(info), 'games')

# README table: app ID, total and automatic count for every game.
readme = (ROOT / 'README.md').read_text(encoding='utf-8')
rows = {int(m[1]): (int(m[2]), int(m[3])) for m in re.finditer(r'^\|[^|]+\| (\d+) \| (\d+) \| (\d+) \|$', readme, re.M)}
for slug, game in built.items():
    # The built list already holds the platinum (completion) entry where a game has one.
    assert game['appId'] in rows, (slug, 'missing from the README table')
    assert rows[game['appId']] == (game['listed'], game['auto']), (slug, rows[game['appId']], (game['listed'], game['auto']))
assert len(rows) == len(built)
print('PASS the README table matches the built plugin (totals and automatic counts)')

# Lua string writer: what it writes reads back as the same text in LuaJIT.
source = (ROOT / 'source/build.py').read_text(encoding='utf-8')
tree = ast.parse(source)
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'lua_string')
namespace = {}
exec(compile(ast.Module(body=[function], type_ignores=[]), 'build.py', 'exec'), namespace)
lua_string = namespace['lua_string']
try:
    from lupa.luajit21 import LuaRuntime
except ImportError:
    print('SKIP Lua string check (pip install lupa)')
else:
    lua = LuaRuntime(unpack_returned_tuples=True, encoding=None)
    for text in ['Plain', 'Café crème', 'Say "hi"', 'back\\slash', 'two\nlines', 'tab\there', 'bell\x07 then 7', '\x017', 'Ω ✓ 🎮', '']:
        got = lua.execute('return ' + lua_string(text))
        assert got == text.encode('utf-8'), (text, got)
    print('PASS build.py writes Lua strings that read back unchanged (accents, quotes, control characters)')
