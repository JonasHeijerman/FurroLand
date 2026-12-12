// Creature registry. Each entry names a pure brain function (core/creatures/brains.js) and a
// procedural draw function (render/Sprites.js). `homage` records which Eggerland monster the
// design is borrowed from, so the lineage stays legible while we extend it.

export const CREATURES = {
  boulder: {
    name: 'Boulder',
    homage: 'Snakey',
    color: '#c8a97e', dark: '#7a6247',
    brain: 'static',
    tickMs: 0,
    lethal: false,
    blocksMove: true,
  },
  hopper: {
    name: 'Hopper',
    homage: 'Leeper',
    color: '#7fd06a', dark: '#3f7a3a',
    brain: 'hopper',
    tickMs: 460,
    lethal: false,
    sleepsOnTouch: true,
  },
  charger: {
    name: 'Charger',
    homage: 'Alma',
    color: '#e2705c', dark: '#8f3a2c',
    brain: 'charger',
    tickMs: 300,
    lethal: true,
    rollSpeed: 1, // keeps rolling in a straight line once aligned
  },
  heave: {
    name: 'Heave',
    homage: 'Rocky',
    color: '#a98bc9', dark: '#5f4679',
    brain: 'heave',
    tickMs: 620,
    lethal: false,
    shoves: true, // does not kill; pushes the Pom into danger
    chargeTickMs: 300,
  },
  skull: {
    name: 'Skull',
    homage: 'Skull',
    color: '#dfe3ea', dark: '#8b9099',
    brain: 'sleeper',
    tickMs: 280,
    lethal: true,
    dormantUntilGate: true, // inert until the last heart is taken
  },
  spitter: {
    name: 'Spitter',
    homage: 'Gol',
    color: '#f0975a', dark: '#a4512a',
    brain: 'spitter',
    tickMs: 780,
    lethal: false, // the creature is safe to touch; its fire is not
    ranged: 'fire',
    sight: 8,
    dormantUntilGate: true,
  },
  gazer: {
    name: 'Gazer',
    homage: 'Medusa',
    color: '#69c6d8', dark: '#2f7c8c',
    brain: 'gazer',
    tickMs: 0,
    lethal: false, // the stare kills, the body does not
    stare: true,
    shotImmune: true,
    rays: 'facing', // 'facing' = one beam, 'all' = four beams
  },
  warden: {
    name: 'Warden',
    homage: 'Don Medusa',
    color: '#c94f6d', dark: '#7a2438',
    brain: 'warden',
    tickMs: 340,
    lethal: true,
    ranged: 'sword',
    sight: 10,
    shotImmune: true,
    patrolAxis: true, // only ever moves back and forth along one axis
  },
};

export const CREATURE_IDS = Object.keys(CREATURES);

export function creatureDef(kind) {
  return CREATURES[kind] || CREATURES.boulder;
}
