const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'juno-stage-pwa');
const distHtmlPath = path.join(distDir, 'index.html');
const swPath = path.join(distDir, 'sw.js');
const zipPath = path.join(rootDir, 'juno-stage-pwa.zip');

const EXPECTED_VERSION = 'v18';
const EXPECTED_SW_CACHE = 'juno-stage-v18';
const EXPECTED_ZIP_FILES = [
  'icon-192.png',
  'icon-512.png',
  'index.html',
  'manifest.webmanifest',
  'sw.js',
];

function parseZipEntries(zipBuf) {
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert(eocdOffset >= 0, 'ZIP sem assinatura EOCD');

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const centralOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let cursor = centralOffset;

  for (let i = 0; i < totalEntries; i++) {
    assert.strictEqual(zipBuf.readUInt32LE(cursor), 0x02014b50, 'Central header invalido');
    const method = zipBuf.readUInt16LE(cursor + 10);
    const compSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localOffset = zipBuf.readUInt32LE(cursor + 42);
    const name = zipBuf.slice(cursor + 46, cursor + 46 + nameLen).toString('utf8');

    assert.strictEqual(zipBuf.readUInt32LE(localOffset), 0x04034b50, `Local header invalido para ${name}`);
    const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const payload = zipBuf.slice(dataStart, dataStart + compSize);
    const raw = method === 8 ? zlib.inflateRawSync(payload) : payload;
    assert.strictEqual(raw.length, uncompSize, `Tamanho descompactado divergente em ${name}`);

    entries.push({ name, raw });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

function createFakeDom(legacyLocalData) {
  const elements = new Map();
  const listeners = { window: {}, document: {} };

  function makeEl(id, extra = {}) {
    const classes = new Set(extra.classes || []);
    const el = {
      id,
      tagName: extra.tagName || 'DIV',
      textContent: '',
      innerHTML: '',
      value: '',
      checked: false,
      className: '',
      style: {},
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        contains: (c) => classes.has(c),
      },
      blur: () => { el.blurred = true; },
      addEventListener: () => {},
      remove: () => {},
      appendChild: () => {},
      setAttribute: () => {},
    };
    elements.set(id, el);
    return el;
  }

  makeEl('screen-live', { classes: [] });
  makeEl('pedal-modal', { classes: ['hidden'] });
  makeEl('key-display-prevScene');
  makeEl('key-display-nextScene');
  makeEl('key-display-nextSong');
  makeEl('key-display-panic');
  makeEl('btn-learn-prevScene', { tagName: 'BUTTON' });
  makeEl('btn-learn-nextScene', { tagName: 'BUTTON' });
  makeEl('btn-learn-nextSong', { tagName: 'BUTTON' });
  makeEl('btn-learn-panic', { tagName: 'BUTTON' });
  makeEl('cc-display-nextScene');
  makeEl('cc-display-prevScene');
  makeEl('btn-learn-cc-nextScene', { tagName: 'BUTTON' });
  makeEl('btn-learn-cc-prevScene', { tagName: 'BUTTON' });
  makeEl('pedal-cc-invert');
  makeEl('auto-advance-song-toggle');
  makeEl('toast-container');
  makeEl('live-last-midi-log');
  makeEl('bench-log');

  let openModalCount = 0;
  let nowMs = 1000;
  const storage = new Map();
  if (legacyLocalData) {
    storage.set('juno_stage_live_data_v1', JSON.stringify(legacyLocalData));
  }

  const fakeDocument = {
    activeElement: { tagName: 'BODY', blur: () => {} },
    documentElement: { outerHTML: '<html></html>' },
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel === '[id$="-modal"]:not(.hidden)') {
        const modal = elements.get('pedal-modal');
        return (!modal.classList.contains('hidden') || openModalCount > 0) ? modal : null;
      }
      return null;
    },
    createElement: () => makeEl('tmp-' + Math.random()),
    body: { appendChild: () => {} },
    addEventListener: (ev, fn) => {
      listeners.document[ev] = listeners.document[ev] || [];
      listeners.document[ev].push(fn);
    },
    visibilityState: 'visible',
  };

  const fakeWindow = {
    localStorage: {
      getItem: (k) => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v)),
    },
    addEventListener: (ev, fn) => {
      listeners.window[ev] = listeners.window[ev] || [];
      listeners.window[ev].push(fn);
    },
  };

  return {
    elements,
    listeners,
    storage,
    setOpenModalFlag: (v) => { openModalCount = v ? 1 : 0; },
    advanceTime: (ms) => { nowMs += ms; },
    context: {
      window: fakeWindow,
      document: fakeDocument,
      localStorage: fakeWindow.localStorage,
      navigator: { vibrate: () => {} },
      location: { protocol: 'file:', reload: () => {} },
      console,
      setTimeout: () => 1,
      clearTimeout: () => {},
      Date: class extends Date {
        static now() { return nowMs; }
      },
      FileReader: class {},
      Blob: class {},
      URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
      alert: () => {},
      confirm: () => true,
    },
  };
}

function testBuildArtifacts() {
  const html = fs.readFileSync(distHtmlPath, 'utf8');
  const sw = fs.readFileSync(swPath, 'utf8');

  assert(!html.includes('<!-- TW_BUILD -->'), 'Marcador <!-- TW_BUILD --> nao foi substituido em juno-stage-pwa/index.html');
  const twMatch = html.match(/<style id="tw-build">([\s\S]*?)<\/style>/);
  assert(twMatch && twMatch[1].length > 5000, 'Tag <style id="tw-build"> ausente ou vazia');

  assert(html.includes(`<span class="jh-ver" title="Versão do app">${EXPECTED_VERSION}</span>`), `Cabecalho nao exibe ${EXPECTED_VERSION}`);
  assert(sw.includes(`const V = '${EXPECTED_SW_CACHE}';`), `sw.js nao usa cache ${EXPECTED_SW_CACHE}`);

  for (const id of ['key-display-prevScene', 'key-display-nextScene', 'key-display-nextSong', 'key-display-panic', 'btn-learn-panic']) {
    assert(html.includes(`id="${id}"`), `Elemento #${id} ausente no HTML`);
  }

  const scriptMatches = html.match(/<script>([\s\S]*?)<\/script>/g);
  assert(scriptMatches && scriptMatches.length === 1, 'Esperado exatamente 1 bloco <script> inline');
  const scriptCode = scriptMatches[0].replace(/^<script>/, '').replace(/<\/script>$/, '');
  new Function(scriptCode);

  const zipBuf = fs.readFileSync(zipPath);
  const entries = parseZipEntries(zipBuf);
  assert.strictEqual(entries.length, EXPECTED_ZIP_FILES.length, 'Quantidade de arquivos no ZIP divergente');

  for (const fileName of EXPECTED_ZIP_FILES) {
    const entry = entries.find(e => e.name === `juno-stage-pwa/${fileName}`);
    assert(entry, `Entrada juno-stage-pwa/${fileName} ausente no ZIP`);
    const diskBytes = fs.readFileSync(path.join(distDir, fileName));
    assert(Buffer.compare(entry.raw, diskBytes) === 0, `Conteudo de ${fileName} no ZIP difere do arquivo em disco`);
  }

  return scriptCode;
}

function testPedalBehavior(scriptCode) {
  const legacyV17 = {
    setlists: [
      {
        id: 'sl-1',
        name: 'Show Teste',
        songs: [
          {
            id: 'song-1',
            title: 'Musica 1',
            scenes: [
              { id: 'sc-1', name: 'Cena 1', midiCommands: [] },
              { id: 'sc-2', name: 'Cena 2', midiCommands: [] },
            ],
          },
          {
            id: 'song-2',
            title: 'Musica 2',
            scenes: [
              { id: 'sc-3', name: 'Cena 1 M2', midiCommands: [] },
            ],
          },
        ],
      },
    ],
    activeSetlistId: 'sl-1',
    activeSongId: 'song-1',
    activeSceneIndex: 0,
    settings: {
      autoAdvanceSong: true,
      pedalKeys: {
        nextScene: ['PageDown', 'ArrowRight', ' '],
        prevScene: ['PageUp', 'ArrowLeft'],
        nextSong: ['ArrowDown'],
      },
    },
  };

  const env = createFakeDom(legacyV17);
  const ctx = vm.createContext(env.context);
  ctx.globalThis = ctx;
  ctx.window.document = env.context.document;
  vm.runInContext(scriptCode, ctx);

  // Simula DOMContentLoaded
  ctx.loadStorage();
  const migratedKeys = ctx.ensurePedalKeys();
  assert.deepStrictEqual(Array.from(migratedKeys.panic), ['Escape'], 'Migracao v17 deve preencher panic com Escape');
  assert.deepStrictEqual(Array.from(migratedKeys.nextScene), ['PageDown', 'ArrowRight', ' '], 'Migracao v17 deve preservar nextScene');

  const calls = { prevScene: 0, nextScene: 0, nextSong: 0, panicAll: 0 };
  vm.runInContext(`
    const __origPrevScene = prevScene;
    const __origNextScene = nextScene;
    const __origNextSong = nextSong;
    const __origPanicAll = panicAll;
    prevScene = () => { __calls.prevScene++; };
    nextScene = () => { __calls.nextScene++; };
    nextSong = () => { __calls.nextSong++; };
    panicAll = () => { __calls.panicAll++; };
  `, Object.assign(ctx, { __calls: calls }));

  const keydown = env.listeners.window.keydown[0];
  const makeEvent = (key, extra = {}) => ({
    key,
    repeat: !!extra.repeat,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  });

  // Disparo normal dos 4 botoes no modo Ao Vivo
  keydown(makeEvent('PageUp'));
  env.advanceTime(200);
  keydown(makeEvent('PageDown'));
  env.advanceTime(200);
  keydown(makeEvent('ArrowDown'));
  env.advanceTime(200);
  keydown(makeEvent('Escape'));
  assert.deepStrictEqual(calls, { prevScene: 1, nextScene: 1, nextSong: 1, panicAll: 1 }, 'Todos os 4 botoes devem disparar suas acoes');

  // e.repeat = true deve ser ignorado
  env.advanceTime(200);
  keydown(makeEvent('PageDown', { repeat: true }));
  assert.strictEqual(calls.nextScene, 1, 'Evento keydown com repeat=true deve ser ignorado');

  // Modal aberto deve bloquear atalhos
  env.advanceTime(200);
  env.elements.get('pedal-modal').classList.remove('hidden');
  keydown(makeEvent('Escape'));
  assert.strictEqual(calls.panicAll, 1, 'Atalho deve ser ignorado quando um modal esta aberto');
  env.elements.get('pedal-modal').classList.add('hidden');

  // Fora da tela Ao Vivo deve bloquear atalhos
  env.advanceTime(200);
  env.elements.get('screen-live').classList.add('hidden');
  keydown(makeEvent('PageDown'));
  assert.strictEqual(calls.nextScene, 1, 'Atalho deve ser ignorado fora da tela Ao Vivo');
  env.elements.get('screen-live').classList.remove('hidden');

  // closeModal limpa learningAction e learningCC
  ctx.startCCLearn('nextScene');
  assert.strictEqual(vm.runInContext('learningCC', ctx), 'nextScene');
  ctx.closeModal('pedal-modal');
  assert.strictEqual(vm.runInContext('learningAction', ctx), null, 'closeModal deve limpar learningAction');
  assert.strictEqual(vm.runInContext('learningCC', ctx), null, 'closeModal deve limpar learningCC');

  // startKeyLearn('panic') aprende nova tecla e ignora tecla modificadora isolada
  ctx.openModal('pedal-modal');
  ctx.startKeyLearn('panic');
  keydown(makeEvent('Shift'));
  assert.strictEqual(vm.runInContext('learningAction', ctx), 'panic', 'Tecla modificadora isolada nao deve encerrar aprendizado');
  keydown(makeEvent('F9'));
  assert.strictEqual(vm.runInContext('learningAction', ctx), null, 'Apos aprender tecla, learningAction deve zerar');
  assert.deepStrictEqual(Array.from(vm.runInContext('appData.settings.pedalKeys.panic', ctx)), ['F9'], 'Nova tecla aprendida para panic deve ser F9');
  assert.strictEqual(env.elements.get('key-display-panic').textContent, 'F9');
  ctx.closeModal('pedal-modal');

  // Disparo com a nova tecla aprendida F9
  env.advanceTime(200);
  keydown(makeEvent('F9'));
  assert.strictEqual(calls.panicAll, 2, 'Tecla aprendida F9 deve acionar panicAll');
}

function main() {
  const scriptCode = testBuildArtifacts();
  testPedalBehavior(scriptCode);
  console.log('verify OK: build v18, zip (5 arquivos), sintaxe JS, migracao v17->v18 e 4 botoes do pedal validados.');
}

main();
