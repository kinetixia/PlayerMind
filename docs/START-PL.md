<h1 align="center">PlayerMind</h1>

<p align="center">
  <strong>Sprawdź, gdzie gracz może utknąć w Twojej grze Roblox.</strong><br>
  Prześledź pierwsze minuty gry, porównaj ceny i sprawdź, czy gracz widzi i słyszy reakcję na zakup.
</p>

<p align="center">
  <a href="#instalacja"><strong>Instalacja</strong></a> &nbsp;·&nbsp;
  <a href="#przykład">Przykład</a> &nbsp;·&nbsp;
  <a href="#polecenia">Polecenia</a> &nbsp;·&nbsp;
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

```text
Pierwszy zakup  ·  Profil nowego gracza

50 monet   ███████████████   2 min 30 s
30 monet   █████████         1 min 30 s
```

**Według modelu gracz uzbiera monety minutę wcześniej.** W Studio sprawdź jeszcze, czy znajdzie sklep, zrozumie opis ulepszenia i zauważy zmianę salda po zakupie. Do testu na żywo potrzebujesz połączenia Claude Code z serwerem MCP Roblox Studio.

## Działa samo

Nie musisz znać żadnych poleceń. Poproś zwykłym zdaniem, na przykład „popraw sklep". Po edycji PlayerMind sprawdzi kod, włączy grę, zrobi zrzuty jako gracz casual i obejrzy poprawkę.

Polecenia są dla pewności:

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

Gdy masz obie wtyczki, w czasie testu na żywo [RoCore](https://github.com/kinetixia/RoCore) mierzy płynność, a PlayerMind dopisuje wynik do tego samego testu. Widać wtedy, przy którym kroku gra zwalnia. Każda wtyczka działa też osobno.

Połączenie ze Studio zostało sprawdzone na symulacji. [Scenariusze testów w Studio](STUDIO-TESTS-PL.md) prowadzą krok po kroku przez test solo, multiplayer i mobile.

## Dalej

[Instalacja i aktualizacje](../INSTALLATION.md) · [Wszystkie polecenia](../USAGE.md) · [Wyniki pomiarów](../BENCHMARKS.md) — dokumentacja angielska.

Jeśli gracz dociera do sklepu, ale gra zacina się przy jego otwieraniu, sprawdź też [RoCore po polsku](https://github.com/kinetixia/RoCore/blob/main/docs/START-PL.md).
