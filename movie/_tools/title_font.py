"""Subset the OFL-licensed Ma Shan Zheng title face for current five-star films."""

import json
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

base = Path(__file__).resolve().parents[1]
films = json.loads((base / "data/watched.json").read_text(encoding="utf-8"))["films"]
text = "".join(f["title"] for f in films if f["stars"] == 5)
font = TTFont(sys.argv[1], recalcTimestamp=False)
dest = base / "fonts/mashan.woff2"
if dest.exists():
    with TTFont(dest) as current:
        if set(map(ord, text)).intersection(font.getBestCmap()).issubset(current.getBestCmap()):
            sys.exit(0)
print("Fallback characters:", set(text) - {chr(k) for k in font.getBestCmap()})
builder = subset.Subsetter()
builder.populate(text=text)
builder.subset(font)
font.flavor = "woff2"
pending = dest.with_suffix(".tmp")
font.save(pending)
pending.replace(dest)
