// src/ 의 조각을 index.html 하나로 묶는다:  node build.mjs
import fs from 'node:fs'; const R = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const app = R('src/app.js').replace('/*REAL*/null', () => R('src/real.json'));
const out = R('src/template.html').replace('/*CSS*/', () => R('src/style.css')).replace('/*ENGINE*/', () => R('src/engine.js')).replace('/*VIEW*/', () => R('src/view3d.js')).replace('/*APP*/', () => app);
fs.writeFileSync(new URL('index.html', import.meta.url), out); console.log('index.html', Math.round(out.length / 1024) + 'KB');
