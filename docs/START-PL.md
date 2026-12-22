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

Zainstaluj **Node.js 20 lub nowszy**. Otwórz **Claude Code** w folderze projektu Roblox. Jeśli skrypty masz tylko w Studio, nie musisz ich eksportować. Otwórz grę w Studio, wejdź w **Assistant > ... > Settings > MCP Servers** i włącz **Enable Studio as MCP server**. PlayerMind przeczyta je prosto stamtąd.

```text
/plugin marketplace add kinetixia/PlayerMind
/plugin install playermind@playermind
```

Uruchom Claude Code ponownie i wpisz **`/playermind:start`**. PlayerMind utworzy lokalny folder `.playermind/` i pokaże do trzech najważniejszych problemów. Przy każdym znajdziesz miejsce w kodzie i propozycję poprawki.

Pełny raport otworzysz w przeglądarce z pliku `.playermind/reports/latest.html`. Jeśli wtyczka się nie uruchamia, wpisz `/playermind:start doctor`.

## Przykład

**Czy nowy gracz zdąży kupić pierwsze ulepszenie w dwie minuty?**

W [przykładowym symulatorze](../test/fixtures/simulator) gracz zaczyna z pustym portfelem i dostaje jedną monetę za kliknięcie. [Pierwsze ulepszenie](../test/fixtures/simulator/src/shared/Config.luau#L10) kosztuje 50 monet. W kopii tego projektu możesz sprawdzić cenę 30 monet bez zmiany plików gry.

```text
/playermind:experiment compare --set "Upgrades[1].Price=30" --metric secondsToFirstItem --expect decrease
```

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/first-upgrade-pl-dark.svg">
  <img src="images/first-upgrade-pl-light.svg" width="100%" alt="Czas do pierwszego zakupu nowego gracza: 2 minuty 30 sekund przy cenie 50 monet, 1 minuta 30 sekund przy cenie 30 monet">
</picture>
</p>

**Według modelu gracz uzbiera monety minutę wcześniej.** W Studio sprawdź jeszcze, czy znajdzie sklep, zrozumie opis ulepszenia i zauważy zmianę salda po zakupie. Do testu na żywo potrzebujesz połączenia Claude Code z serwerem MCP Roblox Studio.

## Działa samo

Nie musisz znać żadnych poleceń. Poproś zwykłym zdaniem, na przykład „popraw sklep". Po edycji PlayerMind sprawdzi kod, włączy grę, zrobi zrzuty jako gracz casual i obejrzy poprawkę.

## Polecenia

Przydają się tylko wtedy, gdy chcesz mieć pewność.

| Co chcesz sprawdzić? | Polecenie |
| --- | --- |
| Jakie są trzy największe problemy w mojej grze? | `/playermind:start` |
| Czy poprawka zadziałała i czy wersja nadaje się do wydania? | `/playermind:verify` |
| Ile trwa postęp i które ceny nie pasują? | `/playermind:economy` |
| Czy serwer kontroluje wysokość nagród? | `/playermind:security` |
| Czy nowy gracz przejdzie samouczek albo sklep? | `/playermind:experiment` |
| Czy agent przejdzie to w działającej grze? | `/playermind:play` |
| Czy przycisk jest widoczny i słychać potwierdzenie? | `/playermind:senses` |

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
