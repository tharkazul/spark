/**
 * The laps of a pool swim, read from the watch's original FIT file.
 *
 * Garmin's activity details carry no distance during a pool swim (services/garminIngest.js),
 * but the file does: every lap has its distance, and every pool length says whether it was
 * swum or rested. Only those two message types are read; the rest of the file is skipped.
 *
 * FIT in short: a header, then records. A definition record says which fields (number, size,
 * type) the data records with the same local number have, and in which byte order. A value
 * that is all ones means "not recorded". Files can be chained one after the other.
 */
const LAP = 19;
const LENGTH = 101;
const SWUM = 1; // length_type: 0 idle, 1 active

const FIELDS = {
  [LAP]: { 7: "elapsedMs", 8: "timerMs", 9: "distanceCm", 15: "avgHr", 16: "maxHr", 32: "lengths", 35: "firstLength" },
  [LENGTH]: { 254: "index", 4: "timerMs", 12: "type" },
};

/** An unsigned whole number of 1, 2 or 4 bytes; null when not recorded (or another size). */
function readUnsigned(buf, at, size, bigEndian) {
  if (size !== 1 && size !== 2 && size !== 4) return null;
  const value = bigEndian ? buf.readUIntBE(at, size) : buf.readUIntLE(at, size);
  return value === 2 ** (8 * size) - 1 ? null : value;
}

/**
 * The messages of the asked types, in file order: { [message number]: [{ name: value }] }.
 * wanted: { [message number]: { [field number]: "name" } }.
 */
function readMessages(buf, wanted) {
  const found = Object.fromEntries(Object.keys(wanted).map((k) => [k, []]));
  let at = 0;
  while (at < buf.length) {
    if (buf.length - at < 12 || buf.toString("latin1", at + 8, at + 12) !== ".FIT") {
      if (at > 0) break; // something after the last file
      throw new Error("not a FIT file");
    }
    const end = at + buf[at] + buf.readUInt32LE(at + 4);
    if (end > buf.length) throw new Error("FIT file is cut off");
    at += buf[at];
    const definitions = {};
    while (at < end) {
      const header = buf[at++];
      const compressed = (header & 0x80) !== 0; // a data record with its time in the header
      if (!compressed && header & 0x40) {
        const bigEndian = buf[at + 1] === 1;
        const def = { message: bigEndian ? buf.readUInt16BE(at + 2) : buf.readUInt16LE(at + 2), bigEndian, fields: [], size: 0 };
        const count = buf[at + 4];
        at += 5;
        for (let i = 0; i < count; i++, at += 3) {
          def.fields.push({ number: buf[at], size: buf[at + 1], at: def.size });
          def.size += buf[at + 1];
        }
        if (header & 0x20) {
          // Fields added by apps on the watch: skipped, but they take up room.
          const extra = buf[at++];
          for (let i = 0; i < extra; i++, at += 3) def.size += buf[at + 1];
        }
        definitions[header & 0x0f] = def;
        continue;
      }
      const def = definitions[compressed ? (header >> 5) & 0x03 : header & 0x0f];
      if (!def || at + def.size > end) throw new Error("FIT file is damaged");
      const names = wanted[def.message];
      if (names) {
        const message = {};
        for (const f of def.fields) if (names[f.number]) message[names[f.number]] = readUnsigned(buf, at + f.at, f.size, def.bigEndian);
        found[def.message].push(message);
      }
      at += def.size;
    }
    at = end + 2; // the checksum
  }
  return found;
}

const seconds = (ms) => Math.round((ms || 0) / 100) / 10;

/**
 * The swim's laps in the shape of laps_json. A rest at the wall is a lap without distance.
 * Moving time is the time of the lengths that were swum, so a pause inside a lap doesn't
 * slow its pace. [] when there aren't two laps or none has a distance.
 */
function poolSwimLaps(buf) {
  const { [LAP]: laps, [LENGTH]: lengths } = readMessages(buf, FIELDS);
  const byIndex = new Map(lengths.map((l, i) => [l.index === null || l.index === undefined ? i : l.index & 0x0fff, l]));
  const list = laps.map((lap, i) => {
    const distance = (lap.distanceCm || 0) / 100;
    let swumMs = 0;
    if (lap.firstLength != null) {
      for (let n = 0; n < (lap.lengths || 0); n++) {
        const length = byIndex.get(lap.firstLength + n);
        if (length && length.type === SWUM) swumMs += length.timerMs || 0;
      }
    }
    const moving = distance > 0 ? seconds(swumMs || lap.timerMs) : 0;
    return {
      lap_index: i + 1,
      distance: Math.round(distance * 10) / 10,
      elapsed_time: seconds(lap.elapsedMs ?? lap.timerMs),
      moving_time: moving,
      average_speed: moving > 0 ? Math.round((distance / moving) * 1000) / 1000 : null,
      average_heartrate: lap.avgHr || null,
      max_heartrate: lap.maxHr || null,
    };
  });
  return list.length >= 2 && list.some((l) => l.distance > 0) ? list : [];
}

module.exports = { poolSwimLaps, readMessages };
