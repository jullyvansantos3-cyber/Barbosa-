# Jullyn Br — Player IPTV para Android TV / Google TV

App estilo Netflix (modo escuro), navegação completa por **controle remoto (D-Pad)** e **toque**.
Stack: HTML/CSS/JS puro (módulos ES, sem bundler) + **Capacitor** para empacotar como APK de Android TV.

> O Jullyn Br é só um player: não inclui nem fornece canais, filmes ou listas. Use apenas fontes que você tem direito de acessar.

## Recursos

| Área | O que tem |
|---|---|
| Interface | Home com Hero (Assistir / Mais detalhes), carrosséis (Continuar Assistindo, Em Alta, Canais ao Vivo, Filmes, Séries, categorias), pôsteres verticais, cards de TV com logo + EPG "agora" e barra de progresso |
| D-Pad | Navegação espacial (↑ ↓ ← →), OK, Voltar, teclas de mídia, CH+/CH−, números 0–9 no PIN; foco com zoom + borda iluminada |
| Player | hls.js (alta tolerância a falhas) → mpegts.js (TS/FLV) → `<video>` nativo → **player externo** (VLC / MX Player). Fallback automático em cadeia, reconexão ao vivo, retomada de filmes/episódios, próximo episódio automático |
| Controles | Play/Pause, ±10 s (±30 s segurando), áudio, legendas, proporção (Ajustar / Preencher / Esticar), canal/episódio anterior e próximo, lista rápida, player externo |
| Listas | **Sem limites**: qualquer URL M3U/M3U8 (inclusive `.gz` no EPG), login Xtream (servidor/usuário/senha), quantas listas quiser |
| Adicionar | Digitando no controle (teclado da TV) **ou** QR Code → página no celular → envia para a TV |
| Configurações | Gerenciar listas, auto-atualização, EPG XMLTV, controle parental (PIN de 4 dígitos), player interno/externo, buffer, formato (m3u8/ts), proporção, limpar cache, sobre |

## Estrutura

```
jullyn-br/
├─ package.json  capacitor.config.json
├─ scripts/
│  ├─ copy-vendor.js        # copia hls.js e mpegts.js para www/vendor (roda no npm install)
│  └─ setup-android.sh      # cria o projeto Android e aplica os arquivos nativos
├─ android-overrides/       # código nativo copiado para android/ pelo setup
│  ├─ AndroidManifest.xml   # Leanback (Android TV), permissões, banner
│  ├─ MainActivity.java     # registra plugins + ponte CORS + autoplay
│  ├─ CorsBridgeWebViewClient.java  # listas/streams IPTV sem bloqueio de CORS
│  ├─ ExternalPlayerPlugin.java     # abre VLC / MX Player via Intent
│  ├─ PhoneBridgePlugin.java        # servidor HTTP local para o QR Code (sem internet)
│  └─ res/drawable-xhdpi/banner.png # banner da tela inicial da TV
├─ server/relay.js          # relay opcional (Node, sem dependências) para o QR Code
├─ tests/parse-test.mjs     # teste dos parsers M3U / Xtream / XMLTV  (npm test)
└─ www/                     # o app em si
   ├─ index.html  phone.html (página que abre no celular)
   ├─ css/app.css
   └─ js/  main router nav ui icons store sources epg catalog player screens settings qr native
```

## Compilar para Android TV / Google TV

Pré-requisitos: **Node 18+**, **JDK 17**, **Android Studio** (SDK Android 34+).

```bash
cd jullyn-br
bash scripts/setup-android.sh     # npm install + cria android/ + aplica código nativo
npm run open                      # abre no Android Studio  →  Run ▶  (ou Build > Build APK)
# ou, via linha de comando:
npm run build:debug               # gera android/app/build/outputs/apk/debug/app-debug.apk
```

Instalar na TV (Depuração USB/ADB ligada nas opções de desenvolvedor da TV):

```bash
adb connect IP_DA_TV:5555
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

O app aparece na tela inicial da Android TV / Google TV (banner). Para APK de produção: Android Studio → *Build > Generate Signed Bundle / APK*.

Depois de editar qualquer arquivo em `www/`: `npm run sync` e rode de novo.
Se alterar arquivos em `android-overrides/`: `bash scripts/setup-android.sh` de novo.

## Adicionar lista pelo celular (QR Code)

- **Android TV (padrão):** a TV abre um mini servidor na rede local; o QR aponta para `http://IP_DA_TV:8765/?k=TOKEN`. Celular e TV precisam estar no **mesmo Wi-Fi**. O token muda a cada abertura da tela e o servidor só roda enquanto ela está aberta.
- **Relay (opcional):** para redes diferentes ou para testar no navegador do PC: `npm run relay` (porta 8787) e informe a URL em *Configurações → Avançado → Servidor relay*. Para uso na internet, hospede o `server/relay.js` atrás de HTTPS.

## Testar no navegador do PC (sem Android)

```bash
npm install && npm run dev        # http://localhost:8080
```
Setas/Enter/Esc simulam o controle. Em navegador comum, listas de servidores sem CORS podem ser bloqueadas — no APK isso é resolvido pela `CorsBridgeWebViewClient`.

## Atalhos do controle

| Tecla | Ação |
|---|---|
| ← ↑ → ↓ / OK / Voltar | navegar / abrir / voltar |
| Player oculto: OK | pausa (filmes) e mostra controles |
| Player, filme: ← → | ±10 s (segurar: ±30 s) |
| Player, ao vivo: ↑ ↓ ou CH+ / CH− | próximo / anterior canal |
| Play/Pause, Stop, FF/RW, Next/Prev | teclas de mídia |

## Solução de problemas

- **Canal não abre:** o app tenta hls.js → mpegts.js → nativo e então oferece o player externo. Teste outro formato em *Reprodução → Formato padrão* (m3u8 ↔ ts) ou aumente o *Buffer*.
- **MKV sem áudio/imagem:** o WebView depende dos codecs do aparelho; use *Player externo → VLC*.
- **QR não abre no celular:** confirme o mesmo Wi-Fi e que o roteador não isola clientes (AP isolation); alternativa: relay.
- **PIN esquecido:** *Configurações → Sistema → Restaurar* não apaga o PIN; limpe os dados do app em Configurações do Android.

## Verificações já feitas neste projeto

- 25 testes de interface automatizados (Chromium + servidor IPTV simulado): navegação por D-Pad, foco, EPG, reprodução, troca de canal, séries, busca, parental com PIN, Xtream, QR via relay, múltiplas listas, cache, persistência.
- QR Code lido de volta por decodificador independente; relay testado de ponta a ponta; parsers testados.
- **Ainda não verificado em hardware:** os arquivos Java (compilação contra o Capacitor/Android SDK) e os motores hls.js / mpegts.js (exigem `npm install`; os testes usaram o motor nativo). Teste primeiro com um canal HLS e outro TS na sua TV.
