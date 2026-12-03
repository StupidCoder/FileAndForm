package jak

import (
	"encoding/binary"
	"fmt"
	"strings"

	"fileandform.app/pocket-cabinet/glb"
	"fileandform.app/pocket-cabinet/jak/goalobj"
	"fileandform.app/pocket-cabinet/jak/merc"
)

type clipSet struct {
	order  []string
	frames map[string][][]merc.JointPose
}

func newClipSet() *clipSet {
	return &clipSet{frames: make(map[string][][]merc.JointPose)}
}

func (clips *clipSet) append(name string, frames [][]merc.JointPose) {
	if len(frames) == 0 {
		return
	}
	if _, found := clips.frames[name]; !found {
		clips.order = append(clips.order, name)
	}
	clips.frames[name] = append(clips.frames[name], frames...)
}

func (clips *clipSet) merge(spool *clipSet, joints int) {
	for _, name := range spool.order {
		frames := spool.frames[name]
		if len(frames[0]) == joints {
			if _, found := clips.frames[name]; !found {
				clips.append(name, frames)
			}
		}
	}
}

func modelClips(model []byte, report *goalobj.LinkReport, joints int) *clipSet {
	clips := newClipSet()
	for _, offset := range typedOffsets(report, "art-joint-anim") {
		if len(model) < int(offset)+44 || binary.LittleEndian.Uint32(model[offset+8:]) != uint32(joints) {
			continue
		}
		anim, err := merc.DecodeJointAnim(model, offset)
		if err == nil {
			clips.append(anim.Name, anim.Frames)
		}
	}
	return clips
}

func readSpool(data []byte, prefix string) (*clipSet, error) {
	const sector = 2048
	if len(data) < sector {
		return nil, fmt.Errorf("short animation archive")
	}
	var starts []int
	for offset := 0; offset < sector; offset += 4 {
		block := binary.LittleEndian.Uint32(data[offset:])
		if block == 0 {
			break
		}
		begin := uint64(block) * sector
		if begin+16 > uint64(len(data)) || len(starts) > 0 && begin <= uint64(starts[len(starts)-1]) {
			return nil, fmt.Errorf("invalid animation chunk offset")
		}
		starts = append(starts, int(begin))
	}
	clips := newClipSet()
	for i, start := range starts {
		end := len(data)
		if i+1 < len(starts) {
			end = starts[i+1]
		}
		obj, report, err := goalobj.Link(data[start:end], 0, symbols)
		if err != nil {
			return nil, err
		}
		for _, offset := range typedOffsets(report, "art-joint-anim") {
			name := merc.JointAnimationName(obj, offset)
			if name == "" || !strings.HasPrefix(name, prefix) {
				continue
			}
			anim, err := merc.DecodeJointAnim(obj, offset)
			if err != nil {
				return nil, err
			}
			clips.append(anim.Name, anim.Frames)
		}
	}
	return clips, nil
}

func addClip(scene *glb.Scene, nodes []int, name string, frames [][]merc.JointPose) {
	clip := scene.NewClip(name)
	times := make([]float32, len(frames))
	for f := range times {
		times[f] = float32(f) / 30
	}
	// The first two channels are in-game root matrices. Keep the GLB model
	// at the origin and use the local joint motion from the clip.
	for joint := 2; joint < len(nodes); joint++ {
		rotations := make([][4]float32, len(frames))
		translations := make([][3]float32, len(frames))
		scales := make([][3]float32, len(frames))
		for f, frame := range frames {
			rotations[f] = frame[joint].Quat
			translations[f] = frame[joint].Trans
			scales[f] = frame[joint].Scale
		}
		clip.Rotations(nodes[joint], times, rotations)
		clip.Vec3s(nodes[joint], "translation", times, translations)
		clip.Vec3s(nodes[joint], "scale", times, scales)
	}
	clip.Finish()
}
