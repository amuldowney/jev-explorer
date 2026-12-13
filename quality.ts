import { PNG } from "pngjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Status =
  "ready" | "blank" | "visual-only" | "unverified" | "challenge" | "gated";
export type Quality = {
  status: Status;
  uniform: boolean | null;
  characters: number;
  reason: string;
};
function flat(png: Buffer) {
  // Only decode bounded viewport images; full-page captures can be very tall.
  if (png.readUInt32BE(16) * png.readUInt32BE(20) > 12_000_000)
    throw Error("Oversized viewport");
  const { data } = PNG.sync.read(png);
  for (let i = 4; i < data.length; i++)
    if (data[i] !== data[i % 4]) return false;
  return true;
}
export function assess(snapshot: string, png?: Buffer, gated = false): Quality {
  const characters = snapshot.trim().length;
  let uniform: boolean | null = null;
  const result = (status: Status, reason: string) => ({
    status,
    uniform,
    characters,
    reason,
  });
  if (
    /performing security verification|verify (?:that )?you are human|checking your browser before accessing/i.test(
      snapshot,
    )
  )
    return result("challenge", "Browser verification screen");
  if (
    gated ||
    /(?:sign in|log in|subscribe|register) to (?:continue|read|unlock|access)/i.test(
      snapshot,
    )
  )
    return result(
      "gated",
      "Access restriction detected; do not infer full coverage",
    );
  if (png) {
    try {
      uniform = flat(png);
    } catch {
      return result("unverified", "Invalid or oversized viewport PNG");
    }
  }
  if (uniform)
    return characters
      ? result("unverified", "Uniform viewport despite accessibility content")
      : result("blank", "Uniform viewport and empty accessibility tree");
  if (!characters)
    return uniform === false
      ? result("visual-only", "No accessible content; inspect image manually")
      : result("unverified", "Missing render evidence");
  return result(
    "ready",
    "Accessible content present; verify objectives separately",
  );
}
export async function quality(folder: string, snapshot: string, gated = false) {
  const png = await readFile(join(folder, "viewport.png")).catch(
    (e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return undefined;
    },
  );
  const result = assess(snapshot, png, gated);
  if (!png && result.status === "ready")
    return {
      ...result,
      status: "unverified" as const,
      reason: "Missing viewport image",
    };
  return result;
}
