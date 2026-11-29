IntactWarden 1.0.2 może czekać z nowym wydaniem, ma prostsze okienko i zamyka kilka sposobów obejścia sprawdzania.

**Nowe**

- **Czekaj z użyciem nowego wydania** (Ustawienia, domyślnie wyłączone): przez ustawioną liczbę godzin, od 1 do 72, strona nowego wydania czeka za stroną z taką informacją, bo szkodliwe wydania bywają wykrywane i wycofywane w ciągu kilku godzin. „Otwórz mimo to” otwiera wydanie; w tym czasie IntactWarden ponownie pyta GitHuba, czy wydanie nadal tam jest i się nie zmieniło.
- **Prostsze okienko**: najpierw stan, strona i uruchomione wydanie z datą publikacji na GitHubie; Szczegóły pokazują, skąd pochodzi kod i co zostało sprawdzone.
- **Wydania niezmienne**: IntactWarden zapisuje, czy GitHub oznacza wydanie jako niezmienne (jego pliki i tag nie mogą się już zmienić), a wydanie, które później traci to oznaczenie, ma stan „Sporne wydanie”.

**Zmienione**

- **Skrypty płatności**: zanim zezwolisz na skrypt Stripe, Braintree lub PayPal, IntactWarden poleca zamiast tego doładowanie konta (PayPal lub Bitcoin, bez skryptu na stronie sejfu), a w Ustawieniach można tę możliwość wyłączyć na stałe.
- **Minimalne wersje sejfu**: wydanie starsze od tej wersji o więcej niż ok. trzy miesiące w chmurze Bitwarden albo dwanaście miesięcy na własnym serwerze jest blokowane jako „Kompilacja niezweryfikowana”, nawet jeśli zgadza się z GitHubem.
- **Ostrzej w chmurze Bitwarden**: kompilacja starsza niż najnowsza, którą ta przeglądarka tam widziała, jest blokowana, a „Kompilacja niezweryfikowana” nie ma tam opcji „Kontynuuj jednorazowo”.
- Niezgodność na serwerze Vaultwarden wskazuje teraz przewodnik dla sejfów przebudowanych ze źródeł przez dystrybucję (Arch Linux, NixOS).

**Poprawione**

- Arkusz stylów, a w Firefoksie Nightly także skrypt, który Firefox trzymał w pamięci sprzed uruchomienia IntactWarden, sprzed objęcia strony ochroną albo ze strony przepuszczonej przez „Kontynuuj jednorazowo”, nie może już zostać użyty bez sprawdzenia.

**Aktualizacja z 1.0.1**

- Nie trzeba nic robić: manifesty zbudowane przez 1.0.1 zostają, więc żadne wydanie nie jest pobierane ponownie.

Poza podpisem AMO każdy plik tego pakietu jest bajt w bajt taki sam jak w wydaniu v1.0.2 na GitHubie: https://github.com/phawrylak/IntactWarden/releases/tag/v1.0.2
