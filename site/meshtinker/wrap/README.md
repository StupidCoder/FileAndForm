# Alpha wrapping in MeshTinker

This browser module builds on Alec Jacobson's MIT-licensed [alpha-wrap](https://github.com/alecjacobson/alpha-wrap) implementation and Jonathan Shewchuk's public-domain geometric predicates. The license is distributed at `/meshtinker/alpha-wrap-LICENSE.txt`. The build script pins both upstream revisions.

With Emscripten 4.0.16 on the path, run `python3 scripts/build-mesh-wrap.py` from the repository root to regenerate the JavaScript loader and WebAssembly binary. Only the bridge and generated browser assets are stored here. MeshTinker computes wraps in its existing worker using the user's local geometry.
