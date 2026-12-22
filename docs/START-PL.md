<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="images/banner-still.webp">
    <img src="images/banner.webp" width="100%" alt="Napis PlayerMind z białych klocków na różowej płycie. Mały gracz skacze po literach, utyka w literze L i wychodzi, gdy pojawia się zielony stopień">
  </picture>
</p>

<h1 align="center">Sprawdź, gdzie gracze utykają w Twojej grze Roblox</h1>

Gracz na obrazku nie wyjdzie z litery L, dopóki ktoś nie doda stopnia. PlayerMind to wtyczka do Claude Code, która szuka takich miejsc w Twojej grze: ceny nie do uzbierania, przycisku, którego nikt nie widzi, samouczka, który nagle milknie. Pokazuje plik i linię, proponuje poprawkę i sprawdza, czy zadziałała.

<p align="center">
  <a href="#instalacja"><strong>Instalacja</strong></a> &nbsp;&nbsp;
  <a href="#przykład">Przykład</a> &nbsp;&nbsp;
  <a href="#polecenia">Polecenia</a> &nbsp;&nbsp;
  <a href="../README.md" lang="en">English</a>
</p>

## Instalacja

Potrzebujesz **Node.js 20 lub nowszego** i **Claude Code**. Otwórz w nim folder projektu Roblox i wpisz po kolei te dwie komendy.

```text
/plugin marketplace add kinetixia/PlayerMind
/plugin install playermind@playermind
```

Uruchom Claude Code ponownie i wpisz **`/playermind:start`**. Zobaczysz do trzech najważniejszych problemów, każdy z miejscem w kodzie i propozycją poprawki. Pełny raport znajdziesz w pliku `.playermind/reports/latest.html`. Działa bez internetu.

Skrypty masz tylko w Studio? Nie musisz ich eksportować. Otwórz grę, wejdź w **Assistant > ... > Settings > MCP Servers** i włącz **Enable Studio as MCP server**. PlayerMind przeczyta je prosto stamtąd.

Jeśli wtyczka się nie uruchamia, wpisz `/playermind:start doctor`.

## Co dostajesz

To jeden problem z prawdziwego raportu. Powstał na [małej grze testowej z celowo zostawionymi błędami](../test/fixtures/broken/src/server/Main.server.luau#L23): gra sprzedaje produkt za Robuxy, ale nigdzie go nie wydaje.

<p>
<picture>
  <source media="(max-width: 600px)" srcset="images/finding-phone.webp">
  <img src="images/finding.webp" width="100%" alt="Problem z raportu: produkty są sprzedawane, ale nigdy nie są wydawane, plik Main.server.luau, linia 23. Niżej poprawka, sposób ponownego sprawdzenia i ograniczenia reguły">
</picture>
</p>

## Przykład

**Czy nowy gracz zdąży kupić pierwsze ulepszenie w dwie minuty?**

W [przykładowym symulatorze](../test/fixtures/simulator) gracz zaczyna z pustym portfelem i dostaje jedną monetę za kliknięcie. [Pierwsze ulepszenie](../test/fixtures/simulator/src/shared/Config.luau#L10) kosztuje 50 monet. Inną cenę sprawdzisz bez zmiany plików gry. Wystarczy zapytać Claude.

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

Nie musisz znać żadnych poleceń. Poproś zwykłym zdaniem, na przykład „popraw sklep". Po edycji PlayerMind sprawdzi kod, włączy grę, zrobi zrzuty jako gracz casual i obejrzy poprawkę.

## Polecenia

Przydają się tylko wtedy, gdy chcesz mieć pewność.

| Co chcesz sprawdzić? | Polecenie |
| --- | --- |
| Jakie są trzy największe problemy? | `/playermind:start` |
| Czy poprawka działa? Czy mogę wydać? | `/playermind:verify` |
| Które ceny nie pasują? | `/playermind:economy` |
| Czy klient może oszukiwać? | `/playermind:security` |
| Czy nowy gracz przejdzie samouczek? | `/playermind:experiment` |
| Czy agent przejdzie to w Studio? | `/playermind:play` |
| Czy przycisk dobrze widać i słychać? | `/playermind:senses` |

Po poleceniu możesz dopisać temat, na przykład `/playermind:start studio`, `/playermind:start doctor` albo `/playermind:verify gate`.

Możesz też opisać cel własnymi słowami.

> Sprawdź, co widzi nowy gracz po pierwszej nagrodzie. Pokaż, gdzie może utknąć, i zaproponuj test w Studio. Zostaw pliki gry bez zmian.

<details>
<summary><strong>Jak czytać wyniki?</strong></summary>

- **Analiza kodu** wskazuje plik, linię i rozpoznane zależności. Przy dynamicznych wywołaniach część ścieżki może pozostać nieznana.
- **Symulacja** korzysta z konfiguracji i założeń o tempie gry. Rzeczywiste zachowanie graczy wymaga osobnego pomiaru.
- **NOT_VERIFIED** oznacza, że brakuje potwierdzenia. Przykładowo sam zapis w kodzie nie dowodzi, że gracz odzyska przedmiot po ponownym wejściu.
- **HOLD** wskazuje przeszkodę w spełnieniu kryteriów wydania. Otwórz wskazany plik lub uzupełnij wymagany test i ponów sprawdzenie.

</details>

## Razem z RoCore

<p><img src="images/together.webp" width="100%" alt="Klockowy gracz idzie z różowej płyty z literami PM na żółtą z literami RO, gdzie jeden słupek klatki jest dużo wyższy od reszty"></p>

Gdy masz obie wtyczki, w czasie testu na żywo [RoCore](https://github.com/kinetixia/RoCore) mierzy płynność, a PlayerMind dopisuje wynik do tego samego testu. Widać wtedy, przy którym kroku gra zwalnia. Każda wtyczka działa też osobno.

Połączenie ze Studio zostało sprawdzone na symulacji. [Scenariusze testów w Studio](STUDIO-TESTS-PL.md) prowadzą krok po kroku przez test solo, multiplayer i mobile.

## Dalej

[Instalacja i aktualizacje](../INSTALLATION.md) · [Wszystkie polecenia](../USAGE.md) · [Wyniki pomiarów](../BENCHMARKS.md) — dokumentacja angielska.

Jeśli gracz dociera do sklepu, ale gra zacina się przy jego otwieraniu, sprawdź też [RoCore po polsku](https://github.com/kinetixia/RoCore/blob/main/docs/START-PL.md).
