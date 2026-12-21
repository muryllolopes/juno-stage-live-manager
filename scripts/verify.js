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

const EXPECTED_VERSION = 'v22';
const EXPECTED_SW_CACHE = 'juno-stage-v22';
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
  makeEl('ctrl-menu-sub');
  makeEl('controller-modal', { classes: ['hidden'] });
  makeEl('ctrl-port-select', { tagName: 'SELECT' });
  makeEl('ctrl-enabled-toggle');
  makeEl('ctrl-live-monitor');
  makeEl('ctrl-channel-select', { tagName: 'SELECT' });
  makeEl('ctrl-knob-mode', { tagName: 'SELECT' });
  makeEl('ctrl-pad-mode', { tagName: 'SELECT' });
  makeEl('ctrl-slots-container');
  makeEl('ctrl-thru-enabled');
  makeEl('ctrl-thru-in-ch', { tagName: 'SELECT' });
  makeEl('ctrl-thru-out-ch', { tagName: 'SELECT' });
  makeEl('live-mixer');
  makeEl('live-mixerview');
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

  for (const id of ['key-display-prevScene', 'key-display-nextScene', 'key-display-nextSong', 'key-display-panic', 'btn-learn-panic', 'midi-led-out', 'midi-led-in', 'btn-header-settings', 'header-settings-menu', 'cloud-sync-modal', 'cloud-gear-dot', 'cloud-menu-sub', 'controller-modal', 'ctrl-port-select', 'ctrl-menu-sub']) {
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
  for (const item of ['openCloudModal()', 'openControllerModal()', "openModal('usb-guide-modal')", "openModal('pedal-modal')", 'openHistory()']) {
    assert(headerHtml.includes(item), `Menu de configuracoes do cabecalho deve conter ${item}`);
  }
  const cloudModalMatch = html.match(/<div id="cloud-sync-modal"[\s\S]*?<div id="controller-modal"/);
  assert(cloudModalMatch, 'Modal #cloud-sync-modal ausente');
  for (const emoji of ['☁', '🔄', '⚠', '✅', '❌', '🔐', '📥', '📤']) {
    assert(!cloudModalMatch[0].includes(emoji), `Modal de nuvem nao deve conter emoji ${emoji}`);
  }
  const ctrlModalMatch = html.match(/<div id="controller-modal"[\s\S]*?<script src="firebase-sync.js">/);
  assert(ctrlModalMatch, 'Modal #controller-modal ausente');
  for (const emoji of ['🎹', '🎛', '🎚', ' pads', '⚠', '✅', '❌', '🔌']) {
    if (emoji.startsWith(' ')) continue;
    assert(!ctrlModalMatch[0].includes(emoji), `Modal de controlador nao deve conter emoji ${emoji}`);
  }
  const liveMatch = html.match(/<section id="screen-live"[\s\S]*?<\/section>/);
  assert(liveMatch && !liveMatch[0].includes('🎚') && !liveMatch[0].includes('⏹'), 'Tela Ao Vivo nao deve usar emojis de mixer/panico');

  assert(sw.includes("'./firebase-sync.js'"), 'sw.js deve incluir ./firebase-sync.js no cache offline');

  const firebaseBundlePath = path.join(distDir, 'firebase-sync.js');
  assert(fs.existsSync(firebaseBundlePath), 'juno-stage-pwa/firebase-sync.js ausente');
  const firebaseBundle = fs.readFileSync(firebaseBundlePath, 'utf8');
  assert(firebaseBundle.length > 10000, 'Bundle firebase-sync.js parece vazio/incompleto');
  assert(firebaseBundle.length < 1024 * 1024, `Bundle firebase-sync.js excedeu 1 MB (${firebaseBundle.length} bytes)`);
  assert(firebaseBundle.includes('juno-stage-live'), 'firebase-sync.js deve embutir o projectId padrao juno-stage-live');
  const srcFirebase = fs.readFileSync(path.join(rootDir, 'src', 'firebase-sync.js'), 'utf8');
  assert(srcFirebase.includes("projectId: 'juno-stage-live'"), 'src/firebase-sync.js deve conter DEFAULT_CONFIG juno-stage-live');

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
  assert(gradleText.includes('versionCode = 22'), 'build.gradle.kts deve usar versionCode = 22');
  assert(gradleText.includes('versionName = "1.22.0"'), 'build.gradle.kts deve usar versionName = "1.22.0"');

  const buildWf = fs.readFileSync(path.join(rootDir, '.github', 'workflows', 'build-android.yml'), 'utf8');
  assert(buildWf.includes('juno-stage-live-v22.apk'), 'build-android.yml deve gerar juno-stage-live-v22.apk');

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
    appVersion: 'v22',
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
    appVersion: 'v22',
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

async function testControllerBridge(scriptCode) {
  const sentToJuno = [];
  const junoOut = {
    id: 'out-juno',
    name: 'Roland JUNO-STAGE',
    type: 'output',
    send: (bytes) => sentToJuno.push(Array.from(bytes)),
  };
  const minilabOut = {
    id: 'out-minilab',
    name: 'Arturia MiniLab 3 MIDI',
    type: 'output',
    send: () => {},
  };
  const minilabAlvIn = {
    id: 'in-minilab-alv',
    name: 'Arturia MiniLab 3 ALV',
    type: 'input',
    onmidimessage: null,
  };
  const minilabMcuIn = {
    id: 'in-minilab-mcu',
    name: 'Arturia MiniLab 3 MCU',
    type: 'input',
    onmidimessage: null,
  };
  const minilabIn = {
    id: 'in-minilab',
    name: 'Arturia MiniLab 3 MIDI',
    type: 'input',
    onmidimessage: null,
  };
  const junoIn = {
    id: 'in-juno',
    name: 'Roland JUNO-STAGE',
    type: 'input',
    onmidimessage: null,
  };

  const fakeAccess = {
    outputs: new Map([
      ['out-minilab', minilabOut],
      ['out-juno', junoOut],
    ]),
    inputs: new Map([
      ['in-minilab-alv', minilabAlvIn],
      ['in-minilab-mcu', minilabMcuIn],
      ['in-minilab', minilabIn],
      ['in-juno', junoIn],
    ]),
    sysexEnabled: true,
    onstatechange: null,
  };

  const env = createFakeDom({
    setlists: [
      {
        id: 'sl-1',
        name: 'Show MiniLab',
        songs: [
          {
            id: 'song-1',
            title: 'Teste MiniLab',
            scenes: [
              {
                id: 'sc-1',
                name: 'Cena 1',
                mode: 'performance',
                midiCommands: [],
                mixer: [
                  { id: 'mx-1', channel: 1, label: '88StageGrand', level: 127, cutoff: 64, startOn: true, keyBaseLow: 28, keyBaseHigh: 103 },
                  { id: 'mx-2', channel: 2, label: 'JP Strings 1', level: 120, cutoff: 21, startOn: false, keyBaseLow: 28, keyBaseHigh: 103 },
                  { id: 'mx-3', channel: 3, label: 'Humming', level: 70, cutoff: 19, startOn: false, keyBaseLow: 28, keyBaseHigh: 103 },
                ],
              },
            ],
          },
        ],
      },
    ],
    activeSetlistId: 'sl-1',
    activeSongId: 'song-1',
    activeSceneIndex: 0,
    settings: { autoAdvanceSong: true },
  });

  env.context.navigator.requestMIDIAccess = async () => fakeAccess;
  env.context.window.JunoFirebaseBridge = {
    DEFAULT_CONFIG: {
      apiKey: 'AIzaTestDefault',
      authDomain: 'juno-stage-live.firebaseapp.com',
      projectId: 'juno-stage-live',
      appId: '1:559476416530:web:51a6c7b5b1ce050723f8cb',
    },
  };

  const ctx = vm.createContext(env.context);
  ctx.globalThis = ctx;
  ctx.window.document = env.context.document;
  ctx.navigator = env.context.navigator;
  vm.runInContext(scriptCode, ctx);

  // 1. DEFAULT_CONFIG embutido funciona com localStorage vazio
  const defCfg = ctx.loadSavedFirebaseConfig();
  assert(defCfg && defCfg.projectId === 'juno-stage-live', 'loadSavedFirebaseConfig deve retornar DEFAULT_CONFIG quando localStorage nao tem override');

  // 2. Auto-selecao inteligente (ordem alfabetica coloca Arturia antes de Roland)
  ctx.loadStorage();
  await ctx.initWebMIDI();
  assert.strictEqual(vm.runInContext('selectedMidiOutput.id', ctx), 'out-juno', 'OUT principal deve priorizar Roland JUNO-STAGE');
  assert.strictEqual(vm.runInContext('selectedMidiInput.id', ctx), 'in-juno', 'IN SysEx principal deve priorizar Roland JUNO-STAGE');
  assert.strictEqual(vm.runInContext('selectedControllerInput.id', ctx), 'in-minilab', 'Controlador MIDI IN deve selecionar Arturia MiniLab 3');
  assert(typeof minilabIn.onmidimessage === 'function', 'Controlador MIDI IN deve registrar handler onmidimessage');

  // 3. Preset minilab3_ch15: Pad 2 alterna OFF · soa -> ON via SysEx, gate 0 nao re-alterna
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 21, 127]) }); // CH15 CC 21 = 127
  const sc = vm.runInContext('currentMixerScene()', ctx);
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).on, true, 'Pad 2 (CC 21 = 127) deve ligar P2');
  assert(sentToJuno.some(m => m[0] === 0xF0 && m[9] === 0x51), 'Toggle da P2 (CH2) deve enviar SysEx Key Range na Zona 0x51');

  env.advanceTime(200);
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 21, 0]) }); // release no modo gate
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).on, true, 'No modo gate, CC 21 = 0 nao deve desligar P2');

  // Desliga P2 de volta para testar fader sem abrir som
  env.advanceTime(200);
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 21, 127]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).on, false, 'Segundo toque no Pad 2 deve voltar P2 para OFF · soa');

  // Fader 1 (CH15 CC 30 = 90) -> P1 esta ON -> envia CC 7 = 90 no CH1
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 30, 90]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[0]).vol, 90);
  assert(sentToJuno.some(m => m[0] === 0xB0 && m[1] === 7 && m[2] === 90), 'Fader 1 deve enviar CC 7 = 90 no CH1');

  // Fader 2 (CH15 CC 31 = 80) -> P2 esta OFF · soa -> atualiza valor sem enviar CC 7
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 31, 80]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).vol, 80, 'Fader 2 deve atualizar vol armazenado de P2');
  assert(!sentToJuno.some(m => m[0] === 0xB1 && m[1] === 7), 'Fader 2 com P2 OFF nao deve enviar CC 7 ao Juno');

  // Knob 2 relativo (Arturia Relative #1 centro 64) parte do cutoff 21 -> 22 -> 21
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 41, 65]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).cutoff, 22, 'Knob 2 relativo (+1) deve ir de 21 para 22');
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 41, 63]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[1]).cutoff, 21, 'Knob 2 relativo (-1) deve voltar para 21');

  // 4. Preset minilab3_factory: separacao estrita entre teclas CH1 e Pads CH10 + Knob Absoluto (CC 74 = 95)
  ctx.applyControllerPreset('minilab3_factory');
  ctx.updateControllerThruSetting('thruEnabled', true);
  ctx.updateControllerThruSetting('thruOutChannel', 16);
  env.advanceTime(200);
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0x90, 36, 100]) }); // Tecla C2 no CH1 -> deve passar no Thru e NAO alternar P1
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[0]).on, true, 'Tecla Note 36 no CH1 nao deve alternar P1');
  assert.deepStrictEqual(sentToJuno, [[0x9F, 36, 100]], 'Tecla Note 36 no CH1 deve passar pelo MIDI Thru no CH16');

  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0x99, 36, 100]) }); // Pad 1 no CH10 -> alterna P1 e NAO vaza no Thru
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[0]).on, false, 'Preset fabrica: Pad Note 36 no CH10 deve alternar P1 para OFF');
  assert(!sentToJuno.some(m => m[0] === 0x9F && m[1] === 36), 'Note On do Pad CH10 nao deve vazar no MIDI Thru');

  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0x89, 36, 0]) }); // Note Off do Pad no CH10 -> NAO vaza no Thru
  assert.strictEqual(sentToJuno.length, 0, 'Note Off do Pad CH10 nao deve vazar no MIDI Thru');

  ctx.updateControllerThruSetting('thruEnabled', false);
  minilabIn.onmidimessage({ data: new Uint8Array([0xB0, 74, 95]) });
  assert.strictEqual(ctx.getMixState(sc, sc.mixer[0]).cutoff, 95, 'Preset fabrica: Knob CC 74 absoluto deve ajustar cutoff para 95');

  // 5. MIDI Learn e limpeza no closeModal
  ctx.openControllerModal();
  ctx.startCtrlLearn(0, 'pad');
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 25, 127]) });
  assert.strictEqual(vm.runInContext('learningCtrl', ctx), null, 'Apos aprender Pad, learningCtrl deve zerar');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.ensureControllerSettings().slots[0].pad)), { type: 'cc', num: 25 }, 'Slot P1 deve aprender CC 25');
  ctx.startCtrlLearn(1, 'vol');
  ctx.closeModal('controller-modal');
  assert.strictEqual(vm.runInContext('learningCtrl', ctx), null, 'closeModal deve limpar learningCtrl');

  // 6. MIDI Thru opcional das teclas
  ctx.applyControllerPreset('minilab3_ch15');
  ctx.updateControllerThruSetting('thruEnabled', true);
  ctx.updateControllerThruSetting('thruOutChannel', 16);
  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0x90, 60, 100]) }); // Note On CH1 -> deve sair no CH16 (0x9F)
  assert.deepStrictEqual(sentToJuno, [[0x9F, 60, 100]], 'MIDI Thru deve reescrever Note On para o canal 16');

  sentToJuno.length = 0;
  minilabIn.onmidimessage({ data: new Uint8Array([0xBE, 20, 127]) }); // CC consumido no CH15 nao pode vazar no Thru
  assert(!sentToJuno.some(m => m[0] === 0xBF && m[1] === 20), 'CC de controle consumido nao deve vazar no MIDI Thru');

  sentToJuno.length = 0;
  ctx.updateControllerThruSetting('thruEnabled', false);
  assert(sentToJuno.some(m => m[0] === 0xBF && m[1] === 64 && m[2] === 0), 'Desligar Thru deve enviar Hold Off (CC 64=0) no CH16');
  assert(sentToJuno.some(m => m[0] === 0xBF && m[1] === 123 && m[2] === 0), 'Desligar Thru deve enviar All Notes Off (CC 123=0) no CH16');
}

async function main() {
  const scriptCode = testBuildArtifacts();
  testPedalBehavior(scriptCode);
  await testAndroidBridge(scriptCode);
  await testCloudSync(scriptCode);
  await testControllerBridge(scriptCode);
  console.log('verify OK: build v22, DEFAULT_CONFIG Firebase, MiniLab 3 (auto-selecao, presets, learn, Thru), zip (6 arquivos), rules, workflows, ponte Android e Cloud Sync validados.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
