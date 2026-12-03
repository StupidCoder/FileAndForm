# ChromaCarve

ChromaCarve generates a 16-bit grayscale depth PNG and an 8-bit RGBA color PNG
for UV printing and CNC carving.

- In **Design**, enter the physical dimensions under **Relief size**. Select
  **Foreground**, **Background**, or **Frame** to see its settings while the
  relief stays visible. Foreground accepts a posed GLB, OBJ, STL, sample, or
  procedural primitive. Background can use a bitmap, tiled model, or material
  preset. Enable Frame to edit its cross-section and material.
- Use **Select 3D model** to open a file, choose a sample, or configure a
  procedural model. The same button reopens the current selection so you can
  adjust its pose or smoothing. Set its scale and roll under **Pose and placement**
  for the foreground or **Pose and tiling** for a tiled background.
- After choosing a source, open **Depth and relief** or **Color and material**
  to refine it. For the foreground, choose bas-relief
  for gradient compression or pure depth for an orthographic height map.
  Choose **Model colors** for a foreground model with its own colors, or
  choose a material preset and open **Customize material** for its texture
  settings.
- In **Output**, compare the depth and color maps, set the pixel density,
  and download the PNGs. Adjust the display under **Preview settings** in
  the 3D view. Set the physical size and cutting or printing depth in the
  fabrication software.

All processing takes place in the browser. The relief renderer needs WebGL 2
with floating-point color buffers. The shared model importer supports
animation scrubbing, normal-guided subdivision, and local MTL and texture
files for OBJ. The source viewport in the import dialog uses the shared model
lighting. The editor preview and export apply ChromaCarve's own material,
lighting, and relief settings.

## Working copy and project files

ChromaCarve reopens the last working copy in the same browser, including local
models, OBJ material and texture files, and background images. This working
copy is separate from the settings JSON downloaded with **Save project**.

Use **Open** to load an existing ChromaCarve settings JSON. The JSON references
uploaded images and models. Keep the original source files to restore that
project in another browser. Saved names of built-in models resolve to the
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
