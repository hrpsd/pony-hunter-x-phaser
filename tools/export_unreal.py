"""Exports every picture, sound, flipbook and sprite the game uses. Reads the project, writes only to PH_OUT."""
import json, os, time, traceback
import unreal

OUT = os.environ["PH_OUT"].replace("\\", "/")
t0 = time.time()
data = {"flipbooks": {}, "sprites": {}, "textures": {}, "defaults": {}, "errors": []}
registry = unreal.AssetRegistryHelpers.get_asset_registry()
unreal.SystemLibrary.collect_garbage()


def v2(v):
    return [v.x, v.y]


def run_export(asset, path, exporter=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    task = unreal.AssetExportTask()
    task.set_editor_property("object", asset)
    task.set_editor_property("filename", path)
    task.set_editor_property("automated", True)
    task.set_editor_property("prompt", False)
    task.set_editor_property("replace_identical", True)
    if exporter:
        task.set_editor_property("exporter", exporter)
    if not unreal.Exporter.run_asset_export_task(task):
        data["errors"].append("export " + path)


def add_sprite(sprite):
    name = sprite.get_path_name().split(".")[0]
    if name in data["sprites"]:
        return name
    texture = sprite.get_editor_property("source_texture")
    tex = texture.get_path_name().split(".")[0]
    data["sprites"][name] = {
        "texture": tex,
        "uv": v2(sprite.get_editor_property("source_uv")),
        "size": v2(sprite.get_editor_property("source_dimension")),
        "pivot": str(sprite.get_editor_property("pivot_mode")),
        "custom": v2(sprite.get_editor_property("custom_pivot_point")),
        "ppu": sprite.get_editor_property("pixels_per_unreal_unit"),
        "rotated": sprite.get_editor_property("rotated_in_source_image"),
    }
    data["textures"].setdefault(tex, None)
    return name


try:
    for a in registry.get_assets_by_path("/Game", recursive=True):
        cls = str(a.asset_class_path.asset_name)
        path = str(a.package_name)
        if cls == "PaperFlipbook":
            fb = a.get_asset()
            frames = []
            for kf in fb.get_editor_property("key_frames"):
                sp = kf.get_editor_property("sprite")
                frames.append([add_sprite(sp) if sp else None, kf.get_editor_property("frame_run")])
            data["flipbooks"][path] = {"fps": fb.get_editor_property("frames_per_second"), "frames": frames}
        elif cls == "PaperSprite":
            add_sprite(a.get_asset())
        elif cls == "Texture2D":
            data["textures"].setdefault(path, None)
        elif cls == "SoundWave":
            run_export(a.get_asset(), OUT + "/sounds/" + path.split("/")[-1] + ".wav")
        elif cls == "Material":
            run_export(a.get_asset(), OUT + "/material/" + path.split("/")[-1] + ".t3d", unreal.ObjectExporterT3D())
except Exception:
    data["errors"].append(traceback.format_exc())

wanted = {
    "/Game/Blueprints/BP_Horse": ["flipbooks", "walkSpeed", "jumperShare", "jumpInterval"],
    "/Game/Blueprints/BP_HuntingGameMode": ["AmbienceVolume", "MissEchoVolume", "MissEchoDelay", "RoundSeconds", "NumWaves", "MagazineSize", "ReloadSeconds", "AmmoDropSize", "AmmoDropInterval", "CritterScale", "CritterInterval", "BasePoints", "GutsPoints", "GoldenPenalty", "HitsPerComboStep", "MaxComboMultiplier", "BPHorse"],
    "/Game/Blueprints/BP_HuntingPlayerController": ["rifleSound"],
}
for path, names in wanted.items():
    try:
        cdo = unreal.get_default_object(unreal.EditorAssetLibrary.load_blueprint_class(path))
        d = data["defaults"][path] = {}
        for n in names:
            try:
                value = cdo.get_editor_property(n)
                if isinstance(value, unreal.Array):
                    d[n] = [x.get_path_name() if x else None for x in value]
                elif isinstance(value, unreal.Object):
                    d[n] = value.get_path_name()
                elif isinstance(value, unreal.Vector2D):
                    d[n] = v2(value)
                else:
                    d[n] = value if isinstance(value, (int, float, bool)) else str(value)
            except Exception as e:
                d[n] = "ERR " + str(e)[:200]
    except Exception:
        data["errors"].append(traceback.format_exc())

exporter = unreal.TextureExporterPNG()
for path in list(data["textures"]):
    try:
        tex = unreal.load_asset(path)
        file = "textures" + path[len("/Game"):] + ".png"
        run_export(tex, OUT + "/" + file, exporter)
        data["textures"][path] = {"file": file, "w": tex.blueprint_get_size_x(), "h": tex.blueprint_get_size_y(), "srgb": tex.get_editor_property("srgb")}
    except Exception:
        data["errors"].append(path + " " + traceback.format_exc())
with open(OUT + "/export.json", "w", encoding="utf-8") as f:
    json.dump(data, f)
unreal.log("EXPORT DONE %.1fs" % (time.time() - t0))
