/**
 * How the disk image looks when it's opened: the size of its window, where the app and the link to
 * Applications sit in it, and the picture behind them (PLAN.md milestone 27, "My Mac";
 * docs/notes/desktop.md, "The disk image's window"). disk-image.mjs puts it in the image, and
 * draw-disk-image.mjs draws the picture for these same places.
 *
 * The Finder reads the window from a file in the image, `.DS_Store`. It's written here, byte by
 * byte, rather than by the Finder itself: that would need my leave to be driven by a script, and a
 * window opening in the middle of a build. Apple documents none of it; the note says what this
 * was read from.
 */
import { execFileSync } from "node:child_process";

/**
 * In points. A place is the middle of an icon, counted from the top left of the picture. The Finder
 * writes an icon's name under it, in black over a picture, in dark mode too: `label` is how far under
 * the icon's middle the name's own middle comes, for the picture to be light there.
 */
export const WINDOW = {
  width: 660,
  height: 420,
  icon: 128,
  text: 13,
  label: 83,
  app: { x: 175, y: 218 },
  applications: { x: 485, y: 218 },
};
/**
 * The bar with the window's name, which comes out of the height the Finder is told. Counted at its
 * lowest: macOS 27's is 32, and the picture's last 10 points then fall outside the window. Counted
 * too high, there'd be a bare strip under the picture instead.
 */
const BAR = 22;
/** Where the window opens, from the bottom left of the screen. */
const PLACE = { x: 200, y: 200 };

const u16 = (...values) => Buffer.concat(values.map((value) => Buffer.from([(value >>> 8) & 0xff, value & 0xff])));
const u32 = (...values) =>
  Buffer.concat(
    values.map((value) => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value >>> 0);
      return bytes;
    }),
  );
const utf16 = (text) => Buffer.from(text, "utf16le").swap16();
/** A length and the text, in a field of a fixed size, as Pascal kept it. */
const pascal = (text, size) => {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length >= size) throw new Error(`"${text}" is too long for the disk image's window: ${size - 1} bytes at most.`);
  return Buffer.concat([Buffer.from([bytes.length]), bytes, Buffer.alloc(size - 1 - bytes.length)]);
};
/** Seconds since 1904, which is what a Mac's old file system counts from. */
const macTime = (date) => Math.floor(date.getTime() / 1000) + 2_082_844_800;

/**
 * The Finder's pointer to the picture: an alias, which names the volume and the file, and says
 * when each was made and which number the file has there.
 */
function pictureAlias({ volume, volumeMade, file, fileMade, fileNumber }) {
  const tags = [
    [0x00, Buffer.from(volume, "utf8")],
    [0x10, Buffer.concat([u16(0), u32(macTime(volumeMade)), u16(0)])],
    [0x11, Buffer.concat([u16(0), u32(macTime(fileMade)), u16(0)])],
    [0x02, Buffer.from(`${volume}:${file}`, "utf8")],
    [0x0e, Buffer.concat([u16(file.length), utf16(file)])],
    [0x0f, Buffer.concat([u16(volume.length), utf16(volume)])],
    [0x12, Buffer.from(`/${file}`, "utf8")],
    [0x13, Buffer.from(`/Volumes/${volume}`, "utf8")],
  ].map(([tag, value]) => Buffer.concat([u16(tag, value.length), value, Buffer.alloc(value.length % 2)]));
  const rest = Buffer.concat([
    u16(2, 0), // the format's version, and "a file"
    pascal(volume, 28),
    u32(macTime(volumeMade)),
    Buffer.from("H+", "latin1"),
    u16(0), // a disk that stays
    u32(2), // the folder it's in: the volume's own
    pascal(file, 64),
    u32(fileNumber, macTime(fileMade)),
    Buffer.alloc(8), // no type or creator
    u16(0xffff, 0xffff), // not told from some other file's place
    Buffer.alloc(16),
    ...tags,
    u16(0xffff, 0),
  ]);
  return Buffer.concat([u32(0), u16(rest.length + 6), rest]);
}

const escaped = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
/** A property list as the Finder keeps it, binary. A number is a whole one unless it's given as `{ real }`. */
function plist(values) {
  const entry = (value) => {
    if (typeof value === "boolean") return `<${value}/>`;
    if (typeof value === "number") return `<integer>${value}</integer>`;
    if (Buffer.isBuffer(value)) return `<data>${value.toString("base64")}</data>`;
    if (typeof value === "object") return `<real>${value.real}</real>`;
    return `<string>${escaped(value)}</string>`;
  };
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${Object.entries(values)
    .map(([key, value]) => `<key>${key}</key>${entry(value)}`)
    .join("")}</dict></plist>`;
  return execFileSync("plutil", ["-convert", "binary1", "-o", "-", "-"], { input: xml });
}

const blob = (bytes) => Buffer.concat([Buffer.from("blob", "latin1"), u32(bytes.length), bytes]);
const record = (file, what, value) => ({ file, what, bytes: Buffer.concat([u32(file.length), utf16(file), Buffer.from(what, "latin1"), value]) });
const place = ({ x, y }) => blob(Buffer.concat([u32(x, y), u16(0xffff, 0xffff, 0xffff, 0)]));

/**
 * The records in the file's own shape: a small file system of blocks whose sizes are powers of
 * two, holding a tree. A handful of records fits one leaf, so the tree is that leaf.
 */
function store(records) {
  const LEAF = { at: 0x1000, power: 12 };
  const ROOT = { at: 0x800, power: 11 };
  const TREE = { at: 0x20, power: 5 };
  const sorted = [...records].sort((a, b) => {
    const [left, right] = [a.file.toLowerCase(), b.file.toLowerCase()];
    if (left !== right) return left < right ? -1 : 1;
    return a.what < b.what ? -1 : 1;
  });
  const leaf = Buffer.concat([u32(0, sorted.length), ...sorted.map(({ bytes }) => bytes)]);
  if (leaf.length > 2 ** LEAF.power) throw new Error(`The disk image's window takes ${leaf.length} bytes, and one leaf holds ${2 ** LEAF.power}.`);

  const file = Buffer.alloc(4 + LEAF.at + 2 ** LEAF.power);
  // Every place in the file is counted from its fifth byte.
  const put = (at, ...parts) => Buffer.concat(parts).copy(file, 4 + at);
  file.writeUInt32BE(1, 0);
  put(0, Buffer.from("Bud1", "latin1"), u32(ROOT.at, 2 ** ROOT.power, ROOT.at));
  put(TREE.at, u32(2, 0, sorted.length, 1, 0x1000)); // the leaf's number, no levels above it, its records, one node, a page's size
  put(LEAF.at, leaf);

  const blocks = [ROOT, TREE, LEAF].map(({ at, power }) => at | power);
  // What's free, for each power of two: the gaps up to the root block, and everything after the leaf.
  const free = Array.from({ length: 32 }, (_, power) => {
    const start = 2 ** power;
    return (power > TREE.power && power < ROOT.power) || (power > LEAF.power && power < 31) ? u32(1, start) : u32(0);
  });
  put(ROOT.at, u32(blocks.length, 0, ...blocks), Buffer.alloc(4 * (256 - blocks.length)), u32(1), Buffer.from([4]), Buffer.from("DSDB", "latin1"), u32(1), ...free);
  return file;
}

/**
 * The `.DS_Store` for a volume with these two in it and this file behind them (pictureAlias says
 * what it needs to know of the file).
 */
export function windowSettings({ app, applications, behind }) {
  const bounds = `{{${PLACE.x}, ${PLACE.y}}, {${WINDOW.width}, ${WINDOW.height + BAR}}}`;
  return store([
    record(".", "bwsp", blob(plist({ ContainerShowSidebar: false, PreviewPaneVisibility: false, ShowPathbar: false, ShowSidebar: false, ShowStatusBar: false, ShowTabView: false, ShowToolbar: false, SidebarWidth: 0, WindowBounds: bounds }))),
    record(".", "icvl", Buffer.from("typeicnv", "latin1")), // icons, not a list
    record(
      ".",
      "icvp",
      blob(
        plist({
          arrangeBy: "none",
          backgroundColorBlue: { real: 1 },
          backgroundColorGreen: { real: 1 },
          backgroundColorRed: { real: 1 },
          backgroundImageAlias: pictureAlias(behind),
          backgroundType: 2, // a picture
          gridOffsetX: { real: 0 },
          gridOffsetY: { real: 0 },
          gridSpacing: { real: 100 },
          iconSize: { real: WINDOW.icon },
          labelOnBottom: true,
          scrollPositionX: { real: 0 },
          scrollPositionY: { real: 0 },
          showIconPreview: false,
          showItemInfo: false,
          textSize: { real: WINDOW.text },
          viewOptionsVersion: 1,
        }),
      ),
    ),
    record(".", "vSrn", Buffer.concat([Buffer.from("long", "latin1"), u32(1)])),
    record(app, "Iloc", place(WINDOW.app)),
    record(applications, "Iloc", place(WINDOW.applications)),
  ]);
}
