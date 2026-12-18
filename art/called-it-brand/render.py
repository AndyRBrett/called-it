#!/usr/bin/env python3
"""Re-render the C!T PNG pack with Inkscape and Pillow."""
from pathlib import Path
import subprocess
import tempfile
from PIL import Image
import xml.etree.ElementTree as ET

here = Path(__file__).resolve().parent
master = (here / "crest.svg").read_text()
ns = {"svg": "http://www.w3.org/2000/svg"}
ET.fromstring(master).find("svg:g[@id='crest']", ns)
jobs = {
    "app-store-1024.png": (1024, 1.0),
    "pwa-maskable-512.png": (512, 0.83),
    "pwa-maskable-192.png": (192, 0.83),
    "apple-touch-icon-180.png": (180, 1.0),
    "launch-splash-2732.png": (2732, 0.31),
}
with tempfile.TemporaryDirectory() as scratch:
    scratch = Path(scratch)
    for name, (n, scale) in jobs.items():
        offset = 512 * (1-scale)
        src = scratch / "art.svg"
        svg = master
        if name.startswith("launch-"):
            svg = svg.replace('fill="url(#bg)"/>\n<g id="crest">', 'fill="#071f19"/>\n<g id="crest">')
        src.write_text(svg.replace('<g id="crest">', f'<g id="crest" transform="translate({offset:.2f} {offset:.2f}) scale({scale})">'))
        temp = scratch / "export.png"
        subprocess.run(["inkscape", str(src), f"--export-filename={temp}", f"--export-width={n}", f"--export-height={n}"], check=True)
        with Image.open(temp) as im:
            assert im.size == (n, n)
            assert im.convert("RGBA").getchannel("A").getextrema() == (255, 255)
            im.convert("RGB").save(here / name, optimize=True)
