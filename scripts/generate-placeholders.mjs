import { mkdir, writeFile } from "node:fs/promises";

const directory = new URL("../apps/web/public/placeholders/", import.meta.url);
await mkdir(directory, { recursive: true });
const themes = {
  indian: ["#be5639", "#f3c677", "Thali & spices"],
  asian: ["#315b50", "#e9bd75", "Noodles & greens"],
  italian: ["#9f433f", "#e7bc72", "Pasta & herbs"],
  cafe: ["#775744", "#e5cda8", "Coffee & company"],
  maharashtrian: ["#a74e34", "#eac46e", "Local favorites"],
  mediterranean: ["#3d7780", "#f1cf88", "Olives & citrus"],
  "north-indian": ["#99443b", "#e8b554", "Tandoor & masala"],
  "south-indian": ["#47734d", "#eac26c", "Dosa & filter coffee"],
  dining: ["#5d514a", "#f0c987", "A table for you"],
};
for (const [slug, [background, accent, label]] of Object.entries(themes)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 600" role="img" aria-label="${label}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${background}"/><stop offset="1" stop-color="#241f1b"/></linearGradient></defs><rect width="900" height="600" fill="url(#g)"/><circle cx="710" cy="140" r="180" fill="${accent}" opacity=".18"/><circle cx="190" cy="520" r="240" fill="${accent}" opacity=".14"/><path d="M260 370c0-105 85-190 190-190s190 85 190 190v20H260z" fill="${accent}" opacity=".82"/><ellipse cx="450" cy="405" rx="260" ry="70" fill="#fffaf4" opacity=".9"/><ellipse cx="450" cy="395" rx="205" ry="48" fill="${background}"/><circle cx="390" cy="390" r="25" fill="${accent}"/><circle cx="455" cy="380" r="20" fill="#6f8850"/><circle cx="510" cy="402" r="27" fill="#e57c50"/><text x="48" y="84" fill="#fffaf4" font-family="Arial,sans-serif" font-size="34" font-weight="700">${label}</text><text x="50" y="550" fill="#fffaf4" opacity=".78" font-family="Arial,sans-serif" font-size="20">Tablr · locally generated artwork</text></svg>`;
  await writeFile(new URL(`${slug}.svg`, directory), svg, "utf8");
}
