"""Takes the red out of the button and its "Called it!", so each theme can put its own in.

Reads atlas.png and atlas.json (atlas.py's output) and splits the three red pieces
into a plate with no colour (chrome button, white bubble) and the shape the colour
fills. index.html lays `background:var(--red)` through that shape, so the button is
exactly the theme's red, green or gold, shine and shadow kept. Run last, in this folder:

    python3 tint.py

It writes landing.webp (copy it over landing/stickers-2.webp; the printed rectangles
go in LD_ART) and boot-layers.json, the five data: pictures the loading screen carries
(#boot-p, #boot-w and the masks in #boot-css). Nothing here is published or run by CI.
"""
import base64
import io
import json

import numpy as np
from PIL import Image, ImageFilter

ATLAS = Image.open("atlas.png").convert("RGBA")
POS = json.load(open("atlas.json"))
FULL = {"btn_up": 80, "btn_down": 80, "b1": 60}   # percentile of redness that is all colour
BASE = {"btn_up": 12, "btn_down": 12, "b1": 60}   # grey left in that solid red


def blur(z, r):
    k = np.exp(-np.arange(-3 * r, 3 * r + 1) ** 2 / (2 * r * r))
    k /= k.sum()
    for ax in (0, 1):
        z = np.apply_along_axis(lambda v: np.convolve(np.pad(v, 3 * r, "edge"), k, "valid"), ax, z)
    return z


def split(n, width=None):
    """The colourless plate, and how much of the theme's colour each pixel takes."""
    x, y, w, h = POS[n]
    im = ATLAS.crop((x, y, x + w, y + h))
    if width:
        im = im.resize((width, round(h * width / w)), Image.LANCZOS)
    p = np.asarray(im).astype(float)
    a, grey = p[..., 3], (p[..., 1] + p[..., 2]) / 2
    red = p[..., 0] - grey
    m = np.clip((red - 6) / (np.percentile(red[a > 250], FULL[n]) - 6), 0, 1)
    under = np.where(m < .98, np.clip((grey - m * BASE[n]) / np.maximum(1 - m, .02), 0, 255), 0)
    s = np.clip(red / 25, 0, 1)[..., None]
    plate = p[..., :3] * (1 - s) + under[..., None] * s
    # What the colour hides anyway is filled in from around it, so it packs small.
    wt = np.clip(.94 - m, 0, 1) ** 1.5 * (a > 0) + 1e-4
    sizes = ((2, 1), (8, .05), (30, .001))
    near = np.dstack([sum(blur(plate[..., i] * wt, r) * e for r, e in sizes) for i in range(3)])
    near /= sum(blur(wt, r) * e for r, e in sizes)[..., None]
    t = np.clip((m - .75) / .2, 0, 1)[..., None]
    plate = plate * (1 - t) + near * t
    m = np.where(m < .05, 0, np.where(m > .965, 1, m)) * a / 255
    m = np.asarray(shape(m).getchannel("A").filter(ImageFilter.MedianFilter(3))) / 255 if n != "b1" else m
    return Image.fromarray(np.dstack([plate, a]).round().clip(0, 255).astype("uint8"), "RGBA"), m


def shape(m):
    a = (m * 255).round().clip(0, 255).astype("uint8")
    z = np.zeros_like(a)
    return Image.fromarray(np.dstack([z, z, z, a]), "RGBA")


def words(m):
    """The lettering: what the bubble's fill goes round. Dark on the light themes."""
    inside = np.zeros(m.shape, bool)
    wide = [y for y in range(m.shape[0]) if (m[y] > .5).sum() > m.shape[1] * .35]
    for y in range(min(wide) + 4, max(wide) - 3):
        xs = np.where(m[y] > .5)[0]
        inside[y, xs[0] + 3:xs[-1] - 2] = True
    return np.where(inside, 1 - m, 0)


def webp(im, q, aq):
    b = io.BytesIO()
    im.save(b, "WEBP", quality=q, method=6, alpha_quality=aq)
    return b.getvalue()


out, extra = ATLAS.copy(), {}
for n in FULL:
    plate, m = split(n)
    out.paste(plate, POS[n][:2])
    extra["m_" + n] = shape(m)
    if n == "b1":
        extra["i_b1"] = shape(words(m))
grown = Image.new("RGBA", (out.width, out.height + 4 + max(i.height for i in extra.values())))
grown.paste(out)
x = 0
for n, im in extra.items():
    POS[n] = [x, out.height + 4, im.width, im.height]
    grown.paste(im, (x, out.height + 4))
    x += im.width + 4
grown.save("landing.webp", quality=78, method=6, alpha_quality=85)
print(grown.size, json.dumps(POS, separators=(",", ":")).replace('"', ""))

plate, m = split("btn_up", 300)
bub, bm = split("b1", 245)
small = shape(m).resize((240, round(m.shape[0] * .8)), Image.LANCZOS)
layers = {"button": webp(plate, 72, 70), "button_fill": webp(small, 1, 75), "bubble": webp(bub, 45, 60),
          "bubble_fill": webp(shape(bm), 1, 60), "bubble_words": webp(shape(words(bm)), 1, 60)}
json.dump({k: "data:image/webp;base64," + base64.b64encode(v).decode() for k, v in layers.items()}, open("boot-layers.json", "w"))
print({k: len(v) for k, v in layers.items()})
