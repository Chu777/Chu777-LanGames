"""Download the FluffyStuff riichi-mahjong-tiles Regular SVG set into web/assets/mahjong/.

Standard library only (urllib). Run from the repository root:
    python3 scripts/sync_assets.py
"""
import os
import sys
import urllib.error
import urllib.request

BASE = "https://raw.githubusercontent.com/FluffyStuff/riichi-mahjong-tiles/master/Regular/"
DEST = os.path.join("web", "assets", "mahjong")
NAMES = (
    [f"Man{i}" for i in range(1, 10)]
    + [f"Pin{i}" for i in range(1, 10)]
    + [f"Sou{i}" for i in range(1, 10)]
    + ["Ton", "Nan", "Shaa", "Pei", "Chun", "Hatsu", "Haku", "Front", "Back"]
)


def fetch(name):
    url = BASE + name + ".svg"
    with urllib.request.urlopen(url, timeout=30) as resp:
        if resp.status != 200:
            raise RuntimeError(f"{name}: HTTP {resp.status}")
        return resp.read()


def main():
    os.makedirs(DEST, exist_ok=True)
    failed = []
    for name in NAMES:
        try:
            data = fetch(name)
        except (urllib.error.URLError, RuntimeError) as exc:
            failed.append(f"{name}: {exc}")
            continue
        with open(os.path.join(DEST, name + ".svg"), "wb") as fh:
            fh.write(data)
        print(f"saved {name}.svg ({len(data)} bytes)")
    if failed:
        print("failed:", "; ".join(failed), file=sys.stderr)
        return 1
    print(f"done: {len(NAMES)} tiles in {DEST}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
