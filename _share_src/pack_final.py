# -*- coding: utf-8 -*-
"""Pack the share kit (23 files) without deprecated 14-page deck or sources."""
from pathlib import Path
import zipfile

base = Path(__file__).resolve().parents[1] / "deliverables" / "product-share-2026-12"
out = base / "幕景-Scendance-产品分享包-2026-12-images-final.zip"

files = [
    "README.md",
    "01-口径卡-A5.pdf",
    "02-主deck-12页.pdf",
    "02-主deck-12页.pptx",
    "03-run-of-show-10min.pdf",
    "04-一页纸-A4.pdf",
    "06-FAQ-20问.pdf",
    "07-90秒-animatic/07-90秒-animatic.mp4",
    "08-小红书文案.md",
    "09-分享落地页.html",
    "10-复盘表.xlsx",
    "11-提交清单.md",
    "12-技术长文.md",
    "12-技术长文.pdf",
]
files += [f"05-小红书-9图/{p.name}" for p in sorted((base / "05-小红书-9图").glob("*.png")) if p.name[:2].isdigit()]

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for name in files:
        src = base / name
        if not src.exists():
            raise SystemExit(f"missing: {src}")
        z.write(src, arcname=name)

with zipfile.ZipFile(out) as z:
    names = z.namelist()
print(out)
print("files", len(names), "bytes", out.stat().st_size)
for n in names:
    print(n)
