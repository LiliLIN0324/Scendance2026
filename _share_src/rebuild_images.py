# -*- coding: utf-8 -*-
"""Rebuild deck/social imagery from the highest-resolution real showcase scenes.

No generative fill: these are the repository's own 3D showcase assets. We only
crop, grade, sharpen and add a restrained vignette/grain so the same scenes read
better at deck/social sizes.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "frontend" / "public" / "showcase" / "assets" / "scenes"
A = ROOT / "_share_src" / "assets"

scenes = sorted(SRC.glob("*.png"))
# 01 体育馆, 02 青序, 06 知, 07 旷野有约, 09 一站式...
s01, s02, s06, s07, s09 = scenes[0], scenes[1], scenes[5], scenes[6], scenes[8]


def grade(im, bloom=0.12, vignette=0.10, grain=1.6):
    im = im.convert("RGB")
    im = ImageEnhance.Brightness(im).enhance(1.02)
    im = ImageEnhance.Contrast(im).enhance(1.07)
    im = ImageEnhance.Color(im).enhance(1.05)
    im = im.filter(ImageFilter.UnsharpMask(radius=1.4, percent=125, threshold=3))

    a = np.asarray(im).astype(np.float32)
    # Soft bloom from highlights only, keeps the dark green negative space clean.
    lum = a.mean(axis=2, keepdims=True)
    mask = np.clip((lum - 178.0) / 77.0, 0.0, 1.0)
    glow = a * mask * 0.55
    glow_im = Image.fromarray(np.clip(glow, 0, 255).astype(np.uint8)).filter(
        ImageFilter.GaussianBlur(radius=14)
    )
    g = np.asarray(glow_im).astype(np.float32)
    a = 255.0 - (255.0 - a) * (255.0 - g * bloom) / 255.0

    # Vignette centered slightly right, where the venue sits.
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    cx, cy = w * 0.56, h * 0.50
    d = np.sqrt(((xx - cx) / (w * 0.72)) ** 2 + ((yy - cy) / (h * 0.72)) ** 2)
    v = np.clip(1.0 - vignette * np.clip((d - 0.42) / 0.95, 0, 1) ** 1.4, 0.0, 1.0)
    a *= v[..., None]

    if grain:
        rng = np.random.default_rng(20261205)
        a += rng.normal(0, grain, a.shape[:2])[..., None]

    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def fit(src, size, centering=(0.5, 0.5), do_grade=True):
    im = Image.open(src)
    im = ImageOps.fit(im, size, method=Image.LANCZOS, centering=centering)
    if do_grade:
        im = grade(im)
    return im


def save(im, name, quality=93):
    p = A / name
    im.save(p, quality=quality, subsampling=1, optimize=True)
    print(name, im.size, round(p.stat().st_size / 1024), "KB")


# 16:9 hero / scene images (overwrite names used by deck + social)
save(fit(s07, (1600, 900), (0.56, 0.5)), "cover.jpg")
save(fit(s07, (1600, 900), (0.50, 0.5)), "scene07.jpg")
save(fit(s02, (1600, 900), (0.52, 0.5)), "scene02.jpg")
save(fit(s06, (1600, 900), (0.55, 0.5)), "scene06.jpg")
save(fit(s01, (1600, 900), (0.50, 0.5)), "scene01.jpg")
save(fit(s09, (1600, 900), (0.52, 0.5)), "scene09.jpg")

# Vertical crops for deck p10 and social
save(fit(s07, (900, 1200), (0.60, 0.5)), "scene07-3x4.jpg")
save(fit(s06, (900, 1200), (0.58, 0.5)), "scene06-3x4.jpg")
save(fit(s01, (900, 1200), (0.50, 0.5)), "scene01-3x4.jpg")
save(fit(s09, (900, 1200), (0.56, 0.5)), "scene09-3x4.jpg")

# CTA right panel and delivery-card thumbnail
save(fit(s07, (1200, 900), (0.62, 0.5)), "scene07-right.jpg")
save(fit(s07, (1200, 720), (0.58, 0.5)), "scene07-card.jpg")

# Mild UI sharpening only (never recolor product screenshots).
for name in ("site-full.png", "map-clean.png", "map-agent.png", "zones-panel.png", "zones-map.png"):
    p = A / name
    im = Image.open(p).convert("RGB")
    im = im.filter(ImageFilter.UnsharpMask(radius=1.0, percent=110, threshold=3))
    im.save(p, optimize=True)
    print("ui", name, im.size)
