// Build with LLVM clang and wasm-ld (no runtime imports):
// clang --target=wasm32 -O3 -ffp-contract=off -ffreestanding -nostdlib -Wl,--no-entry -Wl,--export-memory -Wl,--export=__heap_base filter.c -o filter.wasm
#include <stdint.h>

typedef struct { double x, y, z; } Vec;
typedef struct { float lo[3], hi[3]; } Box;
typedef struct { uint32_t id, vertex[3]; Box box; Vec normal; } Face;
static const float *points;
static Face *faces;
static uint32_t *results;

#define API(name) __attribute__((export_name(#name))) name

unsigned API(face_bytes)(void) { return sizeof(Face); }

void API(bind_faces)(const float *positions, Face *table, uint32_t *output,
                     const uint32_t *indices, const uint32_t *order, unsigned count) {
    points = positions;
    faces = table;
    results = output;
    for (unsigned i = 0; i < count; ++i) {
        Face *f = &faces[i];
        f->id = order[i];
        for (int k = 0; k < 3; ++k) f->vertex[k] = indices[3 * f->id + k];
    }
}

static Vec difference(const float *a, const float *b) {
    return (Vec){(double)a[0] - b[0], (double)a[1] - b[1], (double)a[2] - b[2]};
}

void API(refit_faces)(unsigned count, int with_normals) {
    for (unsigned i = 0; i < count; ++i) {
        Face *f = &faces[i];
        const float *a = points + 3 * f->vertex[0], *b = points + 3 * f->vertex[1], *c = points + 3 * f->vertex[2];
        for (int k = 0; k < 3; ++k) {
            float lo = a[k] < b[k] ? a[k] : b[k], hi = a[k] > b[k] ? a[k] : b[k];
            f->box.lo[k] = lo < c[k] ? lo : c[k];
            f->box.hi[k] = hi > c[k] ? hi : c[k];
        }
        if (with_normals) {
            Vec u = difference(c, b), v = difference(a, b);
            Vec n = {u.y*v.z-u.z*v.y, u.z*v.x-u.x*v.z, u.x*v.y-u.y*v.x};
            double length = __builtin_sqrt(n.x*n.x + n.y*n.y + n.z*n.z);
            double scale = length > 0 ? 1 / length : 0;
            f->normal = (Vec){n.x * scale, n.y * scale, n.z * scale};
        }
    }
}

unsigned API(near_point)(unsigned first, unsigned count, double x, double y, double z, double radius) {
    unsigned used = 0;
    for (unsigned i = first; i < first + count; ++i) {
        const Face *f = &faces[i];
        const Box *b = &f->box;
        if (x + radius >= b->lo[0] && x - radius <= b->hi[0] &&
            y + radius >= b->lo[1] && y - radius <= b->hi[1] &&
            z + radius >= b->lo[2] && z - radius <= b->hi[2]) results[used++] = f->id;
    }
    return used;
}

// If a plane cuts at most one corner, the intersection has zero length.
// Keep edge and coplanar contacts for the existing triangle predicate.
static int separated(const Face *plane, const Face *other, double epsilon, unsigned shared) {
    const float *origin = points + 3 * plane->vertex[0];
    Vec n = plane->normal;
    unsigned above = 0, below = 0;
    for (int k = 0; k < 3; ++k) {
        Vec v = difference(points + 3 * other->vertex[k], origin);
        double d = v.x*n.x + v.y*n.y + v.z*n.z;
        above += d > epsilon;
        below += d < -epsilon;
    }
    if (shared == 2 && (above || below)) return 1;
    return (above >= 2 && !below) || (below >= 2 && !above);
}

unsigned API(crossing_candidates)(unsigned offset_a, unsigned count_a, unsigned offset_b, unsigned count_b, double epsilon) {
    unsigned used = 0;
    double padding = 8 * epsilon;
    for (unsigned j = offset_b; j < offset_b + count_b; ++j) {
        const Face *b = &faces[j];
        for (unsigned i = offset_a; i < offset_a + count_a; ++i) {
            const Face *a = &faces[i];
            if (a->id >= b->id) continue;
            const Box *p = &a->box, *q = &b->box;
            if (p->hi[0]+padding < q->lo[0] || q->hi[0]+padding < p->lo[0] ||
                p->hi[1]+padding < q->lo[1] || q->hi[1]+padding < p->lo[1] ||
                p->hi[2]+padding < q->lo[2] || q->hi[2]+padding < p->lo[2]) continue;
            unsigned shared = 0;
            for (int k = 0; k < 3; ++k)
                shared += a->vertex[k] == b->vertex[0] || a->vertex[k] == b->vertex[1] || a->vertex[k] == b->vertex[2];
            if (shared < 3 && (separated(a,b,epsilon,shared) || separated(b,a,epsilon,shared))) continue;
            results[used++] = a->id;
            results[used++] = b->id;
        }
    }
    return used;
}
