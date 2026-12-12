// Power framers. Data, not if-chains: the editor's chips, the HUD and the help page all read this.
// `usePower` in core/Rules.js is where each one actually does something.
//
// A map lists the powers it uses in `def.powers`; the framers on the board are handed them in
// reading order, left to right, top to bottom.

export const POWERS = {
  bridge: { name: 'Bridge', blurb: 'paves the water or lava directly in front of you' },
  emerald: { name: 'Emerald', blurb: 'conjures a crate in front of you, ready to be shoved' },
  flip: { name: 'Flip', blurb: 'turns the one-way arrow in front of you the other way' },
  blast: { name: 'Blast', blurb: 'knocks every monster on the board off it' },
  shots: { name: 'Shots', blurb: 'refills your magic shots' },
};

export const POWER_LIST = Object.keys(POWERS);

export function powerName(kind) {
  return POWERS[kind]?.name || kind;
}
