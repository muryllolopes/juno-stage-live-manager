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

const EXPECTED_VERSION = 'v21';
const EXPECTED_SW_CACHE = 'juno-stage-v21';
const EXPECTED_ZIP_FILES = [
  'firebase-sync.js',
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
        toggle: (c, force) => {
          const shouldAdd = force !== undefined ? !!force : !classes.has(c);
          if (shouldAdd) classes.add(c); else classes.delete(c);
          return shouldAdd;
        },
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
  makeEl('screen-setlists', { classes: ['hidden'] });
  makeEl('setlists-grid');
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
  makeEl('live-midi-mon', { tagName: 'BUTTON' });
  makeEl('midi-led-out', { tagName: 'I', className: 'ls-led' });
  makeEl('midi-led-in', { tagName: 'I', className: 'ls-led' });
  makeEl('midi-status-dot');
  makeEl('midi-output-select', { tagName: 'SELECT' });
  makeEl('midi-input-select', { tagName: 'SELECT' });
  makeEl('android-ble-midi-box', { classes: ['hidden'] });
  makeEl('btn-header-settings', { tagName: 'BUTTON' });
  makeEl('header-settings-menu', { classes: ['hidden'] });
  makeEl('cloud-gear-dot', { classes: ['jh-dot', 'hidden'] });
  makeEl('cloud-menu-sub');
  makeEl('cloud-sync-modal', { classes: ['hidden'] });
  makeEl('cloud-status-badge');
  makeEl('cloud-status-text');
  makeEl('cloud-last-sync-text');
  makeEl('cloud-device-label');
  makeEl('cloud-auth-form');
  makeEl('cloud-account-box', { classes: ['hidden'] });
  makeEl('cloud-user-email');
  makeEl('cloud-autosync-toggle');
  makeEl('cloud-conflict-box', { classes: ['hidden'] });
  makeEl('cloud-conflict-local');
  makeEl('cloud-conflict-remote');
  makeEl('cloud-config-summary');
  makeEl('cloud-config-details');
  makeEl('cloud-config-input');
  makeEl('cloud-email');
  makeEl('cloud-password');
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

  for (const id of ['key-display-prevScene', 'key-display-nextScene', 'key-display-nextSong', 'key-display-panic', 'btn-learn-panic', 'midi-led-out', 'midi-led-in', 'btn-header-settings', 'header-settings-menu', 'cloud-sync-modal', 'cloud-gear-dot', 'cloud-menu-sub']) {
    assert(html.includes(`id="${id}"`), `Elemento #${id} ausente no HTML`);
  }
  assert(html.includes('onclick="showLastMidiMon()"'), 'Botao #live-midi-mon sem acao showLastMidiMon()');
  assert(html.includes('<script src="firebase-sync.js"></script>'), 'index.html deve carregar firebase-sync.js');
  assert(!html.includes('scale(1.35)'), 'pulse-bpm nao deve usar scale(1.35) no LED estilo Korg');
  assert(html.includes('<span>Ao Vivo</span>') && html.includes('SETLIST_ICONS.midi'), 'Rodape do card deve conter 4 icones e Ao Vivo');

  const headerMatch = html.match(/<header class="jh">[\s\S]*?<\/header>/);
  assert(headerMatch, 'Cabecalho .jh nao encontrado');
  const headerHtml = headerMatch[0];
  assert(!headerHtml.includes('toggleFullScreen('), 'Botao de tela cheia deve ser removido do cabecalho');
  for (const emoji of ['🕘', '🔌', '🦶', '⛶', '☁', '🔄', '⚠']) {
    assert(!headerHtml.includes(emoji), `Cabecalho nao deve conter emoji ${emoji}`);
  }
  for (const item of ['openCloudModal()', "openModal('usb-guide-modal')", "openModal('pedal-modal')", 'openHistory()']) {
    assert(headerHtml.includes(item), `Menu de configuracoes do cabecalho deve conter ${item}`);
  }
  const cloudModalMatch = html.match(/<div id="cloud-sync-modal"[\s\S]*?<script src="firebase-sync.js">/);
  assert(cloudModalMatch, 'Modal #cloud-sync-modal ausente');
  for (const emoji of ['☁', '🔄', '⚠', '✅', '❌', '🔐', '📥', '📤']) {
    assert(!cloudModalMatch[0].includes(emoji), `Modal de nuvem nao deve conter emoji ${emoji}`);
  }
  const liveMatch = html.match(/<section id="screen-live"[\s\S]*?<\/section>/);
  assert(liveMatch && !liveMatch[0].includes('🎚') && !liveMatch[0].includes('⏹'), 'Tela Ao Vivo nao deve usar emojis de mixer/panico');

  assert(sw.includes("'./firebase-sync.js'"), 'sw.js deve incluir ./firebase-sync.js no cache offline');

  const firebaseBundlePath = path.join(distDir, 'firebase-sync.js');
  assert(fs.existsSync(firebaseBundlePath), 'juno-stage-pwa/firebase-sync.js ausente');
  const firebaseBundle = fs.readFileSync(firebaseBundlePath, 'utf8');
  assert(firebaseBundle.length > 10000, 'Bundle firebase-sync.js parece vazio/incompleto');
  assert(firebaseBundle.length < 1024 * 1024, `Bundle firebase-sync.js excedeu 1 MB (${firebaseBundle.length} bytes)`);
  new Function(firebaseBundle);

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

  // Paridade e arquivos do projeto Android
  const androidMain = path.join(rootDir, 'android', 'app', 'src', 'main');
  const androidHtmlPath = path.join(androidMain, 'assets', 'www', 'index.html');
  const androidFirebasePath = path.join(androidMain, 'assets', 'www', 'firebase-sync.js');
  assert(fs.existsSync(androidHtmlPath), 'android/app/src/main/assets/www/index.html ausente');
  assert(fs.existsSync(androidFirebasePath), 'android/app/src/main/assets/www/firebase-sync.js ausente');
  assert.strictEqual(
    fs.readFileSync(androidHtmlPath, 'utf8'),
    html,
    'HTML em android/assets/www/index.html difere de juno-stage-pwa/index.html'
  );
  assert.strictEqual(
    Buffer.compare(fs.readFileSync(androidFirebasePath), fs.readFileSync(firebaseBundlePath)),
    0,
    'firebase-sync.js no Android difere de juno-stage-pwa/firebase-sync.js'
  );

  const manifestXml = fs.readFileSync(path.join(androidMain, 'AndroidManifest.xml'), 'utf8');
  assert(manifestXml.includes('android.permission.INTERNET'), 'AndroidManifest deve declarar INTERNET');
  assert(manifestXml.includes('android.permission.ACCESS_NETWORK_STATE'), 'AndroidManifest deve declarar ACCESS_NETWORK_STATE');

  const gradleText = fs.readFileSync(path.join(rootDir, 'android', 'app', 'build.gradle.kts'), 'utf8');
  assert(gradleText.includes('versionCode = 21'), 'build.gradle.kts deve usar versionCode = 21');
  assert(gradleText.includes('versionName = "1.21.0"'), 'build.gradle.kts deve usar versionName = "1.21.0"');

  const buildWf = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'build-android.yml'), 'utf8');
  assert(buildWf.includes('juno-stage-live-v21.apk'), 'build-android.yml deve gerar juno-stage-live-v21.apk');

  const pagesWfPath = path.join(rootDir, '.github', 'workflows', 'deploy-pages.yml');
  assert(fs.existsSync(pagesWfPath), '.github/workflows/deploy-pages.yml ausente');
  const pagesWf = fs.readFileSync(pagesWfPath, 'utf8');
  assert(pagesWf.includes('path: juno-stage-pwa'), 'deploy-pages.yml deve publicar juno-stage-pwa');

  const rulesPath = path.join(rootDir, 'firestore.rules');
  assert(fs.existsSync(rulesPath), 'firestore.rules ausente');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');
  assert(
    rulesText.includes('isAuthenticated() && request.auth.uid == userId') && rulesText.includes('isOwner(uid)'),
    'firestore.rules deve restringir acesso ao dono autenticado'
  );
  assert(rulesText.includes('payloadJson'), 'firestore.rules deve validar payloadJson');

  for (const rel of [
    'android/settings.gradle.kts',
    'android/build.gradle.kts',
    'android/app/build.gradle.kts',
    'android/app/src/main/AndroidManifest.xml',
    'android/app/src/main/java/com/junostage/livemanager/MainActivity.kt',
    'android/app/src/main/java/com/junostage/livemanager/JunoMidiBridge.kt',
    'android/app/src/main/java/com/junostage/livemanager/MidiMessageFramer.kt',
    'android/app/src/test/java/com/junostage/livemanager/MidiMessageFramerTest.kt',
    'android/app/src/main/res/mipmap-xhdpi/ic_launcher.png',
    'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
    '.github/workflows/build-android.yml',
    '.github/workflows/deploy-pages.yml',
    'firebase.json',
    'firestore.rules',
    'src/firebase-sync.js',
  ]) {
    assert(fs.existsSync(path.join(rootDir, rel)), `Arquivo obrigatorio ausente: ${rel}`);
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

  // LEDs do Monitor MIDI estilo Roland
  ctx.midiMonText('OUT', 'PC 1 · ch1');
  assert.strictEqual(env.elements.get('midi-led-out').className, 'ls-led tx', 'midiMonText(OUT) deve acender LED OUT com classe tx');
  ctx.midiMonText('IN', 'SysEx 14B');
  assert.strictEqual(env.elements.get('midi-led-in').className, 'ls-led rx', 'midiMonText(IN) deve acender LED IN com classe rx');
  ctx.midiMonText('ERR', 'sem resposta');
  assert.strictEqual(env.elements.get('midi-led-in').className, 'ls-led err', 'midiMonText(ERR) deve acender LED IN com classe err');
  ctx.renderMidiMon();
  assert(env.elements.get('live-midi-mon').title.includes('sem resposta'), 'renderMidiMon deve atualizar o tooltip com o historico');
  ctx.showLastMidiMon();

  // Menu de engrenagem no cabecalho
  ctx.toggleHeaderMenu();
  assert(!env.elements.get('header-settings-menu').classList.contains('hidden'), 'toggleHeaderMenu deve abrir o menu da engrenagem');
  ctx.closeHeaderMenu();
  assert(env.elements.get('header-settings-menu').classList.contains('hidden'), 'closeHeaderMenu deve fechar o menu da engrenagem');
}

async function testAndroidBridge(scriptCode) {
  const sentPackets = [];
  const savedFiles = [];
  let refreshCount = 0;
  let bleOpened = 0;
  let fullscreenToggled = 0;

  let portsPayload = {
    outputs: [{ id: 'out-1-0', name: 'Roland JUNO-STAGE', manufacturer: 'Roland' }],
    inputs: [{ id: 'in-1-0', name: 'Roland JUNO-STAGE', manufacturer: 'Roland' }],
  };

  const env = createFakeDom();
  const androidMidi = {
    getPortsJson: () => JSON.stringify(portsPayload),
    send: (portId, bytesJson) => sentPackets.push({ portId, bytes: JSON.parse(bytesJson) }),
    refresh: () => { refreshCount++; },
  };
  const androidApp = {
    saveJsonFile: (name, content) => savedFiles.push({ name, content }),
    toggleFullscreen: () => { fullscreenToggled++; },
    openBleMidi: () => { bleOpened++; },
  };

  env.context.window.AndroidMidi = androidMidi;
  env.context.window.AndroidApp = androidApp;
  env.context.AndroidMidi = androidMidi;
  env.context.AndroidApp = androidApp;

  const ctx = vm.createContext(env.context);
  ctx.globalThis = ctx;
  ctx.window.document = env.context.document;
  ctx.navigator = env.context.navigator;
  vm.runInContext(scriptCode, ctx);

  ctx.loadStorage();
  await ctx.initWebMIDI();
  assert(refreshCount >= 1, 'initWebMIDI no Android deve chamar AndroidMidi.refresh()');

  const access = vm.runInContext('midiAccess', ctx);
  assert(access && access.sysexEnabled === true, 'Polyfill Android MIDI deve habilitar sysexEnabled');
  assert.strictEqual(access.outputs.size, 1);
  assert.strictEqual(access.inputs.size, 1);

  const sysexMsg = [0xF0, 0x41, 0x10, 0x00, 0x00, 0x25, 0x12, 0x01, 0x00, 0x00, 0x00, 0x01, 0x7E, 0xF7];
  access.outputs.get('out-1-0').send(sysexMsg);
  assert.deepStrictEqual(sentPackets, [{ portId: 'out-1-0', bytes: sysexMsg }], 'Output send deve encaminhar SysEx completo para AndroidMidi.send');

  const received = [];
  const inPort = access.inputs.get('in-1-0');
  inPort.onmidimessage = (ev) => received.push(Array.from(ev.data));
  env.context.window.__androidMidiReceive('in-1-0', [0xB0, 80, 127]);
  assert.deepStrictEqual(received, [[0xB0, 80, 127]], '__androidMidiReceive deve entregar bytes via Uint8Array para onmidimessage');

  let stateChangedCalls = 0;
  access.onstatechange = () => { stateChangedCalls++; };
  portsPayload = {
    outputs: [{ id: 'out-1-0', name: 'Roland JUNO-STAGE', manufacturer: 'Roland' }],
    inputs: [
      { id: 'in-1-0', name: 'Roland JUNO-STAGE', manufacturer: 'Roland' },
      { id: 'in-2-0', name: 'M-Vave Chocolate Plus', manufacturer: 'M-Vave' },
    ],
  };
  env.context.window.__androidMidiStateChanged();
  assert.strictEqual(stateChangedCalls, 1, '__androidMidiStateChanged deve disparar onstatechange');
  assert.strictEqual(access.inputs.size, 2, 'Nova porta BLE MIDI deve aparecer apos __androidMidiStateChanged');
  assert.strictEqual(access.inputs.get('in-1-0'), inPort, 'Instancia de porta existente deve ser preservada para nao perder onmidimessage');

  ctx.exportData();
  assert.strictEqual(savedFiles.length, 1, 'exportData no Android deve delegar para AndroidApp.saveJsonFile');
  assert(savedFiles[0].name.endsWith('.json'));

  ctx.toggleFullScreen();
  assert.strictEqual(fullscreenToggled, 1, 'toggleFullScreen no Android deve delegar para AndroidApp.toggleFullscreen');

  ctx.openModal('pedal-modal');
  assert(!env.elements.get('android-ble-midi-box').classList.contains('hidden'), 'Botao BLE MIDI deve ficar visivel no Android');
  ctx.openAndroidBleMidi();
  assert.strictEqual(bleOpened, 1, 'openAndroidBleMidi deve chamar AndroidApp.openBleMidi');
}

async function testCloudSync(scriptCode) {
  let remoteDoc = null;
  let setStateCalls = [];
  let authCb = null;
  let snapshotCb = null;
  let bridgeReady = false;
  let reloads = 0;

  const env = createFakeDom();
  env.elements.get('screen-live').classList.add('hidden');
  env.elements.get('screen-setlists').classList.remove('hidden');
  env.context.location.reload = () => { reloads++; };
  env.context.navigator.onLine = true;
  env.context.window.localStorage.setItem('juno_stage_firebase_cfg_v1', JSON.stringify({
    apiKey: 'AIzaTestKey',
    authDomain: 'juno-test.firebaseapp.com',
    projectId: 'juno-test',
    appId: '1:123:web:abc',
  }));

  const fakeBridge = {
    DEFAULT_CONFIG: null,
    init: async () => { bridgeReady = true; },
    isReady: () => bridgeReady,
    getCurrentUser: () => ({ uid: 'uid-1', email: 'musico@teste.com' }),
    onAuthChange: (cb) => { authCb = cb; return () => {}; },
    signIn: async () => ({ uid: 'uid-1', email: 'musico@teste.com' }),
    signUp: async () => ({ uid: 'uid-1', email: 'musico@teste.com' }),
    signOut: async () => {},
    getState: async () => remoteDoc,
    setState: async (uid, rec) => {
      assert.strictEqual(uid, 'uid-1');
      setStateCalls.push(rec);
      remoteDoc = rec;
    },
    subscribeState: (uid, onData) => {
      snapshotCb = onData;
      return () => {};
    },
    reset: async () => { bridgeReady = false; },
  };
  env.context.window.JunoFirebaseBridge = fakeBridge;

  const ctx = vm.createContext(env.context);
  ctx.globalThis = ctx;
  ctx.window.document = env.context.document;
  ctx.navigator = env.context.navigator;
  vm.runInContext(scriptCode, ctx);

  // 1. parseFirebaseConfigInput: JSON puro, snippet JS e erro em config incompleta
  const pJson = ctx.parseFirebaseConfigInput('{"apiKey":"K1","projectId":"P1","appId":"A1"}');
  assert(pJson.config && pJson.config.authDomain === 'P1.firebaseapp.com', 'parseFirebaseConfigInput deve derivar authDomain');
  const pJs = ctx.parseFirebaseConfigInput(`const firebaseConfig = {
    apiKey: "K2",
    authDomain: "custom.firebaseapp.com",
    projectId: "P2",
    appId: "A2"
  };`);
  assert(pJs.config && pJs.config.projectId === 'P2' && pJs.config.authDomain === 'custom.firebaseapp.com', 'parseFirebaseConfigInput deve aceitar snippet JS');
  const pBad = ctx.parseFirebaseConfigInput('{"apiKey":"ONLY_KEY"}');
  assert(pBad.error && !pBad.config, 'parseFirebaseConfigInput deve rejeitar config incompleta');

  // 2. Edicao local offline marca pendingPush = true e envia apos login/online
  ctx.loadStorage();
  ctx.saveStorage();
  assert.strictEqual(ctx.loadCloudMeta().pendingPush, true, 'saveStorage local deve marcar pendingPush=true');
  assert.strictEqual(ctx.loadCloudMeta().hasLocalCustomData, true, 'saveStorage local deve marcar hasLocalCustomData=true');

  await ctx.initCloudSync();
  assert(typeof authCb === 'function', 'initCloudSync deve registrar onAuthChange');
  authCb({ uid: 'uid-1', email: 'musico@teste.com' });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.strictEqual(setStateCalls.length, 1, 'Primeiro login sem doc remoto deve enviar estado local');
  assert.strictEqual(ctx.loadCloudMeta().pendingPush, false, 'Apos push bem-sucedido pendingPush deve zerar');

  // 3. Snapshot remoto cria historico local, aplica dados, preserva selecao ativa e nao faz eco-push
  const currentActive = vm.runInContext('appData.activeSetlistId', ctx);
  const currentSong = vm.runInContext('appData.activeSongId', ctx);
  const remoteSetlists = JSON.parse(JSON.stringify(vm.runInContext('appData.setlists', ctx)));
  remoteSetlists[0].name = 'Show Atualizado pelo PC';
  env.advanceTime(5000);
  const remoteUpdateRec = {
    schemaVersion: 1,
    appVersion: 'v21',
    updatedAt: env.context.Date.now(),
    deviceId: 'other-pc-device',
    deviceLabel: 'PC Web',
    setlistCount: remoteSetlists.length,
    songCount: 2,
    payloadJson: JSON.stringify({ setlists: remoteSetlists, settings: vm.runInContext('appData.settings', ctx) }),
  };
  snapshotCb(remoteUpdateRec);
  assert.strictEqual(vm.runInContext('appData.setlists[0].name', ctx), 'Show Atualizado pelo PC', 'Snapshot remoto deve atualizar setlists locais');
  assert.strictEqual(vm.runInContext('appData.activeSetlistId', ctx), currentActive, 'Sync remoto deve preservar activeSetlistId existente');
  assert.strictEqual(vm.runInContext('appData.activeSongId', ctx), currentSong, 'Sync remoto deve preservar activeSongId existente');
  assert.strictEqual(setStateCalls.length, 1, 'Aplicacao remota nao deve disparar eco-push');
  assert(ctx.histLoad().some(h => h.reason === 'Antes de sincronizar da nuvem'), 'Sync remoto deve salvar ponto de restauracao local');

  // 4. Conflito quando local tem pendingPush e remoto tambem avancou
  env.advanceTime(5000);
  vm.runInContext("appData.setlists[0].name = 'Edicao Offline Tablet'", ctx);
  ctx.saveStorage();
  assert.strictEqual(ctx.loadCloudMeta().pendingPush, true);
  env.advanceTime(5000);
  const remoteConflictRec = {
    schemaVersion: 1,
    appVersion: 'v21',
    updatedAt: env.context.Date.now(),
    deviceId: 'other-pc-device',
    deviceLabel: 'PC Web',
    setlistCount: 1,
    songCount: 2,
    payloadJson: JSON.stringify({ setlists: [{ ...remoteSetlists[0], name: 'Edicao Conflitante PC' }], settings: vm.runInContext('appData.settings', ctx) }),
  };
  snapshotCb(remoteConflictRec);
  assert.strictEqual(vm.runInContext('cloudSyncState.status', ctx), 'conflict', 'Divergencia offline deve abrir estado conflict');
  assert.strictEqual(vm.runInContext('appData.setlists[0].name', ctx), 'Edicao Offline Tablet', 'Conflito nao deve sobrescrever dados locais');

  await ctx.cloudResolveConflict('remote');
  assert.strictEqual(vm.runInContext('appData.setlists[0].name', ctx), 'Edicao Conflitante PC', 'Resolver com remote deve aplicar versao da nuvem');

  // Simula novo conflito e resolve com local
  env.advanceTime(5000);
  vm.runInContext("appData.setlists[0].name = 'Preferencia Local'", ctx);
  ctx.saveStorage();
  env.advanceTime(5000);
  snapshotCb({ ...remoteConflictRec, updatedAt: env.context.Date.now(), payloadJson: JSON.stringify({ setlists: [{ ...remoteSetlists[0], name: 'Outro Remoto' }], settings: vm.runInContext('appData.settings', ctx) }) });
  assert.strictEqual(vm.runInContext('cloudSyncState.status', ctx), 'conflict');
  await ctx.cloudResolveConflict('local');
  assert.strictEqual(vm.runInContext('cloudSyncState.status', ctx), 'synced', 'Resolver com local deve sincronizar versao local');
  assert(setStateCalls.length === 2, 'Resolver conflito com local deve chamar setState');
  assert(setStateCalls[1].payloadJson.includes('Preferencia Local'), 'setState deve enviar versao local escolhida');

  // 5. restoreSnapshot marca pendingPush=true antes do reload
  const snapId = ctx.histLoad()[0].id;
  ctx.restoreSnapshot(snapId);
  assert.strictEqual(reloads, 1, 'restoreSnapshot deve chamar reloadApp');
  assert.strictEqual(ctx.loadCloudMeta().pendingPush, true, 'restoreSnapshot deve marcar pendingPush=true antes do reload');
}

async function main() {
  const scriptCode = testBuildArtifacts();
  testPedalBehavior(scriptCode);
  await testAndroidBridge(scriptCode);
  await testCloudSync(scriptCode);
  console.log('verify OK: build v21, firebase-sync.js, zip (6 arquivos), rules, workflows, ponte Android e Cloud Sync validados.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
