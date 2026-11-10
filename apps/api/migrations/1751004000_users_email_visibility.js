// Panel Użytkownicy potrzebuje e-maili, żeby zidentyfikować konto, a panel
// Uczestnicy — żeby znaleźć i podlinkować istniejące konto po adresie.
// PocketBase domyślnie ukrywa e-mail innych rekordów auth; włączamy widoczność
// dla wszystkich kont. Czytają je wyłącznie: właściciel, superadministrator
// i administrator pielgrzymki (reguły list/view z ADR-0044/ADR-0046).
//
// Panel Użytkownicy nadal pokazuje tylko personel (filtr `role != "user"`
// w widoku); reguły kolekcji zostają bez zmian, bo ParticipantsView szuka
// istniejących kont uczestników także po e-mailu.
const setVisibility = (app, visible) => {
  const rows = app.findRecordsByFilter('users', '', '', 100000, 0)
  for (let i = 0; i < rows.length; i += 1) {
    rows[i].set('emailVisibility', visible)
    app.save(rows[i])
  }
}

migrate(
  (app) => {
    setVisibility(app, true)
  },
  (app) => {
    setVisibility(app, false)
  },
)
