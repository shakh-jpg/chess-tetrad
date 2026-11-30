"""Trains SquareNet on synthetic boards (ml/synth.py) and exports it to ONNX for the app.

    python -I ml/train.py                  # full run (~8000 boards, ~10 epochs, CPU)
    python -I ml/train.py --small          # quick run for the tutorial (a few minutes)

Validation: a separate synthetic set (other seeds) and, if present, the real hand-labelled squares
of local-e2e/cells/ (book pages; never used for training, never committed). The checkpoint is chosen
on the synthetic validation only, so the real numbers stay an honest estimate.
Output: ml/runs/<name>/ (model.pt, metrics.json, curves) and --export path (ONNX).
"""
import os
import site
import sys

if sys.flags.no_user_site:  # python -I: keep isolation from the current folder, but use the user's packages
    sys.path.append(site.getusersitepackages())
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

import argparse  # noqa: E402
import json  # noqa: E402
import time  # noqa: E402

import numpy as np  # noqa: E402
import torch  # noqa: E402
import torch.nn.functional as F  # noqa: E402

import synth  # noqa: E402
from model import SquareNet, count_params  # noqa: E402

REAL_DIR = os.path.join(HERE, '..', 'local-e2e', 'cells')


def dataset(n_boards, seed, workers):
    os.makedirs(os.path.join(synth.DATA, 'cache'), exist_ok=True)
    tag = ('photo_' if synth.PHOTO else '') + ('old_' if synth.OLD_SCANS else '')
    path = os.path.join(synth.DATA, 'cache', tag + 'boards%d_seed%d.npz' % (n_boards, seed))
    if os.path.exists(path):
        d = np.load(path)
        return d['x'], d['y'], d['look']
    t = time.time()
    x, y, look = synth.make_dataset(n_boards, seed, workers=workers)
    np.savez(path, x=x, y=y, look=look)
    print('generated %d boards -> %d squares in %.0f s' % (n_boards, len(y), time.time() - t), flush=True)
    return x, y, look


def load_real():
    meta_p, x_p = os.path.join(REAL_DIR, 'real.json'), os.path.join(REAL_DIR, 'real.u8')
    if not os.path.exists(meta_p):
        return None
    meta = json.load(open(meta_p, encoding='utf-8'))
    x = np.fromfile(x_p, np.uint8).reshape(-1, 48, 48)
    y = np.array([synth.CLASSES.index(m['label']) for m in meta])
    return x, y, meta


def load_cells(prefix, part=None):
    """Labelled real squares dumped by local-e2e/ob/dump-cells.mjs (<prefix>.u8 + <prefix>.json);
    boards whose label I was not sure about are left out."""
    meta = json.load(open(prefix + '.json', encoding='utf-8'))
    x = np.fromfile(prefix + '.u8', np.uint8).reshape(-1, 48, 48)
    idx = np.array([i for i, m in enumerate(meta) if (part is None or m.get('part') == part) and m.get('sure', True)], np.int64)
    y = np.array([synth.CLASSES.index(meta[i]['label']) for i in idx], np.int64)
    return x[idx], y, [meta[i] for i in idx]


def augment(xb):
    """Cheap extra augmentation on the batch: shift by up to 2 px, contrast, noise."""
    n = xb.shape[0]
    dx, dy = np.random.randint(-2, 3, 2)
    xb = torch.roll(xb, shifts=(int(dy), int(dx)), dims=(2, 3))
    a = torch.empty(n, 1, 1, 1).uniform_(0.75, 1.1)
    b = torch.empty(n, 1, 1, 1).uniform_(-0.08, 0.12)
    xb = (xb - 0.5) * a + 0.5 + b
    xb = xb + torch.randn_like(xb) * torch.empty(n, 1, 1, 1).uniform_(0, 0.04)
    return xb.clamp(0, 1)


@torch.no_grad()
def predict(model, x, bs=1024):
    model.eval()
    out = []
    for i in range(0, len(x), bs):
        xb = torch.from_numpy(x[i:i + bs]).float().unsqueeze(1) / 255
        out.append(model(xb)[0])
    return torch.cat(out).numpy()


def confusion(y, p, k=13):
    m = np.zeros((k, k), np.int64)
    np.add.at(m, (y, p), 1)
    return m


def real_report(model, real):
    x, y, meta = real
    p = predict(model, x).argmax(1)
    rep = {}
    for book in dict.fromkeys(m['book'] for m in meta):
        idx = np.array([i for i, m in enumerate(meta) if m['book'] == book])
        yy, pp = y[idx], p[idx]
        pc = yy > 0
        rep[book] = {'squares': float((yy == pp).mean()), 'pieces': int((yy[pc] == pp[pc]).sum()), 'of': int(pc.sum())}
    books = [m['book'] != 'screenshot' for m in meta]
    bi = np.array(books)
    pc = (y > 0) & bi
    rep['ALL_BOOKS'] = {'squares': float((y[bi] == p[bi]).mean()), 'pieces': int((y[pc] == p[pc]).sum()), 'of': int(pc.sum())}
    return rep, confusion(y[bi], p[bi])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--boards', type=int, default=8000)
    ap.add_argument('--val-boards', type=int, default=600)
    ap.add_argument('--epochs', type=int, default=10)
    ap.add_argument('--batch', type=int, default=256)
    ap.add_argument('--lr', type=float, default=2e-3)
    ap.add_argument('--width', type=int, default=16)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--threads', type=int, default=6)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--name', default='run')
    ap.add_argument('--export', default=os.path.join(HERE, '..', 'public', 'models', 'squarenet.onnx'))
    ap.add_argument('--small', action='store_true', help='tutorial mode: 600 boards, 3 epochs')
    ap.add_argument('--photo', action='store_true', help='model v3: also photos of screens and pages (synth.PHOTO)')
    ap.add_argument('--old-scans', action='store_true', help='v4 experiment: other piece drawings and old scans (synth.OLD_SCANS)')
    ap.add_argument('--init', default='', help='start from these weights (model.pt), e.g. ml/runs/full1/model.pt = v1')
    ap.add_argument('--keep-synth', default='', help='also train on this cached synthetic set (npz), e.g. the v1 set')
    ap.add_argument('--real-train', default='', help='prefix of real labelled squares (local-e2e/ob/cells/train) mixed into training')
    ap.add_argument('--real-mult', type=int, default=3, help='how many times the real squares are repeated per epoch')
    ap.add_argument('--real-val', default='', help='prefix of real labelled validation squares (shown in the log, part=val)')
    a = ap.parse_args()
    synth.PHOTO = a.photo
    synth.OLD_SCANS = a.old_scans
    if a.small:
        a.boards, a.val_boards, a.epochs = 600, 100, 3
    torch.set_num_threads(a.threads)
    torch.manual_seed(a.seed)
    np.random.seed(a.seed)
    out_dir = os.path.join(HERE, 'runs', a.name)
    os.makedirs(out_dir, exist_ok=True)

    xtr, ytr, _ = dataset(a.boards, a.seed, a.workers)
    xva, yva, lva = dataset(a.val_boards, 10_000 + a.seed, a.workers)
    if a.keep_synth:
        d = np.load(a.keep_synth)
        xtr, ytr = np.concatenate([xtr, d['x']]), np.concatenate([ytr, d['y']])
        print('+ kept synthetic set', a.keep_synth, len(d['y']), flush=True)
    if a.real_train:
        xr, yr, mr = load_cells(a.real_train, 'train')
        keep = (yr > 0) | (np.random.default_rng(a.seed).random(len(yr)) < 0.35)
        xr, yr = xr[keep], yr[keep]
        xtr, ytr = np.concatenate([xtr] + [xr] * a.real_mult), np.concatenate([ytr] + [yr] * a.real_mult)
        print('+ real train squares %d x %d (books: %s)' % (len(yr), a.real_mult, sorted(set(m['book'] for m in mr))), flush=True)
    rval = load_cells(a.real_val, 'val') if a.real_val else None
    real = load_real()
    print('train %d, val %d, real %s' % (len(ytr), len(yva), len(real[1]) if real else '-'), flush=True)
    print('class counts', np.bincount(ytr, minlength=13).tolist(), flush=True)

    model = SquareNet(width=a.width)
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location='cpu'))
        print('init from', a.init, flush=True)
    print('weights', count_params(model), flush=True)
    opt = torch.optim.Adam(model.parameters(), lr=a.lr, weight_decay=1e-5)
    steps = a.epochs * (len(ytr) // a.batch)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=a.lr, total_steps=steps, pct_start=0.15)
    xt = torch.from_numpy(xtr)
    yt = torch.from_numpy(ytr)
    hist = {'loss': [], 'val_acc': [], 'val_book': [], 'val_app': [], 'val_photo': [], 'real_pieces': []}
    best, best_state = -1, None
    for ep in range(a.epochs):
        model.train()
        perm = torch.randperm(len(yt))
        t0, tot, n = time.time(), 0.0, 0
        for i in range(0, len(perm) - a.batch + 1, a.batch):
            idx = perm[i:i + a.batch]
            xb = augment(xt[idx].float().unsqueeze(1) / 255)
            logits, _ = model(xb)
            loss = F.cross_entropy(logits, yt[idx], label_smoothing=0.05)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tot += loss.item() * len(idx)
            n += len(idx)
        pv = predict(model, xva).argmax(1)
        acc = float((pv == yva).mean())
        accb = float((pv == yva)[lva == 0].mean())
        acca = float((pv == yva)[lva == 1].mean())
        accp = float((pv == yva)[lva == 2].mean()) if (lva == 2).any() else float('nan')
        hist['loss'].append(tot / n)
        hist['val_acc'].append(acc)
        hist['val_book'].append(accb)
        hist['val_app'].append(acca)
        hist['val_photo'].append(accp)
        msg = 'epoch %d  loss %.4f  synth val %.4f (book %.4f, app %.4f, photo %.4f)  %.0f s' % (ep + 1, tot / n, acc, accb, acca, accp, time.time() - t0)
        if real:
            rep, _ = real_report(model, real)
            r = rep['ALL_BOOKS']
            hist['real_pieces'].append(r['pieces'] / r['of'])
            msg += '  | real pieces %d/%d, squares %.3f' % (r['pieces'], r['of'], r['squares'])
            if 'screenshot' in rep:
                msg += ', shot %d/%d' % (rep['screenshot']['pieces'], rep['screenshot']['of'])
        if rval is not None:
            pr = predict(model, rval[0]).argmax(1)
            pcs = rval[1] > 0
            hist.setdefault('real_val', []).append(float((pr == rval[1]).mean()))
            msg += '  | ob val squares %.4f, pieces %d/%d' % (float((pr == rval[1]).mean()), int((pr[pcs] == rval[1][pcs]).sum()), int(pcs.sum()))
        print(msg, flush=True)
        if acc > best:
            best, best_state = acc, {k: v.clone() for k, v in model.state_dict().items()}
    model.load_state_dict(best_state)
    torch.save(model.state_dict(), os.path.join(out_dir, 'model.pt'))
    metrics = {'args': vars(a), 'history': hist, 'best_synth_val': best,
               'synth_confusion': confusion(yva, predict(model, xva).argmax(1)).tolist()}
    if real:
        rep, conf = real_report(model, real)
        metrics['real'] = rep
        metrics['real_confusion'] = conf.tolist()
        print(json.dumps(rep, ensure_ascii=False, indent=1))
    json.dump(metrics, open(os.path.join(out_dir, 'metrics.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    if a.export:
        export_onnx(model, a.export)


def export_onnx(model, path):
    model.eval()
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    x = torch.zeros(64, 1, 48, 48)
    torch.onnx.export(model, x, path, input_names=['x'], output_names=['logits', 'emb'],
                      dynamic_axes={'x': {0: 'n'}, 'logits': {0: 'n'}, 'emb': {0: 'n'}}, opset_version=17, dynamo=False)
    print('exported', path, os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    main()
