import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hi = JSON.parse(readFileSync(join(root, "app/i18n/hi.json"), "utf8"));
const keys = Object.keys(hi);

let md = `# Hindi UI strings — human review

Source: \`app/i18n/hi.json\`  
Interface only. Practices and modules show content language; experts show languages spoken. Country, time zone and currency fields are reserved (not saved yet).  
Please review wording, formality, product names left in English, and regional variants.

| Key | Hindi (draft) |
| --- | --- |
`;

for (const key of keys) {
  md += `| ${key} | ${String(hi[key]).replace(/\|/g, "\\|")} |\n`;
}

md += `
Review checklist:

1. Prefer consistent terms for Free (निःशुल्क vs मुफ़्त), Coming Soon (जल्द आ रहा है), Membership (सदस्यता).
2. Confirm whether product names stay Latin script.
3. Confirm tone: formal आप vs neutral instructional.
4. Confirm Devanagari punctuation and · separators.
`;

writeFileSync(join(root, "app/i18n/HI-REVIEW.md"), md, "utf8");
console.log(`Wrote HI-REVIEW.md with ${keys.length} strings`);
