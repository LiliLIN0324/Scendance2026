from pathlib import Path
from PIL import Image, ImageDraw
import sys
sys.path.insert(0, str(Path('_share_src')))
from build_assets import cover_crop, grid, gradient_overlay, save, SCENES
s7 = Image.open(SCENES / '07旷野有约.png')
s7 = cover_crop(s7, 1600, 900)
dim = Image.new('RGBA', s7.size, (20, 24, 18, 150))
save(Image.alpha_composite(s7.convert('RGBA'), dim).convert('RGB'), 'scene07-dim.jpg')
save(grid(s7, 44, 42), 'scene07-grid.jpg')
