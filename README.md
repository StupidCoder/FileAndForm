# File & Form

File & Form is a browser-based workbench for turning artwork and 3D models into
pieces you can make with a laser cutter, UV printer, or CNC mill.

[CutCharm](https://fileandform.app/cutcharm/), formerly Playground’s Ornament Studio,
[ChromaCarve](https://fileandform.app/chromacarve/), and
[SliceStack](https://fileandform.app/slicestack/) are available now.
The landing page also introduces InlayFit.

## Develop locally

```sh
npm ci
npm run dev -- --port 4184
```

Open [the local preview](http://localhost:4184/). Run `npm test` for the
geometry and tracing tests and `npm run build` for the production bundle.
See the [CutCharm README](site/cutcharm/README.md) and
[ChromaCarve README](site/chromacarve/README.md) and
[SliceStack README](site/slicestack/README.md) for browser verification, and
[artwork prompts](docs/artwork.md) for all four illustrations.

## Hosting

[File & Form](https://fileandform.app/) is hosted on Cloudflare Pages.
The `fileandform` project deploys pushes to `main` from
`StupidCoder/FileAndForm` using `npm run build` and the `dist` directory.
The same deployment is available at [fileandform.pages.dev](https://fileandform.pages.dev/).

## Four tools

| Tool | What it makes |
| --- | --- |
| **ChromaCarve** | Colored reliefs for 3D UV printing or CNC carving. The name reflects the two parts of the result, its color and its sculpted surface. |
| **CutCharm** | Laser-cut ornaments with openwork, scoring, and optional stacked material layers. This brings the existing Ornament Studio into the suite. |
| **SliceStack** | Flat profiles cut from a 3D model and stacked to assemble the original form. This is the standalone ChromaCarve project’s former slicing workspace. |
| **InlayFit** | Artwork made from fitted pieces of wood, veneer, or acrylic. The tool would generate laser-cut inserts and matching openings, or inserts and CNC pockets for a flush surface. |

## Landing page

Open File & Form to four large title cards. Each card pairs the tool’s name with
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

## InlayFit

### Artwork, materials, and fabrication

Start with artwork, a traced bitmap, or a view of a GLB, STL, or OBJ model. Edit the
regions and assign each one a stock material. A walnut cat set into maple is
one example. The preview should show the seam between the insert and the
background, and let the user rotate the walnut grain to follow the cat’s body.

Export matching geometry for the inserts and their receiving openings or
pockets. Keep the intended finished artwork dimensions in the design and apply
cut compensation when generating the fabrication paths.

### Kerf and fit calibration

**Fit Test** exports a small coupon with numbered inserts and matching openings
at slightly different offsets. The user cuts it with the intended stock and
laser settings, tries the pairs, and selects the fit they want. Save the selected
offset with the material, thickness, and cutting settings so it can be reused.

Kerf is the material removed by the cut. Clearance is the space the user wants
between the finished parts. An optional caliper measurement on a test coupon
would estimate kerf separately, so a single measurement can support different
fits, such as a snug press fit or a looser fit with room for glue.

### Use a photo of the actual stock

Start with ChromaCarve’s procedural wood textures for the preview. Users could
also photograph a piece of stock, mark its four corners, and enter its physical
width and height. InlayFit would straighten the photo and scale it to
millimetres for placement.

The preview and cut layout would use the same stock coordinates. This lets a
user position an insert over a particular streak or figure in the grain and
carry that exact placement through to the cutting file. Stock orientation and
the machine origin would need to be clear when the user sets up the cut.

## TrueType glyph import

Open a local TrueType font (TTF) and pick a letter, numeral, or symbol from a
glyph preview. A shared importer would convert the selected glyph into
editable outlines, preserving enclosed openings such as the middle of an O.

- **CutCharm** and **InlayFit** would import the glyph as a 2D shape for an
  ornament or a fitted inlay.
- **ChromaCarve** and **SliceStack** would extrude the same outlines to a
  user-specified depth, creating a 3D model for relief generation or slicing.

## Future 3D printing tool

A fifth tool could prepare printable models and assemblies for a slicer. Reuse
the TrueType glyph importer to lay out extruded letters or symbols alongside
other 3D models. ToyRay’s four-view scene editor is a candidate for positioning,
rotating, and scaling parts. Export the arranged model or its individual parts
as 3MF or STL.

A procedural split tool could cut a model along user-placed planes and add
matching connectors to the new faces. For example, a model that exceeds the
printer’s build volume could be split into parts with alignment pins and
sockets. Adjustable connector size and clearance would let users tune how the
printed pieces fit together.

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

Use one dialog for opening a GLB, STL, or OBJ model and orbiting the live preview.
For animated GLBs, users can choose an animation and scrub to a pose.
The shared preview includes optional normal-guided subdivision of the selected pose.
For OBJ, users can select MTL and texture files with the model or attach them
in the preview.
Give each tool its own output controls
inside the same dialog.

| Tool | What it gets from the import |
| --- | --- |
| **CutCharm** | A vector outline and optional scoring layers traced from the rendered pose. |
| **ChromaCarve** | A bitmap of the rendered pose, with controls such as framing and resolution. |
| **SliceStack** | The posed mesh for slicing. |
| **InlayFit** | Editable regions for fitted pieces, traced from the rendered pose. |

CutCharm, ChromaCarve, and SliceStack use [the shared import dialog](site/shared/ImportDialog.tsx)
and [3D model preview](site/shared/ModelPreview.tsx). CutCharm traces the
rendered pose into vectors. ChromaCarve keeps the model, pose, and framing
for its color and depth renderer. SliceStack makes cross-sections from the
selected pose at the specified stock thickness.

### Bitmap import dialog

Share image loading and the side-by-side source and output previews. CutCharm
and InlayFit use the same vectorization controls and tracing engine. CutCharm
turns the result into cut and score geometry. InlayFit can use it to create
regions to assign materials to. ChromaCarve uses the shared image loading
and dialog for background bitmaps with color adjustment controls.

### Sample models and procedural shapes

- Offer the same sample model picker across the tools, starting with
  ChromaCarve’s AI-generated, royalty-free GLBs. Share the files, thumbnails,
  and usage notes. Selecting a sample opens it in the same GLB dialog as a
  local file.
- CutCharm uses the [shared shape picker](site/shared/ShapePicker.tsx) and
  [shape icons](site/shared/shape-icons.tsx). Tools supply their choices and
  the actions those choices trigger. Share the procedural property controls
  and geometry generators with InlayFit. The same parameters and seed produce the same
  outline in both tools. CutCharm can use it in an ornament, and InlayFit can
  use it as an insert or receiving shape.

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
