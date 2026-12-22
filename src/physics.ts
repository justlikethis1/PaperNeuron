import type { Graph, Vec3 } from './model.ts';

type LayoutGraph = {
  nodes: Pick<Graph['nodes'][number], 'id' | 'position' | 'velocity' | 'radius'>[];
  edges: Pick<Graph['edges'][number], 'sourceNodeId' | 'targetNodeId' | 'synapticWeight'>[];
};
type Body = { id: string; home: Vec3; position: Vec3; velocity: Vec3; mass: number };
type Spring = { from: number; to: number; weight: number };
export type Universe = { bodies: Body[]; springs: Spring[] };
const repulsion = (length: number) => -2.0 / (length * length + 0.42);

export function universeFrom(graph: LayoutGraph, previous?: Universe): Universe {
  const prior = new Map(previous?.bodies.map((body) => [body.id, body]));
  const index = new Map(graph.nodes.map((node, at) => [node.id, at]));
  return {
    bodies: graph.nodes.map((node) => {
      const old = prior.get(node.id);
      const reset = !old || old.home.some((coordinate, axis) => coordinate !== node.position[axis]);
      return {
        id: node.id, home: [...node.position],
        position: [...(old && !reset ? old.position : node.position)],
        velocity: [...(old && !reset ? old.velocity : node.velocity)], mass: Math.max(0.7, node.radius),
      };
    }),
    springs: graph.edges.flatMap((edge) => {
      const from = index.get(edge.sourceNodeId);
      const to = index.get(edge.targetNodeId);
      return from === undefined || to === undefined ? [] : [{ from, to, weight: edge.synapticWeight }];
    }),
  };
}

export function advance(universe: Universe, dt: number) {
  const { bodies, springs } = universe;
  const f = bodies.map<Vec3>(({ home, position }) =>
    [0.26 * (home[0] - position[0]), 0.26 * (home[1] - position[1]), 0.26 * (home[2] - position[2])]);
  function apply(a: number, b: number, strength: (length: number) => number) {
    const from = bodies[a].position;
    const to = bodies[b].position;
    let dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    if (dx === 0 && dy === 0 && dz === 0) dx = 0.01;
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const k = strength(length) / length;
    dx *= k; dy *= k; dz *= k;
    f[a][0] += dx; f[a][1] += dy; f[a][2] += dz;
    f[b][0] -= dx; f[b][1] -= dy; f[b][2] -= dz;
  }
  for (let a = 0; a < bodies.length; a++) {
    for (let b = a + 1; b < bodies.length; b++) apply(a, b, repulsion);
  }
  for (const { from, to, weight } of springs) {
    apply(from, to, (length) => (0.32 + weight * 0.66) * (length - (4.1 - weight * 1.05)));
  }
  for (let index = 0; index < bodies.length; index++) {
    const { velocity, position, mass } = bodies[index];
    for (let axis = 0; axis < 3; axis++) {
      velocity[axis] = (velocity[axis] + dt * f[index][axis] / mass) * Math.exp(-1.85 * dt);
      position[axis] += velocity[axis] * dt;
    }
  }
}

export type PhysicsCommand =
  | { type: 'configure'; graph: LayoutGraph }
  | { type: 'pause'; paused: boolean };
export type PhysicsFrame = { ids: string[]; points: Float32Array };
