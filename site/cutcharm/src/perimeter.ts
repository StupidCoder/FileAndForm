import type { Point } from './model';

export function perimeter(vertices: Point[]) {
    let length = 0;
    const edges = vertices.map((a, index) => {
        const b = vertices[(index + 1) % vertices.length];
        const dx = b.X - a.X;
        const dy = b.Y - a.Y;
        const edgeLength = Math.hypot(dx, dy);
        const start = length;
        length += edgeLength;
        return { a, b, dx, dy, length: edgeLength, start };
    }).filter(edge => edge.length > 0);

    function location(edge: typeof edges[number], t: number) {
        return {
            pivot: { X: edge.a.X + t * edge.dx, Y: edge.a.Y + t * edge.dy },
            position: (edge.start + t * edge.length) / length,
        };
    }

    return {
        at(position: number) {
            const distance = position * length;
            const edge = edges.find(edge => distance < edge.start + edge.length);
            return edge ? location(edge, (distance - edge.start) / edge.length).pivot : vertices[0];
        },
        nearest(point: Point) {
            let bestDistance = Infinity;
            let best = 0;
            for (const edge of edges) {
                const t = Math.max(0, Math.min(1, ((point.X - edge.a.X) * edge.dx + (point.Y - edge.a.Y) * edge.dy) / edge.length ** 2));
                const candidate = location(edge, t);
                const distance = (point.X - candidate.pivot.X) ** 2 + (point.Y - candidate.pivot.Y) ** 2;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = candidate.position;
                }
            }
            return Math.min(1, best);
        },
        highestAt(x: number) {
            let highest: ReturnType<typeof location> | undefined;
            for (const edge of edges) {
                if (x < Math.min(edge.a.X, edge.b.X) || x > Math.max(edge.a.X, edge.b.X)) continue;
                const t = edge.dx ? (x - edge.a.X) / edge.dx : Number(edge.b.Y < edge.a.Y);
                const candidate = location(edge, t);
                if (!highest || candidate.pivot.Y < highest.pivot.Y) highest = candidate;
            }
            return highest;
        },
    };
}
