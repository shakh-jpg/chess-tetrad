"""How to mark squares as unsure (orange in the app): the probability margin between the best and
the second class. Measured on the synthetic validation set (not on the real boards, which only
report the result).

    python -I ml/calibrate.py path/to/squarenet.onnx
"""
import os
import site
import sys

if sys.flags.no_user_site:
    sys.path.append(site.getusersitepackages())
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402

import train  # noqa: E402


def margins(path, x):
    s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
    out = []
    for i in range(0, len(x), 256):
        z = s.run(['logits'], {'x': x[i:i + 256].astype(np.float32)[:, None] / 255})[0]
        e = np.exp(z - z.max(1, keepdims=True))
        out.append(e / e.sum(1, keepdims=True))
    p = np.concatenate(out)
    top = np.sort(p, 1)
    return p.argmax(1), top[:, -1] - top[:, -2]


def table(name, pred, m, y):
    wrong = pred != y
    print('%s: %d squares, %d wrong' % (name, len(y), wrong.sum()))
    for t in (0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
        low = m < t
        print('  margin < %.1f: marked %5.1f%% of squares, catches %5.1f%% of the mistakes, %d mistakes stay unmarked'
              % (t, low.mean() * 100, (low & wrong).sum() / max(1, wrong.sum()) * 100, (wrong & ~low).sum()))


def main():
    path = sys.argv[1]
    xva, yva, _ = train.dataset(600, 10_001, 4)
    pred, m = margins(path, xva)
    table('synthetic validation', pred, m, yva)
    real = train.load_real()
    if real:
        x, y, meta = real
        books = np.array([mm['book'] != 'screenshot' for mm in meta])
        pred, m = margins(path, x[books])
        table('real book squares (report only)', pred, m, y[books])


if __name__ == '__main__':
    main()
