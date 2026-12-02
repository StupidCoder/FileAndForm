# ChromaCarve

ChromaCarve generates a 16-bit grayscale depth PNG and an 8-bit RGBA color PNG
for UV printing and CNC carving. Set the physical size in **Project** and the
pixel density in **Export**. The map dimensions are in pixels. Set the depth
and physical scale in the fabrication software.

- **Foreground** uses a posed GLB, OBJ, STL, sample, or procedural primitive.
  Orbit the model and set its scale and roll. Choose bas-relief for gradient
  compression or pure depth for an orthographic height map.
- **Background** can be a bitmap, a tiled model, or a solid or procedural fill.
- **Frame** uses an editable spline for the border's cross-section.
- **Preview maps** shows the color and depth images alongside the 3D relief.
  The preview depth and resolution controls affect the preview only.

All processing takes place in the browser. The relief renderer needs WebGL 2
with floating-point color buffers. The shared model importer supports
animation scrubbing, normal-guided subdivision, and local MTL and texture
files for OBJ. The source viewport in the import dialog uses the shared model
lighting. The editor preview and export apply ChromaCarve's own material,
lighting, and relief settings.

## Projects from the standalone editor

Use **Open** to load an existing ChromaCarve settings JSON. The JSON references
uploaded images and models by filename. Open those files again with their
original names to restore them. Saved names of built-in models resolve to the
corresponding GLBs in the shared sample library.

This editor is the relief workspace from
[ChromaCarve](https://github.com/StupidCoder/ChromaCarve/tree/bb52c49).
Its slicing workspace is available as [SliceStack](../slicestack/README.md).

## Local verification

From the repository root, run `npm run build` and
`npm run preview -- --port 4184`. In another terminal run
`npm run chromacarve:test:browser` with Chrome installed. Run `npm test`
for the relief solver, model pose, subdivision, and suite geometry tests.

## License and credits

Copyright © 2026 Dennis Harms. See [GPL-2.0](../../public/cutcharm/LICENSE.txt)
and [third-party notices](../../public/chromacarve/THIRD-PARTY-NOTICES.txt).

The figured wood algorithm is an independent reimplementation of the technique
in dean_the_coder’s [Procedural Wood](https://www.shadertoy.com/view/mdy3R1).
The original shader is licensed CC BY-NC-SA 3.0. ChromaCarve uses its own
noise primitives and code for that technique.
