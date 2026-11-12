import { stripMarkers } from "@/lib/lessonMarkers";

/**
 * Turn a tutor reply (Markdown with LaTeX maths) into text that sounds natural
 * read aloud (S21): formulas in words ("x squared plus 3 equals 7"), and no
 * Markdown symbols (asterisks, hashes, table pipes) read out.
 */

const GREEK: Record<string, string> = {
  alpha: "alpha",
  beta: "beta",
  gamma: "gamma",
  delta: "delta",
  Delta: "delta",
  epsilon: "epsilon",
  theta: "theta",
  lambda: "lambda",
  mu: "mu",
  pi: "pi",
  rho: "rho",
  sigma: "sigma",
  Sigma: "sigma",
  tau: "tau",
  phi: "phi",
  omega: "omega",
  Omega: "omega",
};

const SYMBOLS: [RegExp, string][] = [
  [/\\times|\\cdot/g, " times "],
  [/\\div/g, " divided by "],
  [/\\pm/g, " plus or minus "],
  [/\\leq?|≤/g, " is less than or equal to "],
  [/\\geq?|≥/g, " is greater than or equal to "],
  [/\\neq?|≠/g, " is not equal to "],
  [/\\approx|≈/g, " is approximately "],
  [/\\to|\\rightarrow|→/g, " goes to "],
  [/\\infty|∞/g, " infinity "],
  [/\\degree|\^\s*\{?\\circ\}?|°/g, " degrees "],
  [/\\%|%/g, " percent "],
  [/\\angle/g, " angle "],
  [/\\triangle/g, " triangle "],
];

/** Read the braced group starting at s[i] ("{...}"), or a single character/command. */
function group(s: string, i: number): [string, number] {
  while (s[i] === " ") i++;
  if (s[i] === "{") {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  if (s[i] === "\\") {
    const m = /^\\[a-zA-Z]+/.exec(s.slice(i));
    if (m) return [m[0], i + m[0].length];
  }
  return [s[i] ?? "", i + 1];
}

/** Rewrite \frac, \sqrt, powers and subscripts (innermost content first, recursively). */
function structures(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    const frac = /^\\[dt]?frac/.exec(rest);
    if (frac) {
      const [num, a] = group(s, i + frac[0].length);
      const [den, b] = group(s, a);
      out += ` ${simpleFraction(num, den) ?? `${speakGroup(num)} over ${speakGroup(den)}`} `;
      i = b;
      continue;
    }
    const sqrt = /^\\sqrt/.exec(rest);
    if (sqrt) {
      let j = i + sqrt[0].length;
      let root = "";
      if (s[j] === "[") {
        const end = s.indexOf("]", j);
        root = s.slice(j + 1, end);
        j = end + 1;
      }
      const [body, b] = group(s, j);
      const which = root === "3" ? "cube root" : root ? `${structures(root).trim()}th root` : "square root";
      out += ` the ${which} of ${speakGroup(body)} `;
      i = b;
      continue;
    }
    if (s[i] === "^") {
      const [p, b] = group(s, i + 1);
      out += ` ${power(p)} `;
      i = b;
      continue;
    }
    if (s[i] === "_") {
      const [sub, b] = group(s, i + 1);
      out += ` ${structures(sub).trim()} `;
      i = b;
      continue;
    }
    out += s[i];
    i++;
  }
  return out;
}

/** A group read on its own; several terms are wrapped so the listener hears where it ends. */
function speakGroup(g: string): string {
  return structures(g).replace(/\s+/g, " ").trim();
}

function power(p: string): string {
  const spoken = speakGroup(p);
  if (spoken === "2") return "squared";
  if (spoken === "3") return "cubed";
  if (/^-?\d+$/.test(spoken)) return `to the power of ${spoken}`;
  return `to the power of ${spoken}`;
}

const HALVES: Record<string, string> = { "1/2": "a half", "1/3": "a third", "1/4": "a quarter", "3/4": "three quarters", "2/3": "two thirds" };
function simpleFraction(num: string, den: string): string | undefined {
  return HALVES[`${num.trim()}/${den.trim()}`];
}

/** One piece of LaTeX maths, in words. */
export function latexToSpeech(tex: string): string {
  // Words in \text{...} are kept as they are; elsewhere letters side by side are
  // separate variables ("mv" is "m v").
  const words: string[] = [];
  let s = tex
    .replace(/\\left|\\right|\\displaystyle|\\,|\\;|\\!|\\quad/g, " ")
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, (_m, w: string) => ` \u0000${words.push(w) - 1}\u0000 `)
    .replace(/(?<![\\a-zA-Z])[a-zA-Z]{2,}/g, (run) => run.split("").join(" "));
  for (const [re, word] of SYMBOLS) s = s.replace(re, word);
  s = structures(s);
  s = s
    .replace(/\\(sin|cos|tan|log|ln)\b/g, " $1 ")
    .replace(/\\([a-zA-Z]+)/g, (_m, name: string) => ` ${GREEK[name] ?? ""} `)
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/=/g, " equals ")
    .replace(/\+/g, " plus ")
    .replace(/(^|[\s(])-(?=\s*[\w(])/g, "$1 minus ")
    .replace(/(\w|\))\s*-\s*/g, "$1 minus ")
    .replace(/</g, " is less than ")
    .replace(/>/g, " is greater than ")
    .replace(/\//g, " over ")
    .replace(/(\d)\s*([a-zA-Z])\b/g, "$1 $2")
    .replace(/[{}()[\]|&]/g, " ")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => words[Number(i)]);
  return s.replace(/\s+/g, " ").trim();
}

/** Markdown with maths → plain sentences for text-to-speech. */
export function toSpeakable(markdown: string): string {
  let s = stripMarkers(markdown);
  // Maths first (display, then inline), so its symbols aren't treated as Markdown.
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => `\n${latexToSpeech(tex)}.\n`);
  s = s.replace(/\$([^$\n]+?)\$/g, (_m, tex: string) => latexToSpeech(tex));
  s = s
    // Code
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    // Links and images: keep the words
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = tables(s);
  s = s
    // Headings, quotes, list markers, rules
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*(\d+)[.)]\s+/gm, "$1. ")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    // Emphasis
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    // Plain-text symbols
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\s&\s/g, " and ")
    .replace(/[→⇒]/g, " gives ")
    .replace(/[*#_~|<>]/g, " ");
  // Each line becomes its own sentence, so lists and steps get a pause.
  return s
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;,]$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\.\./g, ".");
}

/** GitHub tables → one sentence per row: "Term: Erosion, Meaning: Wearing away of land." */
function tables(s: string): string {
  const lines = s.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const isRow = (l: string | undefined) => !!l && /^\s*\|.*\|\s*$/.test(l);
    const isRule = (l: string | undefined) => !!l && /^\s*\|?[\s:-]+(\|[\s:-]+)+\|?\s*$/.test(l);
    if (isRow(lines[i]) && isRule(lines[i + 1])) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const header = cells(lines[i]);
      i += 2;
      while (isRow(lines[i])) {
        const row = cells(lines[i]);
        out.push(row.map((c, k) => (header[k] ? `${header[k]}: ${c}` : c)).join(", ") + ".");
        i++;
      }
      i--;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join("\n");
}

/** Split speakable text into sentences, so each utterance stays short (some browsers cut long ones off). */
export function sentences(text: string, max = 220): string[] {
  const parts = text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [];
  const out: string[] = [];
  for (const raw of parts) {
    let p = raw.trim();
    while (p.length > max) {
      const cut = p.lastIndexOf(" ", max);
      out.push(p.slice(0, cut > 0 ? cut : max));
      p = p.slice(cut > 0 ? cut + 1 : max);
    }
    if (p) out.push(p);
  }
  return out;
}
