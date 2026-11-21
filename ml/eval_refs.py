"""Measures a SquareNet model on the coach's recognition references (the JSON from
«Данные → Скачать эталоны (JSON)», see src/recognition/refs.js).

A reference keeps the confirmed position, what the recognizer read on that day, and 48x48 gray
images of the squares that were corrected or unsure (the hard squares; the others were read
right and are not stored). So the script measures:
  - per stored square: the model's raw answer (argmax, no chess rules, no book samples) vs the
    confirmed piece, and the same for the answer recorded in the reference;
  - per board: «exact» if all stored squares are right (the unstored squares were right on that
    day; whether a NEW model still reads them is not known from the file - said in the output).
It can also write the stored squares as a small dataset for fine-tuning (--dump out.npz).

Run (from the app folder):
    python ml/eval_refs.py etalony.json [--model src/recognition/model/squarenet.onnx] [--dump refs.npz]
Needs numpy and onnxruntime (already used by ml/quantize.py). Not with -I: on this laptop numpy and
onnxruntime are in the user site-packages, which -I hides. The JSON is only read as data.
"""
import argparse
import base64
import json
import sys
from collections import defaultdict

import numpy as np

CLASSES = ['empty', 'wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']
FILES = 'abcdefgh'


def fen_cells(fen):
    cells = {}
    for r, row in enumerate(fen.split(' ')[0].split('/')):
        f = 0
        for ch in row:
            if ch.isdigit():
                f += int(ch)
            else:
                cells[FILES[f] + str(8 - r)] = ('w' if ch.isupper() else 'b') + ch.upper()
                f += 1
    return cells


def load(path):
    with open(path, encoding='utf-8') as fh:
        data = json.load(fh)
    if data.get('format') != 'tetrad-recognition-refs':
        sys.exit('not a references file (format tetrad-recognition-refs expected)')
    if data.get('classes', CLASSES) != CLASSES:
        sys.exit('class order differs from this script')
    return data


def squares(data):
    """Stored squares: (image 48x48 uint8, true class, class read on that day, ref index, book)."""
    size = int(data.get('size', 48))
    out = []
    for i, ref in enumerate(data['refs']):
        final, net = fen_cells(ref['fen']), fen_cells(ref['net'])
        for sq, b64 in ref.get('cells', {}).items():
            img = np.frombuffer(base64.b64decode(b64), np.uint8)
            if img.size != size * size:
                continue
            out.append((img.reshape(size, size), CLASSES.index(final.get(sq, 'empty')),
                        CLASSES.index(net.get(sq, 'empty')), i, ref.get('book') or '(без книги)'))
    return out


def predict(model, imgs):
    import onnxruntime as ort
    sess = ort.InferenceSession(model, providers=['CPUExecutionProvider'])
    x = (np.stack(imgs).astype(np.float32) / 255.0)[:, None, :, :]
    preds = []
    for k in range(0, len(x), 256):
        logits = sess.run(['logits'], {'x': x[k:k + 256]})[0]
        preds.append(logits.argmax(1))
    return np.concatenate(preds) if preds else np.zeros(0, np.int64)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('refs')
    ap.add_argument('--model', default='src/recognition/model/squarenet.onnx')
    ap.add_argument('--dump', help='write the stored squares as npz (x uint8 N,48,48; y int64) for fine-tuning')
    a = ap.parse_args()
    data = load(a.refs)
    refs = data['refs']
    sq = squares(data)
    print(f'references: {len(refs)} boards, stored squares: {len(sq)}')
    pieces = sum(len(fen_cells(r['fen'])) for r in refs)
    piece_ok = sum(sum(1 for s, p in fen_cells(r['fen']).items() if fen_cells(r['net']).get(s) == p) for r in refs)
    if pieces:
        print(f'on the day of confirmation (with chess rules and book samples): pieces right {piece_ok}/{pieces} '
              f'({100 * piece_ok / pieces:.1f}%), boards without corrections '
              f'{sum(1 for r in refs if not r["fixed"])}/{len(refs)}')
    if not sq:
        return
    imgs, y, old, ri, books = zip(*sq)
    y, old = np.array(y), np.array(old)
    pred = predict(a.model, imgs)
    print(f'model {a.model}: stored (hard) squares right {int((pred == y).sum())}/{len(y)} '
          f'({100 * (pred == y).mean():.1f}%); the recorded answers had {int((old == y).sum())}/{len(y)}')
    bad = defaultdict(int)
    for k in range(len(y)):
        if pred[k] != y[k]:
            bad[ri[k]] += 1
    exact = sum(1 for i, r in enumerate(refs) if bad[i] == 0)
    print(f'boards whose stored squares are all right now: {exact}/{len(refs)} '
          '(unstored squares are assumed still right - not measurable from this file)')
    per = defaultdict(lambda: [0, 0])
    for k in range(len(y)):
        per[books[k]][0] += int(pred[k] == y[k])
        per[books[k]][1] += 1
    for b, (ok, n) in sorted(per.items()):
        print(f'  {b[:50]:50s} {ok}/{n}')
    conf = defaultdict(int)
    for k in range(len(y)):
        if pred[k] != y[k]:
            conf[(CLASSES[y[k]], CLASSES[pred[k]])] += 1
    if conf:
        print('most frequent mistakes (truth -> model):', ', '.join(f'{t}->{p} x{n}' for (t, p), n in sorted(conf.items(), key=lambda z: -z[1])[:10]))
    if a.dump:
        np.savez_compressed(a.dump, x=np.stack(imgs), y=y)
        print('written', a.dump)


if __name__ == '__main__':
    main()
