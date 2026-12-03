# SliceStack

Open [SliceStack](https://fileandform.app/slicestack/) from the File & Form
landing page. Click **Select 3D model** to open a GLB, STL, OBJ, bundled
sample, or procedural model. The same button reopens the current selection
for adjusting the pose, geometry smoothing, OBJ materials, or procedural
parameters before slicing.

1. **Model** sets the longest side, measured stock thickness, and slicing
   direction. The preview shows the sampling planes and the estimated layer
   count. Orbiting the preview leaves the cutting orientation intact.
2. **Slice** lets you switch between the source and the stock at the same
   scale. Scrub the layers from the bottom up or spread them apart. Select a
   slab or piece to inspect its cross-section. SliceStack tries local contour repair when exact slicing
   fails. Unresolved slots stay open and have amber markers. Select a marker
   to inspect the failed contours. Scroll or pinch to zoom, drag to pan, and
   use **Fit** to restore the full view. Each layer opens fitted. Select a red
   frame to zoom to a branching junction or open end. When available, preview
   and apply a repair to trim a short dead-end branch or separate closed
   outlines that touch at a point. Each repair can be undone from that layer.

   **Minimum cut feature** filters the material contours before assembly and
   export. The 0.5 mm default removes slender spikes and pieces that cannot
   contain a disk of that diameter. It can round sharp tips or split thin necks.
   Set it to 0 to disable filtering, or use **Show outline before width filter**
   to compare. SliceStack applies it to repaired contours as well.
3. **Stack** shows an assembly order with one piece per step. Scrub or use
   the step buttons to see each addition and its overlap with pieces already
   in place. The order follows glue faces and can build downward from a joint
   to reach a hanging limb. Review small glue areas, narrow pieces and
   disconnected groups using the issue buttons. You can skip pieces and
   restore them. The printable guide uses the same order.
4. **Cut layout** packs verified pieces onto the stock dimensions you specify.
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
