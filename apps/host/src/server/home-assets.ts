// Public homepage assets only; no user files or state-directory traversal.
type HomeFile = [string, { file: string; type: string; cache: string }];

function versionedHomeImage(name: string, type: string): HomeFile {
  const file = 'home/assets/' + name;
  return ['/' + file, { file, type, cache: 'private, max-age=31536000, immutable' }];
}

export const HOME_STATIC_FILES: HomeFile[] = [
  ...['chat', 'calendar', 'operation', 'universe', 'constellation', 'antinomy', 'wishing', 'daily', 'oido', 'cinema', 'else', 'engine'].flatMap(name => [
    versionedHomeImage(`cat-nav/v1/${name}.svg`, 'image/svg+xml'),
    versionedHomeImage(`cat-nav/v1/${name}.webp`, 'image/webp'),
  ]),
  ...['desktop-panorama-autumn-room', 'autumn-peek', 'season-poses', 'walk-cycle', 'rolling', 'characters'].map(name =>
    versionedHomeImage(`seasons/v1/${name}.webp`, 'image/webp')),
  ["/home/calendar.html", { file: "home/calendar.html", type: "text/html; charset=utf-8", cache: "no-cache" }],
  ["/home/calendar.js", { file: "home/calendar.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/diary-notebook.js", { file: "home/diary-notebook.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/diary-operation.js", { file: "home/diary-operation.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/feature.html", { file: "home/feature.html", type: "text/html; charset=utf-8", cache: "no-cache" }],
  ["/home/seasons.css", { file: "home/seasons.css", type: "text/css; charset=utf-8", cache: "no-cache" }],
  ["/home/seasons.js", { file: "home/seasons.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  [
    "/home/home-navigation.js",
    {
      "file": "home/home-navigation.js",
      "type": "text/javascript; charset=utf-8",
      "cache": "no-cache"
    }
  ],
  [
    "/home/index.html",
    {
      "file": "home/index.html",
      "type": "text/html; charset=utf-8",
      "cache": "no-cache"
    }
  ],
];
