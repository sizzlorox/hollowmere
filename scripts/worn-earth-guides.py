"""worn-earth-guides.py: draws the guides and the mask PixelLab inpainted into
the worn earth pictures (docs/devlog/58-worn-earth-art.md).

    python scripts/worn-earth-guides.py [--check]

Writes guide-spring.png, guide-summer.png and guide-mask.png to
docs/devlog/worn-earth-art/. A guide is the season's own grass and earth tiles
on the corner grid of assets/terrain/worn-earth/pictures.json, broken up by
noise where they meet. The mask is everything within two pixels of a change of
ground. --check exits 1 when a file's pixels on disk differ.

Python, unlike the other scripts, because the noise is numpy's seeded
generator: only that gives back the guides the shipped pictures were made
from. Needs numpy and Pillow. No game file is written here: the tiles are cut
by scripts/worn-earth-tiles.js.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs/devlog/worn-earth-art'
GRID = np.array(json.loads((ROOT / 'assets/terrain/worn-earth/pictures.json').read_text('utf8'))['grid'], float)
W, H = 256, 128
TILE_W, TILE_H = 64, 32
SEED = 5
# Noise strength: on tile borders, inside tiles, and the fine grain of both.
BORDER, INSIDE, GRAIN = .5, .6, .5


def asset_files():
    assets = {}
    for fragment in sorted((ROOT / 'assets/manifest.d').glob('*.json')):
        assets.update(json.loads(fragment.read_text('utf8')).get('assets', {}))
    return {key: ROOT / entry['file'] for key, entry in assets.items() if 'file' in entry}


def lay(tile_file):
    """The picture's area floored with one tile."""
    tile = np.array(Image.open(tile_file).convert('RGBA'))
    ys, xs = np.nonzero(tile[:, :, 3])
    out = np.zeros((H, W, 3), np.uint8)
    for down in range(-1, 2 * H // TILE_H + 1):
        for across in range(-1, 2 * W // TILE_W + 2):
            if (down + across) % 2:
                continue
            y = ys + down * TILE_H // 2
            x = xs + (across - 1) * TILE_W // 2
            seen = (x >= 0) & (x < W) & (y >= 0) & (y < H)
            out[y[seen], x[seen]] = tile[ys[seen], xs[seen], :3]
    return out


def grass_layout():
    """True where the guide shows grass."""
    rng = np.random.default_rng(SEED)
    y, x = np.mgrid[0:H, 0:W] + .5
    u = (x / (TILE_W / 2) + y / (TILE_H / 2)) / 2
    v = (y / (TILE_H / 2) - x / (TILE_W / 2)) / 2

    def blend(values, cu, cv, ease):
        """Values at whole (cv, cu), repeating, blended between them."""
        n = len(values)
        i, j = np.floor(cu).astype(int), np.floor(cv).astype(int)
        p, q = ease(cu - i), ease(cv - j)
        at = lambda a, b: values[b % n, a % n]
        return (at(i, j) * (1 - p) * (1 - q) + at(i + 1, j) * p * (1 - q)
                + at(i, j + 1) * (1 - p) * q + at(i + 1, j + 1) * p * q)

    def noise(cells, tiles):
        """Noise of `cells` cells a tile that repeats every `tiles` tiles."""
        n = cells * tiles
        return blend(rng.uniform(-1, 1, (n, n)), u * cells, v * cells, lambda t: t * t * (3 - 2 * t))

    grass = blend(GRID, u, v, lambda t: t)
    fu, fv = u - np.floor(u), v - np.floor(v)
    inside = np.clip(6 * np.minimum(np.minimum(fu, 1 - fu), np.minimum(fv, 1 - fv)), 0, 1)
    # On a tile's border the noise repeats every tile, so any two tiles join.
    # The order of the noise() calls is part of the seed: do not reorder.
    total = BORDER * noise(5, 1) * (1 - inside) + inside * (INSIDE * noise(3, 4) + INSIDE * .7 * noise(6, 4))
    total += GRAIN * (noise(13, 1) * (1 - inside) + noise(13, 4) * inside)
    # Plain ground at the corners and along borders between like corners.
    mixed = np.clip(4 * grass * (1 - grass) * 1.6, 0, 1)
    return grass + total * mixed > .5


def change_mask(layout):
    padded = np.pad(layout, 1, mode='edge')
    change = np.zeros_like(layout)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        change |= padded[1 + dy:H + 1 + dy, 1 + dx:W + 1 + dx] != layout
    return Image.fromarray((change * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3))


def main(argv):
    files = asset_files()
    layout = grass_layout()
    earth = lay(files['terrain/dirt/Summer'])
    pictures = {'guide-mask.png': change_mask(layout)}
    for season in ('Spring', 'Summer'):
        guide = np.where(layout[..., None], lay(files[f'terrain/grass/{season}']), earth)
        pictures[f'guide-{season.lower()}.png'] = Image.fromarray(guide)
    if '--check' in argv:
        stale = [name for name, image in pictures.items()
                 if not (OUT / name).exists()
                 or not np.array_equal(np.array(Image.open(OUT / name).convert(image.mode)), np.array(image))]
        if stale:
            sys.exit(f'differs, run python scripts/worn-earth-guides.py: {", ".join(stale)}')
        print(f'worn earth guides up to date ({len(pictures)} files)')
        return
    for name, image in pictures.items():
        image.save(OUT / name)
    print(f'wrote {len(pictures)} worn earth guides')


if __name__ == '__main__':
    main(sys.argv[1:])
