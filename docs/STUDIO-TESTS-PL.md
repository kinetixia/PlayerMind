# Testy w prawdziwym Roblox Studio

Te scenariusze sprawdzają playermind 0.25.0 i rocore 0.14.0 w Studio. Cały zestaw zajmuje około godziny. Możesz go zrobić po kawałku albo wysłać komuś, kto ma Studio.

> [!IMPORTANT]
> Połączenie ze Studio zostało na razie sprawdzone tylko na symulacji i w oficjalnym interpreterze Luau. Dopóki ktoś nie przejdzie tych kroków, traktuj je jako niepotwierdzone w prawdziwym Studio.

## Przygotowanie

1. Potrzebujesz Windows albo macOS, aktualnego Roblox Studio, Node.js 20+ i Claude Code na tym samym komputerze.
2. Zrób **kopię gry** i testuj na kopii. Wtyczki niczego nie zmieniają, ale sama gra może zapisywać dane w DataStore.
3. W Studio wejdź w **Assistant > ... > Settings > MCP Servers** i włącz **Enable Studio as MCP server**.
4. W Claude Code zainstaluj obie wtyczki oraz oficjalną wtyczkę **Roblox Studio** (wpisz `/plugin` i ją wyszukaj).

```text
/plugin marketplace add kinetixia/playermind
/plugin install playermind@playermind
/plugin marketplace add kinetixia/rocore
/plugin install rocore@rocore
```

5. Uruchom Claude Code ponownie.

## 1. Czy wtyczki widzą otwartą grę

| Krok | Oczekiwany wynik |
| --- | --- |
| Otwórz grę w Studio. W **pustym folderze** uruchom Claude Code i wpisz `/playermind:start studio` | Nazwa Twojej gry i powód wyboru: tylko jedno otwarte miejsce |
| Wpisz `/rocore:profile` | Ta sama gra i ta sama liczba skryptów |
| Otwórz drugie okno Studio z pustym Baseplate i wpisz `/playermind:start studio` jeszcze raz | Nadal Twoja gra albo lista okien z pytaniem. Nigdy Baseplate |
| Zamknij Studio i wpisz `/playermind:start studio` | Zrozumiały komunikat, co włączyć, bez zawieszenia |

## 2. Analiza bez eksportowania skryptów

| Krok | Oczekiwany wynik |
| --- | --- |
| W pustym folderze wpisz `/playermind:start` | Problemy znalezione w kodzie gry. Ścieżki zaczynają się od `studio/` |
| Wpisz `/rocore:scan` | Lista kosztownych wywołań z tych samych skryptów |
| Zajrzyj do folderu | Są tylko `.playermind` i `.rocore`. Nie ma żadnych plików ze skryptami |
| Zmień jeden skrypt w Studio i wpisz `/playermind:start studio analyze` | Inny skrót kodu niż poprzednio |

Jeśli masz projekt Rojo, zmień skrypt tylko w Studio i wpisz `/playermind:start studio` w folderze projektu. Powinna się pojawić nazwa pliku, który się różni.

## 3. Test solo na komputerze

1. Wpisz `/playermind:experiment J-first-upgrade first-time --level C`. Jeśli gra nie ma sklepu, wybierz inną ścieżkę z `/playermind:experiment journeys`.
2. Claude uruchamia test, gra i zapisuje obserwacje. W trakcie rocore mierzy płynność klienta, a potem serwera.

| Co sprawdzić | Oczekiwany wynik |
| --- | --- |
| Liczba graczy i urządzenie | 1 gracz, desktop, prawdziwa rozdzielczość okna |
| Saldo | Takie samo jak na ekranie gry |
| Pomiar rocore | FPS podobne do **Shift+F5** w Studio. Wynik jest w tym samym teście playermind |
| Skrót kodu w trakcie gry | playermind nie zgłasza, że nie odczytał kodu podczas testu |
| Koniec testu | Studio wraca do trybu edycji |

## 4. Multiplayer

1. Wpisz `/playermind:experiment J-multiplayer social --level C --players 2`. Jeśli tej ścieżki nie ma na liście, użyj ścieżki z punktu 3 i dodaj `--players 2`.
2. Gdy Claude o to poprosi, wybierz w Studio **Test > Clients and Servers** z **2 graczami** i kliknij **Start**.

| Co sprawdzić | Oczekiwany wynik |
| --- | --- |
| Liczba graczy | 2 |
| Nagroda za jedną akcję | Dostaje ją tylko jeden gracz i tylko raz |
| Stan rundy | Taki sam na obu ekranach |
| Jeden gracz wychodzi | Drugi może grać dalej |
| Ten sam test w zwykłym trybie solo | Wynik **inconclusive**, nawet jeśli Claude uzna test za udany |

Zapisz, który klient odpowiadał na pytania wtyczek. Dokumentacja Robloxa tego nie wyjaśnia.

## 5. Mobile

1. Wpisz `/playermind:experiment J-first-upgrade first-time --level C --device phone`.
2. Jeśli Claude nie ustawi urządzenia sam, włącz w Studio symulator urządzeń i wybierz telefon w poziomie.

| Co sprawdzić | Oczekiwany wynik |
| --- | --- |
| Urządzenie | phone i rozdzielczość telefonu |
| Przyciski | Zgłoszone są te mniejsze niż 44 px i te poza ekranem |
| Sterowanie | Przycisk skoku i drążek nie zasłaniają sklepu ani innych przycisków |
| Cała ścieżka | Da się ją przejść samym dotykiem |
| Ten sam test bez symulatora | Wynik **inconclusive** |

Symulator zmienia ekran i dotyk, ale gra dalej działa na procesorze komputera. Płynność sprawdź na prawdziwym telefonie. Opublikuj kopię gry jako prywatną, zagraj 5 minut i zapisz model telefonu oraz miejsca, w których gra przycina.

## 6. Zmiana i porównanie

1. W `/rocore:profile measure` zmierz moment, w którym gra zwalnia.
2. Popraw jedną rzecz wskazaną przez `/rocore:scan` i powtórz tę samą trasę oraz pomiar.
3. Poproś o porównanie obu plików przez `/rocore:profile`.

Oczekiwany wynik to `matched` i różnica p95. Jeśli zmienisz liczbę graczy albo urządzenie, rocore powinien odmówić porównania.

## 7. Agenci, którzy sami grają

Testuj na **nieopublikowanej kopii** gry. W trakcie testu nie ruszaj myszy ani klawiatury w oknie Studio.

1. Wpisz `/playermind:play`. Zobaczysz scenariusze z kodu ze statusem **GENERATED**.
2. Poproś o uruchomienie `P-join`, potem `P-earn` i `P-explore`. Przed każdym testem Claude pokazuje, co zrobi, i czeka na zgodę.

| Co sprawdzić | Oczekiwany wynik |
| --- | --- |
| Przed zgodą | Test się nie uruchamia, a postać stoi |
| `P-join` | **PASS** z tymi samymi statystykami co na tablicy wyników |
| `P-earn` | Postać sama idzie do nagrody. Zmiana salda w raporcie zgadza się z ekranem |
| Przytrzymanie klawisza | ProximityPrompt z `HoldDuration` działa |
| Kliknięcia | Przycisk w menu i ClickDetector reagują |
| Pola dotykowe | `P-explore` znajduje części ze zdarzeniem `Touched`, na przykład monety |
| Przerwanie testu klawiszem Esc w Claude Code | Studio wraca do edycji, a sesja ma status **NOT_VERIFIED** |
| `P-remotes` w kopii | Każdy remote dostaje 7 wartości. Wynik **FAIL** ma pokazywać prawdziwą zmianę statystyki |
| Ten sam test w opublikowanej grze | Odmowa przed startem. Studio zostaje w trybie edycji |

Przy złym wyniku skopiuj cały raport z `/playermind:play`. Są w nim akcje i powody decyzji agenta.

## 8. Wzrok, słuch i rytm przycięć

Uruchom test gry i wpisz `/playermind:senses look`.

| Krok | Oczekiwany wynik |
| --- | --- |
| Zwykły ekran gry | Zrzut się udaje, a nazwy przycisków zgadzają się z grą |
| Dodaj do ScreenGui przezroczysty `Frame` z `Active = true` na cały ekran, nad przyciskami | Przyciski są zgłoszone jako zasłonięte i podana jest nazwa tej ramki |
| Otwórz sklep, który zakrywa HUD | Informacja o otwartym oknie, a nie błąd |
| Symulator telefonu i przycisk w prawym dolnym rogu | Zgłoszona kolizja z przyciskiem skoku |
| Dodaj skrypt z pętlą `task.wait(1)`, która co obrót wykonuje ciężką pracę, i wpisz `/rocore:profile measure` | Przycięcia co około 1 s i nazwa tego skryptu |
| Dwa pomiary bez żadnej zmiany w kodzie, potem `/rocore:profile` | Zwykle informacja, że różnica mieści się w szumie |

## 9. Autopilot, który sam patrzy

Nie wpisuj żadnych komend. Poproś zwykłym zdaniem, na przykład „popraw wygląd sklepu".

| Krok | Oczekiwany wynik |
| --- | --- |
| Gra nieopublikowana, Studio w trybie edycji | Po zmianie gra sama się włącza, sklep się otwiera, gra się wyłącza. Claude opisuje, co widział jako gracz casual |
| Gra opublikowana | Claude pyta o zgodę, zanim cokolwiek uruchomi. Przy następnej zmianie już nie pyta |
| Przycisk, który wysyła coś do serwera, na przykład `ClaimDaily` | Wtyczka go nie wciska i mówi dlaczego |
| Rojo wyłączone | Informacja, że Studio ma stary kod. Bez oceny starego ekranu |
| Gra włączona przez Ciebie przed zmianą | Prośba o jej zatrzymanie. Wtyczka sama jej nie wyłącza |
| Nazwij przycisk sklepu tak, żeby nic nie mówił, na przykład `Sack`, i popraw sklep | Wtyczka i tak otwiera sklep, bo czyta z kodu, co robi przycisk |
| Przycisk, którego kod prosi o Robux albo wysyła zakup na serwer | Wtyczka go nie naciska i podaje powód |
| Powiedz „to nie jest błąd, bo..." przy zgłoszeniu | Zgłoszenie nie wraca przy następnym sprawdzeniu |

## 10. rocore bez komend

| Krok | Oczekiwany wynik |
| --- | --- |
| Poproś Claude o skrypt, który co klatkę przegląda cały `Workspace` | Po edycji rocore zgłasza nowy problem. Przed końcem pracy Claude sprawdza to miejsce |
| Poproś o zwykłą zmianę tekstu w innym skrypcie | rocore milczy, także o starych problemach |
| Otwórz drugą sesję Claude w tym samym folderze i zmień w niej inny skrypt | Pierwsza sesja nadal pamięta swoje ostrzeżenia |
| Poproś o zmianę skryptu z pętlą prosto w Studio, bez plików na dysku | Przed końcem pracy Claude skanuje Studio |

## 11. Czy symulacja mówi prawdę

Tu porównujemy symulowany przebieg z prawdziwym Studio.

1. Zapisz grę w folderze projektu: **File > Save to File**.
2. Poproś Claude: „uruchom próbę bez Studio" albo wpisz `/playermind:play rehearse`.
3. Przy każdym problemie oznaczonym `certain` zrób w Studio to samo, co sztuczny gracz, i sprawdź okno **Output**.
4. Zapisz, które błędy się powtórzyły, a których Studio nie pokazuje.
5. Zagraj w Studio pięć minut. Zapisz czerwone błędy z **Output**, których próba nie znalazła.
6. Jeśli masz rocore, wpisz `/rocore:profile rehearse`. Porównaj najbardziej zajęte miejsca z **MicroProfilerem** albo **Script Profilerem**.

7. Wpisz `playermind rehearse actions`. Użyj w Studio pięciu przycisków z tej listy i sprawdź, czy zabierają i dają to samo.

## Co odesłać

Skopiuj i uzupełnij:

```text
System i wersja Studio:
1. Wykrywanie:      OK / problem:
2. Bez eksportu:    OK / problem:
3. Solo:            OK / problem:
4. Multiplayer:     OK / problem:   który klient odpowiadał:
5. Mobile:          OK / problem:   prawdziwy telefon:
6. Porównanie:      OK / problem:
7. Agenci:          OK / problem:   które punkty:
8. Zmysły i rytm:   OK / problem:   które punkty:
9. Autopilot:       OK / problem:   które punkty:
10. rocore sam:     OK / problem:   które punkty:
Komunikaty błędów (dokładna treść):
```

Jeśli wykrywanie nie działa, najbardziej pomoże to, co w Claude Code zwrócą narzędzia `list_roblox_studios` i `get_studio_state`. Przed wysłaniem usuń nazwę gry i ID, jeśli są prywatne. Nie wysyłaj skryptów gry ani zrzutów z nickami innych graczy.
