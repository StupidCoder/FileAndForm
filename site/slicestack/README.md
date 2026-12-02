# SliceStack

Open [SliceStack](https://fileandform.app/slicestack/) from the File & Form
landing page. Import a GLB, STL, OBJ, or a bundled sample. The shared model
dialog lets you orbit the model, select a GLB pose, attach OBJ materials,
and optionally smooth the posed surface.

1. **Model** sets the longest side, measured stock thickness, and slicing
   direction. The preview shows the sampling planes and the estimated layer
   count. Orbiting the preview leaves the cutting orientation intact.
2. **Stack** lets you switch between the source and the stock at the same
   scale. Scrub the layers from the bottom up or spread them apart. Select a
   slab or piece to inspect its cross-section, assembly contacts, and optional
   hidden markings. SliceStack tries local contour repair when exact slicing
   fails. Unresolved slots stay open and have amber markers. Select a marker
   to inspect the failed contours. Scroll or pinch to zoom, drag to pan, and
   use **Fit** to restore the full view. Select a red frame to center and zoom
   in on a branching junction or open end. When a repair is available, preview
   and apply it to that layer. SliceStack can trim a short dead-end branch
   when the remaining contours can form a valid section. Per-layer repairs
   can be undone from the cross-section.
3. **Cut layout** packs verified pieces onto the stock dimensions you specify.
   Set margin and part spacing, and open the grain and kerf settings when
   needed. Select a cut piece to locate it in Stack. Export the entire ZIP
   with SVGs, a printable assembly guide, and job settings, or download a
   single sheet. SVGs list blue marking paths before red cutting paths.
   Verify operation order and import scale in the laser software.

The current model, its attached material files, pose, and setup are saved in
this browser on the File & Form origin. To open a model from the old hosted
slicing workspace, open the original model and its material files in SliceStack.
The bundled samples are shared with the other tools.

## Verification

Run `npm test` from the repository root for the slicing, assembly, packing,
exports and browser-storage unit tests. Run `npm run build` and
`npm run preview -- --port 4184`, then `npm run slicestack:test:browser`
with Chrome installed.

Set `SLICES_CAPTAIN_TOAD_GLB` to a local copy of the Captain Toad model to
include the optional single-layer repair regression in both suites. The
model is external to this repository.

## Source and licenses

The slicing workspace was extracted from
[ChromaCarve](https://github.com/StupidCoder/ChromaCarve/tree/bb52c49).
Copyright © 2026 Dennis Harms. See [GPL-2.0](../../public/cutcharm/LICENSE.txt)
and the [shared third-party notices](../../public/cutcharm/THIRD-PARTY-NOTICES.txt).
