# TODO

## Subdivīzija, tehnika un progress

### 1. Treniņa ieraksts: jauni lauki
- [x] **Subdivīzija:** astotdaļas, trioles, sešpadsmitdaļas, sekstoles. Neobligāta, var atzīmēt vairākas
      (atsevišķas vērtības "jaukta" nav).
- [x] **Tehnika:** piemēram, Moeller vai open-close. Neobligāta, pieejama jebkuram vingrinājumam.
      Glabājas treniņa ierakstā, nevis pie vingrinājuma.
- [x] Atsevišķu kategoriju "Tehnika" neveidot.

### 2. Progress
- [x] Rādīt progresu katrai subdivīzijai atsevišķi; vairāku subdivīziju kombinācija ir sava līkne.
- [x] Ļaut filtrēt vingrinājumus un progresu pēc tehnikas.
- [x] Rādīt notis sekundē: BPM × notis sitienā / 60. Ja atzīmētas vairākas, rēķināt pēc ātrākās.
      Ja subdivīzija nav norādīta, nerādīt.

### 3. Kategorijas un vingrinājumi
- [x] Pārsaukt kategoriju "Subdivīzijas" par "Laika izjūta", arī telefonā jau esošajos datos un `meta.lastCategory`.
- [x] Pārsaukt "Off-beat (16d)" par "Off-beat" un aprakstā iekļaut abus variantus: astotdaļās sitieni uz "un",
      sešpadsmitdaļās uz "e" un "a".

### 4. JSON
- [x] Papildināt eksportu un importu ar jaunajiem laukiem un palielināt `schema` uz 2.
- [x] Importējot `schema` 1, "Subdivīzijas" pārvērst par "Laika izjūta" un trūkstošos laukus atstāt tukšus.

### 5. Datu migrācija (no `drumnotes-2026-12-25.json`)
Imports aizstāj visus datus, tāpēc tieši pirms migrācijas jāpaņem svaigs eksports, lai nepazustu jaunāki ieraksti.
- [x] Saglabāt visus 10 vingrinājumus, 16 ierakstus un to id (skaits uz 2026-12-25).
- [x] Trepe: "astotdaļas", "trioles", "sešpadsmitdaļas".
- [x] Poliritmijas trepe: "astotdaļas", "trioles".
- [x] Off-beat: "sešpadsmitdaļas".
- [x] Single paradiddle, R un L: "sešpadsmitdaļas" (pieņemts pēc apraksta).
- [x] Double stroke roll, R un L: "astotdaļas", tehnika "open-close".
- [x] Danger Keep Away: abus laukus atstāt tukšus.

### 6. Pēc ieviešanas
- [x] Projekta instrukcijās (`CLAUDE.md`, `data/CLAUDE_PROJECT.md`) nomainīt "Subdivīzijas" uz "Laika izjūta".

### 7. Vēlāk
- [ ] Pievienot subdivīziju "kvintoles" (5 notis sitienā) un vispārināt "Poliritmijas trepe" aprakstu, lai tas nav
      tikai par astotdaļām un trioļēm.

## Ideja: treniņu plānošana (vēl jāizlemj)
- [ ] Katru dienu īsa iesildīšanās ar pamatiem.
- [ ] 2–3 nedēļas fokusa vingrinājumi, ko spēlē katru dienu.
- [ ] Pārējie vingrinājumi rotē pa dienām.

## Attēli vingrinājumiem
Iespēja vingrinājumam pievienot attēlu (piem., grāmatas lapas foto, nošu fragments).
Pirmajā versijā viens attēls vingrinājumam; datu struktūra pieļauj vairākus.

Risinājums (apstiprināts 2026-12-22, vēl nav implementēts):
- **Krātuve:** atsevišķs IndexedDB store `images`: `{ id, exerciseId, blob, createdAt }`. `DB_VERSION` → 2.
  Attēlus ielādē tikai, atverot vingrinājumu, nevis startā kopā ar pārējiem datiem.
- **Izmērs:** pievienojot samazina līdz ~1600 px garākajā malā un saglabā kā JPEG (mērķis: daži simti KB).
  Oriģinālu (piem., HEIC) neglabā. Ja sīkas notis nav salasāmas, palielina līdz ~2400 px.
- **Eksports:** tajā pašā JSON kā base64, `BACKUP_SCHEMA` → 3 (2 aizņem subdivīzijas un tehnika). Importam jāpieņem arī vecās kopijas bez attēliem
  un viss jāieraksta vienā transakcijā: vai nu ielādējas viss, vai paliek vecie dati.
- **UI:** attēls redzams vingrinājuma vēstures ekrānā, pievienojams rediģēšanā. Ielogošanas ceļš nemainās.

## Ideja: automātiska rezerves kopija privātā GitHub repo (nav apstiprināts)
Pēc izmaiņām lietotne pati nosūta eksporta JSON uz atsevišķu privātu repo caur GitHub API. Dati joprojām dzīvo telefonā;
no repo lasa tikai atjaunojot.

- **Kāpēc tā:** iOS PWA nevar pati rakstīt Files/iCloud mapē un nedarbojas fonā. Savs serveris nav vajadzīgs.
- **Kad:** pēc izmaiņām (ar nelielu aizturi, lai vairāki ieraksti nonāk vienā komitā), nevis pēc taimera.
  Bez interneta nosūta nākamajā reizē.
- **Versijas:** viens fails, vecās kopijas paliek git vēsturē.
- **Tokens:** fine-grained, tikai šim repo, tikai "Contents". Ievada lietotnē; nedrīkst nonākt kodā, eksportā vai kopijā.
- **Kļūdas:** ja kopija neizdodas (piem., beidzies tokena termiņš), sākuma ekrānā tas skaidri jāparāda.
- Manuālais eksports paliek kā rezerve.
- **Jāizlemj:** ko darīt ar attēliem, jo ar tiem JSON katrā komitā būtu vairāki MB.
