import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ElementRef, type MutableRefObject, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls, Stars } from '@react-three/drei';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, CubicBezierCurve3, DynamicDrawUsage,
  DoubleSide, Group, InstancedBufferAttribute, MathUtils, Object3D, PerspectiveCamera, Plane,
  Raycaster, ShaderMaterial, SphereGeometry, Vector2, Vector3,
} from 'three';
import { families, type Endpoint, type Graph, type Neuron3DNode, type SynapticEdge3D, type Vec3 } from './model';
import type { PhysicsCommand, PhysicsFrame } from './physics';
import type { ViewState } from './view-state';

type Positions = Map<string, Vector3>;
const home = new Vector3(0, 0.9, 17.5);
const origin = new Vector3(0, 0, 0);

interface SceneProps {
  graph: Graph;
  view: ViewState;
  catalogOpen: boolean;
  draft?: Endpoint;
  snap?: Endpoint;
  worldPointer: MutableRefObject<Vec3 | undefined>;
  pointerScreen: MutableRefObject<{ clientX: number; clientY: number } | undefined>;
  refreshWorldPointer: MutableRefObject<(() => void) | undefined>;
  onFocus: (id: string, compare?: boolean) => void;
  onArrived: (revision: number) => void;
  onOverview: () => void;
  onBarrage: (id: string) => void;
  onEndpoint: (endpoint: Endpoint) => void;
  onIssue: (message: string) => void;
}

class SceneBoundary extends Component<{ children: ReactNode; onIssue: SceneProps['onIssue'] }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { this.props.onIssue(`三维渲染失败：${error.message}`); }
  render() { return this.state.failed ? null : this.props.children; }
}

const sphereVertex = `
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec3 vPoint;
  void main() {
    vec4 eye = modelViewMatrix * vec4(position, 1.);
    vEye = normalize(-eye.xyz);
    vNormal = normalize(normalMatrix * normal);
    vPoint = normalize(position);
    gl_Position = projectionMatrix * eye;
  }
`;
const sphereFragment = `
  uniform vec3 tint;
  uniform float seconds;
  uniform float opacity;
  uniform float halo;
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec3 vPoint;
  void main() {
    float angle = max(dot(normalize(vNormal), normalize(vEye)), 0.);
    float rim = pow(1. - angle, 2.8);
    float beat = .83 + .17 * sin(seconds * 1.8);
    float threads = pow(.5 + .5 * sin(vPoint.x * 17. + vPoint.y * 13. + sin(vPoint.z * 11.) * 3. + seconds * .7), 7.);
    float core = pow(max(0., dot(normalize(vPoint), normalize(vec3(-.25,.43,.85)))), 4.);
    if (halo > .5) {
      gl_FragColor = vec4(tint, rim * .22 * beat * opacity);
    } else {
      gl_FragColor = vec4(mix(tint, vec3(.77,.94,1.), core * .45),
        (rim * .47 + core * .34 + threads * .19 + .18) * beat * opacity);
    }
    #include <colorspace_fragment>
  }
`;

function NeuronSphere({ node, positions, count, detail, dim, onFocus, onEndpoint, onRevealNode, draft, hover }: {
  node: Neuron3DNode; positions: Positions; count: number; detail: boolean;
  dim: boolean; draft?: Endpoint; onRevealNode: (id: string) => void;
  onFocus: SceneProps['onFocus']; onEndpoint: SceneProps['onEndpoint']; hover: MutableRefObject<string | undefined>;
}) {
  const group = useRef<Group>(null);
  const light = families[node.family].color;
  const ghost = node.type === 'ghost';
  const radius = node.radius * (0.82 + Math.min(count, 12) * 0.046);
  const materials = useMemo(() => [0, ...(detail ? [1] : [])].map((halo) => ({
    tint: { value: new Color(light) }, seconds: { value: 0 }, opacity: { value: 1 }, halo: { value: halo },
  })), [detail, light]);
  const core = useMemo(() => {
    if (!detail) return new Float32Array();
    const points = new Float32Array(66 * 3);
    for (let i = 0; i < 66; i++) {
      const azimuth = i * 2.399963;
      const z = 2 * ((i * 43) % 66) / 65 - 1;
      const r = 0.56 + 0.26 * Math.sin(i * 35.2);
      points.set([r * Math.sqrt(1 - z * z) * Math.cos(azimuth), r * z, r * Math.sqrt(1 - z * z) * Math.sin(azimuth)], i * 3);
    }
    return points;
  }, [detail]);

  useFrame(({ clock }, dt) => {
    const spot = positions.get(node.id);
    if (spot && group.current) {
      group.current.position.copy(spot);
      const pulse = 1 + 0.025 * Math.sin(clock.elapsedTime * 2.1 + node.position[0]);
      group.current.scale.setScalar(MathUtils.damp(group.current.scale.x, pulse * (hover.current === node.id ? 1.11 : 1), 8, dt));
    }
    for (const material of materials) {
      material.seconds.value = clock.elapsedTime + node.position[0];
      material.opacity.value = MathUtils.damp(material.opacity.value, (dim ? 0.19 : 1) * (ghost ? 0.48 : 1), 6, dt);
    }
  });

  function select(compare: boolean) {
    if (draft && !compare) onEndpoint({ nodeId: node.id });
    else onFocus(node.id, compare);
  }

  return <group ref={group} position={node.position} userData={{ nodeId: node.id }}>
    <mesh
      onPointerOver={(event) => {
        event.stopPropagation();
        hover.current = node.id;
        onRevealNode(node.id);
      }}
      onPointerOut={() => { if (hover.current === node.id) hover.current = undefined; }}
      onClick={(event) => {
        if (event.shiftKey || draft) { event.stopPropagation(); select(event.shiftKey); }
      }}
      onDoubleClick={(event) => { event.stopPropagation(); select(event.shiftKey); }}
    >
      <sphereGeometry args={[radius, ghost ? 15 : detail ? 30 : 14, ghost ? 12 : detail ? 24 : 12]} />
      <shaderMaterial vertexShader={sphereVertex} fragmentShader={sphereFragment} uniforms={materials[0]}
        wireframe={ghost} transparent depthWrite={false} blending={AdditiveBlending} />
    </mesh>
    {!ghost && detail && <>
      <points scale={radius}>
        <bufferGeometry><bufferAttribute attach="attributes-position" args={[core, 3]} /></bufferGeometry>
        <pointsMaterial color={light} opacity={dim ? 0.13 : 0.7} size={0.037} transparent depthWrite={false} blending={AdditiveBlending} />
      </points>
      <mesh raycast={() => null}>
        <sphereGeometry args={[radius * 1.19, 24, 18]} />
        <shaderMaterial vertexShader={sphereVertex} fragmentShader={sphereFragment} uniforms={materials[1]}
          transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
    </>}
  </group>;
}

const instancedSphereVertex = `
  uniform float seconds;
  attribute vec3 instanceParams;
  attribute vec3 instanceTint;
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec3 vTint;
  varying vec3 vPoint;
  varying float vSecondsOffset;
  varying float vOpacity;
  void main() {
    float pulse = 1. + .025 * sin((seconds + instanceParams.x) * 2.1);
    vec4 eye = modelViewMatrix * instanceMatrix * vec4(position * pulse * instanceParams.z, 1.);
    vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
    vEye = normalize(-eye.xyz);
    vTint = instanceTint;
    vPoint = normalize(position);
    vSecondsOffset = instanceParams.x;
    vOpacity = instanceParams.y;
    gl_Position = projectionMatrix * eye;
  }
`;
const instancedSphereFragment = `
  uniform float seconds;
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec3 vTint;
  varying vec3 vPoint;
  varying float vSecondsOffset;
  varying float vOpacity;
  void main() {
    float angle = max(dot(normalize(vNormal), normalize(vEye)), 0.);
    float rim = pow(1. - angle, 2.8);
    float beat = .83 + .17 * sin((seconds + vSecondsOffset) * 1.8);
    float threads = pow(.5 + .5 * sin(vPoint.x * 17. + vPoint.y * 13. + sin(vPoint.z * 11.) * 3. + (seconds + vSecondsOffset) * .7), 7.);
    float core = pow(max(0., dot(normalize(vPoint), normalize(vec3(-.25,.43,.85)))), 4.);
    gl_FragColor = vec4(mix(vTint, vec3(.77,.94,1.), core * .45),
      (rim * .47 + core * .34 + threads * .19 + .18) * beat * vOpacity);
    #include <colorspace_fragment>
  }
`;
const simplifiedSphereFragment = `
  uniform float seconds;
  varying vec3 vNormal;
  varying vec3 vEye;
  varying vec3 vTint;
  varying vec3 vPoint;
  varying float vSecondsOffset;
  varying float vOpacity;
  void main() {
    float angle = max(dot(normalize(vNormal), normalize(vEye)), 0.);
    float rim = 1. - angle;
    float core = max(dot(normalize(vPoint), normalize(vec3(-.25,.43,.85))), 0.);
    float beat = .92 + .08 * sin((seconds + vSecondsOffset) * 1.8);
    gl_FragColor = vec4(mix(vTint, vec3(.77,.94,1.), core * .25),
      (rim * .45 + core * .18 + .18) * beat * vOpacity);
    #include <colorspace_fragment>
  }
`;

function NeuronBatch({ nodes, ghost, lowDetail, positions, degrees, view, onFocus, onEndpoint, onRevealNode, draft, hover }: {
  nodes: Neuron3DNode[]; ghost: boolean; lowDetail: boolean;
  positions: Positions; degrees: Map<string, number>;
  view: ViewState;
  onRevealNode: (id: string) => void; onFocus: SceneProps['onFocus']; onEndpoint: SceneProps['onEndpoint'];
  draft?: Endpoint; hover: MutableRefObject<string | undefined>;
}) {
  const mesh = useRef<import('three').InstancedMesh>(null);
  const transform = useMemo(() => new Object3D(), []);
  const hoverScales = useMemo(() => new Float32Array(nodes.length).fill(1), [nodes]);
  const opacities = useMemo(() => new Float32Array(nodes.length).fill(1), [nodes]);
  const previousTransforms = useMemo(() => new Float64Array(nodes.length * 4).fill(Infinity), [degrees, nodes]);
  const dimIds = useMemo(() => new Set(view.ids), [view.ids]);
  const lastHover = useRef<string | undefined>(undefined);
  const lastDimIds = useRef(dimIds);
  const animationActive = useRef(false);
  const { invalidate } = useThree();
  const geometry = useMemo(() => {
    const sphere = new SphereGeometry(1, lowDetail ? 8 : ghost ? 15 : 14, lowDetail ? 4 : 12);
    const parameters = new Float32Array(nodes.length * 3);
    const tints = new Float32Array(nodes.length * 3);
    nodes.forEach((node, index) => {
      parameters[index * 3] = node.position[0];
      parameters[index * 3 + 1] = 1;
      parameters[index * 3 + 2] = 1;
      new Color(families[node.family].color).toArray(tints, index * 3);
    });
    sphere.setAttribute('instanceParams', new InstancedBufferAttribute(parameters, 3).setUsage(DynamicDrawUsage));
    sphere.setAttribute('instanceTint', new InstancedBufferAttribute(tints, 3));
    return sphere;
  }, [ghost, lowDetail, nodes]);
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: instancedSphereVertex,
    fragmentShader: lowDetail ? simplifiedSphereFragment : instancedSphereFragment,
    uniforms: { seconds: { value: 0 } },
    wireframe: ghost,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  }), [ghost, lowDetail]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);

  useFrame(({ clock }, dt) => {
    const instance = mesh.current;
    if (!instance) return;
    material.uniforms.seconds.value = clock.elapsedTime;
    const hoveredId = hover.current;
    const stateChanged = lastHover.current !== hoveredId || lastDimIds.current !== dimIds;
    lastHover.current = hoveredId;
    lastDimIds.current = dimIds;
    const transformsReady = Number.isFinite(previousTransforms[0]);
    if (lowDetail && transformsReady && !stateChanged && !animationActive.current) return;
    const parameters = geometry.getAttribute('instanceParams') as InstancedBufferAttribute;
    let opacityChanged = false;
    let transformChanged = false;
    let animationPending = false;
    nodes.forEach((node, index) => {
      const transformOffset = index * 4;
      if (!lowDetail || !Number.isFinite(previousTransforms[transformOffset])) {
        const point = positions.get(node.id);
        const radius = node.radius * (0.82 + Math.min(degrees.get(node.id) ?? 0, 12) * 0.046);
        const x = point?.x ?? node.position[0], y = point?.y ?? node.position[1], z = point?.z ?? node.position[2];
        if (previousTransforms[transformOffset] !== x || previousTransforms[transformOffset + 1] !== y ||
          previousTransforms[transformOffset + 2] !== z || previousTransforms[transformOffset + 3] !== radius) {
          transform.position.set(x, y, z);
          transform.scale.setScalar(radius);
          transform.updateMatrix();
          instance.setMatrixAt(index, transform.matrix);
          previousTransforms[transformOffset] = x;
          previousTransforms[transformOffset + 1] = y;
          previousTransforms[transformOffset + 2] = z;
          previousTransforms[transformOffset + 3] = radius;
          transformChanged = true;
        }
      }
      const parameterOffset = index * 3;
      const hoverTarget = hoveredId === node.id ? 1.11 : 1;
      hoverScales[index] = MathUtils.damp(hoverScales[index], hoverTarget, 8, dt);
      if (Math.abs(parameters.array[parameterOffset + 2] - hoverScales[index]) > 0.0001) {
        parameters.array[parameterOffset + 2] = hoverScales[index];
        opacityChanged = true;
      }
      if (Math.abs(hoverTarget - hoverScales[index]) > 0.0001) animationPending = true;
      const opacity = (dimIds.size > 0 && !dimIds.has(node.id) ? 0.19 : 1) * (ghost ? 0.48 : 1);
      opacities[index] = MathUtils.damp(opacities[index], opacity, 6, dt);
      if (Math.abs(parameters.array[parameterOffset + 1] - opacities[index]) > 0.0001) {
        parameters.array[parameterOffset + 1] = opacities[index];
        opacityChanged = true;
      }
      if (Math.abs(opacity - opacities[index]) > 0.0001) animationPending = true;
    });
    if (transformChanged) instance.instanceMatrix.needsUpdate = true;
    if (opacityChanged) parameters.needsUpdate = true;
    animationActive.current = animationPending;
    if (animationPending) invalidate();
  });

  if (!nodes.length) return null;
  function select(node: Neuron3DNode, compare: boolean) {
    if (draft && !compare) onEndpoint({ nodeId: node.id });
    else onFocus(node.id, compare);
  }
  return <instancedMesh ref={mesh} args={[geometry, material, nodes.length]} frustumCulled={false}
    userData={{ nodeIds: nodes.map((node) => node.id) }}
    onPointerOver={(event) => {
      const node = event.instanceId === undefined ? undefined : nodes[event.instanceId];
      if (!node) return;
      event.stopPropagation();
      hover.current = node.id;
      onRevealNode(node.id);
    }}
    onPointerOut={(event) => {
      const node = event.instanceId === undefined ? undefined : nodes[event.instanceId];
      if (node && hover.current === node.id) hover.current = undefined;
    }}
    onClick={(event) => {
      const node = event.instanceId === undefined ? undefined : nodes[event.instanceId];
      if (node && (event.shiftKey || draft)) { event.stopPropagation(); select(node, event.shiftKey); }
    }}
    onDoubleClick={(event) => {
      const node = event.instanceId === undefined ? undefined : nodes[event.instanceId];
      if (node) { event.stopPropagation(); select(node, event.shiftKey); }
    }} />;
}

const ribbonVertex = `
  attribute float progress;
  attribute float speed;
  attribute float alpha;
  attribute float edgeActive;
  attribute vec3 tint;
  varying float vProgress;
  varying float vSpeed;
  varying float vAlpha;
  varying float vActive;
  varying vec3 vTint;
  void main() {
    vProgress = progress;
    vSpeed = speed;
    vAlpha = alpha;
    vActive = edgeActive;
    vTint = tint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const ribbonFragment = `
  uniform float seconds;
  uniform float focus;
  varying float vProgress;
  varying float vSpeed;
  varying float vAlpha;
  varying float vActive;
  varying vec3 vTint;
  void main() {
    float cycle = fract(vProgress * 2. - seconds * vSpeed);
    float pulse = exp(-85. * (cycle - .5) * (cycle - .5));
    float opacity = mix(vAlpha, .12, focus * (1. - vActive));
    gl_FragColor = vec4(mix(vTint, vec3(.81, .95, 1.), pulse * .85), opacity * (.34 + pulse * .66));
    #include <colorspace_fragment>
  }
`;
type FiberEntry = { source: Endpoint; target?: Endpoint; edge?: SynapticEdge3D };

function Fibers({ graph, positions, midpoints, worldPointer, view, expandedNode, staticLayout, draft, snap }: {
  graph: Graph; positions: Positions; midpoints: Positions; worldPointer: SceneProps['worldPointer'];
  view: ViewState; expandedNode?: string; staticLayout: boolean; draft?: Endpoint; snap?: Endpoint;
}) {
  const segments = graph.edges.length >= 3000 ? 2 : graph.edges.length >= 1000 ? 4 : graph.edges.length >= 250 ? 8 : graph.edges.length >= 100 ? 16 : 32;
  const focusIds = useMemo(() => new Set(view.ids), [view.ids]);
  const maxVisibleEdges = graph.edges.length >= 3000 ? 600 : 800;
  const edgesByNode = useMemo(() => {
    const adjacent = new Map<string, SynapticEdge3D[]>();
    for (const edge of graph.edges) {
      for (const id of [edge.sourceNodeId, edge.targetNodeId]) {
        const edges = adjacent.get(id);
        if (edges) edges.push(edge);
        else adjacent.set(id, [edge]);
      }
    }
    return adjacent;
  }, [graph.edges]);
  const sampledEdges = useMemo(() => graph.edges.length <= maxVisibleEdges ? graph.edges :
    graph.edges.filter((_, index) =>
      Math.floor((index + 1) * maxVisibleEdges / graph.edges.length) !== Math.floor(index * maxVisibleEdges / graph.edges.length)),
  [graph.edges]);
  const visibleEdges = useMemo(() => {
    if (graph.edges.length <= maxVisibleEdges) return graph.edges;
    const result = [...sampledEdges];
    const included = new Set(sampledEdges.map((edge) => edge.id));
    const includeAdjacent = (id: string) => {
      for (const edge of edgesByNode.get(id) ?? []) {
        if (included.has(edge.id)) continue;
        included.add(edge.id);
        result.push(edge);
      }
    };
    focusIds.forEach(includeAdjacent);
    if (expandedNode) includeAdjacent(expandedNode);
    return result;
  }, [edgesByNode, expandedNode, focusIds, graph.edges.length, maxVisibleEdges, sampledEdges]);
  const entries = useMemo<FiberEntry[]>(() => [
    ...visibleEdges.map((edge) => ({
      source: { nodeId: edge.sourceNodeId, anchorId: edge.sourceAnchorId },
      target: { nodeId: edge.targetNodeId, anchorId: edge.targetAnchorId },
      edge,
    })),
    ...(draft ? [{ source: draft, target: snap }] : []),
  ], [draft, snap, visibleEdges]);
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes]);
  const curve = useMemo(() => new CubicBezierCurve3(new Vector3(), new Vector3(), new Vector3(), new Vector3()), []);
  const p = useMemo(() => ({ axis: new Vector3(), tangent: new Vector3(), side: new Vector3(), point: new Vector3(), at: new Vector3() }), []);
  const geometry = useMemo(() => {
    const vertexCount = entries.length * (segments + 1) * 2;
    const indices = new Uint32Array(entries.length * segments * 6);
    const positions = new Float32Array(vertexCount * 3);
    const progress = new Float32Array(vertexCount);
    const tint = new Float32Array(vertexCount * 3);
    const speed = new Float32Array(vertexCount);
    const alpha = new Float32Array(vertexCount);
    const active = new Float32Array(vertexCount);
    let index = 0;
    entries.forEach((entry, edgeIndex) => {
      const source = nodeMap.get(entry.source.nodeId);
      const color = new Color(entry.edge && source ? families[source.family].color : '#c4b5fd');
      const rate = entry.edge ? 0.33 + entry.edge.synapticWeight * 0.38 : 0.95;
      const opacity = entry.edge ? 0.48 + entry.edge.synapticWeight * 0.36 : 0.55;
      const isActive = !entry.edge || focusIds.size === 0 ||
        focusIds.has(entry.edge.sourceNodeId) || focusIds.has(entry.edge.targetNodeId);
      const firstVertex = edgeIndex * (segments + 1) * 2;
      for (let segment = 0; segment <= segments; segment++) {
        if (segment < segments) {
          const offset = firstVertex + segment * 2;
          indices[index++] = offset;
          indices[index++] = offset + 1;
          indices[index++] = offset + 2;
          indices[index++] = offset + 1;
          indices[index++] = offset + 3;
          indices[index++] = offset + 2;
        }
        for (let side = 0; side < 2; side++) {
          const vertex = firstVertex + segment * 2 + side;
          progress[vertex] = segment / segments;
          const colorOffset = vertex * 3;
          tint[colorOffset] = color.r;
          tint[colorOffset + 1] = color.g;
          tint[colorOffset + 2] = color.b;
          speed[vertex] = rate;
          alpha[vertex] = opacity;
          active[vertex] = isActive ? 1 : 0;
        }
      }
    });
    const buffer = new BufferGeometry();
    buffer.setIndex(new BufferAttribute(indices, 1));
    buffer.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
    buffer.setAttribute('progress', new BufferAttribute(progress, 1));
    buffer.setAttribute('tint', new BufferAttribute(tint, 3));
    buffer.setAttribute('speed', new BufferAttribute(speed, 1));
    buffer.setAttribute('alpha', new BufferAttribute(alpha, 1));
    buffer.setAttribute('edgeActive', new BufferAttribute(active, 1));
    return buffer;
  }, [entries, focusIds, nodeMap, segments]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const previous = useMemo(() => entries.map(() => ({
    from: new Vector3(Infinity), to: new Vector3(Infinity), eye: new Vector3(Infinity),
  })), [geometry]);
  const curveSamples = useMemo(() => ({
    points: new Float64Array(entries.length * (segments + 1) * 3),
    tangents: new Float64Array(entries.length * (segments + 1) * 3),
  }), [geometry]);
  const cameraPositionCache = useMemo(() => new Float64Array(3).fill(Infinity), [geometry]);
  const focus = useRef(0);
  const uniforms = useMemo(() => ({ seconds: { value: 0 }, focus: { value: 0 } }), []);

  function endpoint(out: Vector3, node: Neuron3DNode | undefined, anchorId?: string) {
    if (!node) {
      const cursor = worldPointer.current;
      return cursor ? out.fromArray(cursor) : out.copy(curve.v0);
    }
    const location = positions.get(node.id);
    if (location) out.copy(location);
    else out.fromArray(node.position);
    const index = node.anchors.findIndex((anchor) => anchor.id === anchorId);
    if (index >= 0) {
      const theta = index * 2.399963;
      out.add(p.at.set(Math.cos(theta) * 0.57, Math.sin(theta) * 0.57, 0.47).multiplyScalar(node.radius));
    }
    return out;
  }

  useFrame(({ clock, camera }, dt) => {
    uniforms.seconds.value = clock.elapsedTime;
    focus.current = MathUtils.damp(focus.current, view.ids.length > 0 ? 1 : 0, 7, dt);
    uniforms.focus.value = focus.current;
    if (staticLayout && !draft) {
      const { x, y, z } = camera.position;
      if (cameraPositionCache[0] === x && cameraPositionCache[1] === y && cameraPositionCache[2] === z) return;
      cameraPositionCache[0] = x;
      cameraPositionCache[1] = y;
      cameraPositionCache[2] = z;
    }
    const attribute = geometry.getAttribute('position');
    const buffer = attribute.array as Float32Array;
    let changed = false;
    entries.forEach((entry, index) => {
      const prior = previous[index];
      const hasCachedEndpoints = staticLayout && !draft && Number.isFinite(prior.from.x);
      if (hasCachedEndpoints) {
        curve.v0.copy(prior.from);
        curve.v3.copy(prior.to);
      } else {
        const source = nodeMap.get(entry.source.nodeId);
        const target = nodeMap.get(entry.target?.nodeId ?? '');
        endpoint(curve.v0, source, entry.source.anchorId);
        endpoint(curve.v3, target, entry.target?.anchorId);
      }
      const endpointsChanged = prior.from.distanceToSquared(curve.v0) +
        prior.to.distanceToSquared(curve.v3) >= 0.000002;
      const cameraChanged = prior.eye.distanceToSquared(camera.position) >= 0.000002;
      if (!endpointsChanged && !cameraChanged) return;
      prior.from.copy(curve.v0);
      prior.to.copy(curve.v3);
      prior.eye.copy(camera.position);
      changed = true;
      if (endpointsChanged) {
        const size = curve.v0.distanceTo(curve.v3);
        const handles = entry.edge?.bezierControlPoints;
        if (handles) {
          curve.v1.fromArray(handles[0]);
          curve.v2.fromArray(handles[1]);
        } else {
          curve.v1.lerpVectors(curve.v0, curve.v3, 0.26).add(p.at.set(0, size * 0.24, size * 0.09));
          curve.v2.lerpVectors(curve.v0, curve.v3, 0.74).add(p.at.set(0, size * 0.15, -size * 0.05));
        }
      }
      p.axis.subVectors(camera.position, curve.v0).normalize();
      const radius = 0.026 + (entry.edge?.synapticWeight ?? 0.9) * 0.065;
      const firstVertex = index * (segments + 1) * 2;
      for (let segment = 0; segment <= segments; segment++) {
        const sampleOffset = (index * (segments + 1) + segment) * 3;
        if (endpointsChanged) {
          const t = segment / segments, r = 1 - t;
          curve.getPoint(t, p.point);
          p.tangent.copy(curve.v0).multiplyScalar(-r * r)
            .addScaledVector(curve.v1, r * r - 2 * r * t)
            .addScaledVector(curve.v2, 2 * r * t - t * t)
            .addScaledVector(curve.v3, t * t);
          curveSamples.points[sampleOffset] = p.point.x;
          curveSamples.points[sampleOffset + 1] = p.point.y;
          curveSamples.points[sampleOffset + 2] = p.point.z;
          curveSamples.tangents[sampleOffset] = p.tangent.x;
          curveSamples.tangents[sampleOffset + 1] = p.tangent.y;
          curveSamples.tangents[sampleOffset + 2] = p.tangent.z;
        } else {
          p.point.fromArray(curveSamples.points, sampleOffset);
          p.tangent.fromArray(curveSamples.tangents, sampleOffset);
        }
        p.side.crossVectors(p.axis, p.tangent).setLength(radius);
        let offset = (firstVertex + segment * 2) * 3;
        buffer[offset] = p.point.x - p.side.x;
        buffer[offset + 1] = p.point.y - p.side.y;
        buffer[offset + 2] = p.point.z - p.side.z;
        offset += 3;
        buffer[offset] = p.point.x + p.side.x;
        buffer[offset + 1] = p.point.y + p.side.y;
        buffer[offset + 2] = p.point.z + p.side.z;
      }
      if (entry.edge && endpointsChanged) {
        const midpoint = midpoints.get(entry.edge.id) ?? new Vector3();
        midpoints.set(entry.edge.id, midpoint);
        curve.getPoint(0.52, midpoint);
      }
    });
    if (changed) {
      attribute.needsUpdate = true;
    }
  });

  return <mesh geometry={geometry} raycast={() => null} frustumCulled={false}>
      <shaderMaterial uniforms={uniforms} vertexShader={ribbonVertex} fragmentShader={ribbonFragment}
        side={DoubleSide} transparent depthWrite={false} blending={AdditiveBlending} />
    </mesh>
}

type LabelProjection = { x: number; y: number; visible: boolean; width: number; height: number };

function updateLabelProjection(
  label: HTMLButtonElement,
  cache: Map<string, LabelProjection>,
  key: string,
  x: number,
  y: number,
  visible: boolean,
  width: number,
  height: number,
) {
  const roundedX = Math.round(x * 100) / 100;
  const roundedY = Math.round(y * 100) / 100;
  let previous = cache.get(key);
  if (!previous) {
    previous = { x: Number.NaN, y: Number.NaN, visible: false, width: 0, height: 0 };
    cache.set(key, previous);
  }
  if (previous.x === roundedX && previous.y === roundedY && previous.visible === visible &&
    previous.width === width && previous.height === height) return;
  label.style.visibility = visible ? 'visible' : 'hidden';
  if (visible) label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
  previous.x = roundedX;
  previous.y = roundedY;
  previous.visible = visible;
  previous.width = width;
  previous.height = height;
}

const SomaLabel = memo(function SomaLabel({ node, color, dim, draftSource, highlightEdges, draft, hover,
  onRevealNode, onFocus, onEndpoint, elementRef }: {
  node: Neuron3DNode; color: string; dim: boolean; draftSource: boolean; highlightEdges: boolean;
  draft?: Endpoint; hover: MutableRefObject<string | undefined>;
  onRevealNode: (id: string) => void; onFocus: SceneProps['onFocus']; onEndpoint: SceneProps['onEndpoint'];
  elementRef: (element: HTMLButtonElement | null) => void;
}) {
  return <button ref={elementRef} type="button"
    className={`soma-label projected-label ${dim ? 'is-dim' : ''} ${node.type === 'ghost' ? 'is-ghost' : ''}`}
    style={{ '--family': color } as React.CSSProperties}
    title={highlightEdges ? '悬停或聚焦以显示关联突触' : undefined}
    onMouseEnter={() => { hover.current = node.id; onRevealNode(node.id); }}
    onFocus={() => { hover.current = node.id; onRevealNode(node.id); }}
    onMouseLeave={() => { if (hover.current === node.id) hover.current = undefined; }}
    onClick={(event) => {
      event.stopPropagation();
      if (draft && !event.shiftKey) onEndpoint({ nodeId: node.id });
      else onFocus(node.id, event.shiftKey);
    }}
    onDoubleClick={(event) => event.stopPropagation()}>
    <span>{node.shortName}</span><small>{node.type === 'ghost' ? 'HYPOTHESIS' : node.year ?? 'CONCEPT'}</small>
    {draftSource && <span className="label-armed" aria-label="突触起点">⌾</span>}
  </button>;
});

function ScreenLabels({ graph, positions, midpoints, degrees, hover, view, draft, expandedNode, staticLayout, onRevealNode, onFocus, onEndpoint, onBarrage }: {
  graph: Graph; positions: Positions; midpoints: Positions; degrees: Map<string, number>;
  hover: MutableRefObject<string | undefined>; view: ViewState; draft?: Endpoint; expandedNode?: string;
  staticLayout: boolean;
  onRevealNode: (id: string) => void;
  onFocus: SceneProps['onFocus']; onEndpoint: SceneProps['onEndpoint']; onBarrage: SceneProps['onBarrage'];
}) {
  const { camera, invalidate, size } = useThree();
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const labelSizes = useRef(new Map<string, { width: number; height: number }>());
  const elementRefs = useRef(new Map<string, (element: HTMLButtonElement | null) => void>());
  const projected = useMemo(() => new Vector3(), []);
  const nodeMap = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes]);
  const colors = useMemo(() => new Map(graph.nodes.map((node) => [node.id, families[node.family].color])), [graph.nodes]);
  const previous = useMemo(() => new Map<string, LabelProjection>(), []);
  const cameraSignature = useMemo(() => new Float64Array(34).fill(Infinity),
    [graph.edges, graph.nodes, positions]);
  const nodeLabelsNeedProjection = useRef(true);
  const edgeLabelsNeedProjection = useRef(true);
  const labelPriority = useRef<{ view: string; hover?: string }>({ view: '' });
  const priorityNodes = useRef<{ graph: Neuron3DNode[]; nodes: Neuron3DNode[] } | undefined>(undefined);
  const highlightEdges = graph.edges.length > 100;
  const edgesByNode = useMemo(() => {
    const adjacent = new Map<string, SynapticEdge3D[]>();
    for (const edge of graph.edges) {
      for (const id of [edge.sourceNodeId, edge.targetNodeId]) {
        const edges = adjacent.get(id);
        if (edges) edges.push(edge);
        else adjacent.set(id, [edge]);
      }
    }
    return adjacent;
  }, [graph.edges]);
  const labelEdges = highlightEdges ? (expandedNode ? edgesByNode.get(expandedNode) ?? [] : []) : graph.edges;
  const edgeLabelKeys = useMemo(() => labelEdges.map((edge) => `edge:${edge.id}`), [labelEdges]);
  function bindElement(key: string, type: 'node' | 'edge') {
    let callback = elementRefs.current.get(key);
    if (!callback) {
      callback = (element) => {
        if (element) {
          elements.current.set(key, element);
          labelSizes.current.set(key, { width: element.offsetWidth, height: element.offsetHeight });
          if (type === 'node') nodeLabelsNeedProjection.current = true;
          else edgeLabelsNeedProjection.current = true;
          invalidate();
        }
        else {
          elements.current.delete(key);
          labelSizes.current.delete(key);
          previous.delete(key);
          elementRefs.current.delete(key);
          if (type === 'node') nodeLabelsNeedProjection.current = true;
          else edgeLabelsNeedProjection.current = true;
          invalidate();
        }
      };
      elementRefs.current.set(key, callback);
    }
    return callback;
  }

  useEffect(() => () => {
    previous.clear();
    elements.current.clear();
    elementRefs.current.clear();
  }, [previous]);

  const compact = size.width <= 650;
  useEffect(() => {
    elements.current.forEach((element, key) => {
      labelSizes.current.set(key, { width: element.offsetWidth, height: element.offsetHeight });
    });
    nodeLabelsNeedProjection.current = true;
    edgeLabelsNeedProjection.current = true;
    invalidate();
  }, [compact, invalidate]);

  useFrame(() => {
    let cameraChanged = false;
    const viewSignature = view.ids.join('\0');
    const priorityChanged = labelPriority.current.view !== viewSignature ||
      labelPriority.current.hover !== hover.current;
    if (staticLayout && (priorityChanged || priorityNodes.current?.graph !== graph.nodes)) {
      const viewIds = new Set(view.ids);
      const hovered = hover.current;
      priorityNodes.current = {
        graph: graph.nodes,
        nodes: [...graph.nodes].sort((a, b) => {
          const priority = (node: Neuron3DNode) =>
            viewIds.has(node.id) ? 2 : hovered === node.id ? 1 : 0;
          return priority(b) - priority(a);
        }),
      };
    }
    if (staticLayout) {
      camera.updateMatrixWorld();
      const world = camera.matrixWorld.elements;
      const projection = camera.projectionMatrix.elements;
      for (let index = 0; index < 16; index++) {
        if (cameraSignature[index] !== world[index]) cameraChanged = true;
        cameraSignature[index] = world[index];
        if (cameraSignature[index + 16] !== projection[index]) cameraChanged = true;
        cameraSignature[index + 16] = projection[index];
      }
      if (cameraSignature[32] !== size.width || cameraSignature[33] !== size.height) cameraChanged = true;
      cameraSignature[32] = size.width;
      cameraSignature[33] = size.height;
      if (!cameraChanged && !nodeLabelsNeedProjection.current && !edgeLabelsNeedProjection.current && !priorityChanged) return;
    }
    const projectNodes = !staticLayout || cameraChanged || nodeLabelsNeedProjection.current || priorityChanged;
    const projectEdges = !staticLayout || cameraChanged || edgeLabelsNeedProjection.current;
    nodeLabelsNeedProjection.current = false;
    edgeLabelsNeedProjection.current = false;
    labelPriority.current = { view: viewSignature, hover: hover.current };
    const captions: { x: number; y: number; width: number; height: number }[] = [];
    if (projectNodes) {
      const occupiedCells = new Set<number>();
      const cellSize = 96;
      const cellColumns = Math.ceil(size.width / cellSize);
      for (const node of staticLayout ? priorityNodes.current?.nodes ?? graph.nodes : graph.nodes) {
        const key = `node:${node.id}`;
        const label = elements.current.get(key);
        const center = positions.get(node.id);
        if (!label || !center) continue;
        projected.copy(center);
        projected.y -= node.radius * (0.82 + Math.min(degrees.get(node.id) ?? 0, 12) * 0.046) + 0.24;
        projected.project(camera);
        let visible = projected.z >= -1 && projected.z <= 1 &&
          Math.abs(projected.x) <= 1.25 && Math.abs(projected.y) <= 1.25;
        if (staticLayout && visible) {
          const dimensions = labelSizes.current.get(key);
          if (dimensions && dimensions.width > 0 && dimensions.height > 0) {
            const left = Math.max(0, (projected.x + 1) * size.width / 2 - dimensions.width / 2);
            const right = Math.min(size.width, (projected.x + 1) * size.width / 2 + dimensions.width / 2);
            const top = Math.max(0, (1 - projected.y) * size.height / 2 - dimensions.height / 2);
            const bottom = Math.min(size.height, (1 - projected.y) * size.height / 2 + dimensions.height / 2);
            const minCellX = Math.floor(left / cellSize);
            const maxCellX = Math.floor((right - 0.01) / cellSize);
            const minCellY = Math.floor(top / 36);
            const maxCellY = Math.floor((bottom - 0.01) / 36);
            for (let x = minCellX; x <= maxCellX && visible; x++) {
              for (let y = minCellY; y <= maxCellY; y++) {
                if (occupiedCells.has(y * cellColumns + x)) {
                  visible = false;
                  break;
                }
              }
            }
            if (visible) {
              for (let x = minCellX; x <= maxCellX; x++) {
                for (let y = minCellY; y <= maxCellY; y++) occupiedCells.add(y * cellColumns + x);
              }
            }
          }
        }
        const x = (projected.x + 1) * size.width / 2;
        const y = (1 - projected.y) * size.height / 2;
        if (visible && !highlightEdges && !staticLayout) {
          const dimensions = labelSizes.current.get(key);
          if (dimensions) captions.push({ x, y, ...dimensions });
        }
        updateLabelProjection(label, previous, key, x, y, visible, size.width, size.height);
      }
    }
    if (projectEdges) {
      for (let index = 0; index < labelEdges.length; index++) {
        const edge = labelEdges[index]!;
        const key = edgeLabelKeys[index]!;
        const label = elements.current.get(key);
        if (!label) continue;
        const center = midpoints.get(edge.id);
        if (!center) continue;
        projected.copy(center).project(camera);
        const visible = projected.z >= -1 && projected.z <= 1 &&
          Math.abs(projected.x) <= 1.25 && Math.abs(projected.y) <= 1.25;
        const x = (projected.x + 1) * size.width / 2;
        let y = (1 - projected.y) * size.height / 2;
        const dimensions = labelSizes.current.get(key);
        if (visible && dimensions) {
          for (const caption of captions) {
            const gap = (caption.height + dimensions.height) / 2 + 4;
            if (Math.abs(x - caption.x) < (caption.width + dimensions.width) / 2 && Math.abs(y - caption.y) < gap) {
              y = caption.y + (y < caption.y ? -gap : gap);
            }
          }
        }
        updateLabelProjection(label, previous, key, x, y, visible, size.width, size.height);
      }
    }
  });

  return <Html fullscreen calculatePosition={(_element, _camera, viewport) =>
    [viewport.width / 2, viewport.height / 2]} style={{ pointerEvents: 'none' }}>
    <div className="scene-label-layer">
      {graph.nodes.map((node) => {
        const dim = view.ids.length > 0 && !view.ids.includes(node.id);
        const draftSource = draft?.nodeId === node.id;
        return <SomaLabel key={node.id} node={node} color={colors.get(node.id) ?? ''}
          dim={dim} draftSource={draftSource} highlightEdges={highlightEdges} draft={draft} hover={hover}
          onRevealNode={onRevealNode} onFocus={onFocus} onEndpoint={onEndpoint}
          elementRef={bindElement(`node:${node.id}`, 'node')} />;
      })}
      {labelEdges.map((edge, index) => {
        const source = nodeMap.get(edge.sourceNodeId);
        const target = nodeMap.get(edge.targetNodeId);
        const dim = view.ids.length > 0 && !view.ids.includes(edge.sourceNodeId) && !view.ids.includes(edge.targetNodeId);
        return <button key={edge.id} ref={bindElement(edgeLabelKeys[index]!, 'edge')} type="button"
          className={`fiber-note projected-label ${dim ? 'is-dim' : ''}`}
          aria-label={`编辑突触：${source?.shortName} → ${target?.shortName}`}
          title={[edge.relation, edge.thoughtBarrage].filter(Boolean).join(' · ') || '写入突触思考'}
          onMouseEnter={() => { hover.current = edge.sourceNodeId; onRevealNode(edge.sourceNodeId); }}
          onFocus={() => { hover.current = edge.sourceNodeId; onRevealNode(edge.sourceNodeId); }}
          onClick={() => onBarrage(edge.id)}>···</button>;
      })}
    </div>
  </Html>;
}

function CameraFlight({ view, draft, positions, hover, worldPointer, pointerScreen, refreshWorldPointer, onArrived,
  catalogOpen, onFocus, onOverview }: Pick<SceneProps, 'view' | 'catalogOpen' | 'draft' | 'worldPointer' | 'pointerScreen' |
  'refreshWorldPointer' | 'onArrived' | 'onFocus' | 'onOverview'> &
  { positions: Positions; hover: MutableRefObject<string | undefined> }) {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const { camera, gl, invalidate, scene, size } = useThree();
  const flight = useRef({
    revision: -1, elapsed: 0, from: new Vector3(), to: new Vector3(), aim: new Vector3(), endAim: new Vector3(),
    savedCam: home.clone(), savedAim: origin.clone(),
  });
  const tools = useMemo(() => ({ ray: new Raycaster(), plane: new Plane(), ndc: new Vector2(), point: new Vector3(), direction: new Vector3() }), []);
  const projection = useRef({ x: Number.NaN, y: Number.NaN });

  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera) || !size.width || !size.height) return;
    const aspect = size.width / size.height;
    camera.fov = Math.max(44, MathUtils.radToDeg(2 * Math.atan(6.6 / (17.5 * aspect))));
    projection.current = { x: Number.NaN, y: Number.NaN };
    return () => { camera.clearViewOffset(); };
  }, [camera, size.height, size.width]);

  useEffect(() => {
    function compare(event: Event) {
      if (view.phase !== 'micro') return;
      const { clientX, clientY } = (event as CustomEvent<{ clientX: number; clientY: number }>).detail;
      const bounds = gl.domElement.getBoundingClientRect();
      if (!bounds.width || !bounds.height || clientX < bounds.left || clientX > bounds.right ||
        clientY < bounds.top || clientY > bounds.bottom) return;
      tools.ndc.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
      tools.ray.setFromCamera(tools.ndc, camera);
      for (const hit of tools.ray.intersectObjects(scene.children, true)) {
        let nodeId: string | undefined;
        for (let object: Object3D | null = hit.object; object; object = object.parent) {
          const data = object.userData;
          if (typeof data.nodeId === 'string') {
            nodeId = data.nodeId;
            break;
          }
          if (Array.isArray(data.nodeIds) && hit.instanceId !== undefined) {
            nodeId = data.nodeIds[hit.instanceId];
            break;
          }
        }
        if (nodeId && !view.ids.includes(nodeId)) {
          onFocus(nodeId, true);
          return;
        }
      }
    }
    function updatePointer(clientX: number, clientY: number) {
      const bounds = gl.domElement.getBoundingClientRect();
      if (!bounds.width || !bounds.height || clientX < bounds.left || clientX > bounds.right ||
        clientY < bounds.top || clientY > bounds.bottom) {
        worldPointer.current = undefined;
        return;
      }
      tools.ndc.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
      tools.ray.setFromCamera(tools.ndc, camera);
      camera.getWorldDirection(tools.direction);
      tools.plane.setFromNormalAndCoplanarPoint(tools.direction, controls.current?.target ?? origin);
      worldPointer.current = tools.ray.ray.intersectPlane(tools.plane, tools.point) ? tools.point.toArray() : undefined;
      if (draft) invalidate();
    }
    function point(event: Event) {
      if (event instanceof MouseEvent) updatePointer(event.clientX, event.clientY);
    }
    function refreshPointer() {
      const pointer = pointerScreen.current;
      if (pointer) updatePointer(pointer.clientX, pointer.clientY);
      else worldPointer.current = undefined;
    }
    function wheel(event: WheelEvent) {
      const id = hover.current;
      if (view.phase === 'macro' && id && event.deltaY < 0 && controls.current &&
        camera.position.distanceTo(controls.current.target) < 11.5) onFocus(id, event.shiftKey);
      if (view.phase === 'micro' && event.deltaY > 0) onOverview();
    }
    const dom = gl.domElement;
    const shell = dom.closest('.space-scene');
    refreshWorldPointer.current = refreshPointer;
    shell?.addEventListener('pointermove', point, { passive: true });
    shell?.addEventListener('dragover', point, { passive: true });
    shell?.addEventListener('wheel', (wheel as EventListener), { passive: true });
    window.addEventListener('paperneuron:shift-compare', compare);
    return () => {
      if (refreshWorldPointer.current === refreshPointer) refreshWorldPointer.current = undefined;
      shell?.removeEventListener('pointermove', point);
      shell?.removeEventListener('dragover', point);
      shell?.removeEventListener('wheel', wheel as EventListener);
      window.removeEventListener('paperneuron:shift-compare', compare);
    };
  }, [camera, draft, gl, hover, onFocus, onOverview, pointerScreen, refreshWorldPointer, scene, tools, view.ids,
    view.phase, worldPointer]);

  useFrame((_, dt) => {
    const control = controls.current;
    if (!control) return;
    if (camera instanceof PerspectiveCamera && size.width && size.height) {
      const compact = size.width <= 650;
      const wideView = view.phase === 'macro' || view.phase === 'leaving';
      const x = wideView && catalogOpen && !compact ? Math.min(148, size.width * 0.14) : 0;
      const y = wideView && catalogOpen && compact ? size.height * 0.04 : 0;
      const prior = projection.current;
      if (!Number.isFinite(prior.x) || Math.abs(prior.x - x) + Math.abs(prior.y - y) > 0.25) {
        const nextX = Number.isFinite(prior.x) ? MathUtils.damp(prior.x, x, 9, dt) : x;
        const nextY = Number.isFinite(prior.y) ? MathUtils.damp(prior.y, y, 9, dt) : y;
        camera.setViewOffset(size.width, size.height, nextX, nextY, size.width, size.height);
        projection.current = { x: nextX, y: nextY };
        if (nextX !== x || nextY !== y) invalidate();
      }
    }
    const motion = flight.current;
    if (view.phase === 'macro') {
      motion.savedCam.copy(camera.position);
      motion.savedAim.copy(control.target);
      motion.revision = view.revision;
      return;
    }
    if (motion.revision !== view.revision) {
      motion.revision = view.revision;
      motion.elapsed = 0;
      motion.from.copy(camera.position);
      motion.aim.copy(control.target);
      motion.endAim.setScalar(0);
      if (view.phase === 'leaving') {
        motion.to.copy(view.home ? home : motion.savedCam);
        motion.endAim.copy(view.home ? origin : motion.savedAim);
      } else {
        for (const id of view.ids) motion.endAim.add(positions.get(id) ?? origin);
        motion.endAim.divideScalar(Math.max(1, view.ids.length));
        motion.to.subVectors(motion.from, motion.aim).setLength(view.ids.length > 1 ? 12 : 6.7).add(motion.endAim);
      }
    }
    if (motion.elapsed >= 1) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Only the first frame can include idle time from before a demand-rendered flight.
    const step = motion.elapsed === 0 ? Math.min(dt, 0.05) : dt;
    motion.elapsed = reduced ? 1 : Math.min(1, motion.elapsed + step / 0.79);
    const t = motion.elapsed;
    const eased = t * t * (3 - 2 * t);
    camera.position.lerpVectors(motion.from, motion.to, eased);
    control.target.lerpVectors(motion.aim, motion.endAim, eased);
    control.update();
    if (t === 1) onArrived(view.revision);
    else invalidate();
  });

  return <OrbitControls ref={controls} makeDefault enabled={view.phase === 'macro'} enableDamping dampingFactor={0.075}
    minDistance={2.8} maxDistance={70} rotateSpeed={0.68} zoomSpeed={0.8} />;
}

function Scene(props: SceneProps) {
  const { graph, view, draft, snap, worldPointer, onIssue } = props;
  const detailedNodes = graph.nodes.length <= 48;
  const staticLayout = graph.nodes.length > 128;
  const [expandedNode, setExpandedNode] = useState<string>();
  const revealNode = useCallback((id: string) => {
    if (graph.edges.length > 100) setExpandedNode(id);
  }, [graph.edges.length]);
  const hover = useRef<string | undefined>();
  const worker = useRef<Worker>();
  const goals = useMemo<Positions>(() => new Map(), []);
  const points = useMemo<Positions>(() => new Map(), []);
  const storedPositions = useMemo<Map<string, Vec3>>(() => new Map(), []);
  const midpoints = useMemo<Positions>(() => new Map(), [graph.edges]);
  const degrees = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of graph.edges) {
      for (const id of [edge.sourceNodeId, edge.targetNodeId]) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [graph.edges]);

  useEffect(() => {
    if (staticLayout) return;
    const instance = new Worker(new URL('./physics.worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    instance.onmessage = ({ data }: MessageEvent<PhysicsFrame>) => data.ids.forEach((id, i) => {
      goals.get(id)?.fromArray(data.points, i * 3);
    });
    instance.onerror = (error) => { onIssue(`引力模拟已停止：${error.message || 'Web Worker 无法运行'}`); };
    return () => { instance.terminate(); worker.current = undefined; };
  }, [goals, onIssue, staticLayout]);

  // Static geometry and labels cache their first projection of the new graph.
  useLayoutEffect(() => {
    const ids = new Set(graph.nodes.map((node) => node.id));
    for (const id of points.keys()) if (!ids.has(id)) {
      points.delete(id);
      goals.delete(id);
      storedPositions.delete(id);
    }
    for (const node of graph.nodes) {
      const previousPosition = storedPositions.get(node.id);
      const positionChanged = previousPosition &&
        node.position.some((coordinate, axis) => coordinate !== previousPosition[axis]);
      const existingPoint = points.get(node.id);
      if (!existingPoint) {
        const point = new Vector3().fromArray(node.position);
        points.set(node.id, point);
        goals.set(node.id, point.clone());
      } else if (positionChanged) {
        existingPoint.fromArray(node.position);
        goals.get(node.id)?.fromArray(node.position);
      }
      storedPositions.set(node.id, [...node.position]);
    }
  }, [goals, graph.nodes, points, storedPositions]);

  useEffect(() => {
    if (worker.current) {
      const graphForWorker = {
        nodes: graph.nodes.map((node) => ({
          id: node.id, position: node.position, velocity: node.velocity, radius: node.radius,
        })),
        edges: graph.edges.map(({ sourceNodeId, targetNodeId, synapticWeight }) => ({ sourceNodeId, targetNodeId, synapticWeight })),
      };
      worker.current.postMessage({ type: 'configure', graph: graphForWorker } satisfies PhysicsCommand);
    }
  }, [graph]);

  useEffect(() => {
    worker.current?.postMessage({
      type: 'pause', paused: view.phase !== 'macro',
    } satisfies PhysicsCommand);
  }, [graph.nodes.length, view.phase]);

  useFrame((_, dt) => {
    if (view.phase !== 'macro' || staticLayout) return;
    for (const [id, point] of points) {
      const goal = goals.get(id);
      if (goal) point.lerp(goal, 1 - Math.exp(-7 * dt));
    }
  }, -2);

  return <>
    <color attach="background" args={['#020617']} />
    <Stars radius={85} depth={48} count={2200} factor={3.5} saturation={0.18} fade speed={0.25} />
    <gridHelper args={[75, 44, '#13283b', '#0b1528']} position={[0, -4.1, 0]} />
    <CameraFlight {...props} hover={hover} positions={points} />
    <Fibers graph={graph} positions={points} midpoints={midpoints} worldPointer={worldPointer}
      view={view} expandedNode={expandedNode} staticLayout={staticLayout} draft={draft} snap={snap} />
    {detailedNodes ? graph.nodes.map((node) => <NeuronSphere key={node.id} node={node} positions={points} hover={hover}
      count={degrees.get(node.id) ?? 0} detail
      dim={view.ids.length > 0 && !view.ids.includes(node.id)}
      onFocus={props.onFocus} onRevealNode={revealNode} draft={draft} onEndpoint={props.onEndpoint} />)
      : [false, true].map((ghost) => <NeuronBatch key={String(ghost)}
        nodes={graph.nodes.filter((node) => (node.type === 'ghost') === ghost)} ghost={ghost}
        lowDetail={staticLayout}
        positions={points} degrees={degrees}
        view={view} hover={hover} onFocus={props.onFocus}
        onRevealNode={revealNode} draft={draft} onEndpoint={props.onEndpoint} />)}
    <ScreenLabels graph={graph} positions={points} midpoints={midpoints} degrees={degrees} hover={hover}
      view={view} draft={draft} expandedNode={expandedNode} staticLayout={staticLayout}
      onRevealNode={revealNode}
      onFocus={props.onFocus} onEndpoint={props.onEndpoint} onBarrage={props.onBarrage} />
  </>;
}

function ResolutionBudget({ onEconomy, onDprChange, view, largeGraph }: {
  onEconomy: (enabled: boolean) => void; onDprChange: (dpr: number) => void;
  view: ViewState; largeGraph: boolean;
}) {
  const timing = useRef({ seconds: 0, frames: 0 });
  const flightRevision = useRef(-1);
  useFrame(({ viewport, setDpr }, dt) => {
    if (largeGraph && (view.phase === 'entering' || view.phase === 'leaving') &&
      flightRevision.current !== view.revision) {
      flightRevision.current = view.revision;
      if (viewport.dpr > 1) {
        setDpr(1);
        onDprChange(1);
        onEconomy(false);
      }
    }
    if (dt <= 0 || dt > 0.24) return;
    const sample = timing.current;
    sample.seconds += dt;
    sample.frames++;
    if (sample.seconds < 0.8) return;
    const fps = sample.frames / sample.seconds;
    timing.current = { seconds: 0, frames: 0 };
    if (fps >= 54 || viewport.dpr <= 0.55) return;
    const next = Math.max(0.55, viewport.dpr * (fps < 41 ? 0.69 : 0.85));
    setDpr(next);
    onDprChange(next);
    onEconomy(next < 0.92);
  });
  return null;
}

export default function Connectome(props: SceneProps) {
  const { view, onArrived, onOverview, onIssue } = props;
  const [failed, setFailed] = useState(false);
  const [economy, setEconomy] = useState(false);
  const [canvasDpr, setCanvasDpr] = useState<number | [number, number]>([0.55, 1.4]);
  const demandRender = props.graph.nodes.length > 128;
  const reportFailure = (message: string) => { setFailed(true); onIssue(message); };
  useEffect(() => {
    if (failed && (view.phase === 'entering' || view.phase === 'leaving')) onArrived(view.revision);
  }, [failed, onArrived, view.phase, view.revision]);
  return <div className={`space-scene ${view.phase === 'micro' ? 'space-defocus' : ''} ${economy ? 'space-economy' : ''}`}>
    {!failed ? <SceneBoundary onIssue={reportFailure}>
      <Canvas frameloop={demandRender ? 'demand' : 'always'} camera={{ position: home.toArray(), fov: 44, near: 0.1, far: 220 }}
        dpr={canvasDpr} gl={{ alpha: false, antialias: false, powerPreference: 'high-performance' }}
        onPointerMissed={(event) => { if (event.button === 0 && view.phase === 'micro') onOverview(); }}>
        <Scene {...props} />
        <ResolutionBudget onEconomy={setEconomy} onDprChange={setCanvasDpr} view={view} largeGraph={demandRender} />
      </Canvas>
    </SceneBoundary> : <div className="space-fallback" role="status">WebGL 2 不可用 · 可从论文索引继续精读</div>}
  </div>;
}
