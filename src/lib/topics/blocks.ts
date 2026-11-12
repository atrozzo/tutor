import type { TopicSourceRef } from "@/db/schema";

/**
 * The material is shown to the model as numbered blocks ("[d3:b12] ..."), and
 * the model answers with block ranges. Exact ranges are far more reliable than
 * asking a model for character offsets, and let us cut each topic's text exactly.
 */

const MIN_BLOCK = 200;
const MAX_BLOCK = 2000;

/** Upper bound on material per generation (~200k tokens). */
export const MAX_MATERIAL_CHARS = 800_000;

/** Split text into paragraph-sized blocks: short paragraphs merged, long ones split at line ends. */
export function splitBlocks(text: string): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pieces: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= MAX_BLOCK) {
      pieces.push(p);
      continue;
    }
    let current = "";
    for (const line of p.split("\n")) {
      if (current && current.length + line.length + 1 > MAX_BLOCK) {
        pieces.push(current);
        current = "";
      }
      // A single over-long line is cut hard.
      for (let i = 0; i < line.length; i += MAX_BLOCK) {
        const part = line.slice(i, i + MAX_BLOCK);
        current = current ? `${current}\n${part}` : part;
        if (current.length >= MAX_BLOCK) {
          pieces.push(current);
          current = "";
        }
      }
    }
    if (current) pieces.push(current);
  }

  const blocks: string[] = [];
  for (const piece of pieces) {
    const last = blocks.length - 1;
    if (last >= 0 && blocks[last].length < MIN_BLOCK && blocks[last].length + piece.length <= MAX_BLOCK) {
      blocks[last] = `${blocks[last]}\n\n${piece}`;
    } else {
      blocks.push(piece);
    }
  }
  return blocks;
}

export type MaterialDoc = { id: number; name: string; text: string };

export class MaterialTooLargeError extends Error {
  override name = "MaterialTooLargeError";
  constructor(chars: number) {
    super(
      `The material for this subject is too long for one breakdown (${Math.round(chars / 1000)}k characters, ` +
        `limit ${MAX_MATERIAL_CHARS / 1000}k). Remove files that aren't needed and try again.`,
    );
  }
}

/** Number every document's blocks and render them for the prompt. */
export function buildMaterial(docs: MaterialDoc[]): { rendered: string; blocks: Map<number, string[]> } {
  const blocks = new Map<number, string[]>();
  const parts: string[] = [];
  let total = 0;
  for (const doc of docs) {
    const list = splitBlocks(doc.text);
    blocks.set(doc.id, list);
    total += list.reduce((n, b) => n + b.length, 0);
    const body = list.map((b, i) => `[d${doc.id}:b${i}] ${b}`).join("\n\n");
    parts.push(`<document id="${doc.id}" name="${escapeAttr(doc.name)}" blocks="${list.length}">\n${body}\n</document>`);
  }
  if (total > MAX_MATERIAL_CHARS) throw new MaterialTooLargeError(total);
  return { rendered: parts.join("\n\n"), blocks };
}

function escapeAttr(s: string) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Keep only references that point at real blocks, with ranges put in order and clamped. */
export function cleanRefs(refs: TopicSourceRef[], blocks: Map<number, string[]>): TopicSourceRef[] {
  const out: TopicSourceRef[] = [];
  for (const r of refs) {
    const list = blocks.get(r.documentId);
    if (!list || list.length === 0) continue;
    const lo = Math.max(0, Math.min(r.fromBlock, r.toBlock));
    const hi = Math.min(list.length - 1, Math.max(r.fromBlock, r.toBlock));
    if (lo > list.length - 1) continue;
    out.push({ documentId: r.documentId, fromBlock: lo, toBlock: hi });
  }
  return out;
}

/** The topic's material: the referenced blocks, in order. */
export function sliceSources(refs: TopicSourceRef[], blocks: Map<number, string[]>): string {
  return refs
    .map((r) => (blocks.get(r.documentId) ?? []).slice(r.fromBlock, r.toBlock + 1).join("\n\n"))
    .filter(Boolean)
    .join("\n\n");
}
