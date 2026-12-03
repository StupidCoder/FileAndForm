package jak

import (
	"encoding/binary"
	"fmt"
	"math"
	"sort"
	"strings"

	"fileandform.app/pocket-cabinet/glb"
	"fileandform.app/pocket-cabinet/jak/goalobj"
	"fileandform.app/pocket-cabinet/jak/merc"
	"fileandform.app/pocket-cabinet/jak/tpage"
)

const (
	commonArchive = "CGO/ART.CGO"
	titleArchive  = "DGO/TIT.DGO"
	introArchive  = "DGO/INT.DGO"
	titleSpool    = "STR/NDINTRO.STR"
	historySpool  = "STR/SIHISB.STR"
	mistySpool    = "STR/EVMEND.STR"
)

type character struct {
	name       string
	object     string
	archive    string
	vis        string
	spools     []string
	clipPrefix string
}

var characters = map[string]character{
	"jak":    {"Jak", "eichar", titleArchive, "title-vis", []string{titleSpool}, ""},
	"daxter": {"Daxter", "sidekick", titleArchive, "title-vis", []string{titleSpool}, ""},
	"gol":    {"Gol", "evilbro", introArchive, "intro-vis", []string{historySpool, mistySpool}, "evilbro-"},
	"maia":   {"Maia", "evilsis", introArchive, "intro-vis", []string{historySpool, mistySpool}, "evilsis-"},
}

func Supports(id string) bool {
	_, ok := characters[id]
	return ok
}

const jointType = 0xfff00101

// Only these data symbols are used by the character export. Distinct local
// tags stand in for runtime type pointers and a missing texture slot.
var symbols = &goalobj.SymTab{
	Syms: map[string]goalobj.Symbol{
		"joint": {Value: jointType},
		"#f":    {Cell: 0xfff00105},
	},
}

type archiveReader func(string) ([]byte, error)

func loadDGO(read archiveReader, path string) (*goalobj.DGO, error) {
	data, err := read(path)
	if err != nil {
		return nil, err
	}
	return goalobj.ReadDGO(data)
}

func linkEntry(archive *goalobj.DGO, name string) ([]byte, *goalobj.LinkReport, error) {
	for _, entry := range archive.Entries {
		// Code and art can occur under the same name. The art object is v4.
		if entry.Name == name && len(entry.Data) >= 16 && binary.LittleEndian.Uint32(entry.Data[8:]) == 4 {
			return goalobj.Link(entry.Data, 0, symbols)
		}
	}
	return nil, nil, fmt.Errorf("%s is missing %q", archive.Name, name)
}

func typedOffsets(report *goalobj.LinkReport, kind string) []uint32 {
	var offsets []uint32
	for offset, name := range report.SymbolRef {
		if name == kind {
			offsets = append(offsets, offset+4)
		}
	}
	sort.Slice(offsets, func(i, j int) bool { return offsets[i] < offsets[j] })
	return offsets
}

func loadMaterials(archive, common *goalobj.DGO, visName string) (*level, error) {
	vis, _, err := linkEntry(archive, visName)
	if err != nil {
		return nil, err
	}
	materials := &level{remap: merc.LoadRemapTable(vis), pages: map[int]*tpage.Page{}, cache: map[texKey]texEntry{}}
	for _, source := range []*goalobj.DGO{archive, common} {
		for _, entry := range source.Entries {
			if !strings.HasPrefix(entry.Name, "tpage-") {
				continue
			}
			obj, _, err := goalobj.Link(entry.Data, 0, symbols)
			if err != nil {
				return nil, err
			}
			page, err := tpage.Load(obj)
			if err != nil {
				return nil, err
			}
			if _, exists := materials.pages[page.ID]; !exists {
				materials.pages[page.ID] = page
			}
		}
	}
	return materials, nil
}

func Export(read func(string) ([]byte, error), id string) ([]byte, error) {
	actor, ok := characters[id]
	if !ok {
		return nil, fmt.Errorf("unknown artwork")
	}
	common, err := loadDGO(read, commonArchive)
	if err != nil {
		return nil, err
	}
	archive, err := loadDGO(read, actor.archive)
	if err != nil {
		return nil, err
	}
	materials, err := loadMaterials(archive, common, actor.vis)
	if err != nil {
		return nil, err
	}
	source := archive
	if actor.archive == titleArchive {
		source = common
	}
	model, report, err := linkEntry(source, actor.object)
	if err != nil {
		return nil, err
	}
	ctrls := typedOffsets(report, "merc-ctrl")
	geos := typedOffsets(report, "art-joint-geo")
	if len(ctrls) == 0 || len(geos) < len(ctrls) {
		return nil, fmt.Errorf("%s is missing geometry or skeleton", actor.name)
	}

	var spools []*clipSet
	for _, path := range actor.spools {
		data, err := read(path)
		if err != nil {
			return nil, err
		}
		spool, err := readSpool(data, actor.clipPrefix)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		spools = append(spools, spool)
	}

	scene := glb.NewScene()
	for i, off := range ctrls {
		ctrl, err := merc.Parse(model, off)
		if err != nil {
			return nil, err
		}
		joints := merc.GeoJoints(model, geos[i], jointType)
		if len(joints) <= 2 {
			return nil, fmt.Errorf("%s is missing joints", actor.name)
		}
		prims := primitives(materials, actor, model, off, ctrl, len(joints))
		name := fmt.Sprintf("%s %d", actor.name, i+1)
		node := scene.AddNode(name, -1, [3]float32{}, [4]float32{0, 0, 0, 1}, [3]float32{1, 1, 1})
		if err := scene.AddMesh(node, name, prims); err != nil {
			return nil, err
		}
		jointNodes := addSkin(scene, node, joints)
		clips := modelClips(model, report, len(joints))
		for _, spool := range spools {
			clips.merge(spool, len(joints))
		}
		for _, name := range clips.order {
			addClip(scene, jointNodes, name, clips.frames[name])
		}
	}
	return scene.Encode(actor.name)
}

func primitives(l *level, actor character, model []byte, off uint32, ctrl *merc.Ctrl, jointCount int) []glb.Prim {
	tracker := merc.NewSkinTracker()
	scale := math.Float32frombits(binary.LittleEndian.Uint32(model[off+28:]))
	var eyes *eyeSpec
	if spec, ok := eyeSpecs[actor.object]; ok {
		eyes = &spec
	}
	var result []glb.Prim
	for i := range ctrl.Effects {
		effect := &ctrl.Effects[i]
		resolve := func(shader merc.ShaderRef) merc.Material { return l.resolve(shader, effect.Flags, eyes) }
		for _, prim := range merc.TexturedPrimsSkinned(effect, resolve, tracker, scale) {
			for _, joint := range prim.Joints {
				if int(joint) >= jointCount {
					panic("joint index outside the skin")
				}
			}
			result = append(result, prim)
		}
	}
	return result
}

func addSkin(scene *glb.Scene, node int, joints []merc.Joint) []int {
	nodes := make([]int, len(joints))
	bind := make([][16]float32, len(joints))
	for i, joint := range joints {
		local := merc.Mat4(joint.Bind).Inverse()
		parent := -1
		if joint.Parent >= 0 {
			if joint.Parent >= i {
				panic("joint hierarchy is not parent-first")
			}
			local = local.Mul(merc.Mat4(joints[joint.Parent].Bind))
			parent = nodes[joint.Parent]
		}
		t, q, s := local.TRS()
		nodes[i] = scene.AddNode(joint.Name, parent, t, q, s)
		bind[i] = joint.Bind
	}
	scene.SetNodeSkin(node, scene.AddSkin(nodes, bind))
	return nodes
}
