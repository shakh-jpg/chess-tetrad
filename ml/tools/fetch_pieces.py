"""Downloads the free-licensed piece sets of Lichess (github.com/lichess-org/lila, public/piece/*).

Only sets whose licence in lila's COPYING.md is a free licence are fetched (see ml/README.md and
LICENSES.md). The SVG files go to ml/data/pieces-svg/<set>/ which is not committed: they are used
only to render synthetic training images.

Run:  python -I ml/tools/fetch_pieces.py
"""
import os
import sys
import time
import urllib.error
import urllib.request

# set -> licence (lila COPYING.md, section "Exceptions (free)")
FREE_SETS = {
    'cburnett': 'GPL-2.0-or-later',
    'merida': 'GPL-2.0-or-later',
    'chessnut': 'Apache-2.0',
    'fantasy': 'MIT',
    'spatial': 'MIT',
    'celtic': 'MIT',
    'pirouetti': 'AGPL-3.0-or-later',
    'mpchess': 'GPL-3.0-or-later',
    'firi': 'CC-BY-4.0',
    'rhosgfx': 'CC0-1.0',
}
PIECES = [c + p for c in 'wb' for p in 'KQRBNP']
BASE = 'https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/'


def main():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'pieces-svg')
    total = 0
    for name in FREE_SETS:
        out = os.path.join(root, name)
        os.makedirs(out, exist_ok=True)
        for p in PIECES:
            dst = os.path.join(out, p + '.svg')
            if os.path.exists(dst) and os.path.getsize(dst) > 0:
                continue
            req = urllib.request.Request(BASE + name + '/' + p + '.svg', headers={'User-Agent': 'piece-fetch'})
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    data = r.read()
            except urllib.error.HTTPError as e:
                print('skip %s/%s: HTTP %s' % (name, p, e.code), file=sys.stderr)
                continue
            if len(data) > 2_000_000 or b'<svg' not in data[:4000]:
                raise SystemExit('unexpected content for %s/%s' % (name, p))
            with open(dst, 'wb') as f:
                f.write(data)
            total += len(data)
            time.sleep(0.05)
        print(name, 'ok', file=sys.stderr)
    print('downloaded %.2f MB' % (total / 1e6))


if __name__ == '__main__':
    main()
