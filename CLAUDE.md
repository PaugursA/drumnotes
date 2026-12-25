# Bungas — bungu vingrinājumu žurnāls (PWA)

Personīga PWA bungu vingrinājumu izpildes reģistrēšanai. Mērķa ierīce: iPhone 17 Pro (instalēta sākuma ekrānā).
Mitināšana: GitHub Pages (HTTPS → darbojas Service Worker un instalēšana). UI valoda: latviešu.

## Galvenais princips
UX pāri visam — atzīmēt izpildi ar 2 pieskārieniem (rinda → "Saglabāt"), kā Apple Health ierakstos.
Lapai jābūt vienkāršai; jaunas funkcijas nedrīkst pagarināt galveno ielogošanas ceļu.

## Arhitektūra
- Vanilla JS, bez build soļa un bez atkarībām: `index.html`, `style.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `icons/`.
- Krātuve: tīrs IndexedDB (Dexie apzināti netiek lietots — datu apjoms ir niecīgs, plāns wrapper pietiek).
  Visi dati, izņemot attēlus, tiek ielādēti atmiņā startā, izmaiņas tiek rakstītas cauri uz IndexedDB.
- `navigator.storage.persist()` tiek izsaukts startā. Sākuma ekrānā instalētai PWA neattiecas Safari 7 dienu dzēšana,
  taču rezerves kopija tik un tā ir obligāta.
- Service Worker: network-first ar 2 s timeout (`cache: 'no-cache'`, lai apietu GitHub Pages 10 min kešu).
  Ar internetu katra atvēršana ielādē jaunāko deploy; kešs ir tikai bezsaistes rezerve. Versijas numurs nav
  jāmaina. Jauns fails jāpievieno `ASSETS` sarakstam `sw.js`.

## Datu modelis (IndexedDB `drumnotes`, v2)
- `exercises`: `{ id, name, category, kit, description: string|null, targetBpm: int|null, usesHand: bool, archived: bool, createdAt }`
  — `category` = tips (noklusētie "Rudimenti", "Laika izjūta", "Ritmi", "Dziesmas"; var pievienot citus), pēc tā
  grupēts galvenais saraksts. `kit` = minimālais nepieciešamais komplekts ("Pad", "Bungas", ...), rādīts kā tags.
  `targetBpm` = mērķa temps (dziesmām — oriģinālais temps). `usesHand` nosaka, vai ielogojot rāda L/R izvēli
  (pēc noklusējuma izslēgts tipiem "Ritmi" un "Dziesmas").
  Lauki, kas pievienoti pēc pirmās versijas, tiek aizpildīti `normalizeExercise()` / `normalizeLog()` ielādes/importa brīdī —
  bez DB migrācijas. Turpat vecais tips "Subdivīzijas" kļūst par "Laika izjūta" (`RENAMED_CATEGORIES`).
  `description` = pastāvīgs vingrinājuma apraksts; `logs.note` = konkrētās dienas piezīme.
- `logs`: `{ id, exerciseId, date: "YYYY-MM-DD", time: "HH:MM", bpmFrom: int, bpmTo: int|null, hand: "L"|"R"|null, subdivisions: string[], technique: string|null, note: string|null, createdAt }`
  — viens temps → `bpmTo = null`; diapazons → `bpmFrom < bpmTo`. Datums/laiks ir lokālie (bez laika joslas).
  Vienā dienā vienam vingrinājumam drīkst būt vairāki ieraksti (piem., ar mainītu vadošo roku).
  `hand` = vadošā roka; ielogojot tā tiek ieteikta automātiski: pretējā šodienas pēdējai, citādi pēdējā lietotā.
  Vecākos ierakstos `hand` var nebūt (≡ null).
  `subdivisions` = `"8th"`, `"triplet"`, `"16th"`, `"sextuplet"`; var būt vairākas vai neviena. `technique` = brīvs teksts
  (noklusētie "Moeller", "Open-close"). Abi ir neobligāti un ielogojot tiek aizpildīti no vingrinājuma pēdējā ieraksta.
  Progresā katrai subdivīziju kombinācijai ir sava līkne; notis/s = augšējais BPM × ātrākās subdivīzijas notis sitienā / 60.
- `images` (no v2): `{ id, exerciseId, blob, createdAt }` — JPEG, garākā mala līdz 1600 px, oriģinālu neglabā.
  UI pieļauj vienu attēlu vingrinājumam. Ielādē tikai, atverot vingrinājumu, un kopijai, atverot logu "Dati".
- `meta`: `{ key, value }` — `lastBackup` (epoch ms), `lastKit`, `lastCategory`.
- Shēmas izmaiņām: palielini `DB_VERSION` + migrācija `onupgradeneeded`, un `BACKUP_SCHEMA` + imports vecākām kopijām.

## Rezerves kopijas
- Eksports: JSON (`{ app: "drumnotes", schema, exportedAt, exercises, logs, images }`) caur iOS Share sheet → Files/iCloud.
- `schema` šobrīd ir 3 (2: `subdivisions` un `technique`; 3: `images` ar base64 laukā `data`).
- iOS `navigator.share()` jāizsauc uzreiz pēc pieskāriena, tāpēc attēlus sagatavo jau, atverot logu "Dati"; atgādinājums
  sākuma ekrānā atver šo logu, nevis eksportē uzreiz.
- Imports: aizstāj visus datus (ar apstiprinājumu), fails tiek validēts. Vecākas `schema` kopijas joprojām der,
  bet kopija bez attēliem izdzēš esošos (skaits redzams apstiprinājumā).
- Sākuma ekrānā rādās atgādinājums, ja kopija nav veidota ≥ 14 dienas.

## Importēt no JSON
- "+" → "Importēt no JSON": Claude sagatavotu JSON ielīmē teksta laukā, parāda priekšskatījumu un pievieno tikai jaunus.
  Clipboard API apzināti netiek lietots: Firefox liedza piekļuvi.
- Formāts: `{ app: "drumnotes", type: "additions", exercises: [{ name, category, kit, description, targetBpm, usesHand }] }`.
  `id` un `createdAt` vienmēr izveido lietotne. Mainot formātu, jāatjauno arī `data/CLAUDE_PROJECT.md` (lokāls).
- Vingrinājumu ar jau esošu nosaukumu (arī arhivētu; reģistrs un liekās atstarpes nav svarīgas) izlaiž, nevis pārraksta.

## Lokāla pārbaude
`python3 -m http.server` un atver `http://localhost:8000` (localhost skaitās drošs konteksts SW/IndexedDB vajadzībām).

## Par bundzinieku
Ja eksistē `data/ABOUT.md` (lokāls, nav git), tajā ir info par bundzinieku: pieredze, prasmju līmenis, aktuālie BPM.
Izlasi to pirms jautājumiem par vingrinājumiem, dziesmām vai progresu.
