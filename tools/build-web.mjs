import { cpSync, readFileSync, writeFileSync } from "node:fs";
cpSync("web", "dist/web", { recursive: true });
cpSync("dist/chat-format.js", "dist/web/chat-format.js");
const icons =
  "house sparkles search plus settings-2 settings notebook-pen brain circuit-board calendar-days wallet credit-card car-front users file-text list-checks inbox goal clock-3 ellipsis grid-2x2 arrow-up arrow-right arrow-left log-out moon sun monitor chevron-right x check trash-2 pencil pin lock-keyhole archive history menu circle circle-check chevron-down undo-2 grip-vertical arrow-down columns-2 eye eye-off message-circle panel-left sliders-horizontal calendar-plus folder-open list-filter badge-check book-open download rotate-ccw maximize-2 minimize-2 send-horizontal clipboard-list shield-check".split(
    " ",
  );
icons.push("list", "image-plus", "qr-code", "bell", "chart-no-axes-combined");
const symbols = icons.map((icon) => {
  const svg = readFileSync(
    "node_modules/lucide-static/icons/" + icon + ".svg",
    "utf8",
  );
  return (
    '<symbol id="' +
    icon +
    '" viewBox="0 0 24 24">' +
    svg.slice(
      svg.indexOf(">", svg.indexOf("<svg")) + 1,
      svg.indexOf("</svg>"),
    ) +
    "</symbol>"
  );
});
writeFileSync(
  "dist/web/icons.svg",
  '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join("") + "</svg>",
);
cpSync("node_modules/lucide-static/LICENSE", "dist/web/lucide-license.txt");
let seed = 857;
function rand() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
const art = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 700" preserveAspectRatio="xMidYMid slice">
<defs>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#6867b3"/><stop offset=".29" stop-color="#d39fc4"/><stop offset=".54" stop-color="#ffcca9"/><stop offset=".8" stop-color="#9098d8"/><stop offset="1" stop-color="#555eaa"/></linearGradient>
<radialGradient id="light"><stop stop-color="#fffbd4"/><stop offset=".33" stop-color="#ffdb9e" stop-opacity=".65"/><stop offset="1" stop-color="#ffb2a2" stop-opacity="0"/></radialGradient>
<linearGradient id="mist" x2="0" y2="1"><stop stop-color="#f6cee3" stop-opacity="0"/><stop offset="1" stop-color="#f6cee3" stop-opacity=".45"/></linearGradient>
</defs><rect width="1600" height="700" fill="url(#sky)"/><ellipse cx="1090" cy="280" rx="500" ry="335" fill="url(#light)"/><circle cx="1090" cy="280" r="57" fill="#fff7d8"/>`,
];
function ridge(points, color, rough, trees = 0) {
  const row = [];
  function divide(x, y, u, v, noise) {
    if (u - x < 4) {
      row.push([Math.floor(x), Math.floor(y)]);
      return;
    }
    const mx = (x + u) / 2,
      my = (y + v) / 2 + (rand() - 0.5) * noise;
    divide(x, y, mx, my, noise * 0.61);
    divide(mx, my, u, v, noise * 0.61);
  }
  for (let i = 1; i < points.length; i++)
    divide(...points[i - 1], ...points[i], rough);
  row.push(points.at(-1));
  let d = "M0 700L" + row.map((p) => p.join(" ")).join("L") + "L1600 700Z";
  if (trees)
    for (const [x, y] of row) {
      const h = Math.round(trees * (rand() ** 2 + 0.12)),
        w = Math.ceil(h / 5);
      d +=
        "M" +
        (x - w) +
        " " +
        (y + 5) +
        "l" +
        w +
        " -" +
        (h + 5) +
        "l" +
        w +
        " " +
        (h + 5) +
        "Z";
    }
  art.push('<path d="' + d + '" fill="' + color + '"/>');
}
ridge(
  [
    [0, 290],
    [310, 196],
    [520, 325],
    [655, 236],
    [835, 346],
    [939, 294],
    [1082, 366],
    [1325, 246],
    [1600, 350],
  ],
  "#bd8ead",
  44,
);
ridge(
  [
    [0, 230],
    [280, 368],
    [500, 280],
    [680, 350],
    [855, 330],
    [1050, 390],
    [1200, 368],
    [1430, 278],
    [1600, 205],
  ],
  "#947daa",
  34,
);
ridge(
  [
    [0, 255],
    [275, 334],
    [500, 391],
    [624, 339],
    [760, 396],
    [1020, 430],
    [1200, 402],
    [1440, 345],
    [1600, 320],
  ],
  "#7274a7",
  24,
  5,
);
art.push(
  '<rect y="420" width="1600" height="280" fill="url(#sky)"/><rect y="420" width="1600" height="280" fill="#9997d4" opacity=".55"/><rect y="320" width="1600" height="108" fill="url(#mist)"/>',
);
for (let i = 0; i < 520; i++) {
  const x = i < 140 ? 1090 + (rand() - 0.5) * 145 : rand() * 1600,
    y = 421 + rand() * 275;
  art.push(
    '<rect x="' +
      Math.floor(x) +
      '" y="' +
      Math.floor(y) +
      '" width="' +
      Math.floor(rand() * 60 + 3) +
      '" height="' +
      ((i % 3) + 1) +
      '" fill="' +
      (i < 140 ? "#fff7cf" : "#fce2e9") +
      '" opacity="' +
      (i < 140 ? ".45" : ".16") +
      '"/>',
  );
}
ridge(
  [
    [0, 300],
    [240, 395],
    [470, 415],
    [720, 480],
    [900, 489],
    [930, 720],
    [1600, 720],
  ],
  "#4c558f",
  14,
  17,
);
ridge(
  [
    [0, 705],
    [1110, 710],
    [1120, 510],
    [1310, 471],
    [1490, 390],
    [1600, 384],
  ],
  "#424983",
  11,
  23,
);
ridge(
  [
    [0, 410],
    [505, 540],
    [790, 695],
    [1100, 755],
    [1350, 560],
    [1600, 460],
  ],
  "#303668",
  20,
  68,
);
ridge(
  [
    [0, 460],
    [250, 534],
    [660, 710],
    [1210, 710],
    [1440, 592],
    [1600, 560],
  ],
  "#23264c",
  18,
  125,
);
art.push(
  '<path d="M865 210q12 -2 17 7q6 -13 20 -14M902 187q8 -2 13 5q4 -8 13 -9M961 225q7 -2 10 4q3 -7 10 -8" stroke="#594b73" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
);
writeFileSync("dist/web/dawn.svg", art.join(""));
