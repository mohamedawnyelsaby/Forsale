// Public points use PostgreSQL numeric rounding (half away from zero). The
// stored coordinates have six decimal places; round them back to integers
// first in JS so binary floating point does not move a decimal half step.
const PUBLIC_DECIMALS = 3;
const STORED_SCALE = 1e6;
const PUBLIC_SCALE = 10 ** PUBLIC_DECIMALS;

function publicPoint(value) {
  if (value == null) return null;
  const n = Number(value);
  const stored = Math.round(Math.abs(n) * STORED_SCALE);
  return Math.sign(n) * Math.round(stored / (STORED_SCALE / PUBLIC_SCALE)) / PUBLIC_SCALE || 0;
}

// Only the two fixed columns are interpolated; this is not a query argument.
function publicPointSql(axis) {
  if (axis !== 'lat' && axis !== 'lng') throw new Error('invalid coordinate axis');
  return `round(${axis}::numeric, ${PUBLIC_DECIMALS})`;
}
module.exports = { publicPoint, publicPointSql };
