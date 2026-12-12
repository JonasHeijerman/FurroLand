// Tile registry. Data, not if-chains: adding a tile type is one entry here plus one draw fn.
//
// Flags
//   solid        blocks the Pom and creatures
//   blocksSight  blocks line-of-sight, magic shots and fireballs
//   liquid       creatures refuse to enter; the Pom may enter and come to harm
//   kills        the Pom dies here
//   drowns       the Pom drowns here
//   slows        the Pom steps at half speed
//   noCreature   creatures refuse to enter (grass, liquids)
//   arrow        one-way tile; the Pom may not move against this direction
//   warp         a monster removed from the board may reappear here if its home is covered
//   floatable    an egg/ball pushed here floats instead of being blocked
//   slick        the Pom cannot stop here: it slides on in the same direction

export const TILES = {
  floor: {
    char: '.', name: 'Floor', color: '#252b38', edge: '#2d3444',
    flags: {},
  },
  rock: {
    char: '#', name: 'Rock', color: '#556172', edge: '#6b7889',
    flags: { solid: true, blocksSight: true },
  },
  water: {
    char: 'W', name: 'Water', color: '#1d4f8f', edge: '#2f6fb5',
    flags: { liquid: true, noCreature: true, drowns: true, floatable: true },
  },
  lava: {
    char: 'L', name: 'Lava', color: '#a33321', edge: '#e0632c',
    flags: { liquid: true, noCreature: true, kills: true },
  },
  bridge: {
    char: 'B', name: 'Bridge', color: '#6b4a2f', edge: '#8a6242',
    flags: {},
  },
  sand: {
    char: '~', name: 'Sand', color: '#8a7a4a', edge: '#a89460',
    flags: { slows: true },
  },
  // Ice: you step onto it and keep going. It takes a wall, a creature or a change of direction
  // to stop you, and it happily carries you into the water.
  ice: {
    char: '=', name: 'Ice', color: '#86b3d6', edge: '#e8f6ff',
    flags: { slick: true },
  },
  grass: {
    char: ',', name: 'Grass', color: '#2f6b45', edge: '#3f8a5a',
    flags: { noCreature: true },
  },
  tree: {
    char: 'T', name: 'Tree', color: '#2c5e3a', edge: '#3d7a4c',
    flags: { solid: true },
  },
  spike: {
    char: '*', name: 'Spike', color: '#3a3f4c', edge: '#8f9aa8',
    flags: { damages: true },
  },
  arrow_up: {
    char: '^', name: 'Arrow up', color: '#252b38', edge: '#d8b74a',
    flags: { arrow: 'up' },
  },
  arrow_down: {
    char: 'v', name: 'Arrow down', color: '#252b38', edge: '#d8b74a',
    flags: { arrow: 'down' },
  },
  arrow_left: {
    char: '<', name: 'Arrow left', color: '#252b38', edge: '#d8b74a',
    flags: { arrow: 'left' },
  },
  arrow_right: {
    char: '>', name: 'Arrow right', color: '#252b38', edge: '#d8b74a',
    flags: { arrow: 'right' },
  },
  warp: {
    char: 'o', name: 'Warp hole', color: '#161a22', edge: '#7a5cc8',
    flags: { warp: true },
  },
  // Currents are water with a flow. Everything floating on one is pushed along it, and a Pom
  // riding an egg can steer across. Digits keep the ASCII rows readable next to the arrows.
  current_up: {
    char: '1', name: 'Current up', color: '#1a4a7c', edge: '#49a7d8',
    flags: { liquid: true, noCreature: true, drowns: true, floatable: true, current: 'up' },
  },
  current_down: {
    char: '2', name: 'Current down', color: '#1a4a7c', edge: '#49a7d8',
    flags: { liquid: true, noCreature: true, drowns: true, floatable: true, current: 'down' },
  },
  current_left: {
    char: '3', name: 'Current left', color: '#1a4a7c', edge: '#49a7d8',
    flags: { liquid: true, noCreature: true, drowns: true, floatable: true, current: 'left' },
  },
  current_right: {
    char: '4', name: 'Current right', color: '#1a4a7c', edge: '#49a7d8',
    flags: { liquid: true, noCreature: true, drowns: true, floatable: true, current: 'right' },
  },
};

// Characters that name an entity rather than a tile. They paint floor into the grid and are
// reported back as extras so the loader can spawn the entity there.
export const ENTITY_CHARS = {
  S: 'start',
  F: 'finish',
  E: 'crate',      // Emerald Framer
  H: 'heart',      // Heart Framer
  '?': 'shotHeart', // a Heart Framer that secretly holds magic shots
  'C': 'chest',    // Jewel Box
  'K': 'key',      // loose key, no chest
  'P': 'power',    // power framer
  'G': 'egg',      // a floating shell: push it onto a current, then ride it
  'o': 'warp',     // (also a tile; kept here for clarity)
};

// Entity kinds that may also be listed in the `entities` array, so they can sit on top of a
// ground tile — an egg cannot be written in the ASCII rows once it is floating on water, and a
// heart is worth putting on ice.
export const OVERLAY_OBJECTS = ['egg', 'heart', 'shotHeart', 'power', 'crate', 'chest', 'key'];

export const CHAR_TO_ID = {};
for (const [id, def] of Object.entries(TILES)) CHAR_TO_ID[def.char] = id;

export const TILE_IDS = Object.keys(TILES);

export function tileDef(id) {
  return TILES[id] || TILES.floor;
}

export function hasFlag(id, flag) {
  return !!tileDef(id).flags[flag];
}

export function tileChar(id) {
  return tileDef(id).char;
}
