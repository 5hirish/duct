"""Write site/assets/home-film.js: the film's runtime (runtime.js) with the world and shader (world.py) baked in.

    python3 design/home-film/build.py           # write it
    python3 design/home-film/build.py --check   # fail if the committed file is stale

The six beats below are the camera's stops: where it looks (x, y in world px), how close (scale),
and when it holds, in percent of the 30 second film. The page's scroll walks that film, at
the pace set by the storyboard (STORY in runtime.js); the words
for each beat are the page's own `.hb` sections, so they are translated with the page.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import world  # noqa: E402

OUT = HERE.parents[1] / "site" / "assets" / "home-film.js"

BEATS = [
    (343, 622, 1.5, 0, 13),       # 1 the spring: what goes in every month
    (2450, 770, 0.45, 18, 28),    # 2 the whole aqueduct, with its one leak
    (1900, 1000, 1.0, 33, 45),    # 3 the leak: one ad, $610, nobody
    (2050, 1030, 1.3, 50, 66),    # 4 the approval, and the crack sealed
    (4790, 880, 0.56, 71, 82),    # 5 the town from further back: a duct arrives from each side
    (4740, 900, 0.80, 87, 97),    # 6 the town, with its tanks full
]
PRESS = 55.5                      # when Approve is pressed, in percent of the film


def render() -> str:
    pal = [[int(h[i:i + 2], 16) for i in (1, 3, 5)] for h in world.PALETTE]
    data = (
        f"var GW = {world.GW}, GH = {world.GH}, PRESS = {PRESS};\n"
        f"  var PAL = {json.dumps(pal, separators=(',', ':'))};\n"
        f"  var BEATS = {json.dumps([list(b) for b in BEATS], separators=(',', ':'))};\n"
        f"  var FRAG = {json.dumps(world.FRAG)};\n"
        f"  var CROWD = {json.dumps(world.crowd(), separators=(',', ':'))};\n"
        f"  var ART = '{world.rle(world.grid())}';"
    )
    src = (HERE / "runtime.js").read_text()
    assert src.count("/*@@DATA@@*/") == 1
    return src.replace("/*@@DATA@@*/", data)


if __name__ == "__main__":
    js = render()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text() != js:
            sys.exit(f"{OUT.relative_to(HERE.parents[1])} is stale: run python3 design/home-film/build.py")
        print("home-film.js is current")
    else:
        OUT.write_text(js)
        print(f"wrote {OUT.relative_to(HERE.parents[1])} ({len(js) // 1024} KB)")
