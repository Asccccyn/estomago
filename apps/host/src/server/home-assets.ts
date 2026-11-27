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
    versionedHomeImage(`cat-nav/v2/${name}.svg`, 'image/svg+xml'),
    versionedHomeImage(`cat-nav/v2/${name}-still.svg`, 'image/svg+xml'),
  ]),
  ...['spring', 'summer', 'autumn', 'winter', 'autumn-peek', 'season-poses', 'walk-cycle', 'rolling', 'characters'].map(name =>
    versionedHomeImage(`seasons/v2/${name}.svg`, 'image/svg+xml')),
  ...['desktop-panorama-autumn-room', 'autumn-peek', 'season-poses', 'walk-cycle', 'rolling', 'characters'].map(name =>
    versionedHomeImage(`seasons/v1/${name}.webp`, 'image/webp')),
  ["/home/calendar.html", { file: "home/calendar.html", type: "text/html; charset=utf-8", cache: "no-cache" }],
  ["/home/calendar.js", { file: "home/calendar.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/feature.html", { file: "home/feature.html", type: "text/html; charset=utf-8", cache: "no-cache" }],
  ["/home/position-editor.css", { file: "home/position-editor.css", type: "text/css; charset=utf-8", cache: "no-cache" }],
  ["/home/position-editor.js", { file: "home/position-editor.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/seasons.css", { file: "home/seasons.css", type: "text/css; charset=utf-8", cache: "no-cache" }],
  ["/home/seasons.js", { file: "home/seasons.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/assets/seasons/desktop-panorama-autumn-room.png", { file: "home/assets/seasons/desktop-panorama-autumn-room.png", type: "image/png", cache: "no-cache" }],
  ["/home/assets/seasons/autumn-peek.png", { file: "home/assets/seasons/autumn-peek.png", type: "image/png", cache: "no-cache" }],
  ["/home/assets/seasons/season-poses.png", { file: "home/assets/seasons/season-poses.png", type: "image/png", cache: "no-cache" }],
  ["/home/assets/seasons/walk-cycle.png", { file: "home/assets/seasons/walk-cycle.png", type: "image/png", cache: "no-cache" }],
  ["/home/assets/seasons/rolling.png", { file: "home/assets/seasons/rolling.png", type: "image/png", cache: "no-cache" }],
  ["/home/assets/seasons/characters.png", { file: "home/assets/seasons/characters.png", type: "image/png", cache: "no-cache" }],
  [
    "/home/app.css",
    {
      "file": "home/app.css",
      "type": "text/css; charset=utf-8",
      "cache": "no-cache"
    }
  ],
  [
    "/home/app.js",
    {
      "file": "home/app.js",
      "type": "text/javascript; charset=utf-8",
      "cache": "no-cache"
    }
  ],
  [
    "/home/assets/fonts/shadow-quote.svg",
    {
      "file": "home/assets/fonts/shadow-quote.svg",
      "type": "image/svg+xml",
      "cache": "no-cache"
    }
  ],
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
