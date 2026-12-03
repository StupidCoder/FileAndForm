package n3ds

import (
	"encoding/binary"
	"fmt"
	"image"
	"math"
)

// Yaz0 decompresses a Yaz0 stream (magic "Yaz0", big-endian uncompressed size at
// +4, then run-length groups: a control byte whose high-to-low bits select, per
// step, a literal byte or a back-reference (nibble length + 12-bit distance, with
// a trailing length byte when the nibble is zero)).
func Yaz0(b []byte) ([]byte, error) {
	if len(b) < 16 || string(b[:4]) != "Yaz0" {
		return nil, fmt.Errorf("not a Yaz0 stream")
	}
	size := binary.BigEndian.Uint32(b[4:])
	if size > 32*1024*1024 {
		return nil, fmt.Errorf("Yaz0: archive exceeds 32 MiB")
	}
	out := make([]byte, 0, size)
	src := 16
	for uint32(len(out)) < size {
		if src >= len(b) {
			return nil, fmt.Errorf("Yaz0: truncated at %d/%d", len(out), size)
		}
		ctrl := b[src]
		src++
		for i := 0; i < 8 && uint32(len(out)) < size; i++ {
			if src >= len(b) {
				return nil, fmt.Errorf("Yaz0: missing run at %d/%d", len(out), size)
			}
			if ctrl&0x80 != 0 {
				out = append(out, b[src])
				src++
			} else {
				if src+2 > len(b) {
					return nil, fmt.Errorf("Yaz0: truncated back-reference")
				}
				b1, b2 := b[src], b[src+1]
				src += 2
				dist := (int(b1&0x0F)<<8 | int(b2)) + 1
				n := int(b1 >> 4)
				if n == 0 {
					if src >= len(b) {
						return nil, fmt.Errorf("Yaz0: missing extended run length")
					}
					n = int(b[src]) + 0x12
					src++
				} else {
					n += 2
				}
				start := len(out) - dist
				if start < 0 || uint64(len(out)+n) > uint64(size) {
					return nil, fmt.Errorf("Yaz0: back-reference outside the decoded data")
				}
				for j := 0; j < n; j++ {
					out = append(out, out[start+j])
				}
			}
			ctrl <<= 1
		}
	}
	return out, nil
}

func readCStr(b []byte, off int64) string {
	end := off
	for end < int64(len(b)) && b[end] != 0 {
		end++
	}
	return string(b[off:end])
}

// cgfx_anim.go decodes a CGFX skeletal animation (CANM) into per-bone hermite
// curves over the nine transform components. The banner's animation is what
// makes the HOME-Menu scene move, so this is the file that gets Mario jumping.
//
// CANM layout (offsets from the magic word):
//
//	+0x08 name          +0x0C target group name ("SkeletalAnimation")
//	+0x10 loop mode     +0x14 frame count (f32)
//	+0x18 member count  +0x1C members DICT ptr
//
// Each member (one animated bone) is a transform record:
//
//	+0x00 flags — bits 16..24 mark transform slots *absent*; a clear bit means
//	      the matching slot pointer is live
//	+0x04/+0x08 name ptrs (member path and bone name)
//	+0x14 nine slot words: scaleXYZ, rotateXYZ, translateXYZ, each 0 or a
//	      self-relative pointer to a segment
//
// A segment is {startFrame f32, endFrame f32, flags, ptr → {count, curve ptrs}};
// a curve is {startFrame, endFrame, flags, keyCount, invDuration f32, keys}. The
// only key encoding seen in banners (curve flags 0x68) is the full-float hermite
// triple (frame, value, inSlope==outSlope), 12 bytes per key — anything else is
// rejected loudly rather than mis-decoded.
type AnimKey struct {
	Frame, Value float32

	// The tangents on either side of the key. Most encodings store one slope
	// and use it for both; the BCH containers also carry a form with two
	// (bch_anim.go), so they are kept apart here.
	Slope, OutSlope float32
}

// AnimCurve is one component's keyframe list.
type AnimCurve struct {
	Keys []AnimKey
}

// Eval samples the curve at a frame with cubic-hermite interpolation, clamping
// outside the keyed range.
func (c *AnimCurve) Eval(frame float32) float32 {
	k := c.Keys
	if len(k) == 0 {
		return 0
	}
	if frame <= k[0].Frame {
		return k[0].Value
	}
	if frame >= k[len(k)-1].Frame {
		return k[len(k)-1].Value
	}
	i := 0
	for i+1 < len(k) && k[i+1].Frame <= frame {
		i++
	}
	a, b := k[i], k[i+1]
	h := b.Frame - a.Frame
	t := (frame - a.Frame) / h
	t2, t3 := t*t, t*t*t
	return (2*t3-3*t2+1)*a.Value + (t3-2*t2+t)*h*a.OutSlope +
		(-2*t3+3*t2)*b.Value + (t3-t2)*h*b.Slope
}

// Transform slot indices within BoneAnim.Curves.
const (
	SlotScaleX = iota
	SlotScaleY
	SlotScaleZ
	SlotRotX
	SlotRotY
	SlotRotZ
	SlotTransX
	SlotTransY
	SlotTransZ
)

// BoneAnim is one animated bone: a curve per transform slot (nil = not animated).
type BoneAnim struct {
	Bone   string
	Curves [9]*AnimCurve
}

// SkelAnim is a decoded CANM.
type SkelAnim struct {
	Name    string
	Frames  float32
	Loop    bool
	Members []BoneAnim
}

// mortonXY returns the pixel coordinate inside an 8×8 tile for index i in the
// tile's Morton (Z-order) sequence: bits interleave as x0,y0,x1,y1,x2,y2.
func mortonXY(i int) (int, int) {
	x := (i & 1) | (i>>1)&2 | (i>>2)&4
	y := (i>>1)&1 | (i>>2)&2 | (i>>3)&4
	return x, y
}

// decodeTiledN decodes an uncompressed texture of bpp bytes per pixel, laid out
// as raster-ordered 8×8 tiles with Morton order inside each tile.
func decodeTiledN(data []byte, w, h, bpp int, px func([]byte) [4]byte) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	p := 0
	for ty := 0; ty < h; ty += 8 {
		for tx := 0; tx < w; tx += 8 {
			for i := 0; i < 64; i++ {
				x, y := mortonXY(i)
				c := px(data[p : p+bpp])
				p += bpp
				o := img.PixOffset(tx+x, ty+y)
				copy(img.Pix[o:o+4], c[:])
			}
		}
	}
	return img
}

// decodeTiled4 decodes a 4-bit-per-pixel tiled texture (two pixels per byte,
// low nibble first in Morton order).
func decodeTiled4(data []byte, w, h int, px func(byte) [4]byte) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	n := 0 // nibble index
	for ty := 0; ty < h; ty += 8 {
		for tx := 0; tx < w; tx += 8 {
			for i := 0; i < 64; i++ {
				x, y := mortonXY(i)
				b := data[n/2]
				v := b & 15
				if n%2 == 1 {
					v = b >> 4
				}
				n++
				c := px(v)
				o := img.PixOffset(tx+x, ty+y)
				copy(img.Pix[o:o+4], c[:])
			}
		}
	}
	return img
}

// decodeETC1 decodes a 3DS ETC1 texture: raster-ordered 8×8 tiles, each holding
// four 4×4 ETC1 blocks in Z-order — (0,0), (4,0), (0,4), (4,4) — and each block
// stored as one little-endian u64 whose big-endian byte view is the standard
// ETC1 block encoding.
func decodeETC1(data []byte, w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	p := 0
	for ty := 0; ty < h; ty += 8 {
		for tx := 0; tx < w; tx += 8 {
			for _, sub := range [4][2]int{{0, 0}, {4, 0}, {0, 4}, {4, 4}} {
				v := binary.LittleEndian.Uint64(data[p:])
				p += 8
				decodeETC1Block(img, tx+sub[0], ty+sub[1], v)
			}
		}
	}
	return img
}

// decodeETC1A4 decodes the ETC1A4 variant: the same 4×4 ETC1 colour blocks, each
// preceded by eight bytes carrying a 4-bit alpha per texel. The alpha nibbles use
// ETC1's own column-major pixel numbering (i = x*4 + y), so the two halves of a
// sub-block index their texels the same way. Sixteen bytes per block — one byte
// per texel, twice ETC1's size.
func decodeETC1A4(data []byte, w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	p := 0
	for ty := 0; ty < h; ty += 8 {
		for tx := 0; tx < w; tx += 8 {
			for _, sub := range [4][2]int{{0, 0}, {4, 0}, {0, 4}, {4, 4}} {
				alpha := binary.LittleEndian.Uint64(data[p:])
				colour := binary.LittleEndian.Uint64(data[p+8:])
				p += 16
				bx, by := tx+sub[0], ty+sub[1]
				decodeETC1Block(img, bx, by, colour)
				for x := 0; x < 4; x++ {
					for y := 0; y < 4; y++ {
						px, py := bx+x, by+y
						if px >= w || py >= h {
							continue
						}
						a := byte(alpha>>uint(4*(x*4+y))) & 0xF
						img.Pix[img.PixOffset(px, py)+3] = a * 17
					}
				}
			}
		}
	}
	return img
}

// decodeETC1Block expands one 4×4 ETC1 block at (bx, by). Bit layout per the
// ETC1 specification, taking the u64 as its big-endian byte sequence b0..b7:
// b0..b2 base colours, b3 = table codes | diff | flip, b4..b7 the 2-bit pixel
// indices (MSB half then LSB half, pixels in column-major order).
func decodeETC1Block(img *image.NRGBA, bx, by int, v uint64) {
	b := [8]byte{}
	for i := range b {
		b[i] = byte(v >> (56 - 8*i))
	}
	diff := b[3]&2 != 0
	flip := b[3]&1 != 0
	table0 := int(b[3] >> 5)
	table1 := int(b[3] >> 2 & 7)

	var base [2][3]int32
	if diff {
		for ch := 0; ch < 3; ch++ {
			c5 := int32(b[ch] >> 3)
			d3 := int32(b[ch] & 7)
			if d3 >= 4 {
				d3 -= 8
			}
			c2 := c5 + d3
			base[0][ch] = c5<<3 | c5>>2
			base[1][ch] = c2<<3 | c2>>2
		}
	} else {
		for ch := 0; ch < 3; ch++ {
			c0 := int32(b[ch] >> 4)
			c1 := int32(b[ch] & 15)
			base[0][ch] = c0*16 + c0
			base[1][ch] = c1*16 + c1
		}
	}

	msb := uint32(b[4])<<8 | uint32(b[5])
	lsb := uint32(b[6])<<8 | uint32(b[7])
	for x := 0; x < 4; x++ {
		for y := 0; y < 4; y++ {
			i := uint(x*4 + y) // column-major pixel numbering
			sub := 0
			if (!flip && x >= 2) || (flip && y >= 2) {
				sub = 1
			}
			table := table0
			if sub == 1 {
				table = table1
			}
			mag := etc1Modifiers[table][lsb>>i&1]
			if msb>>i&1 != 0 {
				mag = -mag
			}
			px, py := bx+x, by+y
			if px >= img.Rect.Max.X || py >= img.Rect.Max.Y {
				continue
			}
			o := img.PixOffset(px, py)
			for ch := 0; ch < 3; ch++ {
				c := base[sub][ch] + mag
				if c < 0 {
					c = 0
				}
				if c > 255 {
					c = 255
				}
				img.Pix[o+ch] = uint8(c)
			}
			img.Pix[o+3] = 255
		}
	}
}

// DecodePICATexture decodes one mip level of a texture in the PICA200's own
// format numbering — the values register 0x08E (and its unit-1/2 twins) carry,
// which is how the *game* asset containers name a format, as opposed to the GL
// enums CGFX uses. gpu_texture.go decodes the same fourteen formats out of
// emulated memory; this decodes them out of a byte slice.
func DecodePICATexture(data []byte, format uint32, w, h int) (*image.NRGBA, error) {
	if w <= 0 || h <= 0 {
		return nil, fmt.Errorf("texture: %dx%d is not a size", w, h)
	}
	need := int64(w) * int64(h) * int64(picaTexBits[format&0xF]) / 8
	if int64(len(data)) < need {
		return nil, fmt.Errorf("texture: format 0x%X at %dx%d needs %d bytes, have %d", format, w, h, need, len(data))
	}
	switch format & 0xF {
	case 0x0: // RGBA8
		return decodeTiledN(data, w, h, 4, func(p []byte) [4]byte { return [4]byte{p[3], p[2], p[1], p[0]} }), nil
	case 0x1: // RGB8
		return decodeTiledN(data, w, h, 3, func(p []byte) [4]byte { return [4]byte{p[2], p[1], p[0], 255} }), nil
	case 0x2: // RGBA5551
		return decodeTiledN(data, w, h, 2, func(p []byte) [4]byte {
			v := binary.LittleEndian.Uint16(p)
			r, g, b := byte(v>>11)&31, byte(v>>6)&31, byte(v>>1)&31
			return [4]byte{r<<3 | r>>2, g<<3 | g>>2, b<<3 | b>>2, byte(v&1) * 255}
		}), nil
	case 0x3: // RGB565
		return decodeTiledN(data, w, h, 2, func(p []byte) [4]byte {
			v := binary.LittleEndian.Uint16(p)
			r, g, b := byte(v>>11)&31, byte(v>>5)&63, byte(v)&31
			return [4]byte{r<<3 | r>>2, g<<2 | g>>4, b<<3 | b>>2, 255}
		}), nil
	case 0x4: // RGBA4
		return decodeTiledN(data, w, h, 2, func(p []byte) [4]byte {
			v := binary.LittleEndian.Uint16(p)
			return [4]byte{byte(v>>12) * 17, byte(v>>8&15) * 17, byte(v>>4&15) * 17, byte(v&15) * 17}
		}), nil
	case 0x5: // LA8
		return decodeTiledN(data, w, h, 2, func(p []byte) [4]byte { return [4]byte{p[1], p[1], p[1], p[0]} }), nil
	case 0x6: // HILO8 — two channels of a bump/normal map, high byte first
		return decodeTiledN(data, w, h, 2, func(p []byte) [4]byte { return [4]byte{p[1], p[0], 0, 255} }), nil
	case 0x7: // L8
		return decodeTiledN(data, w, h, 1, func(p []byte) [4]byte { return [4]byte{p[0], p[0], p[0], 255} }), nil
	case 0x8: // A8
		return decodeTiledN(data, w, h, 1, func(p []byte) [4]byte { return [4]byte{255, 255, 255, p[0]} }), nil
	case 0x9: // LA4
		return decodeTiledN(data, w, h, 1, func(p []byte) [4]byte {
			l := p[0] >> 4 * 17
			return [4]byte{l, l, l, p[0] & 0xF * 17}
		}), nil
	case 0xA: // L4
		return decodeTiled4(data, w, h, func(n byte) [4]byte { return [4]byte{n * 17, n * 17, n * 17, 255} }), nil
	case 0xB: // A4
		return decodeTiled4(data, w, h, func(n byte) [4]byte { return [4]byte{255, 255, 255, n * 17} }), nil
	case 0xC: // ETC1
		return decodeETC1(data, w, h), nil
	default: // 0xD, ETC1A4
		return decodeETC1A4(data, w, h), nil
	}
}

// picaTexBits is each PICA texture format's bits per texel — also what says how
// far the next mip level starts.
var picaTexBits = [16]int{32, 24, 16, 16, 16, 16, 16, 8, 8, 8, 4, 4, 4, 8, 8, 8}

// PICAWrap is a sampler's wrap mode, as the PICA200 encodes it in the texture
// unit's parameter register (0x083 / 0x093 / 0x09B, bits 12-14 for S and 8-10
// for T).
type PICAWrap uint8

// glTF sampler wrap enums.
const (
	GLTFRepeat   = 10497
	GLTFClamp    = 33071
	GLTFMirrored = 33648
)

// GLTF maps a PICA wrap mode onto glTF's. CLAMP_TO_BORDER has no glTF
// equivalent (glTF has no border colour), so it is refused rather than silently
// downgraded to clamp-to-edge.
func (w PICAWrap) GLTF() (int, error) {
	switch w {
	case WrapClampToEdge:
		return GLTFClamp, nil
	case WrapRepeat:
		return GLTFRepeat, nil
	case WrapMirroredRepeat:
		return GLTFMirrored, nil
	}
	return 0, fmt.Errorf("wrap mode %d (clamp-to-border) has no glTF equivalent", w)
}

// tevSrc/tevOp are the decoded selectors of one operand.
type tevOperand struct {
	src uint8 // the TEV source id (0-15)
	op  uint8 // the operand multiplexer
}

// tevStage is one decoded combiner stage.
type tevStage struct {
	colr [3]tevOperand
	alph [3]tevOperand

	combC, combA uint8 // combine ops
	scaleC       uint8 // shift applied to the colour result
	scaleA       uint8 // shift applied to the alpha result
	konst        rgba

	updC, updA bool // does this stage write the combiner buffer (stages 0-3 only)
}

// tevState is the whole fragment back end for a draw: the six stages, the combiner
// buffer's initial colour, and the alpha test.
type tevState struct {
	stages [6]tevStage

	bufColor rgba // 0x0FD, the buffer colour stage 1 sees

	texEnable uint32 // 0x080 bits 0-2

	alphaTest bool
	alphaFunc uint8
	alphaRef  int32
}

// tevStateFromRegs decodes the fragment back end out of a PICA register file.
// It is written against a register file rather than the GPU so that the same
// decode reads a *material's* command list straight out of an asset (bch.go),
// which is the only place that says which stages belong to that material.
func tevStateFromRegs(r *[0x300]uint32) tevState {
	var t tevState
	t.texEnable = r[0x080]

	upd := r[0x0E0] // buffer-update flags: colour bits 8-11, alpha 12-15
	t.bufColor = rgba{
		int32(r[0x0FD] & 0xFF), int32(r[0x0FD] >> 8 & 0xFF),
		int32(r[0x0FD] >> 16 & 0xFF), int32(r[0x0FD] >> 24 & 0xFF),
	}

	for s := 0; s < 6; s++ {
		base := tevStageBase[s]
		src := r[base]
		opd := r[base+1]
		cmb := r[base+2]
		scale := r[base+4]

		st := &t.stages[s]
		for i := 0; i < 3; i++ {
			st.colr[i] = tevOperand{
				src: uint8(src >> (4 * uint(i)) & 0xF),
				op:  uint8(opd >> (4 * uint(i)) & 0xF),
			}
			st.alph[i] = tevOperand{
				src: uint8(src >> (16 + 4*uint(i)) & 0xF),
				op:  uint8(opd >> (12 + 4*uint(i)) & 7),
			}
		}
		st.combC = uint8(cmb & 0xF)
		st.combA = uint8(cmb >> 16 & 0xF)
		st.scaleC = uint8(scale & 3)
		st.scaleA = uint8(scale >> 16 & 3)
		st.konst = rgba{
			int32(r[base+3] & 0xFF), int32(r[base+3] >> 8 & 0xFF),
			int32(r[base+3] >> 16 & 0xFF), int32(r[base+3] >> 24 & 0xFF),
		}
		// Only the first four stages can write the combiner buffer at all: the update
		// masks are four bits wide, not six.
		if s < 4 {
			st.updC = upd>>(8+uint(s))&1 != 0
			st.updA = upd>>(12+uint(s))&1 != 0
		}
	}

	// Alpha test (0x104): bit0 enable, bits 4-6 func, bits 8-15 reference.
	at := r[0x104]
	t.alphaTest = at&1 != 0
	t.alphaFunc = uint8(at >> 4 & 7)
	t.alphaRef = int32(at >> 8 & 0xFF)
	return t
}

var tevStageBase = [6]uint32{0x0C0, 0x0C8, 0x0D0, 0x0D8, 0x0F0, 0x0F8}

type rgba struct{ r, g, b, a int32 }

// tevColorOperand applies a colour-lane operand multiplexer.
func tevColorOperand(s rgba, op uint32) rgba {
	switch op {
	case 0:
		return s
	case 1:
		return rgba{255 - s.r, 255 - s.g, 255 - s.b, s.a}
	case 2:
		return rgba{s.a, s.a, s.a, s.a}
	case 3:
		return rgba{255 - s.a, 255 - s.a, 255 - s.a, 255 - s.a}
	case 4:
		return rgba{s.r, s.r, s.r, s.r}
	case 5:
		return rgba{255 - s.r, 255 - s.r, 255 - s.r, 255 - s.r}
	case 8:
		return rgba{s.g, s.g, s.g, s.g}
	case 9:
		return rgba{255 - s.g, 255 - s.g, 255 - s.g, 255 - s.g}
	case 12:
		return rgba{s.b, s.b, s.b, s.b}
	case 13:
		return rgba{255 - s.b, 255 - s.b, 255 - s.b, 255 - s.b}
	}
	return s
}

// tevAlphaOperand applies an alpha-lane operand multiplexer.
func tevAlphaOperand(s rgba, op uint32) int32 {
	switch op {
	case 0:
		return s.a
	case 1:
		return 255 - s.a
	case 2:
		return s.r
	case 3:
		return 255 - s.r
	case 4:
		return s.g
	case 5:
		return 255 - s.g
	case 6:
		return s.b
	default:
		return 255 - s.b
	}
}

// tevCombine applies one combine op to one lane (values 0-255).
func tevCombine(op uint32, a, b, c int32) (int32, bool) {
	switch op {
	case 0: // replace
		return a, true
	case 1: // modulate
		return a * b / 255, true
	case 2: // add
		return a + b, true
	case 3: // add signed
		return a + b - 128, true
	case 4: // interpolate: a·c + b·(1-c)
		return (a*c + b*(255-c)) / 255, true
	case 5: // subtract
		return a - b, true
	case 8: // multiply then add: a·b + c
		return a*b/255 + c, true
	case 9: // add then multiply: (a+b)·c
		return clampi(a+b, 0, 255) * c / 255, true
	}
	return 0, false
}

func clamp255(f float32) int32 {
	if f < 0 {
		return 0
	}
	if f > 255 {
		return 255
	}
	return int32(f)
}

func clampi(v, lo, hi int32) int32 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// run executes the combiner stages over already-resolved inputs and returns the
// final colour. It is separated from fragment() because the same six stages are
// what a *material* means by its own surface: bch.go runs this against a
// material's own command list, with the lighting inputs neutral, to recover the
// albedo a texture-plus-constants chain describes. ok=false means a stage names
// a source or combine op this model does not implement.
func (t *tevState) run(vertex, fragPrim, fragSec rgba, tex [3]rgba) (rgba, bool) {
	prev := vertex

	// The combiner buffer is delayed by one stage. Stage 0 reads zero (not the
	// configured buffer colour — that only reaches stage 1), and a stage's
	// contribution to the buffer is not visible to the stage immediately after
	// it, but to the one after that. Only the first four stages can write it at
	// all: the update masks are four bits wide, not six.
	var buf rgba
	next := t.bufColor

	// fetch resolves a TEV source id. It was a closure, called 36 times per fragment;
	// the sources it selects between are all in hand here, so it is a plain switch.
	fetch := func(sel uint8) (rgba, bool) {
		switch sel {
		case 0: // PrimaryColor: the interpolated vertex colour
			return vertex, true
		case 1: // PrimaryFragmentColor: the lighting unit's diffuse output
			return fragPrim, true
		case 2: // SecondaryFragmentColor: the lighting unit's specular output
			return fragSec, true
		case 3:
			return tex[0], true
		case 4:
			return tex[1], true
		case 5:
			return tex[2], true
		case 13:
			return buf, true
		case 15:
			return prev, true
		}
		return rgba{}, false
	}

	for i := range t.stages {
		s := &t.stages[i]

		var cin [3]rgba
		for j := 0; j < 3; j++ {
			o := s.colr[j]
			src, okf := rgba{}, true
			if o.src == 14 { // Constant: decoded per stage, not a shared source
				src = s.konst
			} else if src, okf = fetch(o.src); !okf {
				return rgba{}, false
			}
			cin[j] = tevColorOperand(src, uint32(o.op))
		}
		var ain [3]int32
		for j := 0; j < 3; j++ {
			o := s.alph[j]
			src, okf := rgba{}, true
			if o.src == 14 {
				src = s.konst
			} else if src, okf = fetch(o.src); !okf {
				return rgba{}, false
			}
			ain[j] = tevAlphaOperand(src, uint32(o.op))
		}

		cr, okc := tevCombine(uint32(s.combC), cin[0].r, cin[1].r, cin[2].r)
		cg, _ := tevCombine(uint32(s.combC), cin[0].g, cin[1].g, cin[2].g)
		cb, _ := tevCombine(uint32(s.combC), cin[0].b, cin[1].b, cin[2].b)
		ca, oka := tevCombine(uint32(s.combA), ain[0], ain[1], ain[2])
		if !okc || !oka {
			return rgba{}, false
		}

		out := rgba{
			clampi(cr<<s.scaleC, 0, 255),
			clampi(cg<<s.scaleC, 0, 255),
			clampi(cb<<s.scaleC, 0, 255),
			clampi(ca<<s.scaleA, 0, 255),
		}
		buf = next
		if s.updC {
			next.r, next.g, next.b = out.r, out.g, out.b
		}
		if s.updA {
			next.a = out.a
		}
		prev = out
	}
	return prev, true
}

// f24bits converts a 24-bit PICA float (in the low 24 bits) to float32.
func f24bits(v uint32) float32 {
	sign := v >> 23 & 1
	exp := v >> 16 & 0x7F
	man := v & 0xFFFF
	if exp == 0 && man == 0 {
		if sign != 0 {
			return float32(math.Copysign(0, -1))
		}
		return 0
	}
	// Rebias 63 → 127 and widen the mantissa 16 → 23 bits.
	f := sign<<31 | (exp+64)<<23 | man<<7
	return math.Float32frombits(f)
}

// unpackF24x4 unpacks three words into a float24 vec4. The packing puts w in
// the top 24 bits of the first word and x in the low 24 bits of the last, each
// component's bits flowing into the next word: [w0: w<<8 | z>>16] [w1: z<<16 |
// y>>8] [w2: y<<24 | x].
func unpackF24x4(w0, w1, w2 uint32) [4]float32 {
	return [4]float32{
		f24bits(w2 & 0xFFFFFF),
		f24bits((w1&0xFFFF)<<8 | w2>>24),
		f24bits((w0&0xFF)<<16 | w1>>16),
		f24bits(w0 >> 8),
	}
}

const (
	regAttrBase     = 0x200 // physical>>3 of the attribute-buffer arena
	regAttrFmtLow   = 0x201 // 12 × 4-bit component formats
	regAttrFmtHigh  = 0x202 // + fixed-attr mask + attribute count
	regNumVertices  = 0x228
	regIndexConfig  = 0x227 // index-buffer offset + 8/16-bit flag
	regVshAttrPermL = 0x2BB
	regVshAttrPermH = 0x2BC
	regVshFloatCfg  = 0x2C0 // uniform upload: start index + f32 flag
	regVshFloatData = 0x2C1 // 0x2C1-0x2C8: uniform data FIFO
)

func f32bits(v uint32) float32 { return math.Float32frombits(v) }

// toF24 quantises an IEEE-754 float32 to what a PICA200 shader constant can
// actually hold. The shader register file is float24 (1 sign, 7 exponent, 16
// mantissa) — a uniform uploaded in "f32 mode" is converted on the way in, and
// float24 has no NaN: the exponent field is too narrow to hold the f32
// all-ones exponent, so a NaN/Inf pattern does not survive the trip.
//
// This is load-bearing, not pedantry. Captain Toad disables stereoscopic 3D by
// poisoning the stereo uniform (c4) with the quiet-NaN word 0x7FC00000 every
// frame, and its vertex shader then guards the stereo block with "skip unless
// this parameter differs from zero". Kept as an f32 NaN the guard's !=
// comparison is true (IEEE says NaN differs from everything), the stereo maths
// runs, and NaN floods the clip position — every triangle in the game is
// rejected and both screens stay black. Quantised, the parameter is an ordinary
// finite number and the shader behaves.
func toF24(v float32) float32 {
	b := math.Float32bits(v)
	sign, exp, man := b>>31, int(b>>23&0xFF), b&0x7FFFFF
	switch {
	case exp == 0xFF: // NaN or Inf: no float24 encoding — the pattern is lost
		exp, man = 0, 0
	case exp == 0: // (sub)normal below float24's range: flushes to zero
		man = 0
	default:
		e := exp - 127 + 63 // rebias 127 → 63
		if e <= 0 {         // underflows float24's exponent → zero
			exp, man = 0, 0
		} else if e >= 0x7F { // overflows → the largest finite float24
			exp, man = 127+63-1, 0x7F0000
		} else {
			exp = e + 64 // back to an f32 exponent
			man &^= 0x7F // float24 keeps 16 mantissa bits; drop the low 7
		}
	}
	if exp == 0 && man == 0 {
		if sign != 0 {
			return float32(math.Copysign(0, -1))
		}
		return 0
	}
	return math.Float32frombits(sign<<31 | uint32(exp)<<23 | man)
}

// The four wrap modes. gpu_texture.go's wrapCoord implements them.
const (
	WrapClampToEdge    PICAWrap = 0
	WrapClampToBorder  PICAWrap = 1
	WrapRepeat         PICAWrap = 2
	WrapMirroredRepeat PICAWrap = 3
)

// etc1Modifiers is the ETC1 modifier table: per codeword, the small and large
// luminance offsets (the sign comes from the pixel index's MSB).
var etc1Modifiers = [8][2]int32{
	{2, 8}, {5, 17}, {9, 29}, {13, 42}, {18, 60}, {24, 80}, {33, 106}, {47, 183},
}
