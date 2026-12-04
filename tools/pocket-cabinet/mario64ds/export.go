package mario64ds

import (
	"fmt"
	"math"
	"sort"

	"fileandform.app/pocket-cabinet/glb"
)

const archivedPlayer = "arc0:data/player/"
const player = "data/player/"
const enemies = "data/enemy/"

type motion struct {
	name string
	path string
}

type character struct {
	name    string
	body    string
	head    string
	motions []motion
}

var characters = map[string]character{
	"mario": {"Mario", archivedPlayer + "mario_model.bmd", archivedPlayer + "mario_head_cap.bmd", playerMotions("su_wait", "ed_wave")},
	"luigi": {"Luigi", archivedPlayer + "luigi_model.bmd", archivedPlayer + "luigi_head_cap.bmd", playerMotions("L_ed_wait", "L_op_nod")},
	"wario": {"Wario", archivedPlayer + "wario_model.bmd", archivedPlayer + "wario_head_cap.bmd", playerMotions("W_ed_wait", "W_ed_wave")},
	"yoshi": {"Yoshi", archivedPlayer + "yoshi_model.bmd", archivedPlayer + "yoshi_head_fill.bmd", playerMotions("Y_ed_wait", "Y_ed_turn")},
	"toad":  {"Toad", enemies + "kinopio/kinopio.bmd", "", enemyMotions("kinopio", "Idle", "wait1", "Alternate idle", "wait2")},
	"goomba": {"Goomba", enemies + "kuribo/kuribo_model.bmd", "", enemyMotions("kuribo",
		"Idle", "wait", "Walk", "walk", "Run", "run", "Recover", "recover")},
	"whomp": {"Whomp", enemies + "battan/battan.bmd", "", enemyMotions("battan",
		"Walk", "walk", "Attack", "attack01", "Impact", "attack02", "Recover", "recover")},
}

func playerMotions(idle, special string) []motion {
	return []motion{
		{"Idle", player + idle + ".bca"},
		{"Walk", player + "su_walk.bca"},
		{"Run", player + "su_run.bca"},
		{"Jump", player + "su_jump.bca"},
		{"Cutscene", player + special + ".bca"},
	}
}

func enemyMotions(prefix string, names ...string) []motion {
	motions := make([]motion, 0, len(names)/2)
	for i := 0; i < len(names); i += 2 {
		motions = append(motions, motion{names[i], enemies + prefix + "/" + prefix + "_" + names[i+1] + ".bca"})
	}
	return motions
}

func Supports(id string) bool {
	_, ok := characters[id]
	return ok
}

func unpack(data []byte) ([]byte, error) {
	if len(data) >= 4 && string(data[:4]) == "LZ77" {
		return DecompressLZ77(data[4:])
	}
	if IsLZ77(data) {
		// An uncompressed BCA can also start with 16 (the bone count).
		// Try the bare stream and use the original if this is the header.
		if unpacked, err := DecompressLZ77(data); err == nil {
			return unpacked, nil
		}
	}
	return data, nil
}

func Export(read func(string) ([]byte, error), id string) ([]byte, error) {
	actor, ok := characters[id]
	if !ok {
		return nil, fmt.Errorf("unknown DS artwork")
	}
	readAsset := func(path string) ([]byte, error) {
		raw, err := read(path)
		if err != nil {
			return nil, err
		}
		return unpack(raw)
	}
	bodyBlob, err := readAsset(actor.body)
	if err != nil {
		return nil, err
	}
	body, err := decodeModel(bodyBlob, actor.name, "")
	if err != nil {
		return nil, err
	}
	worlds := bindWorlds(body.Skel)
	prims := primitives(body, Identity43(), -1)

	if actor.head != "" {
		headBlob, err := readAsset(actor.head)
		if err != nil {
			return nil, err
		}
		headTexture := ""
		if id == "luigi" {
			// Use the opaque cap and face atlas for the standalone model.
			headTexture = "luigi_head_1"
		}
		head, err := decodeModel(headBlob, actor.name+" head", headTexture)
		if err != nil {
			return nil, err
		}
		face := -1
		for i, joint := range body.Skel {
			if joint.Name == "face_1" {
				face = i
				break
			}
		}
		if face < 0 || head.NumBones != 1 {
			return nil, fmt.Errorf("%s is missing a compatible head rig", actor.name)
		}
		prims = append(prims, primitives(head, worlds[face], face)...)
	}
	if len(worlds) == 0 {
		return nil, fmt.Errorf("%s is missing a skeleton", actor.name)
	}
	scene := glb.NewScene()
	bodyNode := scene.AddNode(actor.name, -1, [3]float32{}, [4]float32{0, 0, 0, 1}, [3]float32{1, 1, 1})
	if err := scene.AddMesh(bodyNode, actor.name, prims); err != nil {
		return nil, err
	}
	nodes := addSkin(scene, bodyNode, body.Skel, worlds)
	for _, clip := range actor.motions {
		blob, err := readAsset(clip.path)
		if err != nil {
			return nil, err
		}
		animation, err := DecodeBCA(blob)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", clip.path, err)
		}
		if animation.NumBones != len(nodes) {
			return nil, fmt.Errorf("%s does not fit %s's rig", clip.path, actor.name)
		}
		addClip(scene, clip.name, animation, nodes)
	}
	return scene.Encode(actor.name)
}

func vec3(v [3]float64) [3]float32 {
	return [3]float32{float32(v[0]), float32(v[1]), float32(v[2])}
}

func vec4(v [4]float64) [4]float32 {
	return [4]float32{float32(v[0]), float32(v[1]), float32(v[2]), float32(v[3])}
}

func addSkin(scene *glb.Scene, node int, joints []SkelJoint, worlds []Mat43) []int {
	nodes := make([]int, len(joints))
	bind := make([][16]float32, len(joints))
	for i, joint := range joints {
		parent := -1
		if joint.Parent >= 0 {
			parent = nodes[joint.Parent]
		}
		nodes[i] = scene.AddNode(joint.Name, parent, vec3(joint.T),
			vec4(quatFromEuler(joint.R[0], joint.R[1], joint.R[2])), vec3(joint.S))
		inv := invertAffine(worlds[i])
		for row := 0; row < 4; row++ {
			copy(bind[i][row*4:row*4+3], []float32{float32(inv[row*3]), float32(inv[row*3+1]), float32(inv[row*3+2])})
		}
		bind[i][15] = 1
	}
	scene.SetNodeSkin(node, scene.AddSkin(nodes, bind))
	return nodes
}

func addClip(scene *glb.Scene, name string, animation *BCA, nodes []int) {
	clip := scene.NewClip(name)
	times := make([]float32, animation.NumFrames)
	for f := range times {
		times[f] = float32(f) / 30
	}
	for j, node := range nodes {
		translations := make([][3]float32, len(times))
		rotations := make([][4]float32, len(times))
		scales := make([][3]float32, len(times))
		for f := range times {
			frame := animation.BoneTRS(j, f)
			translations[f] = vec3([3]float64{frame[6], frame[7], frame[8]})
			rotations[f] = vec4(quatFromEuler(frame[3], frame[4], frame[5]))
			scales[f] = vec3([3]float64{frame[0], frame[1], frame[2]})
			if f > 0 {
				var dot float32
				for axis := range rotations[f] {
					dot += rotations[f-1][axis] * rotations[f][axis]
				}
				if dot < 0 {
					for axis := range rotations[f] {
						rotations[f][axis] = -rotations[f][axis]
					}
				}
			}
		}
		clip.Vec3s(node, "translation", times, translations)
		clip.Rotations(node, times, rotations)
		clip.Vec3s(node, "scale", times, scales)
	}
	clip.Finish()
}

func primitives(model *Model, transform Mat43, rigidJoint int) []glb.Prim {
	keys := make([]int, 0, len(model.ByMat))
	for index := range model.ByMat {
		keys = append(keys, index)
	}
	sort.Ints(keys)
	var result []glb.Prim
	originX, originY, originZ := transform.Apply(0, 0, 0)
	for _, index := range keys {
		mat := Material{}
		if index >= 0 && index < len(model.Mats) {
			mat = model.Mats[index]
		}
		tex := model.Texs[mat.Texture]
		prim := glb.Prim{DoubleSided: true, BaseColor: [4]float32{1, 1, 1, 1}}
		prim.WrapS, prim.WrapT = wrapMode(mat.TexParam>>16), wrapMode(mat.TexParam>>17)
		prim.Blend = tex.Format == 1 || tex.Format == 6
		if mat.Alpha > 0 && mat.Alpha < 31 {
			prim.BaseColor[3] = float32(mat.Alpha) / 31
			prim.Blend = true
		}
		us, vs := mat.UVScale()
		if tex.Img != nil {
			prim.Image = tex.Img
		}
		hasNormals := false
		for _, tri := range model.ByMat[index] {
			for _, vertex := range tri.V {
				hasNormals = hasNormals || vertex.HasN
			}
		}
		prim.Unlit = !hasNormals
		for _, tri := range model.ByMat[index] {
			base := uint32(len(prim.Positions))
			prim.Tris = append(prim.Tris, [3]uint32{base, base + 1, base + 2})
			for _, vertex := range tri.V {
				x, y, z := transform.Apply(vertex.X, vertex.Y, vertex.Z)
				prim.Positions = append(prim.Positions, vec3([3]float64{x, y, z}))
				joint := vertex.J
				if joint < 0 || joint >= model.NumBones {
					joint = 0
				}
				if rigidJoint >= 0 {
					joint = rigidJoint
				}
				prim.Joints = append(prim.Joints, uint8(joint))
				if tex.Img != nil {
					prim.UVs = append(prim.UVs, [2]float32{float32(vertex.U * us / float64(tex.Width)), float32(vertex.V * vs / float64(tex.Height))})
				}
				if hasNormals {
					nx, ny, nz := transform.Apply(vertex.NX, vertex.NY, vertex.NZ)
					nx, ny, nz = nx-originX, ny-originY, nz-originZ
					length := math.Sqrt(nx*nx + ny*ny + nz*nz)
					if length > 0 {
						nx, ny, nz = nx/length, ny/length, nz/length
					}
					prim.Normals = append(prim.Normals, vec3([3]float64{nx, ny, nz}))
				} else {
					prim.Colors = append(prim.Colors, [4]uint8{vertex.C.R, vertex.C.G, vertex.C.B, 255})
				}
			}
		}
		result = append(result, prim)
	}
	return result
}

// The repeat bit and its flip bit are two positions apart in TEXIMAGE_PARAM.
func wrapMode(flags uint32) int {
	if flags&4 != 0 {
		return 33648
	}
	if flags&1 != 0 {
		return 10497
	}
	return 33071
}
