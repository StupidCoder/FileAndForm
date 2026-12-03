package tpage

// Exported GS texel addressing for offline asset decoders (game extract
// modules decode texture data laid out in GS memory formats without running
// the machine). These are the sampler's own address swizzles (gs.go /
// gstex.go); the wrappers exist so the arithmetic lives in exactly one place.

// TexAddrPSMCT32 returns the byte offset of texel (x, y) in a 32-bit buffer
// at block bp with buffer width bw (units of 64 texels).
func TexAddrPSMCT32(bp, bw, x, y uint32) uint32 { return addrPSMCT32(bp, bw, x, y) }

// TexAddrPSMCT16 is the 16-bit swizzle; s selects the CT16S block table.
func TexAddrPSMCT16(bp, bw, x, y uint32, s bool) uint32 { return addrPSMCT16(bp, bw, x, y, s) }

// TexAddrPSMT8 is the 8-bit index swizzle.
func TexAddrPSMT8(bp, bw, x, y uint32) uint32 { return addrPSMT8(bp, bw, x, y) }

// TexAddrPSMT4 is the 4-bit index swizzle: byte offset plus nibble (0 low).
func TexAddrPSMT4(bp, bw, x, y uint32) (uint32, uint32) { return addrPSMT4(bp, bw, x, y) }

// CSM1ClutXY returns the (x, y) position of CLUT entry i in the CSM1
// arrangement of an n-entry table (256 entries fill a swizzled 16x16 patch,
// 16 entries an 8x2 one).
func CSM1ClutXY(i, n uint32) (x, y uint32) {
	if n == 256 {
		return i&7 | i&0x10>>1, i>>3&1 | i>>4&0xE
	}
	return i & 7, i >> 3 & 1
}

// addrPSMCT32 returns the byte offset in GS memory of pixel (x, y) in a 32-bit buffer whose
// base is bp (in 64-word blocks) and whose width is bw (in units of 64 pixels).
//
// The GS tiles its memory. A 32-bit buffer is laid out in pages of 32x32 pixels (8 KiB),
// each page a grid of blocks, each block an 8x8 patch, and within a block the pixels are
// swizzled by the column tables the hardware uses. This works that hierarchy out so the
// bytes land where the GS will later read them — the difference between an upload that
// reads back as the image and one that reads back as noise.
func addrPSMCT32(bp, bw, x, y uint32) uint32 {
	if bw == 0 {
		bw = 1
	}
	const pageW, pageH = 64, 32 // a PSMCT32 page is 64x32 pixels
	pageX := x / pageW
	pageY := y / pageH
	pagesPerRow := bw // bw is already in units of 64 pixels = one page wide
	page := pageY*pagesPerRow + pageX

	px := x % pageW
	py := y % pageH

	// Block within the page: a page is 8x4 blocks of 8x8 pixels, in a fixed order.
	bx := px / 8
	by := py / 8
	block := blockPSMCT32[by][bx]

	// Column within the block: 8x8 pixels, swizzled by the column table.
	cx := px % 8
	cy := py % 8
	col := columnPSMCT32[cy][cx]

	// A page is 8 KiB, a block 256 bytes, a pixel 4 bytes.
	word := bp*64 + page*2048 + uint32(block)*64 + uint32(col)
	return word * 4
}

// blockPSMCT32 is the order of the 8x4 blocks within a PSMCT32 page.
var blockPSMCT32 = [4][8]uint8{
	{0, 1, 4, 5, 16, 17, 20, 21},
	{2, 3, 6, 7, 18, 19, 22, 23},
	{8, 9, 12, 13, 24, 25, 28, 29},
	{10, 11, 14, 15, 26, 27, 30, 31},
}

// columnPSMCT32 is the swizzle of the 8x8 pixels within a PSMCT32 block.
var columnPSMCT32 = [8][8]uint8{
	{0, 1, 4, 5, 8, 9, 12, 13},
	{2, 3, 6, 7, 10, 11, 14, 15},
	{16, 17, 20, 21, 24, 25, 28, 29},
	{18, 19, 22, 23, 26, 27, 30, 31},
	{32, 33, 36, 37, 40, 41, 44, 45},
	{34, 35, 38, 39, 42, 43, 46, 47},
	{48, 49, 52, 53, 56, 57, 60, 61},
	{50, 51, 54, 55, 58, 59, 62, 63},
}

// blockPSMT4 is the order of the 4x8 blocks (32x16 texels each) in a PSMT4 page.
var blockPSMT4 = [8][4]uint8{
	{0, 2, 8, 10},
	{1, 3, 9, 11},
	{4, 6, 12, 14},
	{5, 7, 13, 15},
	{16, 18, 24, 26},
	{17, 19, 25, 27},
	{20, 22, 28, 30},
	{21, 23, 29, 31},
}

// blockPSMCT16 is the order of the 4x8 blocks (16x8 texels each) in a PSMCT16 page.
var blockPSMCT16 = [8][4]uint8{
	{0, 2, 8, 10},
	{1, 3, 9, 11},
	{4, 6, 12, 14},
	{5, 7, 13, 15},
	{16, 18, 24, 26},
	{17, 19, 25, 27},
	{20, 22, 28, 30},
	{21, 23, 29, 31},
}

// blockPSMCT16S differs from PSMCT16 only in this table.
var blockPSMCT16S = [8][4]uint8{
	{0, 2, 16, 18},
	{1, 3, 17, 19},
	{8, 10, 24, 26},
	{9, 11, 25, 27},
	{4, 6, 20, 22},
	{5, 7, 21, 23},
	{12, 14, 28, 30},
	{13, 15, 29, 31},
}

// columnWordT8 is the word (0..15) within a PSMT8 column (16x4 texels, 64 bytes) that
// texel (cx, cy) lives in; the two tables alternate by column parity. columnByteT8 is
// which byte of that word.
var columnWordT8 = [2][64]uint8{
	{
		0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13,
		2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15,
		8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5,
		10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7,
	},
	{
		8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5,
		10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7,
		0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13,
		2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15,
	},
}

var columnByteT8 = [64]uint8{
	0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2,
	0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2,
	1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3,
	1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3,
}

// columnWordT4 / columnNibbleT4: a PSMT4 column is 32x4 texels in 64 bytes; the nibble
// table is in half-byte units (value>>1 the byte, value&1 the nibble).
var columnWordT4 = [2][128]uint8{
	{
		0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13,
		2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15,
		8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5,
		10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7,
	},
	{
		8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5,
		10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7,
		0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13,
		2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15,
	},
}

var columnNibbleT4 = [128]uint8{
	0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 6, 6, 6, 6, 6,
	0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 6, 6, 6, 6, 6,
	1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 5, 5, 5, 5, 5, 5, 5, 5, 7, 7, 7, 7, 7, 7, 7, 7,
	1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 5, 5, 5, 5, 5, 5, 5, 5, 7, 7, 7, 7, 7, 7, 7, 7,
}

// columnWordCT16 / columnHalfCT16: a PSMCT16 column is 16x2 texels in 64 bytes.
var columnWordCT16 = [32]uint8{
	0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13,
	2, 3, 6, 7, 10, 11, 14, 15, 2, 3, 6, 7, 10, 11, 14, 15,
}

var columnHalfCT16 = [32]uint8{
	0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1,
	0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1,
}

// addrPSMT8 returns the byte offset of texel (x, y) in an 8-bit buffer at bp (64-word
// blocks), width bw (units of 64 texels). A PSMT8 page is 128x64 texels; its block table
// is PSMCT32's; a block is 16x16.
func addrPSMT8(bp, bw, x, y uint32) uint32 {
	pagesPerRow := bw / 2
	if pagesPerRow == 0 {
		pagesPerRow = 1
	}
	page := (y/64)*pagesPerRow + x/128
	px, py := x%128, y%64
	block := blockPSMCT32[py/16][px/16]
	bx, by := px%16, py%16
	column := by / 4
	cx, cy := bx, by%4
	cw := columnWordT8[column&1][cy*16+cx]
	cb := columnByteT8[cy*16+cx]
	return bp*256 + page*8192 + uint32(block)*256 + column*64 + uint32(cw)*4 + uint32(cb)
}

// addrPSMT4 returns the byte offset and nibble (0 low, 1 high) of texel (x, y) in a 4-bit
// buffer. A PSMT4 page is 128x128 texels; a block is 32x16.
func addrPSMT4(bp, bw, x, y uint32) (uint32, uint32) {
	pagesPerRow := bw / 2
	if pagesPerRow == 0 {
		pagesPerRow = 1
	}
	page := (y/128)*pagesPerRow + x/128
	px, py := x%128, y%128
	block := blockPSMT4[py/16][px/32]
	bx, by := px%32, py%16
	column := by / 4
	cx, cy := bx, by%4
	cw := columnWordT4[column&1][cy*32+cx]
	cn := columnNibbleT4[cy*32+cx]
	return bp*256 + page*8192 + uint32(block)*256 + column*64 + uint32(cw)*4 + uint32(cn>>1), uint32(cn & 1)
}

// addrPSMCT16 returns the byte offset of texel (x, y) in a 16-bit buffer. A PSMCT16 page
// is 64x64 texels; a block is 16x8. s selects the CT16S block table.
func addrPSMCT16(bp, bw, x, y uint32, s bool) uint32 {
	if bw == 0 {
		bw = 1
	}
	page := (y/64)*bw + x/64
	px, py := x%64, y%64
	var block uint8
	if s {
		block = blockPSMCT16S[py/8][px/16]
	} else {
		block = blockPSMCT16[py/8][px/16]
	}
	bx, by := px%16, py%8
	column := by / 2
	cx, cy := bx, by%2
	cw := columnWordCT16[cy*16+cx]
	ch := columnHalfCT16[cy*16+cx]
	return bp*256 + page*8192 + uint32(block)*256 + column*64 + uint32(cw)*4 + uint32(ch)*2
}
