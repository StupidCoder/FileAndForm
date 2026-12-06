# File & Form

File & Form is a browser-based workbench for turning artwork and 3D models into
pieces you can make with a laser cutter, UV printer, CNC mill, or 3D printer.

[CutCharm](https://fileandform.app/cutcharm/), formerly Playground’s Ornament Studio,
[ChromaCarve](https://fileandform.app/chromacarve/),
[SliceStack](https://fileandform.app/slicestack/),
[InlayFit](https://fileandform.app/inlayfit/),
[MeshTinker](https://fileandform.app/meshtinker/), and [SlotScene](https://fileandform.app/slotscene/) are available from the landing page.
InlayFit, MeshTinker, and SlotScene are interactive prototypes.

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
| **SlotScene** | Tab-and-slot dioramas and organizers. Arrange flat parts on supporting faces in four synchronized views and export SVG layers by stock and thickness. |

## SlotScene

The Assemble tab opens on a winter village. Drag parts across their support in
any viewport, or enter face coordinates and a rotation. Choose **Pick supporting
face** to attach the selected part to another panel. **Explode joints** separates
the parts along their insertion directions. The layout selector switches between
four views and a single orbit, top, front, or side view. Each pane also has a
maximize button. Phones start in the orbit view.

Use **New project** to try an organizer or start with an empty base. In Design,
add an outline from the shared shape picker and choose its dimensions, material,
and thickness. Each attachment generates one rectangular tab and matching slot.
Cut layout groups the full-size paths by material and thickness. It reports
interfering parts and invalid slots before export. The assembly preview shows
the final positions. Assembly order is left to the maker.

Run `npm run slotscene:test:browser -- http://127.0.0.1:4184` against a running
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
