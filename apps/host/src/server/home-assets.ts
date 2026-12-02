// Public homepage assets only; no user files or state-directory traversal.
type HomeFile = [string, { file: string; type: string; cache: string }];

function versionedHomeImage(name: string, type: string): HomeFile {
  const file = 'home/assets/' + name;
  return ['/' + file, { file, type, cache: 'private, max-age=31536000, immutable' }];
}

export const HOME_STATIC_FILES: HomeFile[] = [
  ...['accessories', 'april-design', 'arrangement', 'art', 'calendar', 'calendar-entries', 'date-ink', 'date-outlines', 'ground-cover', 'grove', 'halloween', 'halloween-plates', 'main', 'miniature-layout', 'miniatures', 'painted-relief', 'paper', 'park', 'park-plates', 'reindeer-relief', 'seasonal-accents', 'seasons', 'snowfield', 'spring-spans', 'winter', 'winter-plates', 'woodland'].map((name): HomeFile => {
    const file = `home/grove/${name}.js`;
    return ['/' + file, { file, type: 'text/javascript; charset=utf-8', cache: 'no-cache' }];
  }),
  ...['fairground-portrait', 'fairground-wide', 'first-snow-portrait', 'first-snow-wide', 'halloween-portrait', 'halloween-wide', 'watercolor-portrait', 'watercolor-wide', 'spring-bridge', 'spring-fence-5', 'spring-fence-29',
      'span-park-train-v2', 'span-coaster-v2', 'span-witch-broom-v2', 'span-pumpkin-walk-v2', 'span-reindeer-sleigh-v2', 'span-snow-village-v2',
      'span-park-train-v3', 'span-coaster-v3', 'span-pumpkin-walk-v3', 'span-snow-village-v3'].map((name): HomeFile => {
    const file = `home/grove/v1/${name}.svg`;
    return ['/' + file, { file, type: 'image/svg+xml', cache: 'private, max-age=31536000, immutable' }];
  }),
  ...['three.core.min', 'three.module.min'].map((name): HomeFile => {
    const file = `home/grove/v1/${name}.js`;
    return ['/' + file, { file, type: 'text/javascript; charset=utf-8', cache: 'private, max-age=31536000, immutable' }];
  }),
  ...['CalendarBrush', 'CalendarInk', 'CalendarRound'].map((name): HomeFile => {
    const file = `home/grove/v1/${name}.ttf`;
    return ['/' + file, { file, type: 'font/ttf', cache: 'private, max-age=31536000, immutable' }];
  }),
  ...['FONT-LICENSE', 'THREE-LICENSE'].map((name): HomeFile => {
    const file = `home/grove/v1/${name}.txt`;
    return ['/' + file, { file, type: 'text/plain; charset=utf-8', cache: 'private, max-age=31536000, immutable' }];
  }),
  ['/home/grove/spring.css', { file: 'home/grove/spring.css', type: 'text/css; charset=utf-8', cache: 'no-cache' }],
  ['/home/calendar-records.html', { file: 'home/calendar-records.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ...['chat', 'calendar', 'operation', 'universe', 'constellation', 'antinomy', 'wishing', 'daily', 'oido', 'cinema', 'else', 'engine'].flatMap(name => [
    versionedHomeImage(`cat-nav/v1/${name}.svg`, 'image/svg+xml'),
    versionedHomeImage(`cat-nav/v1/${name}.webp`, 'image/webp'),
  ]),
  ...['desktop-panorama-autumn-room', 'autumn-peek', 'season-poses', 'walk-cycle', 'rolling', 'characters'].map(name =>
    versionedHomeImage(`seasons/v1/${name}.webp`, 'image/webp')),
  ["/home/calendar.html", { file: "home/calendar.html", type: "text/html; charset=utf-8", cache: "no-cache" }],
  ["/home/calendar.js", { file: "home/calendar.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ["/home/diary-notebook.js", { file: "home/diary-notebook.js", type: "text/javascript; charset=utf-8", cache: "no-cache" }],
  ...['diary-receipts.mjs', 'diary-receipts.json', 'diary-operations.mjs'].map((name): HomeFile => [`/packages/contracts/src/${name}`, {
    file: `../../../packages/contracts/src/${name}`,
    type: name.endsWith('.json') ? 'application/json' : 'text/javascript; charset=utf-8', cache: 'no-cache',
  }]),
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
