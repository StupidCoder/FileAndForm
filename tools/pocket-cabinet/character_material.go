package main

import (
	"fileandform.app/pocket-cabinet/glb"
	"fileandform.app/pocket-cabinet/n3ds"
	"fmt"
	"image"
	"math"
)

// materialWrap gives a material's albedo sampler as glTF wrap enums.
//
// It is read from the material's own texture mapper block, and it is not one
// value for the game: Toad's cap is MIRRORED_REPEAT, his face CLAMP_TO_EDGE and
// his rucksack REPEAT. A single guessed mode runs the cap's spots off its edge
// and tiles his face.
//
// CLAMP_TO_BORDER has no glTF equivalent — glTF samplers have no border colour —
// so it becomes CLAMP_TO_EDGE, which agrees with it everywhere the UVs stay
// inside the texture and differs only in the border's own colour outside.
func materialWrap(mat *n3ds.BCHMaterial, textures map[string]*image.NRGBA) (s, t int) {
	ws, wt, ok := mat.WrapModes(mat.AlbedoUnit(textures))
	if !ok {
		return gltfRepeat, gltfRepeat
	}
	return gltfWrapOrClamp(ws), gltfWrapOrClamp(wt)
}

// albedoUVs puts a mesh's vertex UVs through the material's own texture matrix
// for the albedo unit, then flips V for glTF.
//
// The matrix is not decoration and it is rarely the identity. Toad's cap is
// `u' = 2u - 2, v' = 2v - 3`, his face `2u, 2v - 1`, the goal star's eye `8u`.
// Ignoring it samples a different part of the texture than the game does, which
// is how a cap loses its spots and a star grows a row of half-eyes.
//
// Baking the transform into the UVs rather than emitting KHR_texture_transform
// is exact here because each exported primitive has exactly one material, so
// there is one matrix to apply.
//
// The V flip commutes with all three wrap modes — for REPEAT and MIRRORED_
// REPEAT the pattern is symmetric about the texture's edges, and for CLAMP the
// flip and the clamp are both monotone — so it is safe to do it last.
func albedoUVs(sh *n3ds.BCHMesh, mat *n3ds.BCHMaterial, textures map[string]*image.NRGBA) [][2]float32 {
	m, ok := mat.TexMatrix(mat.AlbedoUnit(textures))
	uvs := make([][2]float32, len(sh.Verts))
	for j, v := range sh.Verts {
		u, w := v.UV[0][0], v.UV[0][1]
		if ok {
			u, w = m[0]*v.UV[0][0]+m[1]*v.UV[0][1]+m[2], m[3]*v.UV[0][0]+m[4]*v.UV[0][1]+m[5]
		}
		uvs[j] = [2]float32{u, 1 - w}
	}
	return uvs
}

func gltfWrapOrClamp(w n3ds.PICAWrap) int {
	if g, err := w.GLTF(); err == nil {
		return g
	}
	return n3ds.GLTFClamp
}

const gltfRepeat = n3ds.GLTFRepeat

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// srgbToLinear converts a gamma-space multiplier into the linear value glTF's
// COLOR_0 carries, so the renderer's linear multiply and its sRGB encode put
// the gamma-space product back on screen unchanged.
func srgbToLinear(c float64) float64 {
	if c <= 0.04045 {
		return c / 12.92
	}
	return math.Pow((c+0.055)/1.055, 2.4)
}

// actorPrim builds one mesh's primitive: the material's baked albedo, the
// stage's character lighting folded into the vertex colours, and the material's
// own alpha and blend behaviour.
func actorPrim(sh *n3ds.BCHMesh, mat *n3ds.BCHMaterial, textures map[string]*image.NRGBA) (glb.Prim, error) {
	pr := glb.Prim{BaseColor: [4]float32{1, 1, 1, 1}, Unlit: true, DoubleSided: true}
	pr.Positions = make([][3]float32, len(sh.Verts))
	for j, v := range sh.Verts {
		pr.Positions[j] = v.Pos
	}
	if sh.HasNormal {
		pr.Normals = make([][3]float32, len(sh.Verts))
		for j, v := range sh.Verts {
			pr.Normals[j] = v.Normal
		}
	}
	img, err := mat.BakeAlbedo(textures)
	if err != nil {
		return pr, err
	}
	pr.Colors = make([][4]uint8, len(sh.Verts))
	bakeActorShading(sh, mat, img, pr.Colors)

	if img != nil {
		pr.Image = img
		pr.UVs = albedoUVs(sh, mat, textures)
		pr.WrapS, pr.WrapT = materialWrap(mat, textures)
	}
	switch {
	case mat.Additive():
		// A glow or a sparkle adds its colour to the frame. Exported as
		// alpha-blended it would grey the star out instead of lighting it.
		pr.Additive = true
	case mat.Blends:
		pr.Blend = true
	case mat.AlphaTest:
		c, ok := mat.AlphaCutoff()
		if !ok {
			return pr, fmt.Errorf("material %q alpha-tests with comparison %d, which is not a cutoff", mat.Name, mat.AlphaFunc)
		}
		pr.AlphaCutoff = c
	default:
		pr.Opaque = true
	}
	pr.Tris = make([][3]uint32, len(sh.Indices)/3)
	for t := range pr.Tris {
		pr.Tris[t] = [3]uint32{sh.Indices[t*3], sh.Indices[t*3+1], sh.Indices[t*3+2]}
	}
	return pr, nil
}

// bakeActorShading folds the character light rig into the vertex colours, by
// running the material's own combiner rather than by multiplying.
//
// The factor is a ratio of the chain to itself — lit over neutral — which is
// what makes it multiply cleanly with the albedo BakeAlbedo already wrote (see
// BCHMaterial.Shade). The ratio is measured at the brightest texel of that
// albedo, because a black one carries no information about the shading; the
// material's BakeCheck says how much that choice matters, and for all but one
// of Toad's forty it is under two per cent.
//
// The result goes out as COLOR_0, which glTF defines as linear, so the
// gamma-space product is converted on the way — the same reason the terrain's
// bake does it (see gamma-space-multiply).
func bakeActorShading(sh *n3ds.BCHMesh, mat *n3ds.BCHMaterial, albedo *image.NRGBA, out [][4]uint8) {
	texel := brightestTexel(albedo)

	// Bake the reference character rig using the material's own combiner.
	ambient := [3]float64{148.0 / 255, 156.0 / 255, 166.0 / 255}
	keyColor := [3]float64{1, 188.0 / 255, 76.0 / 255}
	keyDirection := [3]float64{0.4307, 0.6657, 0.6087}

	for v := range sh.Verts {
		lit := ambient
		if sh.HasNormal {
			n := sh.Verts[v].Normal
			nl := max(0, float64(n[0])*keyDirection[0]+float64(n[1])*keyDirection[1]+float64(n[2])*keyDirection[2])
			for i := range lit {
				lit[i] += keyColor[i] * nl
			}
		}
		f := mat.Shade(sh.Verts[v].Color, lit, texel)
		for i := 0; i < 3; i++ {
			out[v][i] = uint8(srgbToLinear(clamp01(f[i]))*255 + 0.5)
		}
		out[v][3] = 255
	}
}

// brightestTexel is the albedo texel the shading ratio is measured at: the one
// carrying the most signal. A material with no texture bakes to a single texel
// and that is the one.
func brightestTexel(img *image.NRGBA) [4]uint8 {
	best := [4]uint8{255, 255, 255, 255}
	if img == nil {
		return best
	}
	bright := -1
	b := img.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			c := img.NRGBAAt(x, y)
			if l := int(c.R) + int(c.G) + int(c.B); l > bright {
				bright, best = l, [4]uint8{c.R, c.G, c.B, c.A}
			}
		}
	}
	return best
}
