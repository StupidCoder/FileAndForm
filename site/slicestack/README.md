# SliceStack

Open [SliceStack](https://fileandform.app/slicestack/) from the File & Form
landing page. Import a GLB, STL, OBJ, or a bundled sample. The shared model
dialog lets you orbit the model, select a GLB pose, attach OBJ material files,
and optionally subdivide the posed surface. Set the longest side and measure
the thickness of the stock. For the original mesh, leave smoothing off.

- **Compare** shows the source and the actual stacked cross-sections at the
  same scale. The physical setup sets model rotation and sampling-plane offset.
- **Cross-sections** shows the pieces and holes per layer, including errors.
  The optional repair mode joins nearby seams and handles supported open
  patches. Inspect the repaired contours before cutting.
- **Assembly** analyzes contact between adjacent layers and supports manual
  omissions and an exploded view.
- **Markings** previews hidden piece numbers and alignment guides.
- **Sheets** arranges retained pieces for the specified sheet size, spacing,
  rotation, and kerf. Download a millimetre SVG, the printable assembly guide,
  or a ZIP with both and the job settings. SVGs list blue marking paths before
  red cutting paths. Verify operation order and import scale in the laser software.

The current model, its attached material files, pose, and setup are saved in
this browser on the File & Form origin. To open a model from the old hosted
slicing workspace, open the original model and its material files in SliceStack.
The bundled samples are shared with the other tools.

## Verification

Run `npm test` from the repository root for the slicing, assembly, packing,
exports and browser-storage unit tests. Run `npm run build` and
`npm run preview -- --port 4184`, then `npm run slicestack:test:browser`
with Chrome installed.

The optional mesh repair regression reads a user-supplied local file
via `SLICES_CAPTAIN_TOAD_GLB`. The fixture is external to this repository.

## Source and licenses

The slicing workspace was extracted from
[ChromaCarve](https://github.com/StupidCoder/ChromaCarve/tree/bb52c49).
Copyright © 2026 Dennis Harms. See [GPL-2.0](../../public/cutcharm/LICENSE.txt)
and the [shared third-party notices](../../public/cutcharm/THIRD-PARTY-NOTICES.txt).
