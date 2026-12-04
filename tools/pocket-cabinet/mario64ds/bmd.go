// Package sm64ds decodes Super Mario 64 DS's own 3D model format, ".bmd" — which,
// despite the name, is NOT the NITRO BMD0 container Mario Kart DS uses. It is a
// bespoke format: a fixed header of section (count, offset) pairs, arrays of bones,
// display lists, materials, textures and palettes. The low-level pieces are the
// same DS silicon primitives as NITRO, though — the GX geometry display lists and
// the seven DS texture formats — so those decoders (tools/nds/nitro) are reused;
// only the container is new.
//
// A ".bmd" file is stored as an "LZ77"-magic wrapper around a standard LZ10 stream;
// LoadBMD decompresses it and parses the model.
//
// Format (little-endian), pinned against castle_1f_all.bmd, tree.bmd et al:
//
//	Header (0x3C+):
//	  0x00 u32 scale        model scale as a power-of-two shift (vertices ×2^scale)
//	  0x04 u32 numBones     0x08 u32 bonesOffset      (bone stride 0x40)
//	  0x0C u32 numDisplists 0x10 u32 displistsOffset  (stride 0x08)
//	  0x14 u32 numTextures  0x18 u32 texturesOffset   (stride 0x14)
//	  0x1C u32 numPalettes  0x20 u32 palettesOffset   (stride 0x10)
//	  0x24 u32 numMaterials 0x28 u32 materialsOffset  (stride 0x30)
//	Bone (0x40): translate/scale transform + a render list at +0x30 (count),
//	  +0x34 (byte array of material indices), +0x38 (byte array of displist
//	  indices) — the bone draws displist[dl[i]] with material[mat[i]].
//	Displist (0x08): {u32 subCount, u32 subHeaderPtr}. subHeaderPtr points at
//	  subCount sub-headers of 0x10 bytes; each locates a GX display-list command
//	  chunk (u32 gxSize@0x08, u32 gxDataPtr@0x0C). (Stride is 0x08, not 0x10 — a
//	  0x10 read merges pairs of adjacent display lists and halves the index space,
//	  scrambling which material draws which geometry.)
//	Material (0x30): +0x00 nameOff, +0x04 textureIndex, +0x08 paletteIndex,
//	  +0x0C/+0x10 texture-matrix scale (fx12), +0x20 GX texture addressing
//	  (repeat bits 16/17, flip bits 18/19 — ORed onto the texture's param at
//	  runtime), +0x24 GX polygon attribute.
//	Texture (0x14): +0x00 nameOff, +0x04 dataOff, +0x08 size, +0x0C dims,
//	  +0x10 texImageParam (format/width/height). Format 5 (4x4): the 2-bit index
//	  data is at dataOff (size bytes), the per-block palette-select data follows
//	  at dataOff+size (size/2 bytes).
//	Palette (0x10): +0x00 nameOff, +0x04 dataOff, +0x08 size (BGR555).
package mario64ds

import (
	"encoding/binary"
	"fmt"
	"math"
)

var le = binary.LittleEndian

// Model is a decoded SM64DS model ready for GLB export: triangles grouped by the
// material index that draws them, the materials, and the textures keyed by name.
type Model struct {
	ByMat    map[int][]Tri
	Mats     []Material
	Texs     map[string]Texture
	NumBones int
	Skel     []SkelJoint // bind-pose skeleton (for skinned export)
}

type bmd struct{ d []byte }

func (b bmd) u32(o int) uint32 {
	if o < 0 || o+4 > len(b.d) {
		return 0
	}
	return le.Uint32(b.d[o:])
}
func (b bmd) name(o int) string {
	if o <= 0 || o >= len(b.d) {
		return ""
	}
	e := o
	for e < len(b.d) && b.d[e] >= 0x20 && b.d[e] < 0x7F {
		e++
	}
	return string(b.d[o:e])
}

// decodeModel converts a decompressed BMD into textured, joint-bound triangles.
func decodeModel(data []byte, name, headTexture string) (*Model, error) {
	if len(data) < 0x3C {
		return nil, fmt.Errorf("sm64ds: short BMD")
	}
	b := bmd{data}
	shift := b.u32(0x00)
	if shift > 16 {
		return nil, fmt.Errorf("sm64ds: invalid BMD scale")
	}
	scale := math.Pow(2, float64(shift))
	numBone, oBone := int(b.u32(0x04)), int(b.u32(0x08))
	numDL, oDL := int(b.u32(0x0C)), int(b.u32(0x10))
	numTex, oTex := int(b.u32(0x14)), int(b.u32(0x18))
	numPal, oPal := int(b.u32(0x1C)), int(b.u32(0x20))
	numMat, oMat := int(b.u32(0x24)), int(b.u32(0x28))

	for _, table := range []struct{ offset, count, stride, maxCount int32 }{
		{int32(oBone), int32(numBone), 0x40, 128}, {int32(oDL), int32(numDL), 8, 1024},
		{int32(oTex), int32(numTex), 0x14, 256}, {int32(oPal), int32(numPal), 0x10, 256},
		{int32(oMat), int32(numMat), 0x30, 256},
	} {
		if table.count < 0 || table.count > table.maxCount || table.offset < 0 ||
			int64(table.offset)+int64(table.count)*int64(table.stride) > int64(len(data)) {
			return nil, fmt.Errorf("sm64ds: invalid BMD table in %s", name)
		}
	}

	// Textures + palettes, decoded and keyed by name.
	pals := make([]int, numPal) // palette data offsets
	headPalette := -1
	for i := 0; i < numPal; i++ {
		r := oPal + i*0x10
		pals[i] = int(b.u32(r + 4))
		if headTexture != "" && b.name(int(b.u32(r))) == headTexture+"_pl" {
			headPalette = i
		}
	}
	type texRec struct {
		name        string
		dataOff, sz int
		param       uint32
	}
	texRecs := make([]texRec, numTex)
	headIndex := -1
	for i := 0; i < numTex; i++ {
		r := oTex + i*0x14
		texRecs[i] = texRec{b.name(int(b.u32(r))), int(b.u32(r + 4)), int(b.u32(r + 8)), b.u32(r + 0x10)}
		if texRecs[i].name == headTexture {
			headIndex = i
		}
	}

	texs := map[string]Texture{}
	decodeTex := func(ti, pi int) (string, error) {
		if ti < 0 || ti >= numTex {
			return "", nil
		}
		tr := texRecs[ti]
		palOff := 0
		if pi >= 0 && pi < numPal {
			palOff = pals[pi]
		}
		palIdxOff := tr.dataOff + tr.sz // format-5 per-block palette-select data
		if _, done := texs[tr.name]; !done {
			t, err := DecodeTexture(data, tr.dataOff, palIdxOff, palOff, tr.param)
			if err != nil {
				return tr.name, err
			}
			t.Name = tr.name
			texs[tr.name] = t
		}
		return tr.name, nil
	}

	// Materials: each names an explicit texture + palette index.
	mats := make([]Material, numMat)
	for i := 0; i < numMat; i++ {
		r := oMat + i*0x30
		m := Material{Name: b.name(int(b.u32(r))), ScaleS: 1, ScaleT: 1}
		// GX polygon attribute at +$24: bits 16-20 are the polygon alpha the
		// engine sends with the material (31 = opaque; 1-30 = hardware-blended
		// translucency — the water materials use 15/16, star_base 20; the stage
		// loader at $0202B5EC gives such materials their own polygon ID).
		m.Alpha = int(b.u32(r+0x24)>>16) & 0x1F
		// Texture-matrix scale at +$0C/+$10 (fx12) — applied by the hardware
		// when the addressing word's texgen mode (bits 30-31) is 1. The coin
		// (arc0[5]) maps its 16x64 texture with scaleS=2 onto mirrored-S
		// addressing; without it the face is stretched 2x horizontally.
		if ss, st := int32(b.u32(r+0xC)), int32(b.u32(r+0x10)); ss != 0 && st != 0 {
			m.ScaleS, m.ScaleT = float64(ss)/4096, float64(st)/4096
		}
		ti, pi := int(int32(b.u32(r+4))), int(int32(b.u32(r+8)))
		if headTexture != "" && m.Name == "mat_head" {
			if headIndex < 0 || headPalette < 0 {
				return nil, fmt.Errorf("sm64ds: missing %s texture or palette", headTexture)
			}
			ti, pi = headIndex, headPalette
		}
		name, err := decodeTex(ti, pi)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", m.Name, err)
		}
		if name != "" {
			m.Texture = name
			// The GX TEXIMAGE_PARAM the engine sends is the material's addressing
			// word at +$20 (repeat bits 16/17, flip bits 18/19) ORed onto the
			// texture record's format/size param — traced in the render-object
			// init at $02046374, which ORs [material+$20] with [texture+$10].
			// The castle hall's sun emblem (mat_sun, flip S+T) mirrors its four
			// quarters this way; clamp materials (mat_kuppa) keep all bits clear.
			m.TexParam = texRecs[ti].param | b.u32(r+0x20)
		}
		mats[i] = m
	}

	// The engine stores the scaled world matrices in its draw slots, while
	// the glTF inverse binds use the same matrices before the final scale.
	skel := skeleton(b, oBone, numBone)
	worlds := bindWorlds(skel)
	for i := range worlds {
		worlds[i] = worlds[i].Mul(Mat43{scale, 0, 0, 0, scale, 0, 0, 0, scale, 0, 0, 0})
	}
	bound := math.Max(1e4, 16*scale)
	// The matrix-slot map: a display list's MTX_RESTORE indices are SLOTS, and
	// slot k belongs to bone u16map[byteList[k]] — the byte list lives in the
	// sub-header words we previously ignored ({u32 count @+0, u32 listOff @+4}),
	// the u16 map at header +$2C (the engine reads both in its multi-matrix
	// path, $02044534/$020445E8). The goomba's list is [1,0,2]: slot 1 is the
	// body, slots 0/2 the feet — identity seeding put the body on a leg matrix.
	mapOff := int(b.u32(0x2C))
	boneOfSlot := func(sub int, k int) int {
		cnt, listOff := int(b.u32(sub)), int(b.u32(sub+4))
		if k >= cnt || listOff <= 0 || listOff+cnt > len(data) {
			return -1
		}
		mi := int(data[listOff+k])
		o := mapOff + mi*2
		if mapOff <= 0 || o+2 > len(data) {
			return -1
		}
		bone := int(le.Uint16(data[o:]))
		if bone >= numBone {
			return -1
		}
		return bone
	}
	stack := make([]Mat43, 32)
	for i := range stack {
		if i < numBone {
			stack[i] = worlds[i]
		} else if numBone > 0 {
			stack[i] = worlds[0]
		}
	}
	byMat := map[int][]Tri{}
	decodeDL := func(dlIdx int, world Mat43) []Tri {
		if dlIdx < 0 || dlIdx >= numDL {
			return nil
		}
		// A display list is an 8-byte record {count, subHeaderPtr}: `count`
		// sub-headers of 0x10 bytes at subHeaderPtr, each locating a GX command chunk
		// (gxSize at +8, gxPtr at +0xC). (An earlier read used a 0x10 stride with two
		// sub-headers per record, which silently merged pairs of adjacent display lists
		// and halved the index space — scrambling which material drew which geometry.)
		rec := oDL + dlIdx*0x08
		subCount, subPtr := int(b.u32(rec)), int(b.u32(rec+4))
		// Seed the matrix slots from the first sub-header's slot->bone list and
		// remember it to remap vertex joints below. (The record's chunks share
		// one command stream and, in the shipped models, one matrix list.)
		slotBone := map[int]int{}
		if subCount > 0 && subPtr > 0 && subPtr+0x10 <= len(data) {
			for k := 0; k < 32; k++ {
				if bone := boneOfSlot(subPtr, k); bone >= 0 {
					stack[k] = worlds[bone]
					slotBone[k] = bone
				}
			}
		}
		var gx []byte
		if subCount < 1 || subCount > 128 {
			return nil
		}
		for k := 0; k < subCount; k++ {
			sub := subPtr + k*0x10
			if sub <= 0 || sub+0x10 > len(data) {
				continue
			}
			sz, ptr := int(b.u32(sub+8)), int(b.u32(sub+0xC))
			if ptr <= 0 || sz <= 0 || ptr+sz > len(data) || sz > 0x40000 {
				continue
			}
			gx = append(gx, data[ptr:ptr+sz]...)
		}
		tris := DecodeDL(gx, stack, world, 0)
		// vertex joints: slot -> bone (skinned export skins by bone index)
		for i := range tris {
			for vi := range tris[i].V {
				if bone, ok := slotBone[tris[i].V[vi].J]; ok {
					tris[i].V[vi].J = bone
				}
			}
		}
		return tris
	}
	for bi := 0; bi < numBone; bi++ {
		bone := oBone + bi*0x40
		world := worlds[bi]
		cnt := int(b.u32(bone + 0x30))
		moff, doff := int(b.u32(bone+0x34)), int(b.u32(bone+0x38))
		for i := 0; i < cnt; i++ {
			if moff < 0 || doff < 0 || moff+i >= len(data) || doff+i >= len(data) {
				break
			}
			matIdx := int(data[moff+i])
			dlIdx := int(data[doff+i])
			for _, t := range decodeDL(dlIdx, world) {
				if !finiteTri(t, bound) {
					continue // guard: drop any triangle a bad matrix flung out of range
				}
				byMat[matIdx] = append(byMat[matIdx], t)
			}
		}
	}
	if len(byMat) == 0 {
		return nil, fmt.Errorf("sm64ds: %s has no geometry", name)
	}
	return &Model{ByMat: byMat, Mats: mats, Texs: texs, NumBones: numBone, Skel: skel}, nil
}

// finiteTri reports whether every vertex is finite and within the model's own
// legitimate range: DS vertices are fx4.12 (±8) and the exporter bakes 2^shift
// onto them, so anything past ~16 x 2^shift is a decode artifact (a bad matrix
// flinging a vertex out). The old fixed 1e4 bound silently discarded the
// skyboxes, which are authored at shift 13 (vertices to ±8 x 8192 = ±65536).
func finiteTri(t Tri, bound float64) bool {
	for _, v := range t.V {
		for _, c := range []float64{v.X, v.Y, v.Z} {
			if math.IsNaN(c) || math.IsInf(c, 0) || c > bound || c < -bound {
				return false
			}
		}
	}
	return true
}

func skeleton(b bmd, oBone, numBone int) []SkelJoint {
	skel := make([]SkelJoint, numBone)
	for i := 0; i < numBone; i++ {
		r := oBone + i*0x40
		fxv := func(o int) float64 { return float64(int32(b.u32(o))) / 4096 }
		angv := func(o int) float64 {
			return float64(uint16(le.Uint16(b.d[o:]))<<4) / 65536 * 2 * math.Pi
		}
		par := i + int(int16(le.Uint16(b.d[r+8:])))
		if par == i || par < 0 || par >= i {
			par = -1
		}
		skel[i] = SkelJoint{
			Name:   b.name(int(b.u32(r + 4))),
			Parent: par,
			S:      [3]float64{fxv(r + 0x10), fxv(r + 0x14), fxv(r + 0x18)},
			R:      [3]float64{angv(r + 0x1C), angv(r + 0x1E), angv(r + 0x20)},
			T:      [3]float64{fxv(r + 0x24), fxv(r + 0x28), fxv(r + 0x2C)},
		}
	}
	return skel
}
