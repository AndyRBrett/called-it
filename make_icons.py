#!/usr/bin/env python3
"""
Generate the Called It! MMA Picks PWA and Home Screen icons.

Design (an interim stand-in for the C!T crest on the Instagram page):
a deep green field, a gold-trimmed green octagon badge, and "C!T" in
silver with a gold "!". Everything that matters sits inside the maskable
safe zone (the centre 80%), so Android's round and squircle masks never
clip the badge.
"""
from PIL import Image, ImageDraw, ImageFont
import math
import os

FIELD  = (10, 38, 26)      # outside the badge
GREEN  = (19, 92, 58)      # badge face
GREEN2 = (12, 66, 41)      # inner ring
GOLD   = (214, 172, 72)
SILVER = (226, 231, 236)
SHADOW = (6, 24, 16)

FONT_PATH = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"


def octagon(cx, cy, r):
    # flat top and bottom, like the octagon on the crest
    return [(cx + r * math.cos(math.radians(22.5 + 45 * i)),
             cy + r * math.sin(math.radians(22.5 + 45 * i))) for i in range(8)]


def make_icon(size):
    S = 4  # draw big, then scale down for smooth edges
    big = size * S
    img = Image.new("RGB", (big, big), FIELD)
    d = ImageDraw.Draw(img)
    c = big / 2
    safe_r = big * 0.40          # radius of the maskable safe zone
    r_out = safe_r * 0.98
    d.polygon(octagon(c, c, r_out), fill=GOLD)
    d.polygon(octagon(c, c, r_out * 0.92), fill=GREEN2)
    d.polygon(octagon(c, c, r_out * 0.86), fill=GOLD)
    d.polygon(octagon(c, c, r_out * 0.83), fill=GREEN)

    # C ! T, sized to fill about 70% of the badge's width
    target_w = r_out * 1.18
    lo, hi, best = 8, big, 8
    while lo <= hi:
        mid = (lo + hi) // 2
        f = ImageFont.truetype(FONT_PATH, mid)
        w = sum(d.textlength(ch, font=f) for ch in "C!T")
        if w <= target_w:
            best, lo = mid, mid + 1
        else:
            hi = mid - 1
    f = ImageFont.truetype(FONT_PATH, best)
    widths = [d.textlength(ch, font=f) for ch in "C!T"]
    x = c - sum(widths) / 2
    bb = d.textbbox((0, 0), "C", font=f)
    y = c - (bb[1] + bb[3]) / 2
    sh = max(2, big * 0.008)
    for ch, w in zip("C!T", widths, strict=True):
        col = GOLD if ch == "!" else SILVER
        d.text((x + sh, y + sh), ch, font=f, fill=SHADOW)
        d.text((x, y), ch, font=f, fill=col)
        x += w
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    for size, name in [(192, "icon-192-v4.png"), (512, "icon-512-v4.png")]:
        img = make_icon(size)
        img.save(name, "PNG", optimize=True)
        print(f"Saved {name}: {os.path.getsize(name)} bytes")
    make_icon(180).save("apple-touch-icon-180.png", "PNG", optimize=True)


if __name__ == "__main__":
    main()
