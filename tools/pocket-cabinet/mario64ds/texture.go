// Package nitro decodes the Nintendo NITRO-System 3D resource formats used by DS
// games — starting with the textures and palettes packed in an NSBTX/`BTX0` file (a
// `TEX0` block). It is graphics-format code, the DS analogue of tools/c64/gfx and
// tools/gameboy's decoders: it turns the on-cartridge bytes into Go images and makes
// no assumptions about the game.
//
// A TEX0 block holds two NITRO resource dictionaries — one naming the textures, one
// naming the palettes — plus the raw texel and palette-colour data they index into.
// The five DS texture formats supported here are the paletted and direct ones; the
// 4x4-block-compressed format (5) is recognised but not yet decoded.
package mario64ds

import (
	"fmt"
	"image"
	"image/color"
)

// Texture is one decoded, named texture.
type Texture struct {
	Name   string
	Img    *image.NRGBA
	Format int
	Width  int
	Height int
}

// DecodeTexture decodes one DS texture from raw offsets and a texImageParam word,
// for containers other than TEX0 (e.g. Super Mario 64 DS's own BMD model format).
// texelOff is the texel data; palIdxOff the 4x4-format palette-index data (used
// only for format 5); palOff the palette base. Format, width and height come from
// param (the standard DS texImageParam; its low 16 offset bits are ignored here).
func DecodeTexture(data []byte, texelOff, palIdxOff, palOff int, param uint32) (Texture, error) {
	fmtID := int(param>>26) & 7
	w := 8 << (int(param>>20) & 7)
	h := 8 << (int(param>>23) & 7)
	color0 := param&(1<<29) != 0
	if texelOff < 0 || palIdxOff < 0 || palOff < 0 {
		return Texture{}, fmt.Errorf("nitro: invalid texture offsets")
	}
	var img *image.NRGBA
	if fmtID == 5 {
		img = decode4x4(data, texelOff, palIdxOff, palOff, w, h)
	} else {
		var err error
		if img, err = decodeTexture(data, texelOff, palOff, fmtID, w, h, color0); err != nil {
			return Texture{}, err
		}
	}
	return Texture{Img: img, Format: fmtID, Width: w, Height: h}, nil
}

// decode4x4 decodes a format-5 (4x4-block-compressed) texture: a grid of 4x4-pixel
// blocks, each with 16 two-bit texel indices (one 32-bit word) and a 16-bit palette
// word — bits 0-13 a sub-palette offset (in 4-byte steps, relative to the texture's
// palette), bits 14-15 a mode selecting how the four 2-bit values map to colours
// (two of them may be interpolations, one may be transparent).
func decode4x4(data []byte, texel, palIdx, palBase, w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	bw := w / 4
	for by := 0; by < h/4; by++ {
		for bx := 0; bx < bw; bx++ {
			blk := by*bw + bx
			if texel+blk*4+4 > len(data) || palIdx+blk*2+2 > len(data) {
				continue
			}
			texels := le.Uint32(data[texel+blk*4:])
			info := le.Uint16(data[palIdx+blk*2:])
			cbase := palBase + int(info&0x3FFF)*4
			cols := blockColors(data, cbase, info>>14)
			for py := 0; py < 4; py++ {
				for px := 0; px < 4; px++ {
					v := (texels >> uint((py*4+px)*2)) & 3
					img.SetNRGBA(bx*4+px, by*4+py, cols[v])
				}
			}
		}
	}
	return img
}

// blockColors builds the four colours a 4x4 block's 2-bit values select, per its mode.
func blockColors(data []byte, cbase int, mode uint16) [4]color.NRGBA {
	c0, c1 := pal(data, cbase, 0), pal(data, cbase, 1)
	switch mode {
	case 0: // c0, c1, c2, transparent
		return [4]color.NRGBA{c0, c1, pal(data, cbase, 2), {}}
	case 1: // c0, c1, (c0+c1)/2, transparent
		return [4]color.NRGBA{c0, c1, mix(c0, c1, 1, 1), {}}
	case 2: // c0, c1, c2, c3
		return [4]color.NRGBA{c0, c1, pal(data, cbase, 2), pal(data, cbase, 3)}
	default: // 3: c0, c1, (5c0+3c1)/8, (3c0+5c1)/8
		return [4]color.NRGBA{c0, c1, mix(c0, c1, 5, 3), mix(c0, c1, 3, 5)}
	}
}

// mix blends two colours with integer weights (result opaque).
func mix(a, b color.NRGBA, wa, wb int) color.NRGBA {
	t := wa + wb
	return color.NRGBA{
		R: uint8((int(a.R)*wa + int(b.R)*wb) / t),
		G: uint8((int(a.G)*wa + int(b.G)*wb) / t),
		B: uint8((int(a.B)*wa + int(b.B)*wb) / t),
		A: 0xFF,
	}
}

// bgr555 converts a 15-bit BGR colour word to 8-bit-per-channel RGBA (opaque).
func bgr555(v uint16) color.NRGBA {
	exp := func(c uint16) uint8 { c &= 0x1F; return uint8(c<<3 | c>>2) }
	return color.NRGBA{R: exp(v), G: exp(v >> 5), B: exp(v >> 10), A: 0xFF}
}

func pal(data []byte, base, idx int) color.NRGBA {
	o := base + idx*2
	if o+2 > len(data) {
		return color.NRGBA{}
	}
	return bgr555(le.Uint16(data[o:]))
}

// decodeTexture decodes one texture's texels into an NRGBA image.
func decodeTexture(data []byte, texel, palBase, fmtID, w, h int, color0 bool) (*image.NRGBA, error) {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	set := func(x, y int, c color.NRGBA) { img.SetNRGBA(x, y, c) }
	n := w * h
	switch fmtID {
	case 2: // 4-colour (2bpp)
		for i := 0; i < n; i++ {
			b := data[texel+i/4]
			idx := int(b>>uint((i%4)*2)) & 3
			c := pal(data, palBase, idx)
			if idx == 0 && color0 {
				c.A = 0
			}
			set(i%w, i/w, c)
		}
	case 3: // 16-colour (4bpp)
		for i := 0; i < n; i++ {
			b := data[texel+i/2]
			idx := int(b>>uint((i%2)*4)) & 0xF
			c := pal(data, palBase, idx)
			if idx == 0 && color0 {
				c.A = 0
			}
			set(i%w, i/w, c)
		}
	case 4: // 256-colour (8bpp)
		for i := 0; i < n; i++ {
			idx := int(data[texel+i])
			c := pal(data, palBase, idx)
			if idx == 0 && color0 {
				c.A = 0
			}
			set(i%w, i/w, c)
		}
	case 1: // A3I5: 3-bit alpha, 5-bit index
		for i := 0; i < n; i++ {
			b := data[texel+i]
			c := pal(data, palBase, int(b&0x1F))
			a := (b >> 5) & 7
			c.A = uint8(a<<5 | a<<2 | a>>1)
			set(i%w, i/w, c)
		}
	case 6: // A5I3: 5-bit alpha, 3-bit index
		for i := 0; i < n; i++ {
			b := data[texel+i]
			c := pal(data, palBase, int(b&7))
			a := (b >> 3) & 0x1F
			c.A = uint8(a<<3 | a>>2)
			set(i%w, i/w, c)
		}
	case 7: // direct colour (16bpp, bit15 = alpha)
		for i := 0; i < n; i++ {
			v := le.Uint16(data[texel+i*2:])
			c := bgr555(v)
			if v&0x8000 == 0 {
				c.A = 0
			}
			set(i%w, i/w, c)
		}
	case 5:
		return nil, fmt.Errorf("4x4-compressed texture format not yet decoded")
	default:
		return nil, fmt.Errorf("unknown texture format %d", fmtID)
	}
	return img, nil
}
