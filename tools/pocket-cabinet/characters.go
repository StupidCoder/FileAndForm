package main

import (
	"fmt"
	"image"
	"strings"

	"fileandform.app/pocket-cabinet/bchglb"
	"fileandform.app/pocket-cabinet/glb"
	"fileandform.app/pocket-cabinet/n3ds"
)

// character identifies the model, optional companion archive, and skeletal
// clips verified against that character's rig. The variant pose selects one
// set of eyes, hands, and other interchangeable meshes for the GLB.
type character struct {
	model, animationArchive, variantPose string
	clips                                []string
}

var characters = map[string]character{
	"boo":       {"Teresa", "", "Down", []string{"Appear", "Down", "Reaction", "ReactionAppear", "ShyEndSign"}},
	"magikoopa": {"Kameck", "", "", []string{"AttackHit", "Move", "PressDown"}},
	"kinopio":   {"Kinopio", "KinopioAnimationSeason1OpeningStage", "CourseInRove", []string{"CourseInRove", "Wait", "Walk", "WaitRove", "GoalPose"}},
	"kinopico":  {"KinopicoNpc", "KinopioAnimationSeason1OpeningStage", "KinopicoWaitRove", []string{"KinopicoWaitRove", "KinopicoDemoOpeningSeason1", "KinopicoGoalPose"}},
	"goal-star": {"GoalItem", "", "", []string{"DemoOpeningSeason1", "GoalPose", "Land"}},
}

type objectArchive struct {
	model    *n3ds.BCHModel
	textures map[string]*image.NRGBA
	BCHs     []*n3ds.BCH
}

type objectReader = func(string) ([]byte, error)

func readObject(read objectReader, name string, textureOnly bool) (*objectArchive, error) {
	raw, err := read(name)
	if err != nil {
		return nil, err
	}
	archive, err := n3ds.OpenSZS(raw)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", name, err)
	}
	obj := &objectArchive{textures: make(map[string]*image.NRGBA)}
	if blob, ok := archive.File("InitModel.byml"); ok && !textureOnly {
		doc, err := n3ds.ParseBYML(blob)
		if err != nil {
			return nil, err
		}
		if fields, ok := doc.(n3ds.BYMLDict); ok {
			if textureArchive, ok := fields["TextureArc"].(string); ok && textureArchive != "" {
				textures, err := readObject(read, textureArchive, true)
				if err != nil {
					return nil, err
				}
				obj.textures = textures.textures
			}
		}
	}
	for _, file := range archive.Files {
		if !strings.HasSuffix(file.Name, ".bch") {
			continue
		}
		bch, err := n3ds.ParseBCH(file.Data)
		if err != nil {
			return nil, fmt.Errorf("%s/%s: %w", name, file.Name, err)
		}
		obj.BCHs = append(obj.BCHs, bch)
		for _, entry := range bch.Groups[n3ds.BCHTextures] {
			texture, err := bch.DecodeTexture(entry)
			if err != nil {
				return nil, err
			}
			obj.textures[texture.Name] = texture.Image
		}
		for _, entry := range bch.Groups[n3ds.BCHModels] {
			if entry.Name == name && !textureOnly {
				obj.model, err = bch.DecodeModel(entry)
				if err != nil {
					return nil, err
				}
			}
		}
	}
	return obj, nil
}

func exportCharacter(read objectReader, id string) ([]byte, error) {
	actor, ok := characters[id]
	if !ok {
		return nil, fmt.Errorf("unknown artwork")
	}
	obj, err := readObject(read, actor.model, false)
	if err != nil {
		return nil, err
	}
	model := obj.model
	if model == nil {
		return nil, fmt.Errorf("missing model %q", actor.model)
	}
	sources := []*objectArchive{obj}
	if actor.animationArchive != "" {
		extra, err := readObject(read, actor.animationArchive, false)
		if err != nil {
			return nil, err
		}
		sources = append(sources, extra)
	}
	visible, err := poseVisibility(model, sources, actor.variantPose)
	if err != nil {
		return nil, err
	}

	scene := glb.NewScene()
	rig := bchglb.AddSkeleton(scene, model, -1, "")
	meshes := 0
	for i := range model.Meshes {
		mesh := &model.Meshes[i]
		// Glow and sparkle cards are draw effects. They would be exported as
		// real planes and mask the character in a relief or silhouette.
		if !visible[mesh.Node] || model.MeshNodes[mesh.Node] == "glow" {
			continue
		}
		material := &model.Materials[mesh.MaterialIndex]
		prim, err := actorPrim(mesh, material, obj.textures)
		if err != nil {
			return nil, err
		}
		bchglb.BindJoints(&prim, mesh)
		node := scene.AddNode(material.Name, -1, [3]float32{}, [4]float32{0, 0, 0, 1}, [3]float32{1, 1, 1})
		if err := scene.AddMesh(node, material.Name, []glb.Prim{prim}); err != nil {
			return nil, err
		}
		if skin := rig.Skin(scene, mesh); skin >= 0 {
			scene.SetNodeSkin(node, skin)
		}
		meshes++
	}
	if meshes == 0 {
		return nil, fmt.Errorf("the model has no visible meshes")
	}

	type clipSource struct {
		file  *n3ds.BCH
		entry n3ds.BCHEntry
	}
	clips := make(map[string]clipSource)
	for _, source := range sources {
		for _, file := range source.BCHs {
			for _, entry := range file.Groups[n3ds.BCHSkeletalAnims] {
				if _, exists := clips[entry.Name]; !exists {
					clips[entry.Name] = clipSource{file, entry}
				}
			}
		}
	}
	for _, name := range actor.clips {
		source, ok := clips[name]
		if !ok {
			return nil, fmt.Errorf("missing clip %q", name)
		}
		animation, err := source.file.DecodeSkeletalAnim(source.entry)
		if err != nil {
			return nil, fmt.Errorf("clip %q: %w", name, err)
		}
		if err := bchglb.AddClip(scene, rig, animation, name); err != nil {
			return nil, err
		}
	}
	return scene.Encode(model.Name)
}
