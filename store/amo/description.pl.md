IntactWarden sprawdza, czy sejfy Bitwarden i Vaultwarden uruchamiają dokładnie ten kod, który opublikowano na GitHubie. **Kod, który się nie zgadza, nie zostanie uruchomiony.**

**Dlaczego**

Szyfrowanie end-to-end w aplikacji internetowej jest warte tyle, ile kod JavaScript, który serwer wysyła przy każdej wizycie. Zmieniony serwer mógłby wysłać kod przechwytujący hasło główne tylko do Ciebie, a w praktyce nikt by tego nie zauważył. IntactWarden porównuje ten kod bajt po bajcie z wydaniem producenta na GitHubie, zanim strona będzie mogła go użyć. Całe sprawdzenie wykonuje Twoja przeglądarka; projekt nie ma własnego serwera.

**Co chroni**

- Sejf internetowy Bitwarden, łącznie z Secrets Managerem, na vault.bitwarden.com i vault.bitwarden.eu.
- Samodzielnie hostowane sejfy Bitwarden (oficjalne obrazy) i Vaultwarden: dodaj swój serwer w Ustawieniach, a IntactWarden poprosi o dostęp tylko do tego serwera.

**Jak działa**

- Firefox pozwala IntactWarden wstrzymać każdą stronę i każdy plik z kodem chronionej witryny (HTML, skrypty, style, WASM, czcionki), zanim choć jeden bajt trafi do strony. Plik zostaje przepuszczony tylko wtedy, gdy jego skrót jest na liście oczekiwanych skrótów dla kompilacji tej strony. Odpowiedzi API, w których są dane Twojego sejfu, nie są ani wstrzymywane, ani czytane.
- Oczekiwane skróty powstają w Twojej przeglądarce z wydania na GitHubie. Przy pierwszej wizycie w sejfie i pierwszej po każdym jego nowym wydaniu przeglądarka pobiera wydanie z GitHuba (ok. 40–60 MB), a do czasu sprawdzenia strona pokazuje stan Nowa kompilacja.
- Inny kod jest blokowany; jedynym obejściem jest wyłączenie dodatku. Kompilacja, której nie wyjaśnia żadne wydanie, albo wydanie zbyt stare dla tej wersji IntactWarden też jest blokowane; na Twoim własnym serwerze „Kontynuuj jednorazowo” przepuszcza jedno wczytanie strony. Skrypty płatności (Stripe, Braintree, PayPal) wymagają Twojej zgody na jedno wczytanie strony, a jedno z ustawień odrzuca je na stałe.
- Opcjonalnie wydanie opublikowane mniej niż ustaloną liczbę godzin temu czeka za stroną z informacją, że jest nowe, żeby można było poczekać z odblokowaniem sejfu: szkodliwe wydanie jest czasem wycofywane w ciągu kilku godzin.
- Ikona na pasku narzędzi pokazuje stan każdej karty: zielony (Zweryfikowano), bursztynowy (nie udowodniono), czerwony (dowód ataku albo strona, której nie dało się sprawdzić). Przypnij ją do paska: strona może podrobić wszystko, co sama rysuje, więc IntactWarden nigdy nie pokazuje „zweryfikowano” wewnątrz strony.

**Czego nie robi**

- Nie zbiera żadnych danych: żadnej telemetrii, analityki ani kont. Łączy się tylko z chronionymi witrynami i z GitHubem.
- Zielony stan oznacza, że kod strony jest kodem wydania z GitHuba, a nie że to wydanie jest nieszkodliwe. Dane z API, inne rozszerzenia i przejęte urządzenie są poza zakresem.
- Działa tylko w Firefoksie na komputery w wersji 153 lub nowszej, nie w Firefoksie na Androida: tylko Firefox pozwala rozszerzeniu sprawdzić kod, zanim się uruchomi.

**Otwarty i sprawdzalny**

Kod źródłowy, dokumentacja (po angielsku) i model bezpieczeństwa: https://github.com/phawrylak/IntactWarden. Kompilacje są powtarzalne, każdy plik zip wydania ma atestację pochodzenia (build provenance) z GitHuba, a publiczny workflow codziennie porównuje z nim pakiet udostępniany tutaj. Licencja MIT.

IntactWarden to niezależny projekt, niepowiązany z Bitwarden, Inc. ani z projektem Vaultwarden i przez nich niepopierany. „Bitwarden” jest znakiem towarowym Bitwarden, Inc.
