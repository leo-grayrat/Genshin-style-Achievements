"""Build the online site; keep the source tree's offline edition untouched."""
from pathlib import Path
import shutil
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "_site"


def main():
    if SITE.exists():
        shutil.rmtree(SITE)
    SITE.mkdir()
    for name in ("index.html", "app.js", "style.css"):
        shutil.copy2(ROOT / name, SITE / name)
    shutil.copytree(ROOT / "vendor", SITE / "vendor")
    shutil.copytree(ROOT / "assets", SITE / "assets",
                    ignore=shutil.ignore_patterns("*.ttf"))
    source = ROOT / "assets" / "hk4e_zh-cn.ttf"
    dest = SITE / "assets" / "hk4e_zh-cn.woff2"
    with TTFont(source) as font:
        original_cmap = font.getBestCmap()
        font.flavor = "woff2"
        font.save(dest)
    with TTFont(dest) as font:
        if font.getBestCmap() != original_cmap:
            raise RuntimeError("Font character mapping changed")
    app = SITE / "app.js"
    text = app.read_text(encoding="utf-8")
    old = "assets/hk4e_zh-cn.ttf"
    if old not in text:
        raise RuntimeError("Font reference not found")
    app.write_text(text.replace(old, "assets/hk4e_zh-cn.woff2"), encoding="utf-8")
    print(f"Font: {source.stat().st_size:,} -> {dest.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
