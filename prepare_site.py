"""Build the online edition. Keep conversion isolated from site assembly in CI."""
import argparse
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "_site"
SOURCE = ROOT / "assets" / "hk4e_zh-cn.ttf"
FONT = ROOT / "_font" / "hk4e_zh-cn.woff2"


def convert(dest):
    from fontTools.ttLib import TTFont

    dest.parent.mkdir(parents=True, exist_ok=True)
    with TTFont(SOURCE) as font:
        original_cmap = font.getBestCmap()
        font.flavor = "woff2"
        font.save(dest)
    with TTFont(dest) as font:
        if font.getBestCmap() != original_cmap:
            raise RuntimeError("Font character mapping changed")
    print(f"Font: {SOURCE.stat().st_size:,} -> {dest.stat().st_size:,} bytes")


def assemble(font):
    # The assembly job has a fresh checkout and never imports the converter.
    # Accept exactly one font, not an arbitrary generated site directory.
    if font.is_symlink() or not font.is_file():
        raise RuntimeError("Missing generated WOFF2 font")
    with font.open("rb") as stream:
        if stream.read(4) != b"wOF2":
            raise RuntimeError("Invalid WOFF2 header")
    if SITE.exists():
        shutil.rmtree(SITE)
    SITE.mkdir()
    # Keep old URLs available for cached pages and rollback. The normal online
    # editor does not request the legacy bundle or the fallback TTF.
    for name in ("index.html", "app.js", "style.css", "assets.js"):
        shutil.copy2(ROOT / name, SITE / name)
    shutil.copytree(ROOT / "vendor", SITE / "vendor")
    shutil.copytree(ROOT / "assets", SITE / "assets")
    shutil.copyfile(font, SITE / "assets" / font.name)
    app = SITE / "app-online.js"
    text = (ROOT / "app.js").read_text(encoding="utf-8")
    old = "font:'assets/hk4e_zh-cn.ttf',"
    if text.count(old) != 1:
        raise RuntimeError("Font reference not found")
    app.write_text(text.replace(old,
        "font:'assets/hk4e_zh-cn.woff2',fallbackFont:'assets/hk4e_zh-cn.ttf',"),
        encoding="utf-8")
    html = SITE / "index.html"
    entry = "load('app.js',null,()=>"
    source_html = html.read_text(encoding="utf-8")
    if source_html.count(entry) != 1:
        raise RuntimeError("Online entry not found")
    html.write_text(source_html.replace(entry, "load('app-online.js',null,()=>"), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--font-only", action="store_true")
    modes.add_argument("--assemble", action="store_true")
    args = parser.parse_args()
    if not args.assemble:
        convert(FONT)
    if not args.font_only:
        assemble(FONT)


if __name__ == "__main__":
    main()
