# InlayFit prototype

Open [InlayFit](https://fileandform.app/inlayfit/) from the landing page. The
first project is **Moon garden**, a small editable sample. **New project**
can restore the sample or open an empty board.

- **Design** builds the picture from individually editable regions. Use
  **Add shape** to preview a procedural shape, import filled SVG elements or
  trace a bitmap or 3D model, and convert text from bundled or local TrueType
  fonts to outlines. Upper regions
  take precedence when they overlap. Select a region to assign stock and
  rotate its grain. Move it on the board by dragging, using the arrow keys,
  or editing its coordinates. Separate loose pieces to give each one
  independent stock placement and grain controls.
- **Stock** sets the physical dimensions, thickness, and measured kerf of each
  material. InlayFit samples ChromaCarve's wood shader on a flat face for the
  preview. To use real grain, load a photo, mark its corners clockwise starting
  at top left, and enter the measured width and height. Drag inserts over the
  straightened photo or enter their stock coordinates. Drag a selected
  insert's round handle to rotate it over the grain. **Arrange this stock**
  provides a starting layout for the selected stock. It preserves grain angles
  and replaces the placements on that stock.
- **Cut layout** generates one full-size SVG for the base and one per insert
  stock. All use the top-left corner of the stock as the origin. A grey guide
  can mark the stock edge for alignment. Exclude that guide from cutting. In
  laser mode, import at 100% and use the provided centerlines with kerf
  compensation disabled in the machine software. CNC mode supplies nominal
  pocket contours and the requested depth in the job settings. Set the tool,
  depth, and tool compensation in CAM. Cut the inserts from their laser SVGs.
- **Fit test** exports a single base opening and six numbered inserts. Use the
  same stock and laser settings as the final job. Score the blue numbers
  first, then cut the red outlines. Try the inserts from smallest to largest
  in the same opening, and select the number that fits best. You can leave
  unknown kerf values at zero for this workflow. Save a fit profile with
  material, thickness, and machine settings to reuse it on the selected insert
  stock and base.

Clearance is an inset on every insert edge. The receiving outline stays at its
design size. Two neighbouring inserts each contribute to their shared seam.
Positive clearance adds room, zero gives a nominal match, and negative
clearance provides an interference fit. Measured kerf is applied separately to
the laser centerlines for each stock. Laser-cut islands enclosed by openings
may need a backer. The prototype exports pocket boundaries and does not
generate CNC toolpaths or dogbones.

The working project, rectified photos, and profiles stay in browser storage.
**Save project** downloads an editable JSON file that includes the photos.
Fit profiles are stored separately from project files.

## Verification

Run `npm test` for geometry tests. Run `npm run build` and
`npm run preview -- --port 4184`, then `npm run inlayfit:test:browser`
with Chrome installed. Set `INLAY_TTF_FILE` to use a different local TrueType
font with an uppercase O in the font upload check. The prototype's fabrication paths have been tested
in the browser. Physical fit and CAM output still need shop testing.
