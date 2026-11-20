"""SquareNet: a small CNN that tells what stands on one square of a chess diagram (13 classes).

Input  : (N, 1, 48, 48) float, gray 0..1 (white = 1).
Outputs: logits (N, 13) and emb (N, 96) - the features before the last layer; the app compares
         them with the squares the coach corrected in this book (nearest neighbours).
Size   : ~0.1 M weights (~0.4 MB float32).
"""
import torch
from torch import nn


def block(cin, cout):
    # 3x3 convolution -> batch normalisation -> ReLU
    return nn.Sequential(nn.Conv2d(cin, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True))


class SquareNet(nn.Module):
    def __init__(self, n_classes=13, width=16):
        super().__init__()
        w = width
        self.features = nn.Sequential(
            block(1, w), block(w, w), nn.MaxPool2d(2),               # 48 -> 24
            block(w, 2 * w), block(2 * w, 2 * w), nn.MaxPool2d(2),   # 24 -> 12
            block(2 * w, 4 * w), block(4 * w, 4 * w), nn.MaxPool2d(2),  # 12 -> 6
            block(4 * w, 6 * w),                                     # 6x6x96
            nn.AdaptiveAvgPool2d(1), nn.Flatten())                   # 96
        self.drop = nn.Dropout(0.2)
        self.head = nn.Linear(6 * w, n_classes)

    def forward(self, x):
        emb = self.features((x - 0.5) * 2)
        return self.head(self.drop(emb)), emb


def count_params(m):
    return sum(p.numel() for p in m.parameters())
