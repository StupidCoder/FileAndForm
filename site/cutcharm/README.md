# CutCharm

A browser-based editor for laser-cut ornaments made from one or more stacked
material layers, such as plywood, felt, or foam rubber.
Open [CutCharm](https://fileandform.app/cutcharm/) from File & Form.

Use the gear in the upper right for English or German and light or dark mode.
Those preferences are shared with the landing page. Use the adjacent fullscreen
button where supported by your browser.

Use **Open** to load a project file exported from Ornament Studio.

## Workflow

- **Design** is the drawing workspace. Add shapes beside **Layers**. Select a
  shape, material layer, or bridge to show its **Properties** on the right.
  Click the empty canvas to clear the selection. On a phone, tap **Properties**
  above the drawing to open the inspector. Use **Mounting** and
  **Connections** below the layer list for hanging and bridge controls.
  Select a loose piece in **Connections** to highlight it on the canvas.
  **3D preview** in the canvas toolbar shows the assembled ornament. Use
  **Back to drawing** to return to your selection and zoom. On a phone, the
  canvas is above the collapsible sections.
- **Cut layout** places all visible material layers side by side. Set cut and
  score colors, guides, and waste relief beside the preview, then use
  **Export SVG** to download one file. The header's **Export options** button
  opens this tab. If a loose piece blocks export, **Go to Connections** opens
  its controls and highlights the first loose piece in Design.

The **?** button in the top bar opens the first ornament tutorial. Follow the
highlighted controls in your current design, or choose **Jump to waste grid**
for the relief-cut settings. You can try each control while the guide is open
and leave at any step with **×** or **Escape**.

## Draw and arrange

- Use **Add material** in the Layers list to add a sheet. Select its row to set its
  name, stock thickness, and color. The top material row is the front of the assembly.
- Open **Add shape** beside **Layers**, or use **Add shape…** from a material
  row’s **⋯** menu. The picker names the destination material. Use **Procedural**
  for built-in shapes, **File** for SVGs, bitmaps or 3D models, and **Text** for
  outlined lettering or scoring. Click a shape or its row to edit its properties.
- Open **⋯** on the selected row for **Duplicate shape**, **Delete shape**, or
  **Delete material layer**. Right-clicking a row opens the same actions.
  Press **Backspace** or **Delete** in Design to remove a selected shape.
- Circles and rectangles start with independent width and height. Enable
  **Uniform scaling** in Properties to preserve their proportions while resizing. Start with a Circle to make an
  ellipse. Saved ellipses keep their dimensions and open with scaling unlocked.
- Drag a material row by its grip to reorder the stack. Drag a shape by its grip
  onto a material row or into its shape list to move it to that sheet. You can also
  move a selected shape with the **Material layer** field in Properties.
- New gears start with eight teeth, a 0.7 inner radius ratio, and a 15° tooth wall
  angle, with one tooth centered at the top. **Tooth wall angle** is
  measured from each tooth's centerline. Positive angles narrow the tip.
- New stars start with five points. Adjust **Points** in Properties.
- Christmas trees start in **Detailed** style with grouped, curved branches and a short trunk.
  Clear **Add trunk** for a flat base, or choose **Classic** for a straight-edged silhouette. Enter a **Tree seed** to reproduce a silhouette, or click the dice to
  vary the branch groups and curves.
- **Leaf style** offers **Smooth**, **Heart shaped**, **Ivy**, and **Maple**.
  Smooth and Heart shaped have symmetric blades. Use the **Leaf seed** or
  dice to vary proportions and stem length. Ivy and Maple also vary along the
  edge. Saved leaves using the former Original style open as Smooth.
  The shape and fill have separate seeds.
- A **Snowflake** repeats the same seeded arm six times. Set its branch pairs,
  arm width, and pointed, flat, or forked tips.
- **Crescent moon** has adjustable thickness and a **Blunt tips** option.
  **Bell** has a flared rim and an optional clapper. **Scalloped medallion**
  has independent controls for scallop count and depth.
- **Gingerbread Man** has rounded arms and legs, with optional cutouts for
  the eyes, smile, and buttons.
- **Clover** has three or four heart-shaped leaflets. **Add stem** is enabled by default.
  Use the seed or dice to vary the leaflets and the bend of the stem.
- **Ghost** has a curved hood, a wavy hem, and optional face cutouts.
  **Flower** has a petal-shaped edge and one to three rings of petal openings.
  **Butterfly** has mirrored wings and optional antennae. Each has a seed
  field and dice button for changing and reproducing its features.
- **Cloud** has adjustable puffs and an optional flat base. **Tree** offers
  **Rounded**, **Spreading**, and **Tall** crowns and adjustable trunk length
  and width. A **Leafy** tree has optional side branches with enclosed
  openings. A **Leafless** tree has tapered twigs and three to six branch
  pairs. Use the seed or dice to vary either silhouette.
- Use **Mode** to choose **Solid**, **Outlined**, **Cut**, or **Scoring**.
  Solid retains the shape. Cut subtracts the shape from the shapes beneath it
  in the same material layer.
  Outlined retains a border of the specified width and can add a fill pattern.
  The maze has branching passages and dead ends that fill the outline. Choose **Right-angle**
  for straight walls and square corners,
  or **Circular** for rings and radial walls. **Maze density** sets the cell
  size within the space available at the chosen pattern width.
- **Twisted shapes** repeats a square or star at smaller sizes and turns each
  copy. Set **Copies** and **Twist per copy** to change the pattern. A star base
  also has its own point count and inner radius ratio. The scaling keeps
  neighboring shapes joined. Saved Twisted squares patterns open with a square base.
- **Packed shapes** grows stars, circles, squares, or hearts inside the outline
  until they meet the rim or other motifs. It fills narrow tips first,
  then tests nearby centers and angles to fill the remaining gaps. Once the
  shapes are placed, it looks for room to slide and grow them while keeping the
  ornament connected.
  **Minimum size** and **Maximum size** set the diameter of the circle around
  each motif in millimetres. **Pattern width** sets the wall thickness and
  leaves the smallest motifs solid. The Star base mixes five- and six-point stars.
- **Voronoi** fills the outline with irregular polygon cells. Use **Cell density**
  to set how closely they pack and **Pattern width** to set the wall thickness.
- **Bamboo spirals** grows round-ended curls from the rim and existing
  stems into open spaces. **Maximum curls** caps the number of branches.
  **Minimum feature (mm)** defaults to 0.5 mm and sets the narrowest stem and
  the clearance around free curls. Small curls are skipped when they cannot
  fit. **Pattern width** controls the thicker stems.
- **Floral Filigree** repeats mirrored sprigs around a central rosette. Use
  **Symmetry axes** to choose 3 to 12 sprigs. The pattern includes leaves, buds,
  and curled branches and simplifies the detail when space is tight. **Pattern
  width** controls the stems. **Minimum feature** sets the narrowest stroke and
  skips cutouts that are too small to contain a circle of that diameter.
- **Flowering vines** reserves space for leaves and blossoms with seeded
  Voronoi cells. Curved vines follow selected cell edges and adapt to the outline.
  **Cell density** sets the target number of cells, **Flowers (%)** controls how
  many are reserved for blossoms, and the pattern center guides where the vines
  start. **Pattern width** sets the main stem width. In cut fills, vines connect
  to the rim and **Minimum feature** limits fine stems and tiny cutouts.
  Inspired by [Lingdong Huang’s procedural floral patterns](https://www.media.mit.edu/projects/non-overlapping-floral-patterns/overview/).
- **Hexagon grid** makes a regular honeycomb. **Tile size** is the distance
  across a cell including its share of the walls, and **Pattern width** sets
  the wall thickness. Use the pattern center and rotation to line it up.
- **Star-and-cross lattice** repeats eight-pointed stars with crosses in the
  gaps. **Truchet curves** rotates paired quarter-circle arcs to form loops and
  meanders. Both use **Tile size**. Cut Truchet patterns join the arc networks so
  loops can reach the rim.
- **Leaf veins** has a curved midrib, tapered side veins, and smaller forks.
  **Vein density** sets the spacing, and **Minimum feature (mm)** sets the
  thinnest vein.
- **Guilloché** makes wavy concentric bands with controls for lobes, spacing,
  and overlap. Cut Guilloché adds short links where neighboring bands do not meet.
- **Easter Egg** adds stripes, a zigzag, and two rows of dots. Use **Zigzags**
  to adjust the repeat across the shape. Cut fills punch the dots through
  connected bands, and scoring marks the dots directly on the material.
- **Maze**, **Packed shapes**, **Voronoi**, **Bamboo spirals**, **Floral Filigree**, **Flowering vines**, and
  **Truchet curves** save a **Random seed**. Enter a seed to reuse a layout, or
  click the dice to generate a new one. This works in fill and scoring.
- Drag the crosshair to move a fill independently, or set the pattern center
  in the shape's local X and Y coordinates. **Pattern rotation** turns the fill
  around that center. Saved labyrinth layers open as mazes with their existing
  style and density settings.
- On the same sheet, solid and outlined shapes clear everything beneath their
  full footprint before adding their own material. An outlined star with a spiral
  takes over the star-shaped area of a solid disk on that sheet.
- Drag a layer's grip to change its priority. The top row is the foreground.
  Focus a grip and use the up or down arrow key to reorder with the keyboard.
- Drag a shape on the canvas to move it. Each axis snaps independently to the
  center of the nearest visible shape below it. Hold Alt while dragging to
  move freely. Arrow keys move the selected layer by 0.5 mm, or 5 mm with
  Shift. Corner and top handles resize and rotate the selection. Use **Fit**
  to frame the design after moving a shape.
- Scroll over Design or Cut layout to zoom at the pointer. Drag empty space
  in Design or anywhere in Cut layout to pan. Use **Pan**, Space, or the middle
  mouse button to pan over shapes in Design. The + and − buttons zoom from the
  center. Touch devices show larger editing handles.
- Use **New** for a blank project and **Save project** for an editable copy.
  **Exit CutCharm** returns to the landing page and asks for confirmation if
  the project has changed since it was created, opened, or saved. Autosave recovers the
  current project. Use Undo and Redo or Cmd/Ctrl-Z and
  Cmd/Ctrl-Shift-Z. Projects save as version 3. Version 2 files open as a single
  material layer with their saved thickness and color.

## Scoring

Choose **Scoring** on any shape. **Outline** follows its boundaries.
**Solid** exports a closed, filled SVG path so the laser software can set its
own fill density. **Crosshatch** creates two perpendicular sets of vector
lines, with 2 mm spacing by default. Set the spacing and angle to adjust them.
Every fill pattern can also score filled bands on the material. Scoring and fill
share the controls for width, center, rotation, and layout.
Maze scoring offers circular and right-angle walls.

**Text** in the shape picker provides outlined lettering and an original
single-line font for A–Z, 0–9, spaces, periods, and hyphens. **Vector as scoring (SVG)** accepts open SVG
paths. All scores are clipped to retained material on their sheet. Higher shapes
on that sheet cover lower scoring within their footprints.

## Bitmap import

Choose **Bitmap (PNG, JPG)** in the shape picker and open a PNG, JPEG, or WebP. The dialog
shows the
original beside the vector preview. Automatic subject detection uses real
transparency when present and removes matching colors connected to the image
border for opaque images. Adjust Border tolerance for difficult backgrounds,
or choose Dark subject or Light subject and set a brightness cutoff.

- **Add cut silhouette** adds an editable solid shape. For a standalone
  ornament, begin with **New**. If the trace has several pieces, bridge them or
  edit the shape before exporting.
- **Tone bands** split brightness into editable solid scoring layers. Select
  the bands to add. Export uses the project's score color for all selected bands.
- **Edges** creates stroked scoring paths at strong color or brightness
  transitions inside the subject. Use Edge contrast to adjust what is retained.

Size sets the longest side of the traced subject. Minimum detail suppresses
small regions and short line fragments. Potrace fits smooth curves to the
silhouette and tone bands. The importer samples those curves into polygons for
editing and SVG export. Everything runs locally, with source images sampled at
up to 720 pixels on the longest side. Limits are 12 MB and
32 megapixels per source image. Project files store the resulting vector paths.
The silhouette and scoring layers share the same frame and are added together
as one undoable edit.

## 3D model import

To add a new model trace, choose **Add shape → File → Vector from 3D model**. Open a self-contained GLB 2.0
file up to 512 MB, or a binary or ASCII STL or a polygonal OBJ up to
160 MB. STL and OBJ open as static meshes. You can also choose a bundled
sample or configure a procedural model. Click **Vectorize** to preview and
adjust the cut silhouette and optional scoring layers.

To edit a previous model trace, select one of its generated layers and click
**Edit 3D Model** in **Properties**. For a project reopened after a browser
reload, reselect the original file if the model came from a local import.

For a textured OBJ, select the OBJ, its MTL files, and the referenced textures
together. You can also open the OBJ first and use **Add MTL or textures…** in
the preview. CutCharm matches the files by name and reports missing or
unreadable companions. It renders available materials and vertex colors,
including surface detail in the tone-band and edge traces. The import uses
the files you select locally.

Drag the model to rotate it, or focus the preview and use the arrow keys.
For an animated GLB, select an **Animation** and scrub **Pose time** to pick
a frame, or use **Rest pose**. The vector preview updates as you change the
pose or viewing angle.

Enable **Smooth geometry** to round faceted curves before tracing. Set the
subdivision level and smoothing strength in the preview. The importer smooths
the current pose using vertex normals while retaining UVs and materials. Flat
faces stay flat. Dense meshes may use a lower subdivision level to stay within
the preview's geometry budget.

Potrace traces a transparent orthographic render of the selected pose.
Use the same silhouette, tone band, and edge controls as in bitmap import.
**Add layers** inserts editable cut and scoring geometry into the project.
The model stays local and the project stores the traced paths. Model import
requires WebGL. GLB import supports uncompressed meshes.

## Fabrication

Open **Connections** to check the piece count, suggest bridges, or draw a
bridge with two points. Select a disconnected piece to show it on the canvas
and activate the relevant material.
Bridge ends extend into the material where there is room, so the sides stay
parallel through the joint. Click a bridge in Design to change its width or
endpoint coordinates in Properties. You can also drag either endpoint handle.
Press **Backspace** or **Delete** to remove a selected bridge. If a design edit leaves a bridge
detached, the editor removes it as part of that edit. Undo restores the edit
and its bridges.
Orange areas in Design indicate disconnected material. Export requires a connected
assembly. Separate cutouts on a sheet can be glued to the next sheet wherever
their faces overlap.

Under **Mounting**, choose **Hanging loop** and select a layer under **Loop material**. **Backmost**
uses the backmost visible layer with cut material, which is also the default
for older projects. A named layer keeps its assignment when reordered. The loop
is omitted while that layer is hidden or empty. Deleting the layer returns
the selector to **Backmost**.
Cutouts on the loop's material layer clip any tab material that overlaps them.
The hole stays clear through all intersecting sheets.

New projects use a 2 mm hole and a 2 mm loop wall. The hole is cleared through
any overlapping layers. Automatic placement uses the thickness-weighted center
of the assembly and assumes the same density for each layer. For manual
placement, drag the loop handle in Design. **3D preview** rotates the model
about the hole to show its resting angle. Optional sway respects reduced-motion
preferences. If automatic placement leaves a tilt, the editor reports it.

For a freestanding ornament, select **Standing base** under **Mounting**. Set
the tab and base materials to their measured stock thicknesses in Properties.
Drag the tab in **Front view** to place it under a trunk or another support.
The dashed line marks the top of the base. In **Top view**, drag the slot to
position the ornament on the plate. **Change base shape…** opens the shared
picker for a custom connected outline. Set the finished width and depth in
Mounting and inspect the assembly in **3D preview**.

The tab reaches the underside of the base. The nominal slot width equals the
tab stock thickness, and its length equals the tab width. Under **Placement
and fit**, a negative width allowance tightens the fit. End clearance is
applied at each end. The cut layout includes the slotted plate as a separate
piece on its assigned material sheet.

**Design** shows the assembled stack. **Cut layout** places
all visible material layers with cut geometry side by side, with 10 mm between
the sheet outlines. **Export SVG** downloads the entire layout as one SVG in
millimetres, with named groups for the materials and separate cut, scored line,
filled score, and waste-relief paths. Each piece stays at its designed size.

Dividers and single-stroke material names mark the sections in the preview.
Enable **Include layout guides in SVG** under **Export settings** to add them to
a separate group with its own color. Disable the Layout guides group before
cutting if you export it. The material groups carry the full layer names.

Enable **Add waste grid** under **Waste relief** to divide enclosed scrap
into smaller pieces. Review the waste cuts in **Cut layout**. **Grid spacing** defaults to 15 mm.
Each sheet uses its final cut contours, including bridges and the hanging hole.
Openings that fit inside one grid cell are skipped. The preview and SVG use
the **Waste cut color** for the separate relief pass. In the laser software,
set that color to cut before the opening contours and outer perimeter.

## SVG import

Shape imports accept transformed groups, paths, rectangles, circles, ellipses,
polygons, polylines, and lines with nonzero or evenodd fills. Imported holes
remain open and clear lower material inside the footprint. Adjust the imported
shape's longest side in millimetres using **Size (mm)**. For material shapes,
expand strokes to filled outlines first. Scoring imports use paths directly.

Convert SVG text, clones, gradients, masks, and effects to paths. External
references, active content, explicit transparency, and unsupported elements
are rejected. SVGs are parsed as data. Limits are 500 KB, 500 elements and
20,000 sampled vertices per SVG. A project supports up to 12 material layers,
40 shape and scoring layers, and a 2 MB project file.

Clipper 6.4.2.2 performs polygon operations on a 0.001 mm grid. Curve sampling
uses fixed subdivisions. Review the exported toolpaths and intended material
before fabrication. Ornaments from the Playground editor were cut on a UV laser in 2 mm plywood.
The migration was verified through SVG export in Chrome.

## Editable examples

Open [Sunburst](examples/sunburst.ornament.json),
[Spiral star](examples/spiral.ornament.json), [Nested rings](examples/nested.ornament.json),
or [Snowman and lattice](examples/snowman.ornament.json).

## Verification

```sh
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4184
npm run cutcharm:test:browser
```

The browser suite uses installed Google Chrome. Pass a URL to
`npm run cutcharm:test:browser -- URL` to test another origin. The suite exercises
shape composition, linked and independent resizing, drag-and-drop across material
layers, stack order, combined SVG export and optional layout guides, the assembled 3D preview,
bitmap tracing, GLB pose scrubbing, STL and OBJ import, OBJ materials and textures,
model rotation, project recovery, bridges,
resting orientation, and mobile layout.
Screenshots are saved under `test-results/ornament-*.png`.

## License and source

CutCharm is licensed under [GPL-2.0-only](LICENSE.md). The production footer
links to the full GPL 2.0 text and the GitHub revision used to build the app.
Use **Code → Download ZIP** on that revision to obtain the editor, shared code,
build files, and [the source of `esm-potrace-wasm` 0.5.1](upstream/esm-potrace-wasm-0.5.1-source.tar.gz).
That archive contains the
[upstream revision](https://github.com/tomayac/esm-potrace-wasm/tree/6e09291c5808435830a8d1c519057fd6bfcc2050)
for the package pinned in the lockfile.

To build the downloaded source, run `npm ci` and `npm run build` at its root.
Serve the resulting `dist` directory and open `/cutcharm/`.
