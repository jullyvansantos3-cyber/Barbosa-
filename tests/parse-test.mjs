// Teste de unidade dos parsers (M3U, Xtream helpers, XMLTV). Rode: npm test
// stubs de navegador para importar os módulos em Node
const mem = {};
globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k,v) => { mem[k] = v; } };
globalThis.indexedDB = {};
const { parseM3U, normalizeServer, xtreamFromUrl, hash } = await import('../www/js/sources.js');
const { parseXmltv, parseXmltvTime } = await import('../www/js/epg.js');

const m3u = `#EXTM3U url-tvg="http://epg.example/guide.xml.gz"
#EXTINF:-1 tvg-id="globo.br" tvg-name="Globo HD" tvg-logo="http://x/globo.png" group-title="Abertos",Globo HD
http://srv:8080/user/pass/101
#EXTINF:-1 tvg-logo="http://x/f1.jpg" group-title="Filmes | Ação",Mad Max (2015)
http://srv:8080/movie/user/pass/555.mkv
#EXTINF:-1 tvg-logo="http://x/s.jpg" group-title="Séries | Drama",Breaking Bad S01E01 Piloto
http://srv:8080/series/user/pass/9001.mp4
#EXTINF:-1 group-title="Séries | Drama",Breaking Bad S01E02
http://srv:8080/series/user/pass/9002.mp4
#EXTINF:-1 group-title="Séries | Drama",Breaking Bad S02E01
http://srv:8080/series/user/pass/9003.mp4
#EXTVLCOPT:http-user-agent=VLC
#EXTINF:-1,Canal sem grupo
rtmp://servidor/live/stream1
#EXTINF:-1 group-title="Docs",Doc 2x05 Natureza
http://host/doc.m3u8
`;
const { items, epgUrl } = await parseM3U(m3u);
console.log('epgUrl:', epgUrl);
for (const i of items) console.log(i.type.padEnd(6), '|', i.name, '|', i.group, '|', i.url || `(${i.episodes.length} eps: ${i.episodes.map(e=>`S${e.season}E${e.ep}`).join(',')})`);

console.log('normalizeServer:', normalizeServer('meuserver.com:8080/'), normalizeServer('http://a.b/player_api.php?x=1'));
console.log('xtreamFromUrl:', JSON.stringify(xtreamFromUrl('http://a.b:80/get.php?username=u1&password=p2&type=m3u_plus')));

// EPG
const fmt = d => d.toISOString().replace(/[-:T]/g,'').slice(0,14) + ' +0000';
const now = Date.now();
const xml = `<tv><channel id="Globo.br"><display-name>Globo HD</display-name></channel>
<programme start="${fmt(new Date(now-3600e3))}" stop="${fmt(new Date(now+3600e3))}" channel="globo.br"><title lang="pt">Jornal &amp; Cia</title><desc>Notícias</desc></programme>
<programme start="${fmt(new Date(now+3600e3))}" stop="${fmt(new Date(now+7200e3))}" channel="globo.br"><title>Novela</title></programme>
<programme start="${fmt(new Date(now-30*24*3600e3))}" stop="${fmt(new Date(now-30*24*3600e3+3600e3))}" channel="globo.br"><title>Velho</title></programme></tv>`;
const { map, names } = parseXmltv(xml);
console.log('epg canais:', [...map.keys()], 'programas:', map.get('globo.br').map(p=>p.t), 'nomes:', [...names]);
console.log('time:', new Date(parseXmltvTime('20240131120000 -0300')).toISOString());
