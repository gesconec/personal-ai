import { Failure, type Statement } from "./memory.js";

// The browser re-encodes a single frame as a PNG or JPEG before upload.
export async function photoDigest(uri: string) {
  const comma = uri.indexOf(",");
  const prefix = uri.slice(0, comma);
  const encoded = uri.slice(comma + 1);
  if (
    !["data:image/png;base64", "data:image/jpeg;base64"].includes(prefix) ||
    encoded.length % 4 ||
    /[^A-Za-z0-9+/=]/.test(encoded)
  )
    throw new Failure(400);
  let bytes: string;
  try {
    bytes = atob(encoded);
  } catch {
    throw new Failure(400);
  }
  if (bytes.length < 32) throw new Failure(400);
  const n = (i: number) => bytes.charCodeAt(i);
  const word = (i: number) => n(i) * 256 + n(i + 1);
  let width = 0,
    height = 0;
  if (prefix.includes("png")) {
    if (
      !bytes.startsWith("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") ||
      !bytes.endsWith("IEND\xaeB\x60\x82")
    )
      throw new Failure(400);
    width = word(16) * 65536 + word(18);
    height = word(20) * 65536 + word(22);
  } else {
    if (!bytes.startsWith("\xff\xd8\xff") || !bytes.endsWith("\xff\xd9"))
      throw new Failure(400);
    for (let i = 2; i + 9 < bytes.length && n(i) === 255;) {
      const marker = n(i + 1),
        length = word(i + 2);
      if (length < 2 || marker === 218) break;
      if (marker === 192 || marker === 194) {
        height = word(i + 5);
        width = word(i + 7);
        break;
      }
      i += 2 + length;
    }
  }
  if (!(width > 0 && height > 0 && width <= 2400 && height <= 2400))
    throw new Failure(400);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(uri),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Guard all attachment changes with the freshly inserted id, so retries and
// optimistic concurrency failures can never move or erase another card's image.
export function photoChanges(
  id: string,
  revision: string | null,
  image?: string | null,
): Statement[] {
  const changes: Statement[] = [];
  if (revision) {
    if (image === undefined)
      changes.push([
        "UPDATE card_images SET id=? WHERE id=? AND EXISTS(SELECT 1 FROM messages WHERE id=?)",
        id,
        revision,
        id,
      ]);
    else
      changes.push([
        "DELETE FROM card_images WHERE id=? AND EXISTS(SELECT 1 FROM messages WHERE id=?)",
        revision,
        id,
      ]);
  }
  if (image)
    changes.push([
      "INSERT INTO card_images(id,image) SELECT id,? FROM messages WHERE id=?",
      image,
      id,
    ]);
  return changes;
}
