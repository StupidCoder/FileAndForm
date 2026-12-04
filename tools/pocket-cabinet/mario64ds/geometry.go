package mario64ds

// Material carries the texture/palette names bound by the model (resolved against
// the companion NSBTX) and the GX texture parameters.
type Material struct {
	Name     string
	Texture  string // bound texture name ("" when untextured)
	TexParam uint32 // GX TEXIMAGE_PARAM (repeat/flip bits; bits 30-31 texgen mode)
	Alpha    int    // GX POLYGON_ATTR bits 16-20: 31 = opaque, 1-30 = translucent
	// polygon alpha (the DS blends the whole polygon), 0 = wireframe (kept opaque)
	// Texture-matrix scale (present when the record carries SRT fields; 1.0
	// otherwise). With texgen mode 1 the texcoords are multiplied by this — the
	// kart tires map their tread strips into the tread half of the texture via a
	// scale of (2, 1).
	ScaleS, ScaleT float64
}

// UVScale returns the texture-coordinate scale the material applies (identity
// unless the texgen mode transforms texcoords).
func (m Material) UVScale() (float64, float64) {
	if (m.TexParam>>30)&3 == 1 { // texcoord-source transform: scale by the texmtx
		return m.ScaleS, m.ScaleT
	}
	return 1, 1
}

// Mat43 is a 4x3 affine matrix (rows × columns; row 3 is the translation).
type Mat43 [12]float64

// Identity43 returns the identity transform.
func Identity43() Mat43 {
	return Mat43{1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0}
}

// Mul composes a·b (apply b, then a).
func (a Mat43) Mul(b Mat43) Mat43 {
	var r Mat43
	for i := 0; i < 4; i++ {
		for j := 0; j < 3; j++ {
			r[i*3+j] = b[i*3+0]*a[0*3+j] + b[i*3+1]*a[1*3+j] + b[i*3+2]*a[2*3+j]
		}
	}
	r[9] += a[9]
	r[10] += a[10]
	r[11] += a[11]
	return r
}

// Apply transforms a point.
func (m Mat43) Apply(x, y, z float64) (float64, float64, float64) {
	return x*m[0] + y*m[3] + z*m[6] + m[9],
		x*m[1] + y*m[4] + z*m[7] + m[10],
		x*m[2] + y*m[5] + z*m[8] + m[11]
}

func fx32(v uint32) float64 { return float64(int32(v)) / 4096 }
func fx16(v uint16) float64 { return float64(int16(v)) / 4096 }
