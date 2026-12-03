package glb

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/png"
	"math"
)

// accessor, bufferView and the doc types below mirror the glTF 2.0 JSON schema
// (only the fields this writer sets). They are marshalled straight to the JSON
// chunk.
type accessor struct {
	BufferView    int       `json:"bufferView"`
	ComponentType int       `json:"componentType"`
	Count         int       `json:"count"`
	Type          string    `json:"type"`
	Normalized    bool      `json:"normalized,omitempty"`
	Min           []float64 `json:"min,omitempty"`
	Max           []float64 `json:"max,omitempty"`
}

type bufferView struct {
	Buffer     int `json:"buffer"`
	ByteOffset int `json:"byteOffset"`
	ByteLength int `json:"byteLength"`
}

// builder accumulates the BIN buffer plus its bufferViews and accessors, keeping
// the running byte offset 4-aligned as required by the glTF spec.
type builder struct {
	bin       bytes.Buffer
	views     []bufferView
	accessors []accessor
}

func (b *builder) addView(data []byte) int {
	for b.bin.Len()%4 != 0 {
		b.bin.WriteByte(0)
	}
	b.views = append(b.views, bufferView{Buffer: 0, ByteOffset: b.bin.Len(), ByteLength: len(data)})
	b.bin.Write(data)
	return len(b.views) - 1
}

// addPositions writes a tightly packed VEC3 float32 POSITION accessor (with the
// min/max bounds glTF requires on POSITION) and returns its index.
func (b *builder) addPositions(pos [][3]float32) int {
	buf := make([]byte, 12*len(pos))
	mn := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}
	mx := [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i, p := range pos {
		for c := 0; c < 3; c++ {
			binary.LittleEndian.PutUint32(buf[i*12+c*4:], math.Float32bits(p[c]))
			v := float64(p[c])
			mn[c] = math.Min(mn[c], v)
			mx[c] = math.Max(mx[c], v)
		}
	}
	if len(pos) == 0 {
		mn, mx = [3]float64{0, 0, 0}, [3]float64{0, 0, 0}
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5126, Count: len(pos), Type: "VEC3",
		Min: mn[:], Max: mx[:],
	})
	return len(b.accessors) - 1
}

// addIndices writes a SCALAR unsigned-int (5125) index accessor and returns it.
func (b *builder) addIndices(idx []uint32) int {
	buf := make([]byte, 4*len(idx))
	for i, v := range idx {
		binary.LittleEndian.PutUint32(buf[i*4:], v)
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5125, Count: len(idx), Type: "SCALAR",
	})
	return len(b.accessors) - 1
}

// pack finishes a document into a .glb byte stream: it marshals doc to the JSON
// chunk, appends the BIN chunk, and frames both under the 12-byte header.
func pack(doc map[string]any, bin []byte) ([]byte, error) {
	jsonBytes, err := json.Marshal(doc)
	if err != nil {
		return nil, err
	}
	for len(jsonBytes)%4 != 0 {
		jsonBytes = append(jsonBytes, ' ') // JSON chunk pads with spaces
	}
	binBytes := append([]byte(nil), bin...)
	for len(binBytes)%4 != 0 {
		binBytes = append(binBytes, 0) // BIN chunk pads with zeros
	}

	var out bytes.Buffer
	total := 12 + 8 + len(jsonBytes) + 8 + len(binBytes)
	hdr := make([]byte, 12)
	copy(hdr, "glTF")
	binary.LittleEndian.PutUint32(hdr[4:], 2) // version
	binary.LittleEndian.PutUint32(hdr[8:], uint32(total))
	out.Write(hdr)

	chunk := make([]byte, 8)
	binary.LittleEndian.PutUint32(chunk, uint32(len(jsonBytes)))
	copy(chunk[4:], "JSON")
	out.Write(chunk)
	out.Write(jsonBytes)

	binary.LittleEndian.PutUint32(chunk, uint32(len(binBytes)))
	copy(chunk[4:], "BIN\x00")
	out.Write(chunk)
	out.Write(binBytes)
	return out.Bytes(), nil
}

// addScalars writes a tightly packed SCALAR float32 accessor with min/max (the
// glTF spec requires bounds on animation-sampler inputs) and returns its index.
func (b *builder) addScalars(vals []float32) int {
	buf := make([]byte, 4*len(vals))
	mn, mx := math.Inf(1), math.Inf(-1)
	for i, v := range vals {
		binary.LittleEndian.PutUint32(buf[i*4:], math.Float32bits(v))
		mn = math.Min(mn, float64(v))
		mx = math.Max(mx, float64(v))
	}
	if len(vals) == 0 {
		mn, mx = 0, 0
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5126, Count: len(vals), Type: "SCALAR",
		Min: []float64{mn}, Max: []float64{mx},
	})
	return len(b.accessors) - 1
}

// addVec3 writes a tightly packed VEC3 float32 accessor without bounds (glTF
// requires min/max only on POSITION) — used for NORMAL.
func (b *builder) addVec3(v [][3]float32) int {
	buf := make([]byte, 12*len(v))
	for i, p := range v {
		for c := 0; c < 3; c++ {
			binary.LittleEndian.PutUint32(buf[i*12+c*4:], math.Float32bits(p[c]))
		}
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5126, Count: len(v), Type: "VEC3",
	})
	return len(b.accessors) - 1
}

// addUVs writes a tightly packed VEC2 float32 TEXCOORD accessor.
func (b *builder) addUVs(uvs [][2]float32) int {
	buf := make([]byte, 8*len(uvs))
	for i, uv := range uvs {
		binary.LittleEndian.PutUint32(buf[i*8:], math.Float32bits(uv[0]))
		binary.LittleEndian.PutUint32(buf[i*8+4:], math.Float32bits(uv[1]))
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5126, Count: len(uvs), Type: "VEC2",
	})
	return len(b.accessors) - 1
}

// addColors writes a normalized RGBA8 COLOR_0 accessor.
func (b *builder) addColors(colors [][4]uint8) int {
	buf := make([]byte, 4*len(colors))
	for i, c := range colors {
		buf[i*4], buf[i*4+1], buf[i*4+2], buf[i*4+3] = c[0], c[1], c[2], c[3]
	}
	vi := b.addView(buf)
	b.accessors = append(b.accessors, accessor{
		BufferView: vi, ComponentType: 5121, Count: len(colors), Type: "VEC4", Normalized: true,
	})
	return len(b.accessors) - 1
}

// encodePNG is png.Encode behind a seam the test can reuse.
func encodePNG(w *bytes.Buffer, img image.Image) error { return png.Encode(w, img) }
