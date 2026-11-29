#!/usr/bin/env python3
"""Rasterise the premium gem for the mobile app.

The web app inlines scripts/assets/premium-diamond.svg, React Native needs
bitmaps, so this writes the 1x/2x/3x PNGs that `apps/mobile/src/ui.tsx` loads.
Requires cairosvg:  pip install cairosvg
"""
from pathlib import Path

import cairosvg

ROOT = Path(__file__).resolve().parent.parent
SVG = ROOT / "scripts" / "assets" / "premium-diamond.svg"
OUT = ROOT / "apps" / "mobile" / "assets"
RATIO = 118 / 128


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for scale, suffix in ((1, ""), (2, "@2x"), (3, "@3x")):
        width = 18 * scale
        cairosvg.svg2png(
            url=str(SVG),
            write_to=str(OUT / f"premium-diamond{suffix}.png"),
            output_width=width,
            output_height=round(width * RATIO),
        )


if __name__ == "__main__":
    main()
