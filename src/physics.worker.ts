import { advance, universeFrom, type PhysicsCommand, type Universe } from './physics';

let universe: Universe = { bodies: [], springs: [] };
let paused = false;
let ids: string[] = [];

self.onmessage = ({ data }: MessageEvent<PhysicsCommand>) => {
  if (data.type === 'pause') paused = data.paused;
  else {
    universe = universeFrom(data.graph, universe);
    ids = universe.bodies.map((body) => body.id);
  }
};

setInterval(() => {
  if (paused || !ids.length) return;
  advance(universe, 1 / 60);
  advance(universe, 1 / 60);
  const points = new Float32Array(ids.length * 3);
  universe.bodies.forEach((body, index) => points.set(body.position, index * 3));
  self.postMessage({ ids, points }, { transfer: [points.buffer] });
}, 1000 / 30);
