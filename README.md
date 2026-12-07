# File & Form

File & Form is a browser-based workbench for turning artwork and 3D models into
pieces you can make with a laser cutter, UV printer, CNC mill, or 3D printer.

[CutCharm](https://fileandform.app/cutcharm/), formerly Playground’s Ornament Studio,
[ChromaCarve](https://fileandform.app/chromacarve/),
[SliceStack](https://fileandform.app/slicestack/),
[InlayFit](https://fileandform.app/inlayfit/),
[MeshTinker](https://fileandform.app/meshtinker/), and [PanelCraft](https://fileandform.app/panelcraft/) are available from the landing page.
InlayFit and MeshTinker are interactive prototypes.

## Develop locally

```sh
npm ci
npm run dev -- --port 4184
```

Open [the local preview](http://localhost:4184/). Run `npm test` for the
geometry and tracing tests and `npm run build` for the production bundle.
The editor READMEs cover browser verification for
[CutCharm](site/cutcharm/README.md), [ChromaCarve](site/chromacarve/README.md),
[SliceStack](site/slicestack/README.md), and [InlayFit](site/inlayfit/README.md).
The [MeshTinker workflow](#meshtinker) includes its browser test command.
The [artwork prompts](docs/artwork.md) describe the tool cards.

## Hosting

[File & Form](https://fileandform.app/) is hosted on Cloudflare Pages.
The `fileandform` project deploys pushes to `main` from
`StupidCoder/FileAndForm` using `npm run build` and the `dist` directory.
The same deployment is available at [fileandform.pages.dev](https://fileandform.pages.dev/).

## Tools

| Tool | What it makes |
| --- | --- |
| **ChromaCarve** | Colored reliefs for 3D UV printing or CNC carving. The name reflects the two parts of the result, its color and its sculpted surface. |
| **CutCharm** | Laser-cut ornaments with openwork, scoring, and optional stacked material layers. This brings the existing Ornament Studio into the suite. |
| **SliceStack** | Flat profiles cut from a 3D model and stacked to assemble the original form. This is the standalone ChromaCarve project’s former slicing workspace. |
| **InlayFit** | Artwork made from fitted pieces of wood, veneer, or acrylic. Export laser inserts and matching openings, or laser inserts and boundaries for CNC pockets. |
| **MeshTinker** | Pose rigged models, prepare closed meshes, and split parts with alignment connectors for 3D printing. |
| **PanelCraft** | Design sheet assemblies in four synchronized views, check placeholder clearance, and export SVG layers by stock and thickness. |

## PanelCraft

PanelCraft opens in **Construction**. In an empty project, choose **Add base shape…** to create the first panel.
The three icon buttons above **Scene parts** add a part, a sub-assembly, or a layered panel.
Expand an assembly in the tree to browse its contents. Double-click it in the tree or a 3D view to edit its members.
Select a part elsewhere in the tree to switch editing scope. Moving an assembly in its enclosing workspace moves its contents together.

**New sub-assembly** opens an independent workspace at the current level. Parts on its mounting plane can
stand upright with tabs or lie flat. In the enclosing workspace, **Mount assembly on** assigns the real panel
that receives those tabs. **Enclosing assembly** moves a module into a different group and releases its former
mount. **Group mounted branch** wraps an existing part and its attached components in place. Drag parts across their support in
any viewport, or enter face coordinates and a rotation. Choose **Pick supporting
face** to attach the selected part to another panel. **Explode joints** separates
the parts along their insertion directions. The layout selector switches between
four views and a single orbit, top, front, or side view. Each pane also has a
maximize button. Phones start in the orbit view.

Select a side wall and choose its opposite under **Shelf between walls**. The shelf spans their facing surfaces
and generates two tabs and matching slots at each end. Adjust its height to move the shelf, slots, and mounted
placeholders together. Box and cylinder placeholders take part in clearance checks and are omitted from cut sheets.

Double-click a placeholder in the parts tree or its enclosing assembly’s viewport to open its top-view sketch.
Add box and cylinder primitives, drag them in the sketch, and enter their elevation and dimensions. In the
nested cabinet example, the hard drive and its USB plug move as one placeholder and both participate in
clearance checks. Choose **Done** to return.

In the main board sketch, click **Place hole** and click its center, drag an existing center, or select holes
and press Delete. Select two centers in order and choose **Add dimension**. Drag the dimension label to
position it, or double-click it to set the spacing while keeping the first center fixed. Dimensions stay
with the saved placeholder and appear while editing its sketch.

Select **Main board** in the electronics module to edit its **Mounting holes**. The placeholder editor numbers the
centers, with X and Y measured in millimetres from the middle of the board. **Cut screw holes in support**
places matching cuts in the supporting panel. The panel hole diameter can be set independently, and moving
the board moves those cuts. Other box placeholders can start with **Add four mounting holes**.

Choose **New layered panel** to start a stack, or select a fabricated panel and choose **Build layers on
this panel** to use it as the backing plate with its existing attachments. Open the assembly to edit the
layers. Use **Layer order (back to front)** to select, add, remove, or reorder sheets in front of the backing
plate. In **Construction**, set each sheet’s stock and thickness. Edit the **Shared screw pattern** once for the whole
assembly and choose round, hexagonal, or omitted screw holes per layer. Screw coordinates are in millimetres from the original backing panel center.

In **Design**, choose a panel. Its shape list starts with the panel outline as an additive shape.
Click a row’s +, −, or pen button to cycle through adding material, subtracting it, and scoring. Drag rows
to change their order. For a bridged hole, subtract a circle and place an additive rectangle after it.
Select a shape on the canvas or in the list to see its properties. Drag the shape to move it, a corner
to scale proportionally, a side handle to change one dimension, or the round handle to rotate it. Use
**Edit points** to move anchors or turn a corner into a smooth point and drag its Bézier handles. For an
open scored curve, choose **Score outline** while drawing and then **Finish open line**.

In **Construction**, select a support and choose **Add glued shape**, or change an existing panel’s mounting to
**Glue to face**. Its outline scores the selected face of the support. Turn off **Score glue outline on support**
for an unmarked glue joint. Select a cylinder placeholder and choose **Add retaining ring** for a fitted
ring with a 0.5 mm radial gap and 3 mm rim. In the nested cabinet, **Speaker module** contains the speaker shelf, its two glued rings, and both speaker placeholders. Moving the module carries all five pieces and updates the slots on both cabinet walls. **Lay flat (no joint)** also places a part against its support, for example a loose insert, and produces no glue guide.

A placeholder can also score its projected footprint as an outline or a 4 mm crosshatch on its support.
In Design, add a score label or arrow to a fabricated panel. Drag the strokes to position the mark, or enter
coordinates, rotation, and size. Labels use single-stroke A–Z lettering, digits, spaces, periods and hyphens.
The main SVG groups blue front scores and red cuts by stock. When a panel has back scores, export the mirrored
back-score SVG as well. Keep both jobs registered to the same page, score the back first, then flip the stock
left to right about the page center for the front pass.

Select a panel and expand **Veneer** at the bottom of the Construction sidebar. Hover over **Edit front** or
**Edit back** to highlight the face, then click to design it in InlayFit. Apply the design to preview it on the assembly.
Export the veneer SVG from InlayFit.

In **Cut layout**, set the stock size to arrange the parts on sheets by material and thickness. Export a page as
a full-size SVG or download all pages together. Use **Split panel…** when an individual panel exceeds the stock size.

Run `npm run panelcraft:test:browser -- http://127.0.0.1:4184` against a running
preview to exercise both viewport layouts, placement, project files and export.

## Landing page

Open File & Form to six large title cards. Each card pairs the tool’s name with
AI-generated artwork that shows a finished piece and makes the fabrication
method visible. Use a consistent workshop setting, materials, and lighting
across the images.

- **ChromaCarve** shows a brightly colored relief under grazing light that
  reveals the depth.
- **CutCharm** shows a backlit plywood ornament with branching scrollwork and
  crisp cut edges.
- **SliceStack** shows an assembled sculpture with several slices lifted to
  reveal how they stack.
- **InlayFit** shows a flush walnut-and-maple picture with clean seams and
  clearly visible grain.
- **MeshTinker** shows a split 3D-printed fox with the alignment pins and sockets exposed.

## InlayFit

InlayFit starts with an editable maple, walnut, and cherry sample.
Build a design from procedural shapes or import SVG, a traced bitmap, a pose
from a 3D model, or a glyph. Assign materials, rotate the grain, and place the
inserts on procedural or photographed stock. Fit Test exports one opening and
six numbered inserts, and saves your chosen fit alongside the stock and machine
settings. Cut layout exports matching laser or CNC geometry and a JSON
settings summary. See the [InlayFit README](site/inlayfit/README.md) for the
workflow and prototype limits.

## TrueType glyph import

CutCharm and InlayFit turn text into vector shapes. The outlines preserve
enclosed openings such as the middle of an O. ChromaCarve and SliceStack could
later extrude the same outlines to create 3D models for reliefs or slicing.

## MeshTinker

1. **Load & Pose** opens the shared model selector. Pick an animation frame
   there, then rotate individual joints on the model or with the sliders.
   Reset or undo individual edits and mirror named left and right joints.
2. **Prepare** checks the placed mesh for topology problems. **Mesh condition** opens by default and shows the diagnostics and the **Repair for printing** button. Automatic repair patches small folds in place. For larger joint intersections it can splice a rebuilt surface into just the affected regions, keeping the surrounding triangles and their texture coordinates.
   For individual fixes, open **Manual repair**. **Inspect problems** highlights open edges, face direction conflicts, branching
   edges, and self-intersections. Select a group to zoom in. Preview an
   intersection repair before applying it. Small crossing regions can be
   repaired locally. Overlapping closed solids can be joined, and a checked
   surface rebuild is available for more extensive intersections. Correct face directions or fill individual
   closed openings to keep the original surfaces and textures. Each patch triangle
   samples a single material and texture island from the opening's rim.
   **Solidify** previews thickness on an open sheet and carries each boundary
   edge's material, UVs and vertex colors onto the new rim. It can also join the
   sheet to overlapping closed solids. A patch can overlap a separate closed
   shell while keeping the parts separate. Prepare also offers simplification and four-way subdivision.
   When a simplification would damage a closed solid, the simplifier pins nearby vertices
   and retries on the rest of the model. Simplify and Repair for printing show the current
   stage and progress within it. Compare the result with the source geometry in the original materials.
   Rebuilding and simplification project the textures from the closest
   original surfaces, so fine details near texture seams can shift. Widely separated solids can remain separate and are
   counted in the review. Use **Inspect solids** to select a separate solid
   in the preview or from the volume list. Other solids fade while a
   selection is active. In **Manual repair**, **Merge overlapping solids** uses a Boolean union to
   fuse parts that share volume, preserving materials and UVs on the remaining
   surfaces. Parts with no volume overlap stay separate. **Recalculate normals**
   smooths shading across edges within the crease angle. **Subdivide ×4** rounds the shape with Loop
   subdivision. Adjust the smoothing strength, crease angle, and open
   boundary behavior in Prepare. Each pass preserves the texture layout. On
   closed meshes, smoothing backs off where it would introduce a surface crossing.
3. **Tinker** inflates or deflates the posed, closed mesh. Adjust target volume,
   stretch resistance, and bending resistance. The preview shows the shape
   and measured volume as the solver accepts steps. A second bar tracks the current pressure step.
   Moving the target farther in the same direction continues from the latest preview, even while
   it is running. Moving back toward 100% or changing the material settings starts a fresh preview.
   Pressure accounts for the surface area around each vertex so coarse panels and finely meshed
   details respond more evenly.
   Enable **Subdivide stretched faces** to add triangles as regions expand. New triangles inherit
   the original surface stretch and texture coordinates. **Keep above ground plane** lets the model
   spread sideways and upward from a floor at its starting lowest point.
   Contact constrains the local
   deformation while surfaces can still slide. If a crossing persists, the
   solver shortens the affected triangles' motion first. If it still cannot
   resolve an overlap, the preview shows the last accepted volume. Apply the result
   or reset the preview.
   Use **Repair for printing** in **Prepare** if the starting mesh is open or intersects itself.
   Subdivision in Prepare can help coarse meshes bend more smoothly.
   **Melt** starts in **Hot plate** mode. Choose **Drooping wax** to let overhangs bend into
   the air beneath them while nearby supported areas hold their shape. The first 25% softens the
   model. Above that, the feet begin to pool. **Fuse into a puddle** replaces
   submerged geometry with a flat-bottomed pool and rounds the join where the
   model emerges. Puddle spread controls how far the liquid spreads and when
   nearby pools meet. Turn off fusion to keep the separate surfaces of the
   original mesh. Melt computes the selected amount directly. Its progress bars show the
   current stage and the work completed within it. Apply the preview to use it in Cut & Connect or Export.
   **Papercraft** turns the model into coloured, flat-shaded panels. Panel size controls the level of detail.
   **Knit Skin** wraps the surface in rows of raised stitches. Stitch width and yarn diameter control the knitted texture. Both effects create geometry that carries through to STL and GLB export.
4. **Cut & Connect** caps both sides of an adjustable plane. An optional pin
   and socket have adjustable diameter, depth, position, and radial clearance.
   MeshTinker checks for material on both sides and enough wall thickness
   around the connector.
   The original surfaces retain their material and texture coordinates.
   Cut faces, pins, and sockets use a solid neutral color.
5. **Export** downloads one binary STL per cut part or a GLB containing the
   current mesh or both parts at their assembled positions. STL coordinates
   use millimetres. GLB uses metres and includes the materials and textures
   shown in the preview. The current pose is baked into the export. The
   working copy keeps the original rig and materials for further editing in
   the browser.

On a local server at port 4185, use `npm run meshtinker:test:browser`.
Set `MESHTINKER_RIG_GLB` to an optional local rigged GLB to test that asset
alongside the bundled Toy Robot. Geometry tests also run with `npm test`.
The geometry worker bundles Manifold, meshoptimizer, and three-mesh-bvh under their own
[third-party notices](public/meshtinker/THIRD-PARTY-NOTICES.txt).

## Shared code

### Design and site preferences

Use the landing page’s color and type tokens, header, footer, buttons, and dialog styles
in each editor. The reusable files live in [site/shared](site/shared). Load
`/shared/preferences.js` from [public/shared](public/shared) before the shared stylesheet and mount the header with
`mountHeader` from `header.js` and the footer with `mountFooter` from `footer.js`.
The shared footer links to the license, source repository, and GitHub issue form.

The shared header has icon buttons for fullscreen and settings. The settings
dialog holds the light and dark mode toggle and the language selector. The
theme starts with the system preference. The language starts with the first
supported browser language and falls back to
English. A user’s choices carry across tools and reloads on the same origin.

English and German are the starting languages. Keep a tool’s translated labels,
help text, accessibility labels, and messages in its own catalog. To add a
language, register its name in `preferences.js`, add the shared strings in
`header.js` and `footer.js`, and add the tool’s strings in its catalog. The landing page uses
`landing-messages.js` and keeps English defaults in the HTML.

### 3D model import dialog

Open the shared selector with **Select 3D model** in ChromaCarve, SliceStack, and MeshTinker,
or **Add shape → File → Vector from 3D model** in CutCharm and InlayFit. Choose a local GLB, STL, or
OBJ under **File**, or pick a thumbnail under **Samples** or **Procedural**.
Use the controls beside the preview to shape a procedural model. Torus-knot
windings, tube thickness, and sphere squash use sliders.
Animated GLBs offer animation and pose controls. Orient the preview by orbiting
the model and optionally smooth the mesh before applying the selection. For
OBJ, select MTL and textures with the model or attach them in the dialog.

| Tool | What happens when you apply the selection |
| --- | --- |
| **ChromaCarve** | The posed mesh and materials go to the relief renderer. Scale, roll, and relief settings remain in Design. |
| **SliceStack** | The posed mesh goes to Model Setup. Stock thickness, slicing orientation, and repairs are set there. |
| **CutCharm** | **Vectorize** shows a live vector preview. Apply the result as new cut and scoring layers. To revise a trace, select one of its layers and click **Edit 3D Model** in **Properties**. |
| **InlayFit** | Its bitmap and model trace editor produces editable silhouettes and tone regions. |
| **MeshTinker** | The source rig remains editable in Load & Pose, and Prepare works on the current posed mesh. |

The selector and its model handoff live in [site/shared](site/shared).
Reopen the same selector to adjust the active model. Projects save the sample
ID, procedural parameters, or local file reference together with pose and
smoothing settings. ChromaCarve and SliceStack keep local model files with
their browser working copy. ChromaCarve also keeps the imported background image.
CutCharm can reopen the original file to edit a local model trace after a reload.

### Bitmap import dialog

Share image loading and the side-by-side source and output previews. CutCharm
and InlayFit use the same vectorization controls and tracing engine. CutCharm
turns the result into cut and score geometry. InlayFit uses it to create
editable regions for material assignment. ChromaCarve uses the shared image loading
and dialog for background bitmaps with color adjustment controls.

### Sample models and procedural shapes

- ChromaCarve, SliceStack, CutCharm, and InlayFit share a library of bundled GLBs,
  including AI-generated, royalty-free models. Selecting a sample loads it
  on demand in the same model selector as a local file. Toy Robot includes
  Walking and Waving animations. Oscar statue and Cat Sculpture include
  embedded textures. Oscar uses a 50,000-triangle mesh.
- The **Procedural** tab includes Rosette, Twisted Loft, Terrain Tile, Spiral
  Shell, and Gyroid. Set the loft wall thickness to zero for a solid profile.
  Terrain Tile's seed reproduces the same landscape. CutCharm and InlayFit
  can vectorize a model after you adjust its parameters and viewing angle.
- CutCharm and InlayFit share **Add shape**. Use **File** for SVGs, bitmaps or
  3D models. **Procedural** previews the same shape generators in both tools.
  **Text** converts text from a bundled or local TrueType font to vector contours.
  The bundled Barlow Bold, DM Serif Display and Pacifico fonts are distributed
  under SIL Open Font License 1.1. [Font files and licenses](public/assets/fonts/shapes)

### Materials and fabrication settings

- Reuse ChromaCarve’s procedural wood textures and keep grain scale and
  direction consistent across previews. InlayFit adds per-piece grain placement
  and photographed stock.
- Tools that generate cut files can share stock profiles and calibration data,
  such as kerf for a given material and machine setup.

## CutCharm migration

Open an existing Ornament Studio project file with **Open** in CutCharm. The
old Playground URL redirects to CutCharm.
The [CutCharm license](site/cutcharm/LICENSE.md) covers the editor and the
shared components distributed with it. The GPL 2.0 text is served with the app.
The production footer's GitHub source link uses the exact commit built by
Cloudflare Pages. Use **Code → Download ZIP** on that revision.
