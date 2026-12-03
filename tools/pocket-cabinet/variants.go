package main

import (
	"fileandform.app/pocket-cabinet/n3ds"
	"fmt"
	"strings"
)

// poseVisibility resolves which of a model's mesh nodes are drawn, from the
// visibility animations belonging to one clip.
//
// A visibility animation belongs to the clip whose name is the LONGEST that
// prefixes its own. That matters: matching `Walk` by prefix also catches
// `WalkSlowlyFace`, `WalkSpeedyEye` and `WalkWaterHandL` — sixty-four
// animations instead of four, and whichever happened to be enumerated first
// decided the face. The archive's own skeletal clip names are what resolves it,
// so the rule reads them rather than assuming a suffix vocabulary.
//
// The frame is 0: the placement starts its clip there. A clip whose face
// changes part-way through — Captain Toad blinks — is not represented by a
// static mesh set, and glTF has no way to say it either: a skinned mesh ignores
// its node's transform, so the usual scale-to-zero trick cannot switch one off.
func poseVisibility(model *n3ds.BCHModel, sources []*objectArchive, pose string) ([]bool, error) {
	if pose == "" {
		on := make([]bool, len(model.MeshNodes))
		for i := range on {
			on[i] = true
		}
		return on, nil
	}

	// Every skeletal clip in these archives, so the longest-prefix rule has
	// something to be longest among.
	var clips []string
	for _, src := range sources {
		for _, f := range src.BCHs {
			for _, e := range f.Groups[n3ds.BCHSkeletalAnims] {
				clips = append(clips, e.Name)
			}
		}
	}
	owner := func(name string) string {
		best := ""
		for _, c := range clips {
			if strings.HasPrefix(name, c) && len(c) > len(best) {
				best = c
			}
		}
		return best
	}

	var anims []*n3ds.BCHVisibility
	mentioned := map[string]bool{}
	for _, src := range sources {
		for _, f := range src.BCHs {
			for _, e := range f.Groups[n3ds.BCHVisibilityAnims] {
				v, err := f.DecodeVisibilityAnim(e)
				if err != nil {
					return nil, err
				}
				for n := range v.Visible {
					mentioned[n] = true
				}
				if owner(e.Name) == pose {
					anims = append(anims, v)
				}
			}
		}
	}
	if len(anims) == 0 {
		return nil, fmt.Errorf("no visibility animation belongs to it")
	}

	// Every node any visibility animation in these archives switches has to be
	// decided by the ones this clip owns, or some variant is left to whatever
	// the enumeration order happens to be.
	decided := map[string]bool{}
	for _, v := range anims {
		for n := range v.Visible {
			decided[n] = true
		}
	}
	for n := range mentioned {
		if decided[n] {
			continue
		}
		for _, mn := range model.MeshNodes {
			if mn == n {
				return nil, fmt.Errorf("node %q is switched by some animation but not by this clip's", n)
			}
		}
	}

	// The count of visible nodes is constant over a clip — a character has one
	// face at a time — so a set that changes with the frame means the wrong
	// animations were gathered.
	on := n3ds.VisibleMeshNodes(model, anims, 0)
	want := 0
	for _, b := range on {
		if b {
			want++
		}
	}
	frames := 0
	for _, v := range anims {
		if int(v.Frames) > frames {
			frames = int(v.Frames)
		}
	}
	for fr := 1; fr <= frames; fr++ {
		got := 0
		for _, b := range n3ds.VisibleMeshNodes(model, anims, fr) {
			if b {
				got++
			}
		}
		if got != want {
			return nil, fmt.Errorf("shows %d nodes at frame 0 but %d at frame %d", want, got, fr)
		}
	}
	return on, nil
}
