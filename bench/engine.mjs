// Reads { browser, lines, from, asks } from the standard input and prints, for each request, which lines go along.
import { readFileSync } from "node:fs";
import { goes, keep } from "../site/cookies.js";
const groups = JSON.parse(readFileSync(0, "utf8"));
console.log(JSON.stringify(groups.map(({ browser, lines, from, asks }) => {
  const kept = lines.map((l) => keep(l, from, browser));
  return { no: kept.map((k) => k.no ?? null), asks: asks.map((a) => kept.map((k) => !k.no && goes(k.cookie, a, browser).yes)) };
})));
