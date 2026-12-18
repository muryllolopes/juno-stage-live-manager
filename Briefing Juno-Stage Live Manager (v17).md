# Briefing: Juno-Stage Live Manager (v17)

*Estado do projeto, decisões e pendências para continuar com outro agente de IA · 18 de dezembro de 2026*

## O que é

Web app (um HTML com service worker e manifest) que gerencia setlists, cenas e mixer do teclado **Roland JUNO-STAGE** ao vivo. Roda no Chrome de um **Samsung Galaxy Tab S9 FE+**, servido por um app de servidor HTTP em `http://localhost:PORTA` e instalado como PWA. Usa Web MIDI com SysEx pelo USB-C do teclado. A interface é em português.

## Entrega

- `juno-stage-pwa.zip` contém `index.html` (cerca de 250 KB, Tailwind compilado inline), `sw.js` (rede primeiro, cache `v17`), `manifest.webmanifest` e 2 ícones. A versão aparece no cabeçalho.
- **O código-fonte foi perdido** quando o ambiente reiniciou. Para reconstruir: troque `<style id="tw-build">…</style>` do `index.html` por um marcador, rode Tailwind 3.4.17 com a paleta `slate` neutra e `juno` (vermelho `#e0202e`) e reinsira o CSS.

## Dados

- `appData` com setlists, músicas e cenas, mais `settings`. Fica em `localStorage` (`juno_stage_live_data_v1`), com 15 pontos de histórico em `juno_stage_history_v1`.
- **Cena:** `mode` (performance ou patch), `keepPerformance` (variação), `midiCommands` e `mixer`.
- **Item do mixer:** canal, volume, pan, cutoff e `cutoffBase`, range de teclas (e o lido do teclado), `offMode` e `startOn`.

## Funcionalidades

- **Ao Vivo:** grade 4×4 estilo Live Set do Montage, mixer com faders, pan, cutoff, ON/OFF e solo.
- **Pedal:** teclado Bluetooth e CC aprendido.
- **Cenas:** variações que reaproveitam a Performance, reordenar com ▲▼ e copiar cenas, músicas e setlists.
- **Controles:** Pânico por pressão de 0,4 s e monitor MIDI.
- **Studio:** Performance e Patch (leitura e envio) e histórico com restauração.
- **Diagnóstico de Performance:** passos guiados com verificação de volta.

## Fatos do manual (SysEx)

- **Gerais:** Model ID `00 00 25`, Device ID 17 a 32 (`0x10` a `0x1F`). C4 = 60; o teclado vai de E1 (28) a G7 (103).
- **Setup `01 00 00 00`:** offset 00 = Sound Mode (0 Patch, 1 Perform), 01 a 03 = Performance Bank MSB/LSB/PC, 04 a 06 = Patch.
- **System `02 00 00 00`:** offset 09 = Performance Control Channel (0 a 15, 16 = OFF), 0A = canal Patch.
- **Parte n:** `10 00 (20+n-1) 00`, com 00 = canal de recepção, 01 = switch, 04 a 06 = banco e PC, 07 = nível, 08 = pan, 11 = cutoff, 15 = oitava.
- **Zone por canal:** `10 00 (50+canal-1)`, com 01 = switch e 0C/0D = range.
- **Bancos:** Performance User = 85/0 (PC 1 a 64), Preset = 85/64. Patch = 87/0 a 72.
- **Troca de Performance por MIDI:** só no Performance Control Channel (SYSTEM/MIDI/GENERAL, p. 150).
- **Polifonia:** 128 vozes, contadas como tones × waves.

## Decisões

- “Deixar soar” = range vazio (127 a 127), no cenário B do teste de bancada do usuário.
- O pedal de expressão ocupa o jack CONTROL, então o CC aprendido deve ser limpo. A cena avança por teclas.
- Pedal sem fio escolhido: **M-Vave Chocolate Plus** (modo teclado), com toque na tela como reserva.

## Em aberto

- **Troca de Performance:** o usuário relatou falha. O diagnóstico apontou o canal do teclado 16 contra o padrão 1 do app, e a v16 passou a ler os canais ao conectar. **O usuário ainda não confirmou se resolveu.**
- Não verificados no teclado real: o SysEx de Sound Mode, se o Setup acompanha trocas por MIDI, o atraso de 350 ms depois de carregar a Performance e o “Deixar soar” em show.
- Pedal: falta definir as funções dos 4 botões (Pânico e mixer ainda não têm tecla). Conferir se o app de configuração do Chocolate Plus existe para Android e se o pedal acorda sem perder a primeira pisada.

## Preferências do usuário

Português do Brasil, feedback direto e crítico, respostas organizadas com títulos, tom colaborativo, terminar com um próximo passo, e evitar construções “não X, mas Y”.

## Como validei

jsdom com teclado simulado e capturas de tela com Playwright em 1280×800. Nada disso substitui teste no aparelho.
