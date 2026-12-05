# -*- coding: utf-8 -*-
"""Build derived image assets for the Scendance product-share package."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import qrcode

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "_share_src"
OUT = SRC / "assets"
OUT.mkdir(exist_ok=True)

SCENES = ROOT / "frontend/public/showcase/assets/scenes"
EVID = ROOT / "docs/evidence/79"

PAPER = (247, 245, 237)
INK = (38, 57, 47)
GREEN = (111, 143, 82)
DEEP = (26, 30, 21)


def cover_crop(im, w, h):
    im = im.convert("RGB")
    sw, sh = im.size
    scale = max(w / sw, h / sh)
    nw, nh = int(sw * scale + 0.5), int(sh * scale + 0.5)
    im = im.resize((nw, nh), Image.LANCZOS)
    left = (nw - w) // 2
    top = (nh - h) // 2
    return im.crop((left, top, left + w, top + h))


def save(im, name, quality=88):
    p = OUT / name
    if p.suffix.lower() in (".jpg", ".jpeg"):
        im.save(p, quality=quality, optimize=True, progressive=True)
    else:
        im.save(p, optimize=True)
    print(p.name, im.size, p.stat().st_size // 1024, "KB")


def gradient_overlay(im, direction="left", strength=0.94, extent=0.66):
    w, h = im.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = overlay.load()
    for x in range(w):
        if direction == "left":
            t = min(1.0, x / (w * extent))
            a = int(255 * strength * (1 - t) ** 1.35)
            for y in range(h):
                px[x, y] = (*DEEP, a)
        elif direction == "right":
            t = min(1.0, (w - x) / (w * extent))
            a = int(255 * strength * (1 - t) ** 1.35)
            for y in range(h):
                px[x, y] = (*DEEP, a)
    out = Image.alpha_composite(im.convert("RGBA"), overlay)
    # bottom vignette
    vig = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dv = ImageDraw.Draw(vig)
    for i in range(int(h * 0.28)):
        a = int(90 * (i / (h * 0.28)) ** 1.6)
        dv.rectangle([0, h - i - 1, w, h - i], fill=(*DEEP, a))
    out = Image.alpha_composite(out, vig)
    return out.convert("RGB")


def grid(im, step=48, alpha=34):
    out = im.convert("RGBA")
    layer = Image.new("RGBA", out.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    w, h = out.size
    for x in range(0, w, step):
        d.line([(x, 0), (x, h)], fill=(255, 255, 255, alpha), width=1)
    for y in range(0, h, step):
        d.line([(0, y), (w, y)], fill=(255, 255, 255, alpha), width=1)
    return Image.alpha_composite(out, layer).convert("RGB")


def main():
    scene7 = Image.open(SCENES / "07旷野有约.png")
    scene2 = Image.open(SCENES / "02青序.png")
    scene9 = Image.open(SCENES / "09一座当代艺术展厅.png")
    scene1 = Image.open(SCENES / "01体育馆.png")

    base = cover_crop(scene7, 1600, 900)
    save(base, "scene07.jpg")
    save(gradient_overlay(base, "left", 0.95, 0.62), "cover.jpg")
    save(gradient_overlay(cover_crop(scene7, 1200, 900), "right", 0.72, 0.5), "scene07-right.jpg")

    s2 = cover_crop(scene2, 1600, 900)
    save(s2, "scene02.jpg")
    dim = Image.new("RGBA", s2.size, (20, 24, 18, 120))
    save(Image.alpha_composite(s2.convert("RGBA"), dim).convert("RGB"), "scene02-dim.jpg")
    save(grid(s2, 44, 40), "scene02-grid.jpg")

    save(cover_crop(scene9, 1600, 900), "scene09.jpg")
    save(cover_crop(scene1, 1600, 900), "scene01.jpg")

    # 3:4 crops for xiaohongshu / scenario cards
    for name, im in [("scene07-3x4", scene7), ("scene02-3x4", scene2), ("scene09-3x4", scene9)]:
        save(cover_crop(im, 900, 1200), name + ".jpg", 86)

    # UI screenshot (real capture 2026-11-19)
    ui = Image.open(EVID / "01/2026-11-19-proposal.png").convert("RGB")
    ui.thumbnail((1400, 1400), Image.LANCZOS)
    save(ui, "ui-proposal.jpg", 88)

    sit = Image.open(EVID / "03/2026-11-19-site-ready.png").convert("RGB")
    # right map area
    w, h = sit.size
    crop = sit.crop((int(w * 0.25), 0, w, h))
    crop.thumbnail((1200, 1200), Image.LANCZOS)
    save(crop, "ui-site.jpg", 88)

    # QR
    qr = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M,
                       box_size=14, border=2)
    qr.add_data("https://scendance.lilicoding.space")
    qr.make(fit=True)
    img = qr.make_image(fill_color="#26392F", back_color="#F7F5ED").convert("RGB")
    img = img.resize((520, 520), Image.NEAREST)
    save(img, "qr.png")


if __name__ == "__main__":
    main()
