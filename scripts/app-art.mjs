// Draws the app icon and start picture of the phone apps from the swallow in the app's own scenery.
// Run it again only when the drawing changes: node --experimental-strip-types scripts/app-art.mjs
import { writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { swallow } from '../src/components/app/scenery/art.ts';

const android = 'android/app/src/main/res';
const ios = 'ios/App/App/Assets.xcassets';
const hills = [
  ['M0 404C90 340 180 340 270 376S420 408 512 340V512H0Z', '#94c98c'],
  ['M0 452C110 408 220 412 320 434S460 442 512 414V512H0Z', '#73b67f'],
];
const sun = '<circle cx="372" cy="150" r="58" fill="#ffc94d"/>';
const sky = '<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#8ccfec"/><stop offset=".55" stop-color="#d9ede9"/><stop offset=".8" stop-color="#f3e6cb"/></linearGradient></defs><rect width="512" height="512" fill="url(#s)"/>';
const scene = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${sky}${sun}${hills.map(([d, fill]) => `<path d="${d}" fill="${fill}"/>`).join('')}<g transform="translate(99 172) scale(3.1)">${swallow()}</g></svg>`;

/** Android draws vectors itself, so its icon needs no pictures in many sizes. */
const shapes = [...swallow().matchAll(/<(path|circle) ([^>]*)\/>/g)].map(([, kind, text]) => {
  const at = Object.fromEntries([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
  const r = Number(at.r);
  return { fill: at.fill, d: kind === 'path' ? at.d : `M${at.cx - r} ${at.cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z` };
});
const color = value => value.length === 4 ? `#${[...value.slice(1)].map(part => part + part).join('')}` : value;
const path = ({ d, fill }) => `<path android:pathData="${d}" android:fillColor="${color(fill)}"/>`;
const vector = (size, content) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Drawn by scripts/app-art.mjs -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp" android:height="108dp" android:viewportWidth="${size}" android:viewportHeight="${size}">
${content}
</vector>
`;
// Launchers cut the icon to a circle that is 66 of 108 wide, so the swallow stays inside it.
const bird = shapes.map(path).join('\n    ');
const placed = `<group android:translateX="24.5" android:translateY="35" android:scaleX=".58" android:scaleY=".58">\n    ${bird}\n</group>`;
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
await writeFile(`${android}/drawable/ic_launcher_foreground.xml`, vector(108, placed));
await writeFile(`${android}/drawable/ic_launcher_background.xml`, vector(512, `<path android:pathData="M0 0H512V512H0Z">
    <aapt:attr name="android:fillColor"><gradient android:type="linear" android:startX="0" android:startY="0" android:endX="0" android:endY="512">
        <item android:offset="0" android:color="#8ccfec"/><item android:offset=".55" android:color="#d9ede9"/><item android:offset=".8" android:color="#f3e6cb"/>
    </gradient></aapt:attr>
</path>
${path({ d: circle(330, 178, 40), fill: '#ffc94d' })}
${hills.map(([d, fill]) => path({ d, fill })).join('\n')}`));
// One colour, for phones that tint all icons alike. The eye and cheek would only be blots.
await writeFile(`${android}/drawable/ic_launcher_monochrome.xml`, vector(108, placed.replace(bird, shapes.slice(0, 3).concat(shapes.at(-1)).map(shape => path({ ...shape, fill: '#000000' })).join('\n    '))));

const browser = await chromium.launch();
const page = await browser.newPage();
async function picture(file, size, round) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}body{background:none}svg{display:block;width:${size}px;height:${size}px;${round ? `border-radius:${size * .238}px` : ''}}</style>${scene}`);
  await page.screenshot({ path: file, omitBackground: round });
}
await picture(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`, 1024, false);
for (const scale of [1, 2, 3]) await picture(`${ios}/Splash.imageset/splash@${scale}x.png`, 84 * scale, true);
await browser.close();
