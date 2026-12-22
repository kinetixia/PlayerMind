<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="images/banner-still.webp">
    <img src="images/banner.webp" width="100%" alt="Napis playermind z białych klocków na różowej płycie. Mały gracz skacze po literach, utyka w literze L i wychodzi, gdy pojawia się zielony stopień">
  </picture>
</p>

<h1 align="center">Sprawdź, gdzie gracze utykają w Twojej grze Roblox</h1>

Gracz na obrazku nie wyjdzie z litery L, dopóki ktoś nie doda stopnia. playermind to wtyczka do Claude Code, która szuka takich miejsc w Twojej grze: ceny nie do uzbierania, przycisku, którego nikt nie widzi, samouczka, który nagle milknie. Pokazuje plik i linię, proponuje poprawkę i sprawdza, czy zadziałała.

<p align="center">
  <a href="#instalacja"><strong>Instalacja</strong></a> &nbsp;&nbsp;
  <a href="#przykład">Przykład</a> &nbsp;&nbsp;
  <a href="#polecenia">Polecenia</a> &nbsp;&nbsp;
  <a href="../README.md" lang="en">English</a>
</p>

## Instalacja

Potrzebujesz **Node.js 20 lub nowszego** i **Claude Code**. Otwórz w nim folder projektu Roblox i wpisz po kolei te dwie komendy.

```text
/plugin marketplace add kinetixia/playermind
```

```text
/plugin install playermind@playermind
```

Uruchom Claude Code ponownie i wpisz **`/playermind:start`**. Zobaczysz do trzech najważniejszych problemów, każdy z miejscem w kodzie i propozycją poprawki. Pełny raport znajdziesz w pliku `.playermind/reports/latest.html`. Działa bez internetu.

Skrypty masz tylko w Studio? Nie musisz ich eksportować. Otwórz grę, wejdź w **Assistant > ... > Settings > MCP Servers** i włącz **Enable Studio as MCP server**. playermind przeczyta je prosto stamtąd.

Jeśli wtyczka się nie uruchamia, wpisz `/playermind:start doctor`.

## Co dostajesz

playermind znalazł to w małej grze testowej, czytając sam kod.

<p>
<picture>
  <source media="(max-width: 600px)" srcset="images/finding-pl-phone.svg">
  <img src="images/finding-pl.svg" width="100%" alt="Gracz może zapłacić i nic nie dostać, Main.server.luau, linia 23. Problem: gra sprzedaje produkt, ale nigdzie go nie wydaje. Kto: kolekcjonerzy i gracze nastawieni na postęp, w sklepie. Poprawka: wydaj przedmiot na serwerze i zapisz przed potwierdzeniem. Test: kup go w Studio, zakupy testowe są darmowe">
</picture>
</p>

## Przykład

**Czy nowy gracz zdąży kupić pierwsze ulepszenie w dwie minuty?**

W przykładowej grze gracz zaczyna z pustym portfelem i dostaje jedną monetę za kliknięcie. Pierwsze ulepszenie, Double Click, kosztuje 50 monet. Inną cenę sprawdzisz bez zmiany plików gry. Wystarczy zapytać Claude.

> A gdyby Double Click kosztował 30 monet? Porównaj czas do pierwszego zakupu.

<p>
<picture>
  <source media="(max-width: 600px)" srcset="images/first-upgrade-pl-phone.svg">
  <img src="images/first-upgrade-pl.svg" width="100%" alt="Czas do pierwszego zakupu nowego gracza: 2 minuty 30 sekund przy cenie 50 monet, 1 minuta 30 sekund przy cenie 30 monet">
</picture>
</p>

**Według modelu gracz uzbiera monety minutę wcześniej.** W Studio sprawdź jeszcze, czy znajdzie sklep, zrozumie opis ulepszenia i zauważy zmianę salda po zakupie. Do testu na żywo potrzebujesz połączenia Claude Code z serwerem MCP Roblox Studio.

<details>
<summary><strong>To samo jako komenda</strong></summary>

```text
/playermind:experiment compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

</details>

## Działa samo

Nie musisz znać żadnych poleceń. Poproś zwykłym zdaniem, na przykład „popraw sklep”. Przy każdej edycji playermind uruchamia kod gry w symulowanym Robloksie, bez Studio. Sztuczny gracz dołącza, klika wszystko, ginie, wychodzi, wraca i próbuje oszukiwać, a Claude od razu dowiaduje się, co zepsuła zmiana. Po edycji interfejsu playermind włącza też grę w Studio, robi zrzuty jako gracz casual i ogląda poprawkę.

## Polecenia

Przydają się tylko wtedy, gdy chcesz mieć pewność.

| Polecenie | Po co |
| --- | --- |
| `/playermind:start` | Główne problemy |
| `/playermind:verify` | Czy poprawka działa |
| `/playermind:economy` | Źle dobrane ceny |
| `/playermind:security` | Czy da się oszukać |
| `/playermind:experiment` | Czy nowy gracz da radę |
| `/playermind:play rehearse` | Co się psuje, bez Studio |
| `/playermind:play` | Agent gra w Studio |
| `/playermind:senses` | Czy widać i słychać |

Po poleceniu możesz dopisać temat, na przykład `/playermind:start studio`, `/playermind:start doctor` albo `/playermind:verify gate`.

Możesz też opisać cel własnymi słowami.

> Sprawdź, co widzi nowy gracz po pierwszej nagrodzie. Pokaż, gdzie może utknąć, i zaproponuj test w Studio. Zostaw pliki gry bez zmian.

<details>
<summary><strong>Jak czytać wyniki?</strong></summary>

- **Analiza kodu** wskazuje plik, linię i rozpoznane zależności. Przy dynamicznych wywołaniach część ścieżki może pozostać nieznana.
- **Symulacja** korzysta z konfiguracji i założeń o tempie gry. Rzeczywiste zachowanie graczy wymaga osobnego pomiaru.
- **Symulowany przebieg** naprawdę uruchamia Twój kod, ale w uproszczonym Robloksie. Fizyka, animacje i grafika są tam tylko w przybliżeniu, więc czysty wynik nie gwarantuje, że wszystko zadziała w prawdziwej grze.
- **NOT_VERIFIED** oznacza, że brakuje potwierdzenia. Przykładowo sam zapis w kodzie nie dowodzi, że gracz odzyska przedmiot po ponownym wejściu.
- **HOLD** wskazuje przeszkodę w spełnieniu kryteriów wydania. Otwórz wskazany plik lub uzupełnij wymagany test i ponów sprawdzenie.

</details>

## Razem z rocore

<p>
<a href="https://github.com/kinetixia/rocore/blob/main/docs/START-PL.md">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="images/together-still.webp">
  <img src="images/together.webp" width="100%" alt="Klockowy gracz idzie z różowej płyty playermind, przeskakuje na żółtą płytę rocore i staje przy słupkach klatek, z których jeden jest dużo wyższy">
</picture>
</a>
</p>

Gdy masz obie wtyczki, w czasie testu na żywo rocore mierzy płynność, a playermind dopisuje wynik do tego samego testu. Widać wtedy, przy którym kroku gra zwalnia. Bez Studio obie korzystają z jednego symulowanego przebiegu po każdej edycji: playermind mówi, co się zepsuło, a rocore, co zaczęło bardziej obciążać grę. Każda wtyczka działa też osobno.

Połączenie ze Studio było na razie sprawdzane tylko na symulacji.

**[Otwórz rocore](https://github.com/kinetixia/rocore/blob/main/docs/START-PL.md)** · [Scenariusze testów w Studio](STUDIO-TESTS-PL.md)

## Dalej

[Instalacja i aktualizacje](../INSTALLATION.md) · [Wszystkie polecenia](../USAGE.md) · [Wyniki pomiarów](../BENCHMARKS.md)

Te trzy strony są po angielsku.
