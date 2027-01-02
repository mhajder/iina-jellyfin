// Polish help page.
(function (strings) {
  if (typeof module === 'object') module.exports = strings;
  else (window.JELLYFIN_HELP = window.JELLYFIN_HELP || {}).pl = strings;
})({
  'help.pageTitle': 'Pomoc wtyczki Jellyfin',
  'help.intro.title': 'Jellyfin dla IINA',
  'help.intro.1':
    'Przeglądaj serwer Jellyfin w IINA i odtwarzaj bezpośrednio jego filmy, seriale i muzykę, a tytuły, napisy, postęp i kolejne odcinki zostaną obsłużone automatycznie.',
  'help.start.title': 'Pierwsze kroki',
  'help.start.1':
    'Otwórz przeglądarkę Jellyfin: <strong>Wtyczka → Pokaż przeglądarkę Jellyfin</strong> (<kbd>⌘⇧J</kbd>) lub kartę <strong>Jellyfin</strong> na pasku bocznym odtwarzacza.',
  'help.start.2':
    'Kliknij <strong>Dodaj serwer</strong> i wpisz adres URL serwera, np. <code>http://192.168.1.100:8096</code>.',
  'help.start.3':
    'Zaloguj się nazwą użytkownika i hasłem lub użyj opcji <strong>Szybkie łączenie</strong> i zatwierdź kod w innej aplikacji Jellyfin.',
  'help.start.4':
    'Otwarcie linku Jellyfin zawierającego klucz API (np. linku do pobrania) również dodaje ten serwer i loguje, chyba że opcja <strong>Loguj z linków Jellyfin</strong> jest wyłączona.',
  'help.browse.title': 'Przeglądanie i odtwarzanie',
  'help.browse.1':
    'Karty Kontynuuj oglądanie i Do obejrzenia odtwarzają się jednym kliknięciem. Film, serial lub album najpierw otwiera swoją stronę: kliknij tam <strong>Odtwórz</strong> albo kliknij odcinek lub utwór. Wyszukiwanie, Kontynuuj oglądanie, biblioteki, ulubione i albumy muzyczne są w przeglądarce; odtworzenie albumu dodaje do kolejki wszystkie jego utwory. <strong>Biblioteki</strong> to lista wszystkich bibliotek wideo i muzyki na serwerze, także z filmami domowymi, otwieranych folder po folderze.',
  'help.browse.2':
    'Domyślnie każde wideo otwiera się w nowym oknie IINA, aby można było dalej przeglądać. Wyłącz <strong>Otwieraj multimedia w nowym oknie IINA</strong>, aby odtwarzać w bieżącym.',
  'help.browse.3':
    'Możesz dodać kilka serwerów i przełączać się między nimi w przeglądarce. Wylogowanie usuwa serwer; aby dodać go ponownie, potrzebne będą jego adres URL i dane logowania.',
  'help.browse.userData':
    'Przyciski ✓ i ♥ przy filmie lub odcinku oznaczają go jako obejrzany lub nieobejrzany oraz dodają go do ulubionych lub z nich usuwają. Seriale, albumy, wykonawcy i utwory mają tylko ♥.',
  'help.playing.title': 'Podczas odtwarzania wideo z Jellyfin',
  'help.playing.1': 'Każdą z tych funkcji można wyłączyć w ustawieniach wtyczki:',
  'help.playing.2':
    '<strong>Tytuł</strong>: okno pokazuje tytuł z Jellyfin, a nie nazwę pliku strumienia.',
  'help.playing.3':
    '<strong>Postęp</strong>: odtwarzanie jest wznawiane od miejsca, w którym skończono, pozycja jest wysyłana do Jellyfin co 10 sekund, a element jest oznaczany jako obejrzany po 95%.',
  'help.playing.4':
    '<strong>Następny odcinek</strong>: następny odcinek trafia do kolejki i zaczyna się po zakończeniu bieżącego, także w kolejnym sezonie.',
  'help.playing.5':
    '<strong>Pomijanie czołówki i napisów końcowych</strong>: podczas czołówki, streszczenia, napisów końcowych, zapowiedzi lub reklamy nad wideo pojawia się przycisk <strong>Pomiń</strong>. Kliknij go lub naciśnij <kbd>⌘⇧K</kbd>. Gdy napisy końcowe trwają do końca, a w kolejce jest kolejny odcinek, przycisk ma etykietę <strong>Następny odcinek</strong>, a gdy na liście odtwarzania jest coś innego – <strong>Odtwórz następny</strong>. Każdy rodzaj można też pomijać automatycznie, po 5-sekundowym odliczaniu z przyciskiem <strong>Anuluj</strong>, oraz oznaczać jako rozdziały (widoczne na pasku przewijania po włączeniu w IINA ustawienia pozycji rozdziałów). Wymaga Jellyfin 10.10 lub nowszego z wtyczką segmentów, np. Intro Skipper, na serwerze.',
  'help.playing.6':
    '<strong>Dźwięk i napisy</strong>: wybierana jest ścieżka dźwiękowa w najbardziej preferowanym języku. Napisy są włączane tylko wtedy, gdy wolisz inny język niż język dźwięku; z opcją <strong>Zawsze pokazuj napisy</strong> także w języku dźwięku.',
  'help.playing.7':
    '<strong>Pliki napisów</strong>: pobierane są zewnętrzne pliki napisów elementu w preferowanych językach. Napisy wbudowane w plik wideo są już dostępne w IINA.',
  'help.menu.title': 'Menu wtyczki',
  'help.menu.1': 'W menu <strong>Wtyczka</strong> na pasku menu, w sekcji Jellyfin:',
  'help.menu.2': '<strong>Pobierz napisy z Jellyfin</strong>: ponownie pobiera pliki napisów.',
  'help.menu.3': '<strong>Ustaw tytuł z Jellyfin</strong>: ponownie pobiera tytuł.',
  'help.menu.4':
    '<strong>Pokaż przeglądarkę Jellyfin</strong> (<kbd>⌘⇧J</kbd>): otwiera przeglądarkę.',
  'help.menu.5':
    '<strong>Pomiń czołówkę/napisy końcowe</strong> (<kbd>⌘⇧K</kbd>): przeskakuje odtwarzaną właśnie czołówkę, streszczenie, napisy końcowe, zapowiedź lub reklamę, także podczas odliczania przed automatycznym pominięciem.',
  'help.menu.userData':
    '<strong>Obejrzane</strong> i <strong>Ulubione</strong>: zaznaczone, gdy odtwarzany element jest w Jellyfin obejrzany lub ulubiony. Kliknij, aby to zmienić – na tym samym koncie, na które trafia postęp odtwarzania.',
  'help.menu.6':
    '<strong>Wersja w Jellyfin</strong>: tylko dla elementów z kilkoma wersjami w Jellyfin (np. 4K i 1080p). Przełącza wersję i zachowuje pozycję.',
  'help.links.title': 'Bezpośrednie otwieranie linków Jellyfin',
  'help.links.1':
    'Linki otwarte w IINA w inny sposób (Otwórz URL, rozszerzenie przeglądarki, Syncplay) są obsługiwane tak samo, jeśli wskazują element Jellyfin i zawierają klucz API, na przykład:',
  'help.links.2':
    'Działają też serwery za ścieżką odwrotnego proxy, np. <code>https://example.com/jellyfin</code>.',
  'help.links.3':
    'Działają też linki do stron Jellyfin, np. <code>https://server/web/#/details?id={ItemId}</code> z paska adresu Jellyfin, dla serwera, do którego zalogowano się w przeglądarce Jellyfin. Film, odcinek lub utwór zostanie odtworzony; playlista, album lub sezon odtworzy wszystkie elementy po kolei; serial odtworzy następny odcinek.',
  'help.troubleshooting.title': 'Rozwiązywanie problemów',
  'help.troubleshooting.1': 'Nie pobrano żadnych napisów',
  'help.troubleshooting.2':
    'Pobierane są tylko zewnętrzne pliki napisów i tylko w preferowanych językach. Sprawdź kody języków w ustawieniach lub włącz <strong>Pobieraj napisy we wszystkich językach</strong>. Napisy wbudowane w plik są dostępne w menu Napisy w IINA.',
  'help.troubleshooting.3': 'Wybrana jest niewłaściwa ścieżka dźwiękowa lub napisów',
  'help.troubleshooting.4':
    'Uporządkuj języki według preferencji, od najbardziej preferowanego. Preferowany język ustawiony w ustawieniach Dźwięk lub Napisy w IINA ma pierwszeństwo przed wtyczką. Aby zachować domyślne ścieżki pliku, wyłącz <strong>Wybieraj dźwięk i napisy w moich językach</strong>.',
  'help.troubleshooting.5': 'Napisy są wyłączone, gdy dźwięk jest w moim języku',
  'help.troubleshooting.6':
    'To zachowanie domyślne: napisy w języku, którego już słuchasz, pozostają wyłączone. Aby mimo to je wyświetlać, włącz <strong>Zawsze pokazuj napisy</strong>. Wymaga to opcji <strong>Wybieraj dźwięk i napisy w moich językach</strong>, a preferowany język napisów ustawiony w ustawieniach IINA ma pierwszeństwo.',
  'help.troubleshooting.7': 'Postęp nie pojawia się w Jellyfin',
  'help.troubleshooting.8':
    'Sprawdź, czy opcja <strong>Synchronizuj postęp odtwarzania z Jellyfin</strong> jest włączona. Postęp trafia na konto, do którego należy klucz API w linku, chyba że włączona jest opcja <strong>Zapisuj postęp na moim zalogowanym koncie</strong>.',
  'help.troubleshooting.9': 'Nie pojawia się przycisk Pomiń czołówkę',
  'help.troubleshooting.10':
    'Czasy czołówki i napisów końcowych pochodzą z serwera Jellyfin, a nie z IINA. Serwer musi mieć Jellyfin 10.10 lub nowszy oraz wtyczkę, która je wykrywa, np. Intro Skipper. Po zainstalowaniu wtyczki uruchom jej zadanie wykrywania w Zaplanowanych zadaniach Jellyfin.',
  'help.troubleshooting.11': 'Zgłaszanie problemu',
  'help.troubleshooting.12':
    'Włącz <strong>Logowanie debugowania</strong> w ustawieniach wtyczki oraz logowanie w ustawieniach zaawansowanych IINA, odtwórz problem, a następnie utwórz zgłoszenie na <a href="https://github.com/mhajder/iina-jellyfin/issues">github.com/mhajder/iina-jellyfin</a> z załączonym logiem. Klucze API i tokeny są usuwane z logów wtyczki.',
});
