// reference/real_cave.* 의 블록 이름을 재료 9가지로 줄여 화면에 넣을 자료(src/real.json)를 만든다.
import fs from 'node:fs'; import zlib from 'node:zlib';
const dir = new URL('../', import.meta.url), J = JSON.parse(fs.readFileSync(new URL('reference/real_cave.json', dir)));
const raw = zlib.gunzipSync(fs.readFileSync(new URL('reference/real_cave.u16.gz', dir))), A = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
const soft = new Set(['air','cave_air','vine','short_grass','glow_lichen','rail','sugar_cane','cobweb','leaf_litter','dandelion','poppy','bush','wall_torch','lilac','rose_bush','lily_of_the_valley','red_candle']);
const water = new Set(['water','kelp','kelp_plant','seagrass','tall_seagrass','bubble_column']);
const cls = n => soft.has(n) ? 0 : water.has(n) ? 2 : n === 'lava' ? 3 : n.endsWith('leaves') ? 4 : n.endsWith('_ore') ? 8
  : ['dirt','grass_block','sand','gravel','clay','dirt_path','sandstone'].includes(n) ? 5
  : ['deepslate','tuff','smooth_basalt','magma_block'].includes(n) ? 6 : ['?','stone','diorite','granite','andesite','calcite','amethyst_block','budding_amethyst'].includes(n) ? 1 : 7;
const map = J.names.map(cls), out = new Uint8Array(A.length); let unknown = 0;
for (let i = 0; i < A.length; i++) { out[i] = map[A[i]]; if (!A[i]) unknown++; }
const dim = [J.x, J.y, J.z].map(([a, b]) => b - a + 1);
if (dim[0] * dim[1] * dim[2] !== A.length) throw new Error('칸 수가 맞지 않음');
fs.writeFileSync(new URL('src/real.json', dir), JSON.stringify({ dim, origin: [J.x[0], J.y[0], J.z[0]], room: J.room, cave_end: J.cave_end, surface_entrance: J.surface_entrance, gz: zlib.gzipSync(out, { level: 9 }).toString('base64') }));
console.log('칸', A.length, dim, '모르는 칸', unknown, 'KB', Math.round(fs.statSync(new URL('src/real.json', dir)).size / 1024));
