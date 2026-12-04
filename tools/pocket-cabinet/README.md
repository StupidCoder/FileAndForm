# Pocket Cabinet decoder

Pocket Cabinet reads game images through a browser worker. TypeScript checks
the image format and indexes its filesystem. Go reads only the archive ranges
it needs and writes an in-memory GLB with embedded textures and named skeletal
animation clips. The shared viewer previews the file and the download returns
the original GLB bytes.

The initial profile was verified with the European Captain Toad Treasure
Tracker CCI from RetroReverse. It exposes Captain Toad, Toadette, Goal Star,
Boo, and Magikoopa with selected skeletal clips. The reader identifies the
decrypted NCSD cartridge by product code and locates archives through RomFS.
The exporter bakes a stable set of variant meshes and material colors. GLBs
capture skeletal motion and omit visibility and material tracks and effect
cards for glow and sparkles.

The Jak & Daxter profile was verified with RetroReverse's US PS2 image of
The Precursor Legacy (SCUS-97124). Its ISO 9660 reader detects the sector
layout from the Primary Volume Descriptor and identifies the game with the
boot configuration. The Go decoder reads DGO and CGO models, texture pages,
and resident and STR-spooled animations for Jak, Daxter, Gol, and Maia. It
preserves the base textures and animated skeletal poses. Reflection passes,
gameplay effects, and cutscene positioning are outside the standalone GLBs.

The Super Mario 64 DS profile was verified with RetroReverse's European
ASMP cartridge. It includes Mario, Luigi, Wario, Yoshi, Toad, Goomba, and
Whomp. The browser reads the cartridge's Nitro filesystem and its named
player archive, then the converter attaches each playable character's
head to the face joint of the body rig. GLBs include the original textures
and selected skeletal clips. Yoshi uses the closed-mouth head.

The repository contains the decoder and UI. The user's game images supply
the models, textures, and animations at runtime. Supporting a new game adds
a title detector, a converter, and a collection with three discovery hints
in `site/pocket-cabinet/games.ts`.

The format readers, texture and skinning code, and GLB writer come from
RetroReverse revision `4260a49c3099ff3a5beac10d776a57cb5fc9e529`. Sources
include `tools/platform/n3ds`, `tools/platform/nds`, `tools/platform/ps2` GS texture
routines, `tools/lib/glb`, and the games' `extract` packages and `cmd/webexport`
commands. The browser build uses a bounded archive reader and assembles the
GLB in memory. The Go runtime license is in
`public/pocket-cabinet/GO-LICENSE.txt`.

From the repository root, rebuild the checked-in WebAssembly and matching
Go runtime with `sh tools/pocket-cabinet/build.sh`. Vite hashes the binary
and the worker loads it on demand, so the standard npm build works without
a Go installation. The decoder uses Go 1.23.6 for reproducible builds.

To test with local images, run the production preview on port 4185 and set
`POCKET_CABINET_TEST_CARTRIDGE`, `POCKET_CABINET_TEST_JAK_DISC`, or
`POCKET_CABINET_TEST_MARIO_DS` to the appropriate paths before running `npm run pocket-cabinet:test:browser`.
The basic browser test also runs without an image to check random hints,
unrestricted file selection, encrypted cartridges, and incomplete inputs.
The full test checks the shared 3D preview, animation scrubbing, embedded
textures, reimport in ChromaCarve, and desktop and mobile layouts.
