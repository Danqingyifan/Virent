import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [vpkArg, viewerArg, outputArg, toolsArg] = process.argv.slice(2);
if (!vpkArg || !viewerArg || !outputArg || !toolsArg) {
  console.error('Usage: node scripts/build-valve-catalog.mjs <pak01_dir.vpk> <Source2Viewer-CLI> <output.sqlite> <sharp-install-directory>');
  process.exit(1);
}
const vpk = resolve(vpkArg);
const viewer = resolve(viewerArg);
const output = resolve(outputArg);
const sharp = createRequire(resolve(toolsArg, 'package.json'))('sharp');
if (existsSync(output)) throw new Error('Choose a new output file.');
const manifest = readFileSync(resolve(dirname(vpk), '../../../../appmanifest_730.acf'), 'utf8');
const build = /"buildid"\s+"(\d+)"/.exec(manifest)?.[1];
if (!build) throw new Error('App 730 build ID not found in the Steam library.');

function parseKeyValues(contents) {
  const tokens = contents.replace(/^\uFEFF/, '').match(/\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|[{}]|[^\s{}"]+/g) ?? [];
  let pos = 0;
  const next = () => {
    while (tokens[pos]?.startsWith('//')) pos += 1;
    return tokens[pos++];
  };
  const unquote = (token) => token.startsWith('"')
    ? token.slice(1, -1).replace(/\\(["\\])/g, '$1')
    : token;
  function read(object) {
    for (let key = next(); key && key !== '}'; key = next()) {
      key = unquote(key);
      const value = next();
      if (!value) throw new Error('Incomplete Valve KeyValues file.');
      if (value === '{') {
        // Valve extends sections such as paint_kits many times in the same file.
        object[key] = read(typeof object[key] === 'object' ? object[key] : Object.create(null));
      } else {
        object[key] = unquote(value);
      }
    }
    return object;
  }
  return read(Object.create(null));
}

const work = mkdtempSync(join(tmpdir(), 'csinvestment-valve-build-'));
const dump = (args) => execFileSync(viewer, ['-i', vpk, ...args], {
  encoding: 'utf8', maxBuffer: 12 * 1024 * 1024, windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const readKv = (file) => parseKeyValues(readFileSync(join(work, file), 'utf8'));

try {
  dump(['-o', work, '-f', 'scripts/items/items_game.txt,resource/csgo_english.txt,resource/csgo_schinese.txt']);
  const schema = readKv('scripts/items/items_game.txt').items_game;
  const languages = ['english', 'schinese'].map((language) => {
    const tokens = readKv(`resource/csgo_${language}.txt`).lang.Tokens;
    return new Map(Object.entries(tokens).map(([key, value]) => [key.toLowerCase(), value]));
  });
  const translate = (lang, token) => typeof token === 'string'
    ? languages[lang].get(token.replace(/^#/, '').toLowerCase()) ?? ''
    : '';
  const imagePaths = new Map(dump(['--vpk_list', '-f', 'panorama/images/econ/'])
    .split(/\r?\n/)
    .flatMap((line) => {
      const path = /^(panorama\/images\/econ\/\S+)_png\.vtex_c\s/.exec(line);
      return path ? [[path[1].replace('panorama/images/', ''), path[1] + '_png.vtex_c']] : [];
    }));

  function inherited(item, field) {
    if (item[field] !== undefined) return item[field];
    for (const prefab of (item.prefab ?? '').split(' ')) {
      if (!schema.prefabs[prefab]) continue;
      const value = inherited(schema.prefabs[prefab], field);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  const items = new Map();
  function add(en, zh, imageKey, preference = 0) {
    const source = imagePaths.get(imageKey);
    if (!en || !source || (items.get(en)?.preference ?? -1) >= preference) return;
    items.set(en, { en, zh: zh || en, source, preference });
  }

  const paintable = [];
  for (const item of Object.values(schema.items)) {
    if (typeof item !== 'object' || !item.name) continue;
    const token = inherited(item, 'item_name');
    const en = translate(0, token);
    const zh = translate(1, token);
    if (!en) continue;
    const starred = inherited(item, 'item_quality') === 'unusual'
      || /(?:melee_unusual|hands_paintable)/.test(item.prefab ?? '');
    const displayNames = [starred ? `★ ${en}` : en, zh && (starred ? `${zh}（★）` : zh)];
    add(...displayNames, inherited(item, 'image_inventory'));
    paintable.push({ name: item.name, displayNames });
  }

  const paintByName = new Map(Object.values(schema.paint_kits).map((paint) => [paint.name, paint]));
  paintable.sort((a, b) => b.name.length - a.name.length);
  for (const imageKey of imagePaths.keys()) {
    const skin = /^econ\/default_generated\/(.+)_light$/.exec(imageKey)?.[1];
    if (!skin) continue;
    const model = paintable.find((candidate) => skin.startsWith(candidate.name + '_'));
    const paint = model && paintByName.get(skin.slice(model.name.length + 1));
    if (!paint) continue;
    const finishEn = translate(0, paint.description_tag);
    const finishZh = translate(1, paint.description_tag);
    if (!finishEn) continue;
    const [en, zh] = model.displayNames;
    add(`${en} | ${finishEn}`, zh && finishZh ? `${zh} | ${finishZh}` : '', imageKey,
      paint.use_legacy_model === '1' ? 0 : 1);
  }

  for (const sticker of Object.values(schema.sticker_kits)) {
    const material = sticker.sticker_material;
    if (typeof material !== 'string') continue;
    const en = translate(0, sticker.item_name);
    const zh = translate(1, sticker.item_name);
    if (!en) continue;
    if (material.startsWith('patches/')) {
      add(`Patch | ${en}`, zh && `布章 | ${zh}`, `econ/${material}`);
    } else {
      add(`Sticker | ${en}`, zh && `印花 | ${zh}`, `econ/stickers/${material}`);
    }
  }
  for (const music of Object.values(schema.music_definitions)) {
    const en = translate(0, music.loc_name);
    const zh = translate(1, music.loc_name);
    if (en) add(`Music Kit | ${en}`, zh && `音乐盒 | ${zh}`, music.image_inventory);
  }
  for (const charm of Object.values(schema.keychain_definitions ?? {})) {
    const en = translate(0, charm.loc_name);
    const zh = translate(1, charm.loc_name);
    if (en) add(`Charm | ${en}`, zh && `挂件 | ${zh}`, charm.image_inventory);
  }

  console.log(`Valve CS2 build ${build}: ${items.size} catalog entries matched to game images.`);
  const sources = [...new Set([...items.values()].map((item) => item.source))];
  for (let index = 0; index < sources.length; index += 120) {
    const batch = sources.slice(index, index + 120);
    dump(['-d', '-o', work, '-f', batch.join(',')]);
  }

  const database = new DatabaseSync(output);
  try {
    database.exec(`
      PRAGMA application_id = 1129535043;
      PRAGMA user_version = 1;
      CREATE TABLE catalog_metadata (build_id TEXT NOT NULL);
      CREATE TABLE catalog_image (id INTEGER PRIMARY KEY, png BLOB NOT NULL);
      CREATE TABLE catalog_item (name_en TEXT PRIMARY KEY, name_zh TEXT NOT NULL, image_id INTEGER NOT NULL REFERENCES catalog_image(id));
      BEGIN;
    `);
    database.prepare('INSERT INTO catalog_metadata VALUES (?)').run(build);
    const insertImage = database.prepare('INSERT INTO catalog_image (png) VALUES (?)');
    const insertItem = database.prepare('INSERT INTO catalog_item VALUES (?, ?, ?)');
    const imageIdBySource = new Map();
    for (let index = 0; index < sources.length; index += 32) {
      const batch = sources.slice(index, index + 32);
      const thumbnails = await Promise.all(batch.map((source) => (
        sharp(join(work, source.replace(/\.vtex_c$/, '.png')))
          .resize({ width: 160, height: 120, fit: 'inside', withoutEnlargement: true })
          .png({ palette: true, colours: 96, effort: 3, compressionLevel: 8 })
          .toBuffer()
      )));
      for (const [offset, thumbnail] of thumbnails.entries()) {
        imageIdBySource.set(batch[offset], insertImage.run(thumbnail).lastInsertRowid);
      }
    }
    for (const { en, zh, source } of items.values()) {
      insertItem.run(en, zh, imageIdBySource.get(source));
    }
    database.exec('COMMIT');
    console.log(`Wrote ${items.size} rows and ${imageIdBySource.size} thumbnails to ${output}`);
  } finally {
    database.close();
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
