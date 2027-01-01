"""Builds public/assets from the pictures and sounds exported out of the Unreal project.

usage: python tools/pack_assets.py <export dir> <countryside dir>

<export dir> is what export_unreal.py wrote, <countryside dir> what render_countryside.cpp wrote (see README.md).
Needs Pillow, numpy and ffmpeg.
"""
import concurrent.futures as cf
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image

try:
    import tonecurve
except ImportError:
    tonecurve = None  # not in the repository: see README.md

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "assets")
SHEET = 4096          # a power of two, for mipmaps, that every GPU takes
PAD = 8               # keeps neighbours out of the smaller mipmaps
MASK_ALPHA = 128      # a hit mask cell is solid where a texel has at least this alpha
COVER_ALPHA = 160
COVER_CELL = 4        # texels of the full size field pages
LUT = 33              # not a power of two, so that it gets no mipmaps
# What Unreal's bloom adds to the scene, on the whole: a share of the light in place, and some spread all over.
# Fitted on frames of the real game, both to the scenery and to the flat colours of the ponies.
BLOOM_GAIN, BLOOM_SPREAD, SCENE_AVERAGE = 1.10, 0.04, np.array([0.198, 0.359, 0.130])


def base(path):
    return path.split("/")[-1]


def save_webp(image, path, quality=90, lossless=False):
    image.save(path, "WEBP", quality=quality, alpha_quality=100, method=4, lossless=lossless)


def load_frame(job):
    """Trims a picture, scales it down, and tells where it is solid. Pictures are cut out of their texture by rect."""
    name, file, rect, scale, cell = job
    x, y, w, h = rect
    image = Image.open(file).convert("RGBA").crop((x, y, x + w, y + h))
    alpha = np.asarray(image)[..., 3]
    # The hit mask, in cells of the full size picture, around what is solid.
    pw, ph = -w % cell, -h % cell
    solid = np.pad(alpha >= MASK_ALPHA, ((0, ph), (0, pw))).reshape((h + ph) // cell, cell, (w + pw) // cell, cell).any((1, 3))
    rows, cols = np.where(solid.any(1))[0], np.where(solid.any(0))[0]
    mask = None
    if len(rows):
        solid = solid[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1]
        mask = (int(cols[0]), int(rows[0]), solid.shape[1], solid.shape[0], np.packbits(solid.reshape(-1), bitorder="little").tobytes())
    if scale != 1:
        # Premultiplied while it is scaled, so that no colour bleeds in from under transparent texels.
        size = (round(w * scale), round(h * scale))
        image = image.convert("RGBa").resize(size, Image.Resampling.BOX, reducing_gap=None).convert("RGBA")
    box = Image.fromarray((np.asarray(image)[..., 3] > 3).astype(np.uint8)).getbbox() or (0, 0, 1, 1)
    return name, image.size, box, image.crop(box), mask


def pack(frames):
    """Shelves of frames of about the same height. Gives (sheet, x, y) by name, and the sheets' heights."""
    places, sheet, x, y, shelf, heights = {}, 0, PAD, PAD, 0, []
    for name, _, _, image, _ in sorted(frames, key=lambda f: (-f[3].height, f[0])):
        w, h = image.size
        if x + w + PAD > SHEET:
            x, y, shelf = PAD, y + shelf + PAD, 0
        if y + h + PAD > SHEET:
            heights.append(SHEET)
            sheet, x, y, shelf = sheet + 1, PAD, PAD, 0
        places[name] = (sheet, x, y)
        x, shelf = x + w + PAD, max(shelf, h)
    last = 1
    while last < y + shelf + PAD:
        last *= 2
    return places, heights + [last]


def build_atlas(pool, atlas, jobs, masks, blob, lossless=False):
    frames = list(pool.map(load_frame, jobs, chunksize=4))
    cells = {job[0]: job[4] for job in jobs}
    places, heights = pack(frames)
    sheets = [Image.new("RGBA", (SHEET, h)) for h in heights]
    entries = [[] for _ in sheets]
    for name, size, box, image, mask in frames:
        sheet, x, y = places[name]
        sheets[sheet].paste(image, (x, y))
        entries[sheet].append({
            "filename": name, "rotated": False, "trimmed": True,
            "frame": {"x": x, "y": y, "w": image.width, "h": image.height},
            "spriteSourceSize": {"x": box[0], "y": box[1], "w": image.width, "h": image.height},
            "sourceSize": {"w": size[0], "h": size[1]},
        })
        if mask:
            masks[name] = [cells[name], len(blob), *mask[:4]]
            blob.extend(mask[4])
    files = [f"{atlas}-{i}.webp" for i in range(len(sheets))]
    with cf.ThreadPoolExecutor(4) as threads:
        list(threads.map(lambda p: save_webp(p[0], os.path.join(OUT, p[1]), lossless=lossless), zip(sheets, files)))
    with open(os.path.join(OUT, f"{atlas}.json"), "w") as f:
        json.dump({"textures": [{"image": file, "format": "RGBA8888", "size": {"w": SHEET, "h": h}, "scale": 1, "frames": e} for file, h, e in zip(files, heights, entries)]}, f, separators=(",", ":"))
    print(f"{atlas}: {len(frames)} frames on {len(sheets)} sheets {heights}")


def raw(directory, name, w, h):
    return np.fromfile(os.path.join(directory, name + ".rgba"), np.uint8).reshape(h, w, 4)


def build_scenery(directory):
    with open(os.path.join(directory, "field.json")) as f:
        field = json.load(f)
    for layer in field["layers"]:
        image = Image.fromarray(raw(directory, layer["name"], layer["w"], layer["h"]))
        save_webp(image.convert("RGB") if layer["name"] == "Sky" else image, os.path.join(OUT, f"layer-{layer['name'].lower()}.webp"))
    # The two pages of the field in one texture, one over the other, at half size as in the game below 4K.
    width, heights = field["pageWidth"], field["pageHeights"]
    pages = np.concatenate([raw(directory, f"page{i}", width, h) for i, h in enumerate(heights)])
    tops = np.cumsum([0] + heights[:-1]).tolist()
    solid = (pages[..., 3] >= COVER_ALPHA).reshape(pages.shape[0] // COVER_CELL, COVER_CELL, width // COVER_CELL, COVER_CELL).any((1, 3))
    np.packbits(solid.reshape(-1), bitorder="little").tofile(os.path.join(OUT, "cover.bin"))
    image = Image.fromarray(pages)
    save_webp(image.convert("RGBa").reduce(2).convert("RGBA"), os.path.join(OUT, "field-half.webp"), 88)
    field["sprites"] = [[x, y + tops[p], w, h, fx, fy] for p, x, y, w, h, fx, fy in field["sprites"]]
    field.update(width=width, height=int(sum(heights)), coverCell=COVER_CELL)
    del field["pageWidth"], field["pageHeights"]
    with open(os.path.join(OUT, "field.json"), "w") as f:
        json.dump(field, f, separators=(",", ":"))
    print(f"scenery: {len(field['items'])} things, {width}x{sum(heights)}")


def build_tone_curve():
    """What Unreal does to the colours of the scene on their way to the screen, by colour as the art has it."""
    if tonecurve is None:
        print("tone curve: no tools/tonecurve.py, tonecurve.png stays as it is")
        return
    v = np.linspace(0, 1, LUT)
    b, g, r = np.meshgrid(v, v, v, indexing="ij")
    encoded = np.stack([r, g, b], -1)
    linear = np.where(encoded <= 0.04045, encoded / 12.92, ((encoded + 0.055) / 1.055) ** 2.4)
    toned = tonecurve.enc(tonecurve.tone(linear * BLOOM_GAIN + SCENE_AVERAGE * BLOOM_SPREAD))
    # A slice for each blue, side by side: red to the right, green down.
    strip = (np.clip(toned, 0, 1) * 255 + 0.5).astype(np.uint8).transpose(1, 0, 2, 3).reshape(LUT, LUT * LUT, 3)
    Image.fromarray(strip).save(os.path.join(OUT, "tonecurve.png"), optimize=True)


def encode_sound(source, name, quality, *filters):
    for args in (["-c:a", "libvorbis", "-q:a", str(quality), name + ".ogg"], ["-c:a", "aac", "-b:a", "128k", name + ".m4a"]):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", source, "-map_metadata", "-1", *filters, *args[:-1], os.path.join(OUT, args[-1])], check=True)


def build_buzzer():
    """Not from the Unreal project. A steady buzz of 1.063 s: its first 60%, without the silence before it, faded out as it was."""
    source = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "wrong-answer.mp3")
    encode_sound(source, "wrong", 5, "-ac", "1", "-af", "atrim=start=0.018:duration=0.638,asetpts=PTS-STARTPTS,afade=t=out:st=0.578:d=0.06")


def build_sounds(directory):
    for source, name, quality in (("BirdsLoop", "birds", 3), ("rifleshottrimmed", "rifle", 5), ("MissEcho", "miss", 5)):
        encode_sound(os.path.join(directory, "sounds", source + ".wav"), name, quality)
    build_buzzer()


def main():
    export, countryside = sys.argv[1:3]
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(export, "export.json"), encoding="utf-8") as f:
        data = json.load(f)

    def job(sprite, name, scale, cell):
        s = data["sprites"][sprite]
        return name, os.path.join(export, data["textures"][s["texture"]]["file"]), [round(v) for v in s["uv"] + s["size"]], scale, cell

    animations, horses, critters = {}, {}, {}
    for path, book in data["flipbooks"].items():
        horse, critter = path.startswith("/Game/Horses/"), path.startswith("/Game/Critters/")
        if not horse and not critter:
            continue
        names = []
        for sprite, run in book["frames"]:
            if sprite is None:
                # HedgehogJump has one empty frame, which would blink: the picture before it stays instead.
                name = names[-1]
            else:
                name = base(data["sprites"][sprite]["texture"])
                (horses if horse else critters)[name] = job(sprite, name, 0.5 if horse else 1, 4 if horse else 2)
            names += [name] * run
        first = data["sprites"][book["frames"][0][0]]
        # Where the pivot is in the picture, from 0 to 1 right and down.
        pivot = [(first["custom"][i] - first["uv"][i]) / first["size"][i] for i in (0, 1)]
        if "CENTER_CENTER" in first["pivot"]:
            pivot = [0.5, 0.5]
        elif "BOTTOM_CENTER" in first["pivot"]:
            pivot = [0.5, 1]
        animations[base(path)] = {"fps": book["fps"], "size": first["size"], "pivot": pivot, "frames": names}

    props = [
        job("/Game/AmmoDrop/Parachute_Sprite", "parachute", 1, 2),
        job("/Game/AmmoDrop/AmmoCrate_Sprite", "crate", 1, 2),
        job("/Game/Horses/Sprites/crosshair_Sprite", "crosshair", 0.5, 4),
    ]
    props += [job(sprite, f"organ-{i}", 1, 2) for i, (sprite, _) in enumerate(data["flipbooks"]["/Game/Gore/Guts"]["frames"])]
    blood = data["textures"]["/Game/Gore/T_Blood"]
    cw, ch = blood["w"] // 2, blood["h"] // 2
    props += [(f"blood-{i}", os.path.join(export, blood["file"]), [i % 2 * cw, i // 2 * ch, cw, ch], 1, 4) for i in range(4)]

    masks, blob = {}, bytearray()
    with cf.ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
        others = [pool.submit(build_scenery, countryside), pool.submit(build_tone_curve), pool.submit(build_sounds, export)]
        build_atlas(pool, "horses", list(horses.values()), masks, blob)
        build_atlas(pool, "critters", list(critters.values()), masks, blob)
        build_atlas(pool, "props", props, masks, blob, lossless=True)
        for other in others:
            other.result()
    with open(os.path.join(OUT, "hitmasks.bin"), "wb") as f:
        f.write(blob)
    with open(os.path.join(OUT, "art.json"), "w") as f:
        json.dump({"animations": animations, "masks": masks}, f, separators=(",", ":"))
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f"{len(os.listdir(OUT))} files, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
