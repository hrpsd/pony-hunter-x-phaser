# Pony Hunter X for the web

[Pony Hunter X](https://github.com/hrpsd/Pony-Hunter-X), an Unreal Engine game, ported to [Phaser 4](https://phaser.io) and TypeScript. It runs in any browser with WebGL.

## Run it

Needs [Node.js](https://nodejs.org) 22 or later.

```
npm install
npm run dev        # then open the address it prints
npm run build      # writes the site to dist/
```

`dist/` is a plain static site: a web server can serve it from any folder. It does not work when `index.html` is opened
straight from the disk.

The built game only runs on `fartingponies.com` and `dancingponies.fr`; anywhere else, it shows a link to the game
instead. The list is in `src/domainLock.ts`. This goes for `npm run preview` too, as it serves `dist/` on localhost. The
development server has no such lock.

The picture and address that a shared link shows (Open Graph) need the full address of the game: set it in `.env`, then
build again. The picture is `public/thumbnail.jpg`.

## Controls

| | |
|---|---|
| Move, left click | Aim, fire |
| Right click or R | Reload |
| Alt+Enter | Full screen |
| Escape | Back to the start screen (the Unreal game quits) |
| G-O-R-E, typed | Gore mode on or off, during a round |

On phones and tablets, a tap on the start screen opens the game full screen and on its side. iPhones do not let a page do
that: there, add the game to the home screen and open it from its icon.

The start screen has a button for the casual mode and one for the gore mode. The gore mode first asks whether the player
is over 18, once per visit, however it is turned on. Add `?gore` to the address to go straight to that question:
`https://fartingponies.com/pony-hunter-x/?gore`

Unlike the Unreal game, this one has no golden ponies.

## Where things are

| | |
|---|---|
| `src/Round.ts` | The rules: time, waves, ammunition, score, combo |
| `src/scenes/Hunt.ts` | What comes by, and what the shots do (`HuntingGameMode`, `MyPlayerController`) |
| `src/scenes/Hud.ts` | Everything drawn over the field (`HuntingHUD`, `FrameRateHUD`) |
| `src/world/` | The field, horses, critters, ammo drops and gore |
| `src/render/` | Unreal's tone curve as a camera filter, and the mesh of torn pieces |
| `src/sounds.ts` | The sounds that the game makes up in code |
| `public/assets/` | Pictures, sounds and hit masks, made by `tools/` out of the Unreal project, but for the buzzer |

Positions are in units of the field, with x to the right and z up: the view is 3000 of them wide.

## Rebuild the assets

Only needed when the art or the scenery of the Unreal project changes. This folder must then be inside that of the
[Unreal project](https://github.com/hrpsd/Pony-Hunter-X), as `Phaser`. From this folder, in PowerShell, with `$out` a
folder for the temporary files:

1. Export the pictures and sounds. This only reads the project.

   ```
   $env:PH_OUT = "$out\export"
   & "<UE_5.9>\Engine\Binaries\Win64\UnrealEditor-Cmd.exe" "$(Resolve-Path ..\PonyHunter2.uproject)" -run=pythonscript "-script=$(Resolve-Path tools\export_unreal.py)" -EnablePlugins=PythonScriptPlugin -unattended -nullrhi -nosplash -nosound
   ```

2. Paint the scenery with the game's own code, from a Visual Studio developer prompt.

   ```
   mkdir "$out\countryside"
   cl /std:c++20 /O2 /EHsc /D_CRT_SECURE_NO_WARNINGS /I..\Source\PonyHunter2\Private tools\render_countryside.cpp ..\Source\PonyHunter2\Private\CountrysidePainter.cpp "/Fo$out\\" "/Fe$out\render.exe"
   & "$out\render.exe" "$out\countryside"
   ```

3. Pack it all. Needs Python with Pillow and numpy, and ffmpeg.

   ```
   python tools/pack_assets.py "$out\export" "$out\countryside"
   ```

   `tonecurve.png`, the colours that Unreal gives the scene, stays as it is: the code that works it out,
   `tools/tonecurve.py`, follows the shaders of Unreal Engine and is not in this repository.

## License

AGPL-3.0-or-later, as the Unreal game: see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
Phaser is under the MIT license, and the Roboto font under the SIL Open Font License. The buzzer, `wrong`, is
[Wrong Answer](https://freesound.org/s/648462/) by -Andreas on Freesound, under CC0, shortened.
