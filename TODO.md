# TODO

## Attēli vingrinājumiem
Iespēja vingrinājumam pievienot attēlu (piem., grāmatas lapas foto, nošu fragments).
Pirmajā versijā viens attēls vingrinājumam; datu struktūra pieļauj vairākus.

Risinājums (apstiprināts 2026-12-22, vēl nav implementēts):
- **Krātuve:** atsevišķs IndexedDB store `images`: `{ id, exerciseId, blob, createdAt }`. `DB_VERSION` → 2.
  Attēlus ielādē tikai, atverot vingrinājumu, nevis startā kopā ar pārējiem datiem.
- **Izmērs:** pievienojot samazina līdz ~1600 px garākajā malā un saglabā kā JPEG (mērķis: daži simti KB).
  Oriģinālu (piem., HEIC) neglabā. Ja sīkas notis nav salasāmas, palielina līdz ~2400 px.
- **Eksports:** tajā pašā JSON kā base64, `BACKUP_SCHEMA` → 2. Importam jāpieņem arī vecās kopijas bez attēliem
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
