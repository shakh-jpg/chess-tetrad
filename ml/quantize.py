"""Tries int8 quantization of the exported SquareNet and compares it with float32.

    python -I ml/quantize.py runs/<name>/squarenet.onnx

Static quantization (QDQ, per-channel weights) calibrated on synthetic validation squares.
Prints size, synthetic accuracy and, if local-e2e/cells exists, accuracy on the real squares.
The app keeps float32 unless int8 is as accurate (see ml/README.md).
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
from onnxruntime.quantization import CalibrationDataReader, QuantFormat, QuantType, quantize_static  # noqa: E402
from onnxruntime.quantization.shape_inference import quant_pre_process  # noqa: E402

import train  # noqa: E402


class Reader(CalibrationDataReader):
    def __init__(self, x):
        self.batches = [x[i:i + 64] for i in range(0, len(x), 64)]
        self.i = 0

    def get_next(self):
        if self.i >= len(self.batches):
            return None
        b = self.batches[self.i].astype(np.float32)[:, None] / 255
        self.i += 1
        return {'x': b}


def accuracy(path, x, y):
    s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
    p = []
    for i in range(0, len(x), 256):
        p.append(s.run(['logits'], {'x': x[i:i + 256].astype(np.float32)[:, None] / 255})[0].argmax(1))
    p = np.concatenate(p)
    return p


def main():
    src = sys.argv[1]
    pre = src.replace('.onnx', '.pre.onnx')
    dst = src.replace('.onnx', '.int8.onnx')
    quant_pre_process(src, pre)
    xva, yva, _ = train.dataset(600, 10_001, 4)
    rng = np.random.default_rng(0)
    calib = xva[rng.choice(len(xva), 2048, replace=False)]
    quantize_static(pre, dst, Reader(calib), quant_format=QuantFormat.QDQ, per_channel=True,
                    activation_type=QuantType.QUInt8, weight_type=QuantType.QInt8)
    real = train.load_real()
    for name, path in (('float32', src), ('int8', dst)):
        p = accuracy(path, xva, yva)
        line = '%-8s %7d bytes  synth val %.4f' % (name, os.path.getsize(path), (p == yva).mean())
        if real:
            x, y, meta = real
            pr = accuracy(path, x, y)
            books = np.array([m['book'] != 'screenshot' for m in meta])
            pc = (y > 0) & books
            line += '  | real pieces %d/%d, squares %.4f' % ((pr[pc] == y[pc]).sum(), pc.sum(), (pr[books] == y[books]).mean())
        print(line)


if __name__ == '__main__':
    main()
