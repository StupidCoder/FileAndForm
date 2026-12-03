# Pocket Cabinet decoder

Pocket Cabinet reads game images through a browser worker. The TypeScript
cartridge reader checks the NCSD and plaintext NCCH headers, indexes the
RomFS object archives, and reads only the archive ranges the Go decoder
requests. The decoder writes an in-memory GLB with embedded textures, bones,
and named skeletal animation clips. The preview shares File & Form's model
viewer and the download hands back the original GLB bytes.

The initial profile was verified with the European Captain Toad Treasure
Tracker CCI from RetroReverse. It exposes Captain Toad, Toadette, Goal Star,
Boo, and Magikoopa with selected skeletal clips. The exporter bakes a stable
set of variant meshes and material colors. GLBs capture skeletal motion and omit
visibility and material tracks and effect cards for glow and sparkles. The browser accepts the
decrypted NCSD cartridge format and identifies the title by product code.
The repository contains the decoder and UI. The cartridge supplies the models,
textures, and animations at runtime.

The BCH, archive, texture, skinning, and GLB code comes from RetroReverse
revision `4260a49c3099ff3a5beac10d776a57cb5fc9e529`. Its source directories
are `tools/platform/n3ds`, `tools/lib/glb`, and the Captain Toad
`extract/cmd/webexport` command. This copy keeps the asset-reading subset,
uses a bounded archive reader, and assembles the GLB in memory. The Go
runtime uses the license in `public/pocket-cabinet/GO-LICENSE.txt`.

From the repository root, rebuild the checked-in WebAssembly and matching
Go runtime with `sh tools/pocket-cabinet/build.sh`. Vite hashes the binary
and the worker loads it on demand, so the standard npm build works without
a Go installation. The decoder uses Go 1.23.6 for reproducible builds.

To test with a local cartridge, run the production preview on port 4185 and
set `POCKET_CABINET_TEST_CARTRIDGE` to the path of a decrypted cartridge
image before running `npm run pocket-cabinet:test:browser`. The basic
browser test also runs without a local image to check unsupported, encrypted,
and incomplete inputs. Successful tests also check the shared 3D preview,
animation scrubbing, embedded textures, reimport in ChromaCarve, and desktop
and mobile layouts.
