Mniej uprawnień: dostęp do dwóch hostów GitHuba zamiast czterech i już nie do github.com, gdzie możesz być zalogowany. Pliki wydań są teraz pobierane przez API GitHuba (api.github.com i release-assets.githubusercontent.com).

Aktualizacja z 1.0.0: Firefox nie przyznaje nowych uprawnień przy aktualizacji, więc IntactWarden otwiera swoją stronę konfiguracji. Wybierz „Przyznaj dostęp”, aby zezwolić na api.github.com; do tego czasu sejfy są blokowane jako „Kompilacja niezweryfikowana”. Pierwsza wizyta w każdym sejfie pobierze potem jego wydanie z GitHuba jeszcze raz (ok. 40–50 MB).

Poprawki: duży skrypt z wolnego, samodzielnie hostowanego serwera nie traci już ochrony po 60 sekundach, a „Spróbuj ponownie” odpowiada od razu, gdy wydanie jest już znane.

Poza podpisem AMO każdy plik tego pakietu jest bajt w bajt taki sam jak w wydaniu v1.0.1 na GitHubie: https://github.com/phawrylak/IntactWarden/releases/tag/v1.0.1
