// Render the site's original hand cels and red-thread camera timeline for AVPlayer.
// From the repo root: node apps/ios/maintenance/render-welcome.cjs  (requires ffmpeg).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const source = path.resolve(__dirname, '../../web/src/login');
const output = path.resolve(__dirname, '../Estomago');
const width = 860, height = 1864, scale = 2, fps = 30;

async function render() {
  const context = vm.createContext({ window: {}, require });
  for (const file of ['cord.js', 'scene.js', 'journey.js']) {
    vm.runInContext(fs.readFileSync(path.join(source, file), 'utf8'), context, { filename: file });
  }
  const journey = context.window.PinkyJourney;
  const sheet = await loadImage(path.join(source, 'assets/pinky-cels-original.png'));
  const lettering = await loadImage(path.join(source, 'assets/welcome-original-lettering.svg'));
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
  const dest = path.join(output, 'Welcome.mp4');
  const encoder = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo',
    '-pix_fmt', 'rgba', '-s:v', width+'x'+height, '-r', String(fps), '-i', '-',
    '-an', '-c:v', 'libx264', '-threads', '3', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', dest+'.tmp.mp4'], {stdio:['pipe','ignore','inherit']});
  const finished = once(encoder, 'close');
  for (let frame = 0; frame < Math.ceil(journey.duration * fps); frame++) {
    const time = frame / fps;
    const state = journey.render(ctx, sheet, width, height, time, scale);
    if (frame === 125) fs.writeFileSync(path.join(output, 'WelcomeStill.jpg'), canvas.toBuffer('image/jpeg', 90));
    if (state.form > 0) {
      const w = Math.min(230 * scale, state.frame.width - 68 * scale);
      const h = w * 161 / 376;
      const centerY = height + state.frame.top - state.camera + state.frame.height / 2;
      const t = Math.min(1, Math.max(0, (time - journey.timing.form) / .65));
      ctx.save(); ctx.globalAlpha = state.form * t * t * (3 - 2 * t);
      ctx.drawImage(lettering, (width-w)/2, centerY-h/2, w, h); ctx.restore();
    }
    if (!encoder.stdin.write(Buffer.from(ctx.getImageData(0,0,width,height).data.buffer))) {
      await once(encoder.stdin, 'drain');
    }
  }
  encoder.stdin.end();
  if ((await finished)[0] !== 0) throw Error('ffmpeg failed');
  fs.renameSync(dest+'.tmp.mp4', dest);
}
render().catch(error => { console.error(error); process.exitCode = 1; });
