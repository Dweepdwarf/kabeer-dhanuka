import * as THREE from 'three';

import type { SpatialMaterialMode } from './spatialStore';

export type HologramPresetId =
  | 'human_brain'
  | 'atom'
  | 'solar_system'
  | 'human_skeleton'
  | 'human_anatomy'
  | 'nervous_system'
  | 'planet'
  | 'molecule'
  | 'neural_network'
  | 'math_graph'
  | 'economic_graph'
  | 'psychology_model'
  | 'mechanical'
  | 'architecture';

export interface HologramPartMeta {
  id: string;
  label: string;
  description: string;
}

export interface HologramPresetInfo {
  id: HologramPresetId;
  label: string;
  category: 'Science' | 'Anatomy' | 'Space' | 'Engineering' | 'Math' | 'Analytics' | 'Cognition';
  subtitle: string;
  parts: HologramPartMeta[];
}

export const HOLOGRAM_PRESETS: HologramPresetInfo[] = [
  {
    id: 'human_brain',
    label: 'Human Brain',
    category: 'Anatomy',
    subtitle: 'Interactive schematic brain with folded hemispheres, cerebellum, brainstem, and internal limbic core',
    parts: [
      { id: 'left_hemisphere', label: 'Left Hemisphere', description: 'Analytical reasoning, language processing, and sequential motor control.' },
      { id: 'right_hemisphere', label: 'Right Hemisphere', description: 'Spatial perception, pattern synthesis, music, and holistic processing.' },
      { id: 'corpus_callosum', label: 'Corpus Callosum', description: 'Dense commissural white-matter bridge connecting left and right hemispheres.' },
      { id: 'limbic_core', label: 'Thalamus & Limbic Core', description: 'Deep sensory relay and emotional memory hub (thalamus, amygdala, hippocampus).' },
      { id: 'cerebellum', label: 'Cerebellum', description: 'Posterior striated lobe coordinating balance, timing, and fine motor precision.' },
      { id: 'brainstem', label: 'Brainstem', description: 'Midbrain, pons, and medulla regulating autonomic vital functions.' },
    ],
  },
  {
    id: 'atom',
    label: 'Atomic Structure',
    category: 'Science',
    subtitle: 'On-screen 3D Bohr/orbital visualization with selectable nucleus and electron shells',
    parts: [
      { id: 'nucleus', label: 'Nucleus', description: 'Protons and neutrons bound in the dense central core.' },
      { id: 'orbital_1', label: 'Inner Shell (1s)', description: 'High-probability inner electron orbital track.' },
      { id: 'orbital_2', label: 'Middle Shell (2p)', description: 'Inclined valence orbital track.' },
      { id: 'orbital_3', label: 'Outer Shell (3d)', description: 'Outer excitation orbital ring.' },
    ],
  },
  {
    id: 'solar_system',
    label: 'Solar System',
    category: 'Space',
    subtitle: 'Scaled schematic of the Sun and eight planetary orbits (not to physical distance scale)',
    parts: [
      { id: 'sun', label: 'Sun', description: 'Central G-type main-sequence star.' },
      { id: 'earth', label: 'Earth', description: 'Third planet from the Sun with orbital track.' },
      { id: 'mars', label: 'Mars', description: 'Fourth planet, iron-oxide surface.' },
      { id: 'jupiter', label: 'Jupiter', description: 'Largest gas giant in the solar system.' },
      { id: 'saturn', label: 'Saturn', description: 'Gas giant surrounded by concentric ice rings.' },
    ],
  },
  {
    id: 'human_skeleton',
    label: 'Human Skeleton',
    category: 'Anatomy',
    subtitle: 'Interactive procedural anatomical wireframe with selectable bones',
    parts: [
      { id: 'skull', label: 'Skull', description: 'Cranium and mandible protecting the brain.' },
      { id: 'spine', label: 'Spine', description: 'Vertebral column providing axial support.' },
      { id: 'ribcage', label: 'Ribcage', description: 'Thoracic cage shielding heart and lungs.' },
      { id: 'pelvis', label: 'Pelvis', description: 'Basin structure linking spine to lower limbs.' },
      { id: 'arms', label: 'Upper Limbs', description: 'Humerus, radius, and ulna assemblies.' },
      { id: 'legs', label: 'Lower Limbs', description: 'Femur, tibia, and fibula support columns.' },
    ],
  },
  {
    id: 'human_anatomy',
    label: 'Human Anatomy',
    category: 'Anatomy',
    subtitle: 'Translucent torso shell with internal organ visualization',
    parts: [
      { id: 'brain', label: 'Brain', description: 'Central nervous command organ.' },
      { id: 'heart', label: 'Heart', description: 'Four-chamber muscular pump.' },
      { id: 'lungs', label: 'Lungs', description: 'Paired respiratory gas-exchange organs.' },
      { id: 'liver', label: 'Liver', description: 'Metabolic processing organ beneath diaphragm.' },
      { id: 'stomach', label: 'Stomach', description: 'Digestive chamber in upper-left abdomen.' },
    ],
  },
  {
    id: 'nervous_system',
    label: 'Nervous System',
    category: 'Anatomy',
    subtitle: 'Brain, spinal cord, and radiating peripheral nerve network',
    parts: [
      { id: 'brain', label: 'Cerebrum', description: 'Primary cortical processing hub.' },
      { id: 'spinal_cord', label: 'Spinal Cord', description: 'Main signal highway through the spine.' },
      { id: 'peripheral_nerves', label: 'Peripheral Nerves', description: 'Branching motor and sensory tracts.' },
    ],
  },
  {
    id: 'planet',
    label: 'Planetary Layers',
    category: 'Space',
    subtitle: 'Cutaway planetary core, mantle, crust, atmosphere, and moon',
    parts: [
      { id: 'inner_core', label: 'Inner Core', description: 'Dense metallic planetary center.' },
      { id: 'mantle', label: 'Mantle', description: 'Convecting silicate interior shell.' },
      { id: 'crust', label: 'Crust Grid', description: 'Outer surface latitude/longitude shell.' },
      { id: 'atmosphere', label: 'Atmosphere', description: 'Translucent outer gas envelope.' },
      { id: 'moon', label: 'Moon', description: 'Natural satellite in inclined orbit.' },
    ],
  },
  {
    id: 'molecule',
    label: 'Molecular Lattice',
    category: 'Science',
    subtitle: 'Benzene-ring inspired covalent bond model',
    parts: [
      { id: 'carbon_ring', label: 'Carbon Ring', description: 'Hexagonal aromatic carbon backbone.' },
      { id: 'functional_groups', label: 'Side Groups', description: 'Bonded peripheral atom clusters.' },
      { id: 'bonds', label: 'Covalent Bonds', description: 'Shared-electron interatomic bridges.' },
    ],
  },
  {
    id: 'neural_network',
    label: 'Neural Network',
    category: 'Science',
    subtitle: 'Multi-layer perceptron architecture with signal connections',
    parts: [
      { id: 'input_layer', label: 'Input Layer', description: 'Feature ingestion neurons.' },
      { id: 'hidden_layer_1', label: 'Hidden Layer 1', description: 'Primary feature extraction nodes.' },
      { id: 'hidden_layer_2', label: 'Hidden Layer 2', description: 'Abstract representation nodes.' },
      { id: 'output_layer', label: 'Output Layer', description: 'Decision/classification readouts.' },
    ],
  },
  {
    id: 'math_graph',
    label: '3D Math Surface',
    category: 'Math',
    subtitle: 'Parametric z = sin(r) / (0.35r + 1) wave surface with reference grid',
    parts: [
      { id: 'surface', label: 'Wave Surface', description: 'Parametric damped radial wave.' },
      { id: 'axes', label: 'Coordinate Axes', description: 'X (red), Y (cyan), Z (purple) reference axes.' },
    ],
  },
  {
    id: 'mechanical',
    label: 'Planetary Gearset',
    category: 'Engineering',
    subtitle: 'Coaxial sun gear, planet gears, and outer ring housing',
    parts: [
      { id: 'sun_gear', label: 'Sun Gear', description: 'Central driving toothed gear.' },
      { id: 'planet_gears', label: 'Planet Gears', description: 'Three orbiting load-sharing gears.' },
      { id: 'ring_housing', label: 'Ring Housing', description: 'Outer concentric containment collar.' },
    ],
  },
  {
    id: 'architecture',
    label: 'Structural Tower',
    category: 'Engineering',
    subtitle: 'Layered structural wireframe showing core and floor plates',
    parts: [
      { id: 'core', label: 'Structural Core', description: 'Central vertical shear/elevator shaft.' },
      { id: 'floors', label: 'Floor Plates', description: 'Stacked habitable deck slabs.' },
      { id: 'exoskeleton', label: 'Exoskeleton', description: 'Outer diagonal bracing frame.' },
    ],
  },
  {
    id: 'economic_graph',
    label: 'Economic Trend 3D',
    category: 'Analytics',
    subtitle: 'Interactive 3D multi-series output bars with ascending forecast curve and baseline grid',
    parts: [
      { id: 'revenue_bars', label: 'Primary Series', description: 'Quarterly output magnitude bars across the active horizon.' },
      { id: 'growth_bars', label: 'Comparison Series', description: 'Baseline/projected contrast series aligned per period.' },
      { id: 'trend_curve', label: 'Trend Ribbon', description: 'Smoothed trajectory curve tracking cumulative momentum.' },
      { id: 'axes', label: 'Reference Axes', description: 'Time (X), value (Y), and series (Z) coordinate frame.' },
    ],
  },
  {
    id: 'psychology_model',
    label: 'Cognitive & Psychology Model',
    category: 'Cognition',
    subtitle: 'Schematic layered mind architecture connecting attention, memory, emotion, and conscious layers',
    parts: [
      { id: 'conscious_shell', label: 'Conscious Awareness', description: 'Outer working-memory and deliberate executive reasoning shell.' },
      { id: 'subconscious_core', label: 'Subconscious Core', description: 'Deep implicit pattern processing, habits, and autonomic heuristics.' },
      { id: 'memory_nodes', label: 'Memory Clusters', description: 'Episodic and semantic retrieval nodes orbiting the central core.' },
      { id: 'emotion_circuit', label: 'Affective Ring', description: 'Valence and arousal modulation loop coupling perception to action.' },
      { id: 'attention_links', label: 'Attention Pathways', description: 'Bidirectional routing vectors weighting salient stimuli.' },
    ],
  },
];

export function matchHologramPreset(query: string): HologramPresetId | null {
  const q = query.toLowerCase();
  if (/\b(skeleton|bones?|skull|ribcage|spine)\b/.test(q)) return 'human_skeleton';
  if (/\b(brain|cerebrum|cortex|hippocampus|amygdala|cerebellum|brainstem|lobes?)\b/.test(q)) return 'human_brain';
  if (/\b(nervous system|nerves?|spinal cord|neurons?)\b/.test(q)) return 'nervous_system';
  if (/\b(anatomy|organs?|heart|lungs?|liver|stomach)\b/.test(q)) return 'human_anatomy';
  if (/\b(solar system|planets?|saturn|jupiter|orbit)\b/.test(q)) return 'solar_system';
  if (/\b(planet|earth|globe|core|mantle)\b/.test(q)) return 'planet';
  if (/\b(atom|atomic|nucleus|electron)\b/.test(q)) return 'atom';
  if (/\b(molecule|molecular|chemistry|chemical|benzene|dna)\b/.test(q)) return 'molecule';
  if (/\b(neural network|ai model|perceptron|deep learning)\b/.test(q)) return 'neural_network';
  if (/\b(economic|economy|gdp|market|revenue|inflation|finance|financial|growth chart|bar chart|sales)\b/.test(q)) return 'economic_graph';
  if (/\b(psychology|cognitive|mind|conscious|subconscious|emotion|mental model|memory model)\b/.test(q)) return 'psychology_model';
  if (/\b(math|graph|surface|wave|equation|plot|3d diagram|diagram)\b/.test(q)) return 'math_graph';
  if (/\b(gear|mechanical|engine|turbine|machine)\b/.test(q)) return 'mechanical';
  if (/\b(architecture|building|tower|structure)\b/.test(q)) return 'architecture';
  return null;
}

export interface HologramStyleOptions {
  materialMode: SpatialMaterialMode;
  crimsonIntensity: number;
  brightness: number;
}

export interface BuiltHologram {
  group: THREE.Group;
  partMap: Map<string, THREE.Object3D>;
  basePositions: Map<THREE.Object3D, THREE.Vector3>;
  explodeDirs: Map<THREE.Object3D, THREE.Vector3>;
  update: (elapsedSec: number, dt: number, explodeFactor: number) => void;
  highlightPart: (partId: string | null) => void;
  setHiddenParts: (hiddenIds: string[]) => void;
  applyStyle: (style: HologramStyleOptions) => void;
  dispose: () => void;
}

const COLORS = {
  crimson: 0xdc2626,
  red: 0xef4444,
  rose: 0xf87171,
  ember: 0x991b1b,
  white: 0xf8fafc,
  silver: 0xcbd5e1,
  amber: 0xf59e0b,
  // Accent aliases kept for distinct organ/axis differentiation under crimson theme
  purple: 0xf43f5e,
  cyan: 0xe2e8f0,
  blue: 0xf87171,
  violet: 0xfca5a5,
};

function makeHoloMat(color: number, opacity = 0.72, wireframe = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.55,
    transparent: opacity < 1,
    opacity,
    wireframe,
    side: THREE.DoubleSide,
  });
}

function makeWireMat(color: number, opacity = 0.6): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity });
}

function registerPart(
  partId: string,
  obj: THREE.Object3D,
  explodeDir: THREE.Vector3,
  partMap: Map<string, THREE.Object3D>,
  basePositions: Map<THREE.Object3D, THREE.Vector3>,
  explodeDirs: Map<THREE.Object3D, THREE.Vector3>,
): void {
  obj.name = partId;
  obj.userData.partId = partId;
  obj.traverse((child) => {
    child.userData.partId = partId;
  });
  partMap.set(partId, obj);
  basePositions.set(obj, obj.position.clone());
  explodeDirs.set(obj, explodeDir.clone());
}

export function buildHologramModel(preset: HologramPresetId): BuiltHologram {
  const group = new THREE.Group();
  const partMap = new Map<string, THREE.Object3D>();
  const basePositions = new Map<THREE.Object3D, THREE.Vector3>();
  const explodeDirs = new Map<THREE.Object3D, THREE.Vector3>();
  const updaters: Array<(t: number, dt: number) => void> = [];

  if (preset === 'human_brain') {
    const createCorticalHemisphere = (side: -1 | 1): THREE.Mesh => {
      const geo = new THREE.SphereGeometry(0.92, 42, 34);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);

        // Flatten medial wall where left/right hemispheres face each other
        const isMedial = side * x < 0;
        if (isMedial) {
          x *= 0.24;
        }
        // Elongate anterior-posterior (Z) and slightly compress height (Y)
        z *= 1.32;
        y *= 0.88;
        x *= 0.72;

        // Taper frontal pole slightly & carve slight temporal lobe bulge on bottom-side
        if (z < -0.55) {
          const frontalT = Math.min(1, (-z - 0.55) / 0.7);
          x *= 1 - frontalT * 0.2;
          y *= 1 - frontalT * 0.14;
        }
        if (y < -0.15 && Math.abs(z) < 0.7 && !isMedial) {
          x += side * 0.08 * Math.exp(-z * z * 2.4);
          y -= 0.08 * Math.exp(-z * z * 3.0);
        }

        // Procedural gyri / sulci cortical folding ripples
        const gyri =
          Math.sin(x * 11.5 + z * 8.2) *
          Math.cos(y * 10.5 - z * 7.1) *
          0.048 +
          Math.sin(y * 16.0 + x * 9.0) * 0.022;
        const rLen = Math.hypot(x, y, z) || 1;
        const foldScale = isMedial ? 0.3 : 1.0;
        x += (x / rLen) * gyri * foldScale;
        y += (y / rLen) * gyri * foldScale;
        z += (z / rLen) * gyri * foldScale;

        pos.setXYZ(i, x, y, z);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, makeHoloMat(COLORS.crimson, 0.72));
      mesh.position.set(side * 0.14, 0.28, -0.05);
      return mesh;
    };

    const leftHemi = createCorticalHemisphere(-1);
    const leftWire = new THREE.Mesh(
      leftHemi.geometry,
      makeHoloMat(COLORS.rose, 0.24, true),
    );
    const leftGroup = new THREE.Group();
    leftGroup.add(leftHemi, leftWire);
    leftWire.position.copy(leftHemi.position);
    group.add(leftGroup);
    registerPart('left_hemisphere', leftGroup, new THREE.Vector3(-1.05, 0.12, 0), partMap, basePositions, explodeDirs);

    const rightHemi = createCorticalHemisphere(1);
    const rightWire = new THREE.Mesh(
      rightHemi.geometry,
      makeHoloMat(COLORS.white, 0.18, true),
    );
    const rightGroup = new THREE.Group();
    rightGroup.add(rightHemi, rightWire);
    rightWire.position.copy(rightHemi.position);
    group.add(rightGroup);
    registerPart('right_hemisphere', rightGroup, new THREE.Vector3(1.05, 0.12, 0), partMap, basePositions, explodeDirs);

    // Corpus callosum arch linking hemispheres
    const callosumGeo = new THREE.TorusGeometry(0.36, 0.095, 14, 34, Math.PI * 1.15);
    const callosum = new THREE.Mesh(callosumGeo, makeHoloMat(COLORS.white, 0.88));
    callosum.rotation.y = Math.PI / 2;
    callosum.rotation.z = -0.18;
    callosum.scale.set(1.3, 0.72, 1.85);
    callosum.position.set(0, 0.22, -0.04);
    group.add(callosum);
    registerPart('corpus_callosum', callosum, new THREE.Vector3(0, 0.72, 0), partMap, basePositions, explodeDirs);

    // Internal Thalamus + Limbic Core (hippocampus curves + amygdala nuclei)
    const limbicGroup = new THREE.Group();
    const thalamusGeo = new THREE.SphereGeometry(0.21, 20, 16);
    [-1, 1].forEach((side) => {
      const thal = new THREE.Mesh(thalamusGeo, makeHoloMat(COLORS.red, 0.94));
      thal.scale.set(0.75, 0.82, 1.3);
      thal.position.set(side * 0.14, 0.05, -0.04);
      limbicGroup.add(thal);

      const hippoCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.22, 0.08, 0.28),
        new THREE.Vector3(side * 0.34, -0.08, 0.1),
        new THREE.Vector3(side * 0.26, -0.18, -0.22),
      ]);
      const hippo = new THREE.Mesh(
        new THREE.TubeGeometry(hippoCurve, 18, 0.042, 10, false),
        makeHoloMat(COLORS.amber, 0.9),
      );
      limbicGroup.add(hippo);

      const amygdala = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 12, 12),
        makeHoloMat(COLORS.white, 0.95),
      );
      amygdala.position.set(side * 0.24, -0.19, -0.26);
      limbicGroup.add(amygdala);
    });
    group.add(limbicGroup);
    registerPart('limbic_core', limbicGroup, new THREE.Vector3(0, 0.02, -0.55), partMap, basePositions, explodeDirs);

    // Cerebellum with fine folia ridges
    const cerebellumGroup = new THREE.Group();
    [-1, 1].forEach((side) => {
      const lobeGeo = new THREE.SphereGeometry(0.38, 26, 20);
      const lp = lobeGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < lp.count; i++) {
        const x = lp.getX(i);
        const y = lp.getY(i);
        const z = lp.getZ(i);
        const folia = Math.sin(y * 34) * 0.018;
        lp.setXYZ(i, x * (1 + folia), y * 0.72, z * (0.9 + folia));
      }
      lobeGeo.computeVertexNormals();
      const lobe = new THREE.Mesh(lobeGeo, makeHoloMat(COLORS.rose, 0.8));
      lobe.position.set(side * 0.26, -0.52, 0.62);
      cerebellumGroup.add(lobe);
    });
    group.add(cerebellumGroup);
    registerPart('cerebellum', cerebellumGroup, new THREE.Vector3(0, -0.35, 0.92), partMap, basePositions, explodeDirs);

    // Brainstem (midbrain + pons + medulla)
    const stemGroup = new THREE.Group();
    const pons = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 14), makeHoloMat(COLORS.silver, 0.84));
    pons.scale.set(0.95, 0.85, 0.92);
    pons.position.set(0, -0.45, 0.06);
    const medulla = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.11, 0.72, 16), makeHoloMat(COLORS.silver, 0.82));
    medulla.rotation.x = 0.24;
    medulla.position.set(0, -0.84, 0.18);
    stemGroup.add(pons, medulla);
    group.add(stemGroup);
    registerPart('brainstem', stemGroup, new THREE.Vector3(0, -0.85, 0.15), partMap, basePositions, explodeDirs);

    // Subtle synaptic pulse nodes orbiting the cortex
    const pulseCount = 26;
    const pulseGeo = new THREE.BufferGeometry();
    const pulseArr = new Float32Array(pulseCount * 3);
    for (let i = 0; i < pulseCount; i++) {
      const a = (i / pulseCount) * Math.PI * 2;
      const e = ((i * 7) % 11) / 11 - 0.5;
      pulseArr[i * 3] = Math.cos(a) * 0.92 * Math.cos(e);
      pulseArr[i * 3 + 1] = 0.28 + Math.sin(e) * 0.76;
      pulseArr[i * 3 + 2] = Math.sin(a) * 1.18 * Math.cos(e);
    }
    pulseGeo.setAttribute('position', new THREE.BufferAttribute(pulseArr, 3));
    const pulsePoints = new THREE.Points(
      pulseGeo,
      new THREE.PointsMaterial({ color: COLORS.white, size: 0.055, transparent: true, opacity: 0.82 }),
    );
    group.add(pulsePoints);

    updaters.push((t) => {
      const beat = 0.96 + Math.sin(t * 2.1) * 0.03;
      limbicGroup.scale.setScalar(beat);
      pulsePoints.rotation.y = Math.sin(t * 0.35) * 0.08;
    });
  } else if (preset === 'atom') {
    const nucleus = new THREE.Group();
    const protonMat = makeHoloMat(COLORS.red, 0.92);
    const neutronMat = makeHoloMat(COLORS.purple, 0.9);
    const nucGeo = new THREE.SphereGeometry(0.18, 16, 16);
    const offsets = [
      [0, 0, 0], [0.16, 0.08, 0.05], [-0.15, -0.06, 0.08],
      [0.06, -0.15, -0.06], [-0.08, 0.14, -0.1], [0.05, 0.05, 0.18],
      [-0.06, -0.06, -0.16],
    ];
    offsets.forEach(([x, y, z], i) => {
      const m = new THREE.Mesh(nucGeo, i % 2 === 0 ? protonMat : neutronMat);
      m.position.set(x, y, z);
      nucleus.add(m);
    });
    group.add(nucleus);
    registerPart('nucleus', nucleus, new THREE.Vector3(0, 0.5, 0), partMap, basePositions, explodeDirs);

    const shells = [
      { id: 'orbital_1', r: 1.15, color: COLORS.cyan, rot: [0.45, 0.2, 0] as const, speed: 1.7, count: 2 },
      { id: 'orbital_2', r: 1.55, color: COLORS.blue, rot: [1.1, 0.7, 0.3] as const, speed: -1.15, count: 3 },
      { id: 'orbital_3', r: 1.95, color: COLORS.purple, rot: [1.55, -0.5, 0.9] as const, speed: 0.85, count: 3 },
    ];
    const electronGeo = new THREE.SphereGeometry(0.08, 14, 14);
    shells.forEach((s, si) => {
      const shellGroup = new THREE.Group();
      shellGroup.rotation.set(s.rot[0], s.rot[1], s.rot[2]);
      const ringGeo = new THREE.TorusGeometry(s.r, 0.014, 10, 72);
      const ring = new THREE.Mesh(ringGeo, makeHoloMat(s.color, 0.78));
      shellGroup.add(ring);

      const electrons: THREE.Mesh[] = [];
      for (let e = 0; e < s.count; e++) {
        const el = new THREE.Mesh(electronGeo, makeHoloMat(COLORS.white, 0.96));
        electrons.push(el);
        shellGroup.add(el);
      }
      group.add(shellGroup);
      registerPart(
        s.id,
        shellGroup,
        new THREE.Vector3((si - 1) * 0.55, (si === 1 ? -0.35 : 0.35), si * 0.3),
        partMap,
        basePositions,
        explodeDirs,
      );
      updaters.push((t) => {
        electrons.forEach((el, idx) => {
          const angle = t * s.speed + (idx * Math.PI * 2) / electrons.length;
          el.position.set(Math.cos(angle) * s.r, Math.sin(angle) * s.r, 0);
        });
      });
    });
  } else if (preset === 'solar_system') {
    const sun = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 24), makeHoloMat(COLORS.amber, 0.95));
    group.add(sun);
    registerPart('sun', sun, new THREE.Vector3(0, 0.5, 0), partMap, basePositions, explodeDirs);

    const planets = [
      { id: 'mercury', r: 0.72, size: 0.06, color: 0xa1a1aa, speed: 1.5 },
      { id: 'venus', r: 0.96, size: 0.09, color: 0xfbbf24, speed: 1.1 },
      { id: 'earth', r: 1.25, size: 0.11, color: COLORS.blue, speed: 0.85 },
      { id: 'mars', r: 1.54, size: 0.08, color: COLORS.red, speed: 0.65 },
      { id: 'jupiter', r: 1.98, size: 0.22, color: 0xf97316, speed: 0.4 },
      { id: 'saturn', r: 2.52, size: 0.18, color: COLORS.purple, speed: 0.28, ring: true },
    ];
    planets.forEach((p, i) => {
      const orbit = new THREE.Mesh(
        new THREE.TorusGeometry(p.r, 0.008, 8, 84),
        makeHoloMat(COLORS.cyan, 0.28),
      );
      orbit.rotation.x = Math.PI / 2;
      group.add(orbit);

      const holder = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(p.size, 18, 18), makeHoloMat(p.color, 0.92));
      body.position.set(p.r, 0, 0);
      holder.add(body);
      if (p.ring) {
        const satRing = new THREE.Mesh(
          new THREE.RingGeometry(p.size * 1.35, p.size * 2.15, 36),
          makeHoloMat(COLORS.violet, 0.6),
        );
        satRing.rotation.x = Math.PI / 2.6;
        satRing.position.copy(body.position);
        holder.add(satRing);
      }
      group.add(holder);
      registerPart(
        p.id,
        holder,
        new THREE.Vector3(0, (i % 2 === 0 ? 1 : -1) * 0.25 * (i + 1) * 0.3, 0),
        partMap,
        basePositions,
        explodeDirs,
      );
      updaters.push((t) => {
        holder.rotation.y = t * p.speed + i * 1.1;
      });
    });
  } else if (preset === 'human_skeleton') {
    const boneMat = makeHoloMat(COLORS.cyan, 0.78);
    const jointMat = makeHoloMat(COLORS.purple, 0.9);

    const skull = new THREE.Group();
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 16), boneMat.clone());
    cranium.scale.set(0.86, 1.05, 0.94);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.22), boneMat.clone());
    jaw.position.set(0, -0.22, 0.08);
    skull.add(cranium, jaw);
    skull.position.set(0, 1.52, 0);
    group.add(skull);
    registerPart('skull', skull, new THREE.Vector3(0, 0.75, 0), partMap, basePositions, explodeDirs);

    const spine = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.072, 0.08, 12), jointMat.clone());
      v.position.set(0, 1.15 - i * 0.115, Math.sin(i * 0.4) * 0.03);
      spine.add(v);
    }
    group.add(spine);
    registerPart('spine', spine, new THREE.Vector3(0, 0, -0.7), partMap, basePositions, explodeDirs);

    const ribcage = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const radiusX = 0.36 - Math.abs(i - 2) * 0.035;
      const rib = new THREE.Mesh(new THREE.TorusGeometry(radiusX, 0.022, 8, 28, Math.PI * 1.65), boneMat.clone());
      rib.rotation.x = Math.PI / 2;
      rib.rotation.z = Math.PI * 0.18;
      rib.scale.set(1.05, 0.72, 1);
      rib.position.set(0, 0.98 - i * 0.1, 0.05);
      ribcage.add(rib);
    }
    const sternum = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.54, 0.035), jointMat.clone());
    sternum.position.set(0, 0.74, 0.25);
    ribcage.add(sternum);
    group.add(ribcage);
    registerPart('ribcage', ribcage, new THREE.Vector3(0, 0.1, 0.75), partMap, basePositions, explodeDirs);

    const pelvis = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 10, 24), boneMat.clone());
    pelvis.rotation.x = Math.PI / 2.3;
    pelvis.scale.set(1.2, 0.75, 1);
    pelvis.position.set(0, -0.18, 0);
    group.add(pelvis);
    registerPart('pelvis', pelvis, new THREE.Vector3(0, -0.15, 0.4), partMap, basePositions, explodeDirs);

    const arms = new THREE.Group();
    [-1, 1].forEach((side) => {
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.62, 10), boneMat.clone());
      upper.position.set(side * 0.48, 0.74, 0);
      upper.rotation.z = side * 0.12;
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.58, 10), boneMat.clone());
      lower.position.set(side * 0.56, 0.18, 0.06);
      lower.rotation.z = side * 0.06;
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), jointMat.clone());
      shoulder.position.set(side * 0.42, 1.02, 0);
      arms.add(upper, lower, shoulder);
    });
    group.add(arms);
    registerPart('arms', arms, new THREE.Vector3(0.65, 0.15, 0), partMap, basePositions, explodeDirs);

    const legs = new THREE.Group();
    [-1, 1].forEach((side) => {
      const femur = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.04, 0.82, 10), boneMat.clone());
      femur.position.set(side * 0.22, -0.68, 0);
      const tibia = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.032, 0.76, 10), boneMat.clone());
      tibia.position.set(side * 0.22, -1.46, 0);
      const knee = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), jointMat.clone());
      knee.position.set(side * 0.22, -1.08, 0.02);
      legs.add(femur, tibia, knee);
    });
    group.add(legs);
    registerPart('legs', legs, new THREE.Vector3(0, -0.7, 0), partMap, basePositions, explodeDirs);
  } else if (preset === 'human_anatomy') {
    const shell = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.58, 1.55, 8, 20),
      makeHoloMat(COLORS.cyan, 0.14, true),
    );
    group.add(shell);

    const brain = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 16), makeHoloMat(COLORS.purple, 0.88));
    brain.scale.set(0.95, 0.82, 1.08);
    brain.position.set(0, 1.38, 0);
    group.add(brain);
    registerPart('brain', brain, new THREE.Vector3(0, 0.7, 0), partMap, basePositions, explodeDirs);

    const lungs = new THREE.Group();
    [-1, 1].forEach((side) => {
      const lung = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), makeHoloMat(COLORS.blue, 0.72));
      lung.scale.set(0.85, 1.35, 0.72);
      lung.position.set(side * 0.24, 0.45, 0);
      lungs.add(lung);
    });
    group.add(lungs);
    registerPart('lungs', lungs, new THREE.Vector3(0.65, 0.25, 0), partMap, basePositions, explodeDirs);

    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), makeHoloMat(COLORS.red, 0.94));
    heart.scale.set(0.92, 1.15, 0.9);
    heart.position.set(-0.08, 0.42, 0.12);
    group.add(heart);
    registerPart('heart', heart, new THREE.Vector3(-0.35, 0.25, 0.75), partMap, basePositions, explodeDirs);
    updaters.push((t) => {
      const beat = 1 + Math.pow(Math.max(0, Math.sin(t * 4.2)), 6) * 0.14;
      heart.scale.set(0.92 * beat, 1.15 * beat, 0.9 * beat);
    });

    const liver = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.2), makeHoloMat(COLORS.amber, 0.78));
    liver.position.set(0.18, -0.05, 0.08);
    group.add(liver);
    registerPart('liver', liver, new THREE.Vector3(0.55, -0.15, 0.45), partMap, basePositions, explodeDirs);

    const stomach = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 14), makeHoloMat(COLORS.violet, 0.8));
    stomach.scale.set(1.2, 0.9, 0.8);
    stomach.position.set(-0.18, -0.14, 0.08);
    group.add(stomach);
    registerPart('stomach', stomach, new THREE.Vector3(-0.55, -0.25, 0.45), partMap, basePositions, explodeDirs);
  } else if (preset === 'nervous_system') {
    const brain = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 2), makeHoloMat(COLORS.purple, 0.85, true));
    brain.scale.set(0.95, 0.85, 1.1);
    brain.position.set(0, 1.45, 0);
    group.add(brain);
    registerPart('brain', brain, new THREE.Vector3(0, 0.7, 0), partMap, basePositions, explodeDirs);

    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.025, 2.35, 10), makeHoloMat(COLORS.cyan, 0.92));
    cord.position.set(0, 0.18, 0);
    group.add(cord);
    registerPart('spinal_cord', cord, new THREE.Vector3(0, 0, -0.5), partMap, basePositions, explodeDirs);

    const nerves = new THREE.Group();
    const nerveMat = makeWireMat(COLORS.blue, 0.78);
    for (let i = 0; i < 8; i++) {
      const y = 1.0 - i * 0.22;
      [-1, 1].forEach((side) => {
        const reach = i < 2 ? 0.85 : i < 5 ? 0.48 : 0.65;
        const drop = i < 2 ? -0.35 : -0.22 - i * 0.05;
        const pts = [
          new THREE.Vector3(0, y, 0),
          new THREE.Vector3(side * reach * 0.5, y + drop * 0.35, 0.06),
          new THREE.Vector3(side * reach, y + drop, 0),
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        nerves.add(new THREE.Line(geo, nerveMat));
      });
    }
    group.add(nerves);
    registerPart('peripheral_nerves', nerves, new THREE.Vector3(0.55, 0, 0.5), partMap, basePositions, explodeDirs);
    updaters.push((t) => {
      brain.rotation.y = Math.sin(t * 0.5) * 0.12;
    });
  } else if (preset === 'planet') {
    const inner = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 20), makeHoloMat(COLORS.red, 0.95));
    const mantle = new THREE.Mesh(new THREE.SphereGeometry(0.88, 22, 18), makeHoloMat(COLORS.amber, 0.42, true));
    const crust = new THREE.Mesh(new THREE.SphereGeometry(1.25, 26, 20), makeHoloMat(COLORS.blue, 0.45, true));
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.42, 24, 18), makeHoloMat(COLORS.cyan, 0.16));
    const moonHolder = new THREE.Group();
    const moon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 14), makeHoloMat(COLORS.violet, 0.9));
    moon.position.set(2.15, 0.35, 0);
    moonHolder.add(moon);
    group.add(inner, mantle, crust, atmo, moonHolder);
    registerPart('inner_core', inner, new THREE.Vector3(0, -0.8, 0), partMap, basePositions, explodeDirs);
    registerPart('mantle', mantle, new THREE.Vector3(-0.7, 0, 0), partMap, basePositions, explodeDirs);
    registerPart('crust', crust, new THREE.Vector3(0.7, 0, 0), partMap, basePositions, explodeDirs);
    registerPart('atmosphere', atmo, new THREE.Vector3(0, 0.9, 0), partMap, basePositions, explodeDirs);
    registerPart('moon', moonHolder, new THREE.Vector3(0.4, 0.4, 0), partMap, basePositions, explodeDirs);
    updaters.push((t) => {
      crust.rotation.y = t * 0.25;
      moonHolder.rotation.y = t * 0.6;
    });
  } else if (preset === 'molecule') {
    const ring = new THREE.Group();
    const sideGroups = new THREE.Group();
    const bonds = new THREE.Group();
    const atomGeo = new THREE.SphereGeometry(0.16, 18, 18);
    const carbonMat = makeHoloMat(COLORS.cyan, 0.92);
    const sideMat = makeHoloMat(COLORS.purple, 0.88);
    const bondMat = makeHoloMat(COLORS.white, 0.65);

    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const p = new THREE.Vector3(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0);
      pts.push(p);
      const atom = new THREE.Mesh(atomGeo, carbonMat);
      atom.position.copy(p);
      ring.add(atom);

      const outer = p.clone().multiplyScalar(1.62);
      const sat = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 14), i % 2 === 0 ? makeHoloMat(COLORS.red, 0.9) : sideMat);
      sat.position.copy(outer);
      sideGroups.add(sat);

      const dir = outer.clone().sub(p);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, dir.length(), 8), bondMat);
      cyl.position.copy(p).add(outer).multiplyScalar(0.5);
      cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      bonds.add(cyl);
    }
    for (let i = 0; i < 6; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 6];
      const dir = b.clone().sub(a);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, dir.length(), 8), bondMat);
      cyl.position.copy(a).add(b).multiplyScalar(0.5);
      cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      bonds.add(cyl);
    }
    group.add(ring, sideGroups, bonds);
    registerPart('carbon_ring', ring, new THREE.Vector3(0, 0, 0.5), partMap, basePositions, explodeDirs);
    registerPart('functional_groups', sideGroups, new THREE.Vector3(0, 0.65, -0.4), partMap, basePositions, explodeDirs);
    registerPart('bonds', bonds, new THREE.Vector3(0, -0.5, -0.35), partMap, basePositions, explodeDirs);
  } else if (preset === 'neural_network') {
    const layers = [
      { id: 'input_layer', x: -1.65, count: 4, color: COLORS.cyan },
      { id: 'hidden_layer_1', x: -0.55, count: 6, color: COLORS.blue },
      { id: 'hidden_layer_2', x: 0.55, count: 5, color: COLORS.purple },
      { id: 'output_layer', x: 1.65, count: 3, color: COLORS.red },
    ];
    const nodePositions: THREE.Vector3[][] = [];
    const nodeGeo = new THREE.SphereGeometry(0.11, 14, 14);
    layers.forEach((l, li) => {
      const g = new THREE.Group();
      const positions: THREE.Vector3[] = [];
      for (let i = 0; i < l.count; i++) {
        const y = (i - (l.count - 1) / 2) * 0.5;
        const pos = new THREE.Vector3(l.x, y, 0);
        positions.push(pos);
        const m = new THREE.Mesh(nodeGeo, makeHoloMat(l.color, 0.92));
        m.position.copy(pos);
        g.add(m);
      }
      nodePositions.push(positions);
      group.add(g);
      registerPart(l.id, g, new THREE.Vector3((li - 1.5) * 0.4, 0, 0), partMap, basePositions, explodeDirs);
    });
    const edgeVerts: number[] = [];
    for (let li = 0; li < nodePositions.length - 1; li++) {
      for (const a of nodePositions[li]) {
        for (const b of nodePositions[li + 1]) {
          edgeVerts.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
    }
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgeVerts, 3));
    group.add(new THREE.LineSegments(edgeGeo, makeWireMat(COLORS.violet, 0.32)));
  } else if (preset === 'math_graph') {
    const geo = new THREE.PlaneGeometry(3.4, 3.4, 34, 34);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z) * 2.1;
      pos.setY(i, (Math.sin(r) / (r * 0.32 + 1)) * 0.95);
    }
    geo.computeVertexNormals();
    const surface = new THREE.Mesh(geo, makeHoloMat(COLORS.cyan, 0.65, true));
    group.add(surface);
    registerPart('surface', surface, new THREE.Vector3(0, 0.55, 0), partMap, basePositions, explodeDirs);

    const axes = new THREE.Group();
    const axisX = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-2, 0, 0), new THREE.Vector3(2, 0, 0)]),
      makeWireMat(COLORS.red, 0.9),
    );
    const axisY = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1.5, 0)]),
      makeWireMat(COLORS.cyan, 0.9),
    );
    const axisZ = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -2), new THREE.Vector3(0, 0, 2)]),
      makeWireMat(COLORS.purple, 0.9),
    );
    axes.add(axisX, axisY, axisZ);
    group.add(axes);
    registerPart('axes', axes, new THREE.Vector3(0, -0.5, 0), partMap, basePositions, explodeDirs);
  } else if (preset === 'mechanical') {
    const sunGear = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.36, 12), makeHoloMat(COLORS.red, 0.88));
    sunGear.rotation.x = Math.PI / 2;
    group.add(sunGear);
    registerPart('sun_gear', sunGear, new THREE.Vector3(0, 0, 0.75), partMap, basePositions, explodeDirs);

    const planets = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const g = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.32, 10), makeHoloMat(COLORS.cyan, 0.82));
      g.rotation.x = Math.PI / 2;
      g.position.set(Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0);
      planets.add(g);
    }
    group.add(planets);
    registerPart('planet_gears', planets, new THREE.Vector3(0, 0.45, 0), partMap, basePositions, explodeDirs);

    const housing = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.14, 12, 36), makeHoloMat(COLORS.purple, 0.6));
    group.add(housing);
    registerPart('ring_housing', housing, new THREE.Vector3(0, 0, -0.75), partMap, basePositions, explodeDirs);
    updaters.push((t) => {
      sunGear.rotation.y = t * 1.4;
      planets.rotation.z = -t * 0.45;
      planets.children.forEach((c) => {
        c.rotation.y = -t * 2.0;
      });
    });
  } else if (preset === 'architecture') {
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.7, 0.45), makeHoloMat(COLORS.red, 0.68));
    group.add(core);
    registerPart('core', core, new THREE.Vector3(0, 0.6, 0), partMap, basePositions, explodeDirs);

    const floors = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const w = 1.45 - i * 0.08;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, w), makeHoloMat(COLORS.cyan, 0.6));
      slab.position.set(0, -1.1 + i * 0.38, 0);
      floors.add(slab);
    }
    group.add(floors);
    registerPart('floors', floors, new THREE.Vector3(0.7, 0, 0), partMap, basePositions, explodeDirs);

    const exo = new THREE.Mesh(
      new THREE.CylinderGeometry(0.78, 1.15, 2.8, 4, 5, true),
      makeHoloMat(COLORS.purple, 0.55, true),
    );
    exo.rotation.y = Math.PI / 4;
    group.add(exo);
    registerPart('exoskeleton', exo, new THREE.Vector3(-0.7, 0, 0), partMap, basePositions, explodeDirs);
  } else if (preset === 'economic_graph') {
    const primaryVals = [0.65, 0.82, 0.74, 1.05, 1.28, 1.44, 1.85, 2.15];
    const compareVals = [0.55, 0.62, 0.72, 0.85, 0.94, 1.08, 1.25, 1.42];
    const revGroup = new THREE.Group();
    const cmpGroup = new THREE.Group();
    const curvePts: THREE.Vector3[] = [];

    primaryVals.forEach((v, i) => {
      const x = (i - (primaryVals.length - 1) / 2) * 0.44;
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, v, 0.24),
        makeHoloMat(COLORS.crimson, 0.86),
      );
      bar.position.set(x, -1.0 + v / 2, 0.24);
      revGroup.add(bar);
      curvePts.push(new THREE.Vector3(x, -1.0 + v + 0.14, 0.24));
    });
    compareVals.forEach((v, i) => {
      const x = (i - (compareVals.length - 1) / 2) * 0.44;
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, v, 0.24),
        makeHoloMat(COLORS.silver, 0.56),
      );
      bar.position.set(x, -1.0 + v / 2, -0.26);
      cmpGroup.add(bar);
    });
    group.add(revGroup, cmpGroup);
    registerPart('revenue_bars', revGroup, new THREE.Vector3(0, 0.1, 0.65), partMap, basePositions, explodeDirs);
    registerPart('growth_bars', cmpGroup, new THREE.Vector3(0, 0.1, -0.65), partMap, basePositions, explodeDirs);

    const trendCurve = new THREE.CatmullRomCurve3(curvePts);
    const trendMesh = new THREE.Mesh(
      new THREE.TubeGeometry(trendCurve, 44, 0.036, 10, false),
      makeHoloMat(COLORS.white, 0.95),
    );
    group.add(trendMesh);
    registerPart('trend_curve', trendMesh, new THREE.Vector3(0, 0.72, 0.2), partMap, basePositions, explodeDirs);

    const axes = new THREE.Group();
    const baseGrid = new THREE.GridHelper(4.2, 10, COLORS.crimson, COLORS.ember);
    baseGrid.position.y = -1.0;
    axes.add(baseGrid);
    const yAxis = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-2.0, -1.0, -0.7),
        new THREE.Vector3(-2.0, 1.6, -0.7),
      ]),
      makeWireMat(COLORS.white, 0.8),
    );
    axes.add(yAxis);
    group.add(axes);
    registerPart('axes', axes, new THREE.Vector3(0, -0.5, 0), partMap, basePositions, explodeDirs);
    updaters.push((t) => {
      revGroup.children.forEach((child, idx) => {
        child.scale.y = 0.94 + Math.sin(t * 2.2 + idx * 0.6) * 0.06;
      });
    });
  } else if (preset === 'psychology_model') {
    const conscious = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.42, 2),
      makeHoloMat(COLORS.white, 0.22, true),
    );
    group.add(conscious);
    registerPart('conscious_shell', conscious, new THREE.Vector3(0, 0.85, 0), partMap, basePositions, explodeDirs);

    const subCore = new THREE.Group();
    const innerSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, 24, 20),
      makeHoloMat(COLORS.crimson, 0.92),
    );
    const innerShell = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.68, 0),
      makeHoloMat(COLORS.rose, 0.48, true),
    );
    subCore.add(innerSphere, innerShell);
    group.add(subCore);
    registerPart('subconscious_core', subCore, new THREE.Vector3(0, -0.72, 0), partMap, basePositions, explodeDirs);

    const emotionRing = new THREE.Group();
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.025, 12, 64), makeHoloMat(COLORS.red, 0.88));
    ring1.rotation.x = Math.PI / 2.2;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.018, 12, 64), makeHoloMat(COLORS.amber, 0.72));
    ring2.rotation.y = Math.PI / 3;
    ring2.rotation.x = 0.4;
    emotionRing.add(ring1, ring2);
    group.add(emotionRing);
    registerPart('emotion_circuit', emotionRing, new THREE.Vector3(0.7, 0.15, 0.3), partMap, basePositions, explodeDirs);

    const memGroup = new THREE.Group();
    const linkVerts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const y = ((i % 3) - 1) * 0.42;
      const p = new THREE.Vector3(Math.cos(a) * 1.18, y, Math.sin(a) * 1.18);
      const node = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 14), makeHoloMat(COLORS.silver, 0.9));
      node.position.copy(p);
      memGroup.add(node);
      linkVerts.push(0, 0, 0, p.x, p.y, p.z);
    }
    group.add(memGroup);
    registerPart('memory_nodes', memGroup, new THREE.Vector3(-0.7, 0.15, -0.3), partMap, basePositions, explodeDirs);

    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkVerts, 3));
    const links = new THREE.LineSegments(linkGeo, makeWireMat(COLORS.rose, 0.52));
    group.add(links);
    registerPart('attention_links', links, new THREE.Vector3(0, 0, 0.65), partMap, basePositions, explodeDirs);

    updaters.push((t) => {
      conscious.rotation.y = t * 0.14;
      innerShell.rotation.y = -t * 0.4;
      innerShell.rotation.x = t * 0.25;
      emotionRing.rotation.z = t * 0.22;
      memGroup.rotation.y = -t * 0.18;
      links.rotation.y = -t * 0.18;
    });
  }

  // Save original material attributes for clean highlighting & live style changes
  interface OrigMatState {
    color: number;
    emissive: number;
    emissiveIntensity: number;
    opacity: number;
    wireframe: boolean;
    metalness: number;
    roughness: number;
  }
  const origMatMap = new Map<THREE.MeshStandardMaterial, OrigMatState>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
      if (!origMatMap.has(obj.material)) {
        origMatMap.set(obj.material, {
          color: obj.material.color.getHex(),
          emissive: obj.material.emissive.getHex(),
          emissiveIntensity: obj.material.emissiveIntensity,
          opacity: obj.material.opacity,
          wireframe: obj.material.wireframe,
          metalness: obj.material.metalness,
          roughness: obj.material.roughness,
        });
      }
    }
  });

  let activeHighlight: string | null = null;
  let activeStyle: HologramStyleOptions = {
    materialMode: 'hologram',
    crimsonIntensity: 1.0,
    brightness: 1.0,
  };

  const refreshMaterials = (): void => {
    const mode = activeStyle.materialMode;
    const crimsonGain = Math.max(0.2, activeStyle.crimsonIntensity);
    const brightGain = Math.max(0.3, activeStyle.brightness);

    for (const [id, obj] of partMap.entries()) {
      const selected = activeHighlight !== null && id === activeHighlight;
      obj.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || !(child.material instanceof THREE.MeshStandardMaterial)) return;
        const orig = origMatMap.get(child.material);
        if (!orig) return;

        const mat = child.material;
        if (mode === 'wireframe') {
          mat.wireframe = true;
          mat.transparent = true;
          mat.opacity = selected ? 1 : Math.max(0.45, orig.opacity * 0.9);
          mat.emissive.setHex(selected ? COLORS.white : orig.emissive);
          mat.emissiveIntensity = (selected ? 1.0 : 0.65 * crimsonGain) * brightGain;
          mat.metalness = 0.2;
          mat.roughness = 0.4;
          mat.depthWrite = true;
        } else if (mode === 'pbr') {
          mat.wireframe = orig.wireframe;
          mat.transparent = orig.opacity < 0.35;
          mat.opacity = orig.opacity < 0.35 ? orig.opacity : 0.98;
          mat.color.setHex(orig.color);
          mat.emissive.setHex(selected ? COLORS.white : orig.emissive);
          mat.emissiveIntensity = (selected ? 0.55 : 0.14 * crimsonGain) * brightGain;
          mat.metalness = 0.72;
          mat.roughness = 0.24;
          mat.depthWrite = true;
        } else if (mode === 'xray') {
          mat.wireframe = false;
          mat.transparent = true;
          mat.opacity = selected ? 0.85 : Math.min(0.28, orig.opacity * 0.34);
          mat.color.setHex(selected ? COLORS.white : COLORS.rose);
          mat.emissive.setHex(selected ? COLORS.white : COLORS.crimson);
          mat.emissiveIntensity = (selected ? 0.95 : 0.52 * crimsonGain) * brightGain;
          mat.metalness = 0.1;
          mat.roughness = 0.2;
          mat.depthWrite = false;
        } else {
          // hologram default
          mat.wireframe = orig.wireframe;
          mat.transparent = orig.opacity < 1;
          mat.opacity = orig.opacity;
          mat.color.setHex(orig.color);
          mat.emissive.setHex(selected ? COLORS.white : orig.emissive);
          const dimFactor = activeHighlight && !selected ? 0.42 : 1.0;
          mat.emissiveIntensity = (selected ? 0.9 : orig.emissiveIntensity * dimFactor * crimsonGain) * brightGain;
          mat.metalness = orig.metalness;
          mat.roughness = orig.roughness;
          mat.depthWrite = orig.opacity > 0.3;
        }
        mat.needsUpdate = false;
      });
    }
  };

  const scratchTarget = new THREE.Vector3();

  return {
    group,
    partMap,
    basePositions,
    explodeDirs,
    update(elapsedSec: number, _dt: number, explodeFactor: number) {
      for (const fn of updaters) fn(elapsedSec, _dt);
      for (const [obj, base] of basePositions.entries()) {
        const dir = explodeDirs.get(obj);
        if (!dir) continue;
        scratchTarget.copy(base).addScaledVector(dir, explodeFactor);
        obj.position.lerp(scratchTarget, 0.14);
      }
    },
    highlightPart(partId: string | null) {
      activeHighlight = partId;
      refreshMaterials();
    },
    setHiddenParts(hiddenIds: string[]) {
      const hiddenSet = new Set(hiddenIds);
      for (const [id, obj] of partMap.entries()) {
        obj.visible = !hiddenSet.has(id);
      }
    },
    applyStyle(style: HologramStyleOptions) {
      activeStyle = style;
      refreshMaterials();
    },
    dispose() {
      const disposedGeo = new Set<THREE.BufferGeometry>();
      const disposedMat = new Set<THREE.Material>();
      group.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh ||
          obj instanceof THREE.Line ||
          obj instanceof THREE.LineSegments ||
          obj instanceof THREE.Points
        ) {
          if (obj.geometry && !disposedGeo.has(obj.geometry)) {
            disposedGeo.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMat.has(m)) {
              disposedMat.add(m);
              m.dispose();
            }
          }
        }
      });
    },
  };
}
