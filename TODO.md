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
