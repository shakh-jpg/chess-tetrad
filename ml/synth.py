"""Synthetic training data for the square classifier: whole boards are drawn, cut like the app does
(board rectangle -> 384x384 -> 8x8 squares of 48x48 gray pixels) and labelled.

Two looks:
  * "book"  - printed diagram: white light squares, dark squares as diagonal hatching (or grey tone,
              or halftone dots), a frame, outline/solid pieces; then print and scan defects:
              ink spread, binarisation, blotches, noise, blur, JPEG.
  * "app"   - screenshot of a chess app or site: coloured squares, last-move highlight, move dots,
              check glow, coordinates in the corners of the edge squares, JPEG.
  * "photo" (flag PHOTO, model v3) - a phone photo of a screen or of a printed page, after the app has
              found the 4 corners and straightened the board: app boards with red-orange and wooden
              themes, wood grain, a wide frame with coordinates; then white balance, uneven light,
              vignette, glare, moire of the screen's pixel grid, focus and motion blur, sensor noise,
              JPEG, and a less exact cut (each corner on its own). Photo boards use their own random
              stream, so with PHOTO = False the generator gives exactly the v1 boards.
Then the board rectangle is found slightly wrong (each edge +-3..15% of a square, rotation +-2 deg),
as the board finder or a hand selection would do.

Input of the network: 48x48 grayscale. Why grayscale: books are printed in black and white, the app
already works on gray squares (scan/recognize.js), and colour only tells the board theme, which the
network must ignore anyway. White vs black pieces differ in brightness, which gray keeps.

Classes (13): 0 empty, 1..6 wK wQ wR wB wN wP, 7..12 bK bQ bR bB bN bP.
"""
import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

CLASSES = ['empty', 'wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']
PIECES = CLASSES[1:]
S = 48            # square size of the network input (as Recog._S in the app)
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')

# piece sets suited for printed diagrams (outlined white pieces, solid black pieces) get more weight
BOOK_SETS = {'merida': 4, 'mpchess': 3, 'noto': 3, 'cburnett': 3, 'chessnut': 1, 'rhosgfx': 1, 'celtic': 1, 'fantasy': 1, 'spatial': 1}
APP_SETS = {'cburnett': 3, 'merida': 2, 'chessnut': 2, 'rhosgfx': 2, 'celtic': 1, 'fantasy': 1, 'spatial': 1,
            'pirouetti': 2, 'mpchess': 1, 'noto': 1, 'firi': 1}
APP_THEMES = [  # (light, dark) square colours of common apps and sites
    ((238, 238, 210), (118, 150, 86)), ((240, 217, 181), (181, 136, 99)), ((222, 227, 230), (140, 162, 173)),
    ((235, 236, 208), (115, 149, 82)), ((255, 206, 158), (209, 139, 71)), ((232, 235, 239), (125, 135, 150)),
    ((240, 240, 240), (160, 160, 160)), ((234, 233, 210), (75, 115, 153)), ((243, 219, 180), (170, 120, 80)),
    ((208, 220, 232), (90, 110, 140)), ((230, 213, 238), (150, 110, 170)), ((250, 250, 250), (200, 200, 200)),
]
# Experiment of 21.11 (model v2): bold/thin strokes and pieces that let the hatching through.
# Not better on the real boards (557 -> 556 of 564 pieces, twice as many orange squares), so the
# shipped model (v1) is trained without it. Off = exactly the v1 generator (same random numbers).
EXTRA_STYLES = False
# Model v3 (23.11): photos of screens and pages. Off = the v1 generator.
PHOTO = False
PHOTO_THEMES = [  # red-orange and wooden boards of sites (light, dark)
    ((236, 226, 212), (214, 112, 52)), ((240, 228, 208), (205, 98, 45)), ((233, 212, 170), (196, 146, 96)),
    ((238, 220, 185), (180, 120, 70)), ((245, 235, 215), (190, 90, 50)), ((225, 205, 165), (160, 110, 65)),
]
# Model v4 experiment (01.12): other piece drawings and old scans (public-domain books of 1880-1930).
# Extra book set: DejaVu Sans chess glyphs. Extra scan looks: yellowed / stained paper, halftone
# screen, show-through of the other side, low resolution, broken or swollen strokes.
# All extra random draws happen only when the flag is on, so with OLD_SCANS = False the generator
# gives the v1 boards byte for byte.
OLD_SCANS = False
OLD_BOOK_SETS = {'dejavu': 2}
FRAME_COLOURS = [(110, 20, 25), (130, 30, 30), (170, 110, 60), (140, 95, 55), (235, 235, 235), (30, 30, 30), (60, 40, 30)]
HIGHLIGHTS = [(246, 246, 105), (205, 210, 106), (170, 162, 58), (155, 199, 0), (130, 151, 105), (100, 170, 230)]

_piece_cache = {}
_glyph_cache = {}


def piece_rgba(set_name, piece):
    """256x256 float32 RGBA in 0..1 of a rendered piece (ml/tools/render_assets.mjs)."""
    key = (set_name, piece)
    if key not in _piece_cache:
        im = Image.open(os.path.join(DATA, 'pieces-png', set_name, piece + '.png')).convert('RGBA')
        _piece_cache[key] = im
    return _piece_cache[key]


def glyph(font, ch):
    key = (font, ch)
    if key not in _glyph_cache:
        _glyph_cache[key] = Image.open(os.path.join(DATA, 'glyphs', font, ch + '.png')).convert('RGBA').getchannel('A')
    return _glyph_cache[key]


def weighted(rng, d):
    keys = [k for k in d if os.path.isdir(os.path.join(DATA, 'pieces-png', k))]
    return rng.choices(keys, weights=[d[k] for k in keys])[0]


def book_sets():
    """Weights of the piece sets of the book look (v1, or v1 + the OLD_SCANS sets)."""
    if not OLD_SCANS:
        return BOOK_SETS
    d = dict(BOOK_SETS)
    d.update(OLD_BOOK_SETS)
    return d


# ---------- positions ----------
def random_position(rng):
    """dict square index (0 = a8, row-major from the top) -> piece code."""
    mode = rng.random()
    board = {}
    if mode < 0.45:
        import chess  # python-chess (GPL-3.0), random legal games
        b = chess.Board()
        for _ in range(rng.randint(0, 140)):
            moves = list(b.legal_moves)
            if not moves:
                break
            caps = [m for m in moves if b.is_capture(m)]
            b.push(rng.choice(caps) if caps and rng.random() < 0.3 else rng.choice(moves))
        for sq, pc in b.piece_map().items():
            r, c = 7 - chess.square_rank(sq), chess.square_file(sq)
            board[r * 8 + c] = ('w' if pc.color else 'b') + pc.symbol().upper()
    elif mode < 0.75:  # dense random: every type equally often
        n = rng.randint(8, 40)
        for idx in rng.sample(range(64), n):
            board[idx] = rng.choice(PIECES)
    else:  # sparse endgame-like
        idx = rng.sample(range(64), rng.randint(2, 12))
        board[idx[0]], board[idx[1]] = 'wK', 'bK'
        for i in idx[2:]:
            board[i] = rng.choice(PIECES[:5] + ['wP', 'wP', 'bP', 'bP'] + PIECES[6:11])
    return board


# ---------- drawing ----------
def hatch_layer(rng, h, w, cell):
    """Ink coverage (0..1) of the dark-square texture at source scale."""
    kind = rng.random()
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    if kind < 0.72:  # diagonal lines
        period = cell * rng.uniform(0.045, 0.16)
        thick = period * rng.uniform(0.25, 0.65)
        d = xx + yy if rng.random() < 0.5 else xx - yy
        if rng.random() < 0.07:
            d = xx if rng.random() < 0.5 else yy  # straight lines (rare)
        else:
            d = d / math.sqrt(2)
        d = d + rng.uniform(0, period)
        dist = np.abs(((d / period) % 1.0) - 0.5) * period  # distance to the middle between lines
        ink = np.clip((dist - (period - thick) / 2) + 0.5, 0, 1)
        return ink, 'lines'
    if kind < 0.86:  # flat grey tone
        return np.full((h, w), rng.uniform(0.2, 0.55), np.float32), 'tone'
    # halftone dots
    period = cell * rng.uniform(0.06, 0.14)
    r = period * rng.uniform(0.25, 0.45)
    fx = ((xx / period) % 1.0 - 0.5) * period
    fy = ((yy / period) % 1.0 - 0.5) * period
    return np.clip(r - np.sqrt(fx * fx + fy * fy) + 0.5, 0, 1), 'dots'


def paste_piece(canvas, rng, set_name, piece, x0, y0, cell, look, halo, shape, style=None):
    """Alpha-composites a piece onto an RGB float canvas (0..1). shape = (scale, stretch, dy).
    style: weight -1 thin / 0 / +1 bold strokes (other fonts of books); see: 0..1, the white inside
    of a piece lets the hatching through (some old books print pieces over the hatched square)."""
    scale, stretch, dy = shape
    style = style or {}
    pw = max(4, int(round(cell * scale * stretch)))
    ph = max(4, int(round(cell * scale)))
    im = piece_rgba(set_name, piece).resize((pw, ph), Image.LANCZOS)
    weight = style.get('weight', 0)
    if weight and ph >= 26:
        rgb_im, al = im.convert('RGB'), im.getchannel('A')
        if weight > 0:  # bold: ink spreads inside the piece, the outline grows a little outside
            rgb_im = rgb_im.filter(ImageFilter.MinFilter(3))
            al = al.filter(ImageFilter.MaxFilter(3))
        else:
            rgb_im = rgb_im.filter(ImageFilter.MaxFilter(3))
        im = rgb_im.convert('RGBA')
        im.putalpha(al)
    a = np.asarray(im, np.float32) / 255.0
    px = int(round(x0 + (cell - pw) / 2 + rng.uniform(-0.03, 0.03) * cell))
    py = int(round(y0 + (cell - ph) / 2 + dy * cell))
    H, W = canvas.shape[:2]
    sx0, sy0 = max(0, px), max(0, py)
    sx1, sy1 = min(W, px + pw), min(H, py + ph)
    if sx1 <= sx0 or sy1 <= sy0:
        return
    sub = a[sy0 - py:sy1 - py, sx0 - px:sx1 - px]
    alpha = sub[..., 3:4]
    if halo > 0:  # books cut the hatching around a piece
        m = Image.fromarray((sub[..., 3] * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(halo * 2 + 1))
        ha = np.asarray(m, np.float32)[..., None] / 255.0
        canvas[sy0:sy1, sx0:sx1] = canvas[sy0:sy1, sx0:sx1] * (1 - ha) + ha
    rgb = sub[..., :3]
    if look == 'book':  # printed pieces are black ink on white paper
        g = rgb.mean(axis=2, keepdims=True)
        g = np.where(g > rng.uniform(0.45, 0.7), 1.0, 0.0) if rng.random() < 0.6 else g
        rgb = np.repeat(g, 3, axis=2)
        see = style.get('see', 0)
        if see and halo == 0:
            alpha = alpha * np.where(g > 0.5, 1 - see, 1.0)
    canvas[sy0:sy1, sx0:sx1] = canvas[sy0:sy1, sx0:sx1] * (1 - alpha) + rgb * alpha


def draw_board(rng, position, look, photo=None):
    """Returns (RGB float image, inner board rect (x, y, side) in pixels, cell px, texture kind).
    photo: random.Random of a photo board (own stream) or None."""
    cell = rng.uniform(26, 84)
    margin = int(cell * 1.3)
    side = cell * 8
    W = H = int(math.ceil(side + 2 * margin))
    if look == 'book':
        paper = rng.uniform(0.9, 1.0)
        img = np.full((H, W, 3), paper, np.float32)
        light = np.array([paper] * 3, np.float32)
        tex, texture = hatch_layer(rng, H, W, cell)
        dark_ink = 1 - tex * rng.uniform(0.85, 1.0)
        dark = None
    else:
        light_c, dark_c = rng.choice(APP_THEMES)
        jitter = lambda c: np.clip(np.array(c, np.float32) / 255 + rng.uniform(-0.06, 0.06), 0, 1)
        light, dark = jitter(light_c), jitter(dark_c)
        if rng.random() < 0.15:  # grey-scale / dark-mode boards
            light, dark = light.mean().repeat(3), dark.mean().repeat(3)
        texture = 'colour'
        bgc = rng.choice([0.1, 0.15, 0.2, 0.95, 1.0, rng.uniform(0, 1)])
        img = np.full((H, W, 3), bgc, np.float32)
    x0 = y0 = margin
    # squares
    for r in range(8):
        for c in range(8):
            a0, b0 = int(round(x0 + c * cell)), int(round(y0 + r * cell))
            a1, b1 = int(round(x0 + (c + 1) * cell)), int(round(y0 + (r + 1) * cell))
            is_dark = (r + c) % 2 == 1
            if look == 'book':
                if is_dark:
                    img[b0:b1, a0:a1] = dark_ink[b0:b1, a0:a1, None]
                else:
                    img[b0:b1, a0:a1] = light
            else:
                img[b0:b1, a0:a1] = dark if is_dark else light
    if photo is not None and look == 'app':
        img, light, dark = photo_squares(photo, img, x0, y0, cell, light, dark)
    if look == 'app':
        # last move highlight, selected square, check glow, move dots
        hl = np.array(rng.choice(HIGHLIGHTS), np.float32) / 255
        for _ in range(rng.choice([0, 1, 2, 2, 2, 3])):
            r, c = rng.randrange(8), rng.randrange(8)
            a0, b0 = int(round(x0 + c * cell)), int(round(y0 + r * cell))
            a1, b1 = int(round(x0 + (c + 1) * cell)), int(round(y0 + (r + 1) * cell))
            k = rng.uniform(0.35, 0.85)
            img[b0:b1, a0:a1] = img[b0:b1, a0:a1] * (1 - k) + hl * k
        if rng.random() < 0.2:
            idx = rng.choice([i for i, p in position.items() if p[1] == 'K'] or [rng.randrange(64)])
            r, c = divmod(idx, 8)
            cx, cy = x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell
            yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
            g = np.clip(1 - np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (cell * 0.7), 0, 1)[..., None]
            img[:] = img * (1 - g * 0.8) + np.array([0.9, 0.1, 0.1], np.float32) * g * 0.8
        dots = rng.sample(range(64), rng.choice([0, 0, 3, 6, 10]))
        pil = Image.fromarray((img * 255).astype(np.uint8))
        dr = ImageDraw.Draw(pil, 'RGBA')
        shade = rng.choice([(0, 0, 0), (20, 85, 30), (40, 40, 40)])
        for idx in dots:
            r, c = divmod(idx, 8)
            cx, cy = x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell
            if idx in position:
                rr = cell * 0.48
                dr.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=shade + (70,), width=max(1, int(cell * 0.08)))
            else:
                rr = cell * rng.uniform(0.12, 0.18)
                dr.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=shade + (int(rng.uniform(40, 110)),))
        img = np.asarray(pil, np.float32) / 255
        img = img.copy()
    # frame (books always, apps sometimes)
    if look == 'book' or rng.random() < 0.3:
        pil = Image.fromarray((img * 255).astype(np.uint8))
        dr = ImageDraw.Draw(pil)
        t = max(1, int(cell * rng.uniform(0.02, 0.1)))
        gap = int(cell * rng.choice([0, 0, 0.05, 0.12]))
        dr.rectangle([x0 - gap - t, y0 - gap - t, x0 + side + gap + t - 1, y0 + side + gap + t - 1], outline=(0, 0, 0), width=t)
        if gap and rng.random() < 0.5:
            dr.rectangle([x0 - 1, y0 - 1, x0 + side, y0 + side], outline=(0, 0, 0), width=1)
        img = np.asarray(pil, np.float32).copy() / 255
    # pieces
    sets = book_sets() if look == 'book' else APP_SETS
    set_name = weighted(rng, sets)
    if rng.random() < 0.1:  # occasionally two sets on one board (more shapes per board)
        set2 = weighted(rng, sets)
    else:
        set2 = set_name
    scale = rng.uniform(0.62, 0.98)
    stretch = rng.uniform(0.88, 1.12)
    dy = rng.uniform(-0.06, 0.06)
    halo = rng.choice([0, 0, 1, 1, 2, 3]) if look == 'book' else 0
    style = None
    if EXTRA_STYLES:
        style = {'weight': rng.choice([-1, 0, 0, 0, 1, 1]) if look == 'book' else 0,
                 'see': rng.uniform(0.4, 1.0) if look == 'book' and halo == 0 and rng.random() < 0.35 else 0}
    for idx, p in position.items():
        r, c = divmod(idx, 8)
        sname = set_name if rng.random() < 0.8 else set2
        if look == 'app' and sname == 'pirouetti' and light.mean() > 0.92:
            sname = 'cburnett'  # no outline: white pieces vanish on a white square
        jit = (scale * rng.uniform(0.96, 1.04), stretch, dy + rng.uniform(-0.02, 0.02))
        paste_piece(img, rng, sname, p, x0 + c * cell, y0 + r * cell, cell, look, halo, jit, style)
    # coordinates inside the corner of edge squares (apps; some books print them outside the board)
    if look == 'app' and rng.random() < 0.7:
        font = rng.choice(['PlexBold', 'Plex', 'Literata'])
        size = int(cell * rng.uniform(0.16, 0.3))
        flip = rng.random() < 0.5
        files = 'hgfedcba' if flip else 'abcdefgh'
        ranks = '12345678' if flip else '87654321'
        pil = Image.fromarray((img * 255).astype(np.uint8))
        for i in range(8):
            for (ch, r, c, corner) in ((ranks[i], i, 0, 'tl'), (files[i], 7, i, 'br')):
                col = (dark if (r + c) % 2 == 0 else light)
                g = glyph(font, ch).resize((size, size), Image.LANCZOS)
                bb = g.getbbox() or (0, 0, size, size)
                g = g.crop(bb)
                pad = int(cell * 0.04)
                if corner == 'tl':
                    px, py = int(x0 + c * cell) + pad, int(y0 + r * cell) + pad
                else:
                    px, py = int(x0 + (c + 1) * cell) - g.width - pad, int(y0 + (r + 1) * cell) - g.height - pad
                pil.paste(tuple(int(v * 255) for v in col), (px, py), g)
        img = np.asarray(pil, np.float32).copy() / 255
    if photo is not None and look == 'app' and photo.random() < 0.6:
        img = photo_frame(photo, img, x0, y0, cell)
    return img, (x0, y0, side), cell, texture


# ---------- photos (model v3) ----------
def smooth_field(prng, h, w, scale):
    """Smooth random field (~N(0,1)) with features of about `scale` pixels."""
    small = np.random.default_rng(prng.randrange(1 << 30)).normal(0, 1, (max(2, int(h / scale)), max(2, int(w / scale)))).astype(np.float32)
    return np.asarray(Image.fromarray(small).resize((w, h), Image.BICUBIC), np.float32)


def photo_squares(prng, img, x0, y0, cell, light, dark):
    """Red-orange / wooden themes of sites and wood grain on the squares."""
    H, W = img.shape[:2]
    if prng.random() < 0.6:
        lc, dc = prng.choice(PHOTO_THEMES)
        jit = lambda c: np.clip(np.array(c, np.float32) / 255 + prng.uniform(-0.05, 0.05), 0, 1)
        light, dark = jit(lc), jit(dc)
        for r in range(8):
            for c in range(8):
                a0, b0 = int(round(x0 + c * cell)), int(round(y0 + r * cell))
                a1, b1 = int(round(x0 + (c + 1) * cell)), int(round(y0 + (r + 1) * cell))
                img[b0:b1, a0:a1] = dark if (r + c) % 2 else light
    if prng.random() < 0.55:  # wood grain: streaks along x or y, direction per square
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        period = cell * prng.uniform(0.04, 0.18)
        amp = prng.uniform(0.02, 0.07)
        wob = smooth_field(prng, H, W, cell * 0.5) * prng.uniform(0.2, 0.8)
        gv = np.sin(2 * np.pi * (xx / period + wob)) * amp
        gh = np.sin(2 * np.pi * (yy / period + wob)) * amp
        img = img.copy()
        for r in range(8):
            for c in range(8):
                a0, b0 = int(round(x0 + c * cell)), int(round(y0 + r * cell))
                a1, b1 = int(round(x0 + (c + 1) * cell)), int(round(y0 + (r + 1) * cell))
                gr = gv if prng.random() < 0.5 else gh
                img[b0:b1, a0:a1] = np.clip(img[b0:b1, a0:a1] + gr[b0:b1, a0:a1, None], 0, 1)
    return img, light, dark


def photo_frame(prng, img, x0, y0, cell):
    """A wide coloured frame around the field with coordinates in it (as on many sites)."""
    H, W = img.shape[:2]
    side = cell * 8
    t = cell * prng.uniform(0.25, 0.6)
    col = np.array(prng.choice(FRAME_COLOURS), np.float32) / 255
    a0, b0 = int(max(0, x0 - t)), int(max(0, y0 - t))
    a1, b1 = int(min(W, x0 + side + t)), int(min(H, y0 + side + t))
    fx0, fy0, fx1, fy1 = int(round(x0)), int(round(y0)), int(round(x0 + side)), int(round(y0 + side))
    inner = img[fy0:fy1, fx0:fx1].copy()
    img = img.copy()
    img[b0:b1, a0:a1] = col
    img[fy0:fy1, fx0:fx1] = inner
    pil = Image.fromarray((img * 255).astype(np.uint8))
    font = prng.choice(['PlexBold', 'Plex', 'Literata'])
    size = max(6, int(t * prng.uniform(0.45, 0.8)))
    ink = (235, 225, 200) if col.mean() < 0.5 else (40, 40, 40)
    for i in range(8):
        for ch, cx, cy in (('87654321'[i], x0 - t / 2, y0 + (i + 0.5) * cell), ('abcdefgh'[i], x0 + (i + 0.5) * cell, y0 + side + t / 2)):
            g = glyph(font, ch).resize((size, size), Image.LANCZOS)
            g = g.crop(g.getbbox() or (0, 0, size, size))
            pil.paste(ink, (int(cx - g.width / 2), int(cy - g.height / 2)), g)
    return np.asarray(pil, np.float32).copy() / 255


def photo_gray(prng, g, cell, screen):
    """Camera effects on a gray picture (0..1): light, glare, moire (screens), blur, noise."""
    H, W = g.shape
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    k = cell / 48.0  # source pixels per network pixel
    # uneven light and vignette
    gx, gy = prng.uniform(-0.25, 0.25), prng.uniform(-0.25, 0.25)
    light = 1 + gx * (xx / W - 0.5) + gy * (yy / H - 0.5) + smooth_field(prng, H, W, cell * 3) * prng.uniform(0, 0.06)
    if prng.random() < 0.5:
        r2 = ((xx / W - 0.5) ** 2 + (yy / H - 0.5) ** 2) / 0.5
        light = light * (1 - prng.uniform(0.05, 0.3) * r2)
    g = g * light
    # glare: a soft bright blob that washes the contrast out
    if prng.random() < 0.6:
        cx, cy = prng.uniform(0, W), prng.uniform(0, H)
        if prng.random() < 0.5:
            cx, cy = prng.uniform(0.6, 1.1) * W, prng.uniform(-0.1, 0.4) * H  # top right, as in the photos
        sig = cell * prng.uniform(0.7, 4)
        blob = np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * sig * sig))
        g = g + (1 - g) * blob * prng.uniform(0.15, 0.7)
    # moire of the screen's pixel grid: fine grid (2-4 network px) and slow beat bands
    if screen and prng.random() < 0.85:
        ang = math.radians(prng.uniform(-6, 6))
        u, v = xx * math.cos(ang) + yy * math.sin(ang), -xx * math.sin(ang) + yy * math.cos(ang)
        p = k * prng.uniform(1.8, 4)
        a = prng.uniform(0.02, 0.1)
        g = g * (1 - a * (0.5 + 0.25 * np.cos(2 * np.pi * u / p) + 0.25 * np.cos(2 * np.pi * v / (p * prng.uniform(0.8, 1.2)))))
        if prng.random() < 0.6:
            pb = cell * prng.uniform(0.3, 2.5)
            ang2 = prng.uniform(0, math.pi)
            g = g * (1 + prng.uniform(0.02, 0.08) * np.sin(2 * np.pi * (xx * math.cos(ang2) + yy * math.sin(ang2)) / pb))
    pil = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
    # focus blur, motion blur
    if prng.random() < 0.8:
        pil = pil.filter(ImageFilter.GaussianBlur(k * prng.uniform(0.3, 1.6)))
    g = np.asarray(pil, np.float32) / 255
    if prng.random() < 0.25:
        n = max(2, int(k * prng.uniform(1.5, 4)))
        ang = prng.uniform(0, math.pi)
        acc = np.zeros_like(g)
        for i in range(n):
            acc += np.roll(g, (int(round(i * math.sin(ang))), int(round(i * math.cos(ang)))), axis=(0, 1))
        g = acc / n
    # sensor noise
    g = g + np.random.default_rng(prng.randrange(1 << 30)).normal(0, prng.uniform(0.005, 0.04), g.shape).astype(np.float32)
    lo, hi = prng.uniform(0, 0.2), prng.uniform(0.75, 1.0)
    g = lo + np.clip(g, 0, 1) * (hi - lo)
    return np.clip(g, 0, 1)


def cut_photo(prng, gray, rect, cell):
    """Cut after the app's corner search: each corner off by up to ~0.12 of a square on its own."""
    x0, y0, side = rect
    e = cell * prng.uniform(0.02, 0.12)
    pts = []
    for (px, py) in ((x0, y0), (x0, y0 + side), (x0 + side, y0 + side), (x0 + side, y0)):
        pts += [px + prng.uniform(-e, e), py + prng.uniform(-e, e)]
    pil = Image.fromarray((gray * 255).astype(np.uint8))
    pil = jpeg(prng, pil, 45, 92)
    k = 48 / cell
    W, H = pil.size
    pil = pil.resize((max(8, int(round(W * k))), max(8, int(round(H * k)))), Image.LANCZOS if prng.random() < 0.7 else Image.BILINEAR)
    board = pil.transform((S * 8, S * 8), Image.QUAD, [p * k for p in pts], Image.BILINEAR, fillcolor=255)
    if prng.random() < 0.3:
        board = jpeg(prng, board, 60, 95)
    a = np.asarray(board, np.uint8)
    return a.reshape(8, S, 8, S).transpose(0, 2, 1, 3).reshape(64, S, S)


def degrade_source(rng, img, look, cell, texture='lines'):
    """Print/scan or screenshot defects at the source resolution. Returns gray float (H, W)."""
    g = img[..., 0] * 0.299 + img[..., 1] * 0.587 + img[..., 2] * 0.114
    old = OLD_SCANS and look == 'book' and rng.random() < 0.5
    if old:
        g = old_paper(rng, g, cell)
    if look == 'book':
        pil = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
        k = rng.random()
        if k < 0.3:
            pil = pil.filter(ImageFilter.MinFilter(3))  # ink spread
        elif k < 0.4 and cell > 56:
            pil = pil.filter(ImageFilter.MaxFilter(3))  # thin print (only where strokes survive it)
        if rng.random() < 0.7:
            pil = pil.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 1.4) * cell / 50))
        g = np.asarray(pil, np.float32) / 255
        if rng.random() < 0.4:  # uneven print: smooth random field
            h, w = g.shape
            small = np.random.default_rng(rng.randrange(1 << 30)).normal(0, 1, (max(2, h // 24), max(2, w // 24))).astype(np.float32)
            field = np.asarray(Image.fromarray(small).resize((w, h), Image.BICUBIC), np.float32)
            g = g + field * rng.uniform(0.03, 0.12)
        if rng.random() < 0.5:
            g = g + np.random.default_rng(rng.randrange(1 << 30)).normal(0, rng.uniform(0.02, 0.15), g.shape).astype(np.float32)
        if texture != 'tone' and rng.random() < 0.55:  # bilevel scan (JBIG2, DjVu)
            g = (g > rng.uniform(0.38, 0.62)).astype(np.float32)
            if rng.random() < 0.3:  # specks
                n = np.random.default_rng(rng.randrange(1 << 30)).random(g.shape)
                p = rng.uniform(0.002, 0.03)
                g[n < p] = 0
                g[n > 1 - p] = 1
    else:
        if rng.random() < 0.3:
            g = g + np.random.default_rng(rng.randrange(1 << 30)).normal(0, 0.015, g.shape).astype(np.float32)
    if old:
        g = old_print(rng, g, cell, texture)
    # contrast / brightness
    lo, hi = rng.uniform(0, 0.25), rng.uniform(0.8, 1.0)
    g = lo + np.clip(g, 0, 1) * (hi - lo)
    return np.clip(g, 0, 1)


def old_paper(rng, g, cell):
    """OLD_SCANS, before printing defects: yellowed or stained paper (gray after the scan) and the
    other side of the page showing through (faint lines of text)."""
    H, W = g.shape
    if rng.random() < 0.7:  # paper darker than white, stains
        tone = rng.uniform(0.72, 0.95)
        field = np.random.default_rng(rng.randrange(1 << 30)).normal(0, 1, (max(2, H // 40), max(2, W // 40))).astype(np.float32)
        field = np.asarray(Image.fromarray(field).resize((W, H), Image.BICUBIC), np.float32)
        g = g * (tone + field * rng.uniform(0.0, 0.05))
    if rng.random() < 0.35:  # show-through: rows of blurred dashes, mirrored text of the other side
        layer = Image.new('L', (W, H), 0)
        dr = ImageDraw.Draw(layer)
        lh = cell * rng.uniform(0.25, 0.45)
        y = rng.uniform(0, lh)
        while y < H:
            x = rng.uniform(-cell, 0)
            while x < W:
                wlen = cell * rng.uniform(0.3, 1.6)
                dr.rectangle([x, y, x + wlen, y + lh * 0.55], fill=255)
                x += wlen + cell * rng.uniform(0.1, 0.3)
            y += lh
        layer = layer.filter(ImageFilter.GaussianBlur(cell * rng.uniform(0.03, 0.08)))
        g = g * (1 - np.asarray(layer, np.float32) / 255 * rng.uniform(0.06, 0.2))
    return g


def old_print(rng, g, cell, texture):
    """OLD_SCANS, after printing defects: a low-resolution scan of a small diagram, a halftone screen,
    broken thin strokes or swollen ink. No halftone over a grey tone: it turns the dark squares solid
    black and hides the pieces on them (a label the network could not see)."""
    H, W = g.shape
    k = rng.random()
    if k < 0.35:  # low resolution: down to 14..24 px per square and back
        f = rng.uniform(14, 24) / cell
        if f < 1:
            pil = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
            small = pil.resize((max(8, int(W * f)), max(8, int(H * f))), Image.BILINEAR if rng.random() < 0.5 else Image.LANCZOS)
            g = np.asarray(small.resize((W, H), Image.BICUBIC), np.float32) / 255
    elif k < 0.55 and texture != 'tone':  # halftone screen at 45 degrees (old magazines, cheap reprints)
        period = cell * rng.uniform(0.07, 0.13)
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        u, v = (xx + yy) / math.sqrt(2), (xx - yy) / math.sqrt(2)
        screen = (np.cos(2 * np.pi * u / period) * np.cos(2 * np.pi * v / period) + 1) / 2
        g = np.where(np.clip(g, 0, 1) > screen * rng.uniform(0.7, 1.0) + rng.uniform(0, 0.15), 1.0, 0.0).astype(np.float32)
        if rng.random() < 0.6:
            g = np.asarray(Image.fromarray((g * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(period * 0.4)), np.float32) / 255
    elif k < 0.75:  # broken strokes: thin print with dropouts
        pil = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
        if cell > 40:
            pil = pil.filter(ImageFilter.MaxFilter(3))
        a = np.asarray(pil, np.float32) / 255
        drop = np.random.default_rng(rng.randrange(1 << 30)).random(a.shape) < rng.uniform(0.02, 0.12)
        g = np.where(drop & (a < 0.5), np.minimum(1.0, a + 0.6), a).astype(np.float32)
    else:  # swollen ink, blotchy (only on big squares: on small ones the hatching closes into black)
        pil = Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8))
        if cell >= 50:
            pil = pil.filter(ImageFilter.MinFilter(3))
        g = np.asarray(pil.filter(ImageFilter.GaussianBlur(cell * 0.02)), np.float32) / 255
    return g


def jpeg(rng, pil, qmin, qmax):
    import io
    buf = io.BytesIO()
    pil.save(buf, 'JPEG', quality=rng.randint(qmin, qmax))
    buf.seek(0)
    return Image.open(buf).convert('L')


def cut_board(rng, gray, rect, cell, look):
    """Finds the board 'slightly wrong' and cuts 64 squares of 48x48 (uint8)."""
    x0, y0, side = rect
    big = rng.random() < 0.15
    e = cell * (rng.uniform(0.08, 0.16) if big else 0.04)
    l, t = x0 + rng.uniform(-e, e), y0 + rng.uniform(-e, e)
    r, b = x0 + side + rng.uniform(-e, e), y0 + side + rng.uniform(-e, e)
    ang = math.radians(rng.uniform(-2, 2) if rng.random() < 0.5 else rng.uniform(-0.5, 0.5))
    pil = Image.fromarray((gray * 255).astype(np.uint8))
    if look == 'app' and rng.random() < 0.7:
        pil = jpeg(rng, pil, 55, 95)
    # downscale first (as a browser does with high-quality smoothing), then the exact quad
    k = 48 / cell
    W, H = pil.size
    pil = pil.resize((max(8, int(round(W * k))), max(8, int(round(H * k)))), Image.LANCZOS if rng.random() < 0.7 else Image.BILINEAR)
    l, t, r, b = l * k, t * k, r * k, b * k
    cx, cy = (l + r) / 2, (t + b) / 2
    pts = []
    for (px, py) in ((l, t), (l, b), (r, b), (r, t)):
        dx, dy = px - cx, py - cy
        pts += [cx + dx * math.cos(ang) - dy * math.sin(ang), cy + dx * math.sin(ang) + dy * math.cos(ang)]
    board = pil.transform((S * 8, S * 8), Image.QUAD, pts, Image.BILINEAR, fillcolor=255)
    if rng.random() < 0.3:
        board = jpeg(rng, board, 60, 95)
    a = np.asarray(board, np.uint8)
    return a.reshape(8, S, 8, S).transpose(0, 2, 1, 3).reshape(64, S, S)


def make_board(seed):
    """One synthetic board: (64 x 48 x 48 uint8, 64 labels, look: 'book', 'app' or 'photo')."""
    rng = random.Random(seed)
    look = 'book' if rng.random() < 0.62 else 'app'
    pos = random_position(rng)
    # photo boards: decided and drawn with their own stream (PHOTO off: v1 boards, byte for byte)
    prng = random.Random(seed * 7 + 12345) if PHOTO else None
    if prng is not None and prng.random() < (0.6 if look == 'app' else 0.15):
        img, rect, cell, texture = draw_board(rng, pos, look, photo=prng)
        if look == 'app':  # a screen: colour balance of the camera, then gray
            wb = np.array([prng.uniform(0.85, 1.15), 1.0, prng.uniform(0.8, 1.15)], np.float32)
            img = np.clip(img * wb, 0, 1)
            g = img[..., 0] * 0.299 + img[..., 1] * 0.587 + img[..., 2] * 0.114
        else:  # a printed page: print defects without the bilevel scan
            g = degrade_source(rng, img, look, cell, 'tone')
        g = photo_gray(prng, g, cell, screen=look == 'app')
        cells = cut_photo(prng, g, rect, cell)
        look = 'photo'
    else:
        img, rect, cell, texture = draw_board(rng, pos, look)
        g = degrade_source(rng, img, look, cell, texture)
        cells = cut_board(rng, g, rect, cell, look)
    labels = np.array([CLASSES.index(pos[i]) if i in pos else 0 for i in range(64)], np.int64)
    return cells, labels, look


def _set_photo(on, old=False):
    global PHOTO, OLD_SCANS
    PHOTO = on
    OLD_SCANS = old


def make_dataset(n_boards, seed, keep_empty=0.35, workers=4, progress=True):
    """X uint8 (N, 48, 48), y int64 (N,), look per sample ('book'/'app'/'photo' as 0/1/2)."""
    seeds = [seed * 1_000_003 + i for i in range(n_boards)]
    if workers > 1:
        from multiprocessing import Pool
        # worker processes start fresh on Windows (spawn): pass the PHOTO / OLD_SCANS flags explicitly
        with Pool(workers, initializer=_set_photo, initargs=(PHOTO, OLD_SCANS)) as pool:
            out = []
            for i, r in enumerate(pool.imap(make_board, seeds, chunksize=8)):
                out.append(r)
                if progress and (i + 1) % 500 == 0:
                    print('  boards', i + 1, '/', n_boards, flush=True)
    else:
        out = [make_board(s) for s in seeds]
    rng = np.random.default_rng(seed)
    xs, ys, ls = [], [], []
    for cells, labels, look in out:
        keep = (labels > 0) | (rng.random(64) < keep_empty)
        xs.append(cells[keep])
        ys.append(labels[keep])
        ls.append(np.full(int(keep.sum()), {'book': 0, 'app': 1, 'photo': 2}[look], np.int8))
    return np.concatenate(xs), np.concatenate(ys), np.concatenate(ls)
