import type { ShipClassId } from './enemyShipGenerator';
import { SHIP_PRESETS, cloneBlueprint, computeShipMetrics, encodeShipCode, type CustomShipBlueprint } from './shipBlueprint';

// Half-beam at each station from bow to stern. B and C denote 11 and 12 cells.
// A fork opens the bow, a notch separates the aft booms. Each profile is a real
// editable 3-view plan, so a player can refit any model with the same tools.
function design(name: string, scale: number, beam: string, depth: number, seed: number,
  paint: string, split = 0, carrier = false): CustomShipBlueprint {
  const [primaryColor, armorColor, accentColor] = paint.split(' ').map(hex => '#' + hex);
  const widths = Array.from(beam, c => parseInt(c, 16));
  if (widths.length !== 24) throw new Error(name + ' requires 24 hull stations');
  const grid = (sample: (row:number, col:number) => boolean) =>
    Array.from({length:576}, (_,i) => sample(Math.floor(i/24), i%24));
  const top = grid((z,x) => {
    const gap = split > 0 ? z < split : z >= 24 + split;
    const dx = Math.abs(x-11.5);
    return dx < widths[z] && (!gap || dx >= Math.min(2, widths[z]-2));
  });
  const side = grid((y,z) => {
    const bridge = Math.max(0, 1 - Math.abs(z - (seed % 2 ? 9 : 15))/5);
    const h = Math.min(1, .32 + z*.095, .61 + (23-z)*.12) * depth;
    return y >= 12 - Math.round(h + bridge*2) && y < 12 + Math.round(.76*h);
  });
  const front = grid((y,x) => {
    const dx = Math.abs(x - 11.5);
    const h = Math.max(1, Math.round(depth * (1 - dx*.084)));
    return y >= 12-h-(dx < 2 ? 2 : 0) && y < 12+h;
  });
  return { ...SHIP_PRESETS.arrow, presetName:name, gridSize:24, top, side, front,
    scale, isCarrier:carrier, detailSeed:seed, primaryColor, armorColor, accentColor,
    cockpitStyle:scale >= 10 ? 4 : seed%4, finish:2, panelDetail:6, textureWear:3+seed%5,
    hullSmooth:scale >= 10 ? 1 : 2, liveryPattern:1+seed%6, thrusterTintIndex:seed%5,
    thrusterDensity:8+seed%6, finStyle:scale >= 10 ? 2+seed%4 : 5+seed%7,
    armorGreebles:10+seed%5, ventStyle:9+seed%6, antennaStyle:5+seed%6, hullLights:13 };
}

export const DESIGNS: Record<ShipClassId, readonly CustomShipBlueprint[]> = {
  fighter: [SHIP_PRESETS.arrow, SHIP_PRESETS.delta, SHIP_PRESETS.catamaran,
    design('Moucheron',.5,'122233333444555677899865',3,0x4572,'CEDAD9 223454 FF5419',-4),
    design('Martinet',.65,'455443333344456789BCB864',3,0x12cb,'34405A BDCDD5 39EAFF',3),
  ],
  bomber: [
    design('Bélier',1.8,'233445566789ABBBA9887765',4,0x53b1,'8A949F 262B33 FF6F32',-4),
    design('Orage',2.1,'567776655555677899999888',5,0xb64c,'263446 9AAAB8 F8C14C',6),
  ],
  corvette: [
    design('Sillage',3,'12334445556666789ABBA876',4,0x92ac,'CDDBDE 33465A E53F29',-3),
    design('Harfang',3,'456666544445555678888877',5,0xc3b5,'3D5768 C5D1D1 5BDADF',7),
  ],
  frigate: [
    design('Baliste',5,'123333333344445556677766',4,0xd1a1,'C6C7BB 243540 EE8124'),
    design('Bastion',5,'456667777666555555666655',6,0x6ab2,'4C5662 242A34 ECC483',-6),
  ],
  cruiser: [
    design('Atlas',12,'234444455556666666777766',5,0x6db1,'253448 ACBBC4 FFAC50',-4,true),
    design('Néréide',13,'556666665555566677888877',6,0xa4a2,'B8C2CA 263448 07C6D9',8,true),
  ],
  carrier: [
    design('Arche',14,'567788888888888888888877',6,0x7af0,'354659 BDC3C9 FF662D',9,true),
    design('Solstice',16,'345555666677788899999888',5,0x4ab3,'DACDB2 354453 32DACC',-8,true),
  ],
  destroyer: [
    design('Estoc',15,'122233333334444556667766',4,0xd623,'374150 949EA9 FA4231'),
    design('Trident',17,'445555555554444556666655',5,0x98f1,'76879A 172637 F09B4B',10),
  ],
  dreadnought: [
    design('Léviathan',18,'345566667777777778888877',7,0x7cb1,'202937 586677 FF5B42',-6),
    design('Citadelle',21,'677888887766666777888888',8,0xf5c2,'686259 26282E FFAD56',5),
    design('Sidéral',23,'455555444445666789999877',5,0xa2d3,'C7D4D8 1B3041 EF5E23',9),
    design('Béhémoth',25,'2334445556765556778AA998',7,0x63cf,'54637A 172331 FFB54C',-7),
  ],
};

export function productionShip(chassis: ShipClassId, index = 0) {
  const list = DESIGNS[chassis];
  return cloneBlueprint(list[index] ?? list[0]);
}

const codes = new Map(Object.values(DESIGNS).flat().map(bp => [encodeShipCode(bp), bp.presetName]));
export function productionName(code: string) {
  return codes.get(code);
}

// Display the occupied hull, including shorter player designs. Cache only immutable yard models.
const yardLengths = new WeakMap<CustomShipBlueprint,string>();
export function yardLength(model: CustomShipBlueprint) {
  let label = yardLengths.get(model);
  if (!label) {
    const m = computeShipMetrics(model).lengthMeters;
    label = (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m').replace('.', ',');
    yardLengths.set(model, label);
  }
  return label;
}
