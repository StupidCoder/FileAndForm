package jak

import (
	"image"
	"image/color"
	"sort"

	"fileandform.app/pocket-cabinet/jak/merc"
	"fileandform.app/pocket-cabinet/jak/tpage"
)

// level is one DGO's shared texture context.
type level struct {
	remap merc.RemapTable
	pages map[int]*tpage.Page
	cache map[texKey]texEntry
}

// eyeSpec bakes a character's runtime-composited eye slots (merc.CompositeEye
// — see merc/eyes.go for the render-eyes derivation). The disc marks the two
// eyes with programmer_eye_left/_right placeholder textures; the sizes and
// resting gaze are the character's live eye-control values (title-logo.state
// array at *eye-control-array*), lids open. The iris/pupil textures are the
// shared runtime bindings (bam-iris-16x16, autoeye-pupil); the lid texture is
// per-character (autoeye-lid default, the sidekick's sk-eye-lid override) —
// all verified against the live composite by TBP+CBP.
type eyeSpec struct {
	lid  string // lid texture name
	l, r merc.EyeParams
}

// eyeSpecs by export entry name. Gol and Maia have no captured eye-control
// (their cutscene doesn't run in the saved states); they get the human
// template Jak uses.
var humanEyes = eyeSpec{
	lid: "autoeye-lid",
	l:   merc.EyeParams{X: -0.1171875, Y: 0.046875, IrisSize: 0.890625, PupilSize: 0.4375, LidHeight: 1},
	r:   merc.EyeParams{X: 0.1171875, Y: 0.046875, IrisSize: 0.890625, PupilSize: 0.4375, LidHeight: 1},
}

var eyeSpecs = map[string]eyeSpec{
	"eichar": humanEyes,
	"sidekick": {
		lid: "sk-eye-lid",
		l:   merc.EyeParams{X: -0.1953125, Y: 0.203125, IrisSize: 0.375, LidHeight: 1},
		r:   merc.EyeParams{X: 0.1953125, Y: 0.203125, IrisSize: 0.375, LidHeight: 1},
	},
	"evilbro": humanEyes,
	"evilsis": humanEyes,
}

// findTex locates a texture by name across the level's pages (raw GS alpha).
func (l *level) findTex(name string) image.Image {
	ids := make([]int, 0, len(l.pages))
	for id := range l.pages {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	for _, id := range ids {
		pg := l.pages[id]
		for i := range pg.Textures {
			if pg.Textures[i].Name == name && pg.Textures[i].W > 0 {
				img, err := pg.DecodeGS(&pg.Textures[i], 0)
				requireTexture(err)
				return img
			}
		}
	}
	return nil
}

// eyeImage composites one eye slot for the entry's spec.
func (l *level) eyeImage(spec eyeSpec, right bool) image.Image {
	iris := l.findTex("bam-iris-16x16")
	pupil := l.findTex("autoeye-pupil")
	lid := l.findTex(spec.lid)
	if iris == nil || pupil == nil || lid == nil {
		return nil
	}
	p := spec.l
	if right {
		p = spec.r
	}
	return merc.CompositeEye(iris, pupil, lid, p, right).Image()
}

type texEntry struct {
	img   image.Image
	blend bool
}

// Material modes, per effect (see resolve).
const (
	modeCutout = iota // base bucket: ATE GEQUAL 0x26 cutout
	modeOpaque        // alpha bucket: the replace pass covers every texel
)

type texKey struct {
	id   uint32
	mode int
}

// resolve maps a fragment's adgif to a GLB material under the measured
// bucket semantics (cmd/gsaudit on captured frames, root-ordered walk):
//
//   - flag-0 effects draw in the base merc bucket: PRIM ABE=0 and TEST
//     {ATE=1 ATST=GEQUAL AREF=0x26 AFAIL=KEEP} — binary cutout at the
//     hardware threshold (modeCutout).
//   - flag-0x100 effects draw in the alpha bucket with TEST ATE=0 (never
//     a cutout) and a per-fragment SEQUENCE of ALPHA equations: source-
//     over (0x44), REPLACE (0x00) and additive-by-dest-alpha (0x58, the
//     envmap shine; the logo's electric effect adds plain additive 0x68).
//     The replace pass gives every texel full coverage, so the net base
//     is opaque (modeOpaque); the additive shine passes are a separate
//     open item. The disc adgifs all carry source-over — the runtime
//     chain rewrites ALPHA per pass, so the disc value must not be used
//     to pick a mode.
func (l *level) resolve(s merc.ShaderRef, flags int, eyes *eyeSpec) merc.Material {
	mode := modeCutout
	if flags&0x100 != 0 {
		mode = modeOpaque
	}
	id := l.remap.Lookup(s.RawID)
	key := texKey{id, mode}
	if e, ok := l.cache[key]; ok {
		return merc.Material{Image: e.img, Blend: e.blend}
	}
	pg := l.pages[int(id>>20)]
	idx := int(id >> 8 & 0xFFF)
	if pg == nil || idx >= len(pg.Textures) || pg.Textures[idx].W == 0 {
		l.cache[key] = texEntry{}
		return merc.Material{}
	}
	// The 4x4 programmer_eye placeholders mark the runtime-composited eye
	// slots: bake them with the character's eye spec (uncached — the
	// composite is per-character, the cache key is only the texture id).
	if eyes != nil {
		switch pg.Textures[idx].Name {
		case "programmer_eye_left":
			if img := l.eyeImage(*eyes, false); img != nil {
				return merc.Material{Image: img}
			}
		case "programmer_eye_right":
			if img := l.eyeImage(*eyes, true); img != nil {
				return merc.Material{Image: img}
			}
		}
	}
	img, err := pg.Decode(&pg.Textures[idx], 0)
	requireTexture(err)
	out := gsAlpha(img, mode)
	l.cache[key] = texEntry{out, false}
	return merc.Material{Image: out}
}

// gsAlpha renders a texture's GS alpha channel (CLUT alpha, 0x80 = 1.0)
// into GLB semantics for the given material mode — see resolve for where
// the modes come from.
func gsAlpha(src image.Image, mode int) image.Image {
	b := src.Bounds()
	out := image.NewRGBA(b)
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, bl, a := src.At(x, y).RGBA()
			var a8 uint8
			switch mode {
			case modeCutout: // binary at the alpha-test threshold
				a8 = 255
				if a>>8 < 0x26 { // GS units: CLUT alpha 0x80 = 1.0
					a8 = 0
				}
			case modeOpaque:
				a8 = 255
			}
			out.SetRGBA(x, y, color.RGBA{uint8(r >> 8), uint8(g >> 8), uint8(bl >> 8), a8})
		}
	}
	return out
}

// The top-level decoder catches malformed texture data before returning a GLB.
func requireTexture(err error) {
	if err != nil {
		panic(err)
	}
}
