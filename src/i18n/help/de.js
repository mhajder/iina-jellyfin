// German help page.
(function (strings) {
  if (typeof module === 'object') module.exports = strings;
  else (window.JELLYFIN_HELP = window.JELLYFIN_HELP || {}).de = strings;
})({
  'help.pageTitle': 'Hilfe zum Jellyfin-Plugin',
  'help.intro.title': 'Jellyfin für IINA',
  'help.intro.1':
    'Durchsuchen Sie Ihren Jellyfin-Server direkt in IINA und spielen Sie Filme, Serien und Musik ab – Titel, Untertitel, Fortschritt und nächste Episoden werden automatisch verwaltet.',
  'help.start.title': 'Erste Schritte',
  'help.start.1':
    'Jellyfin-Browser öffnen: <strong>Erweiterung → Jellyfin-Browser anzeigen</strong> (<kbd>⌘⇧J</kbd>) oder den Tab <strong>Jellyfin</strong> in der Seitenleiste des Players.',
  'help.start.2':
    'Auf <strong>Server hinzufügen</strong> klicken und die Server-URL eingeben, zum Beispiel <code>http://192.168.1.100:8096</code>.',
  'help.start.3':
    'Mit Benutzername und Passwort anmelden oder <strong>Quick Connect</strong> verwenden und den Code in einer anderen Jellyfin-App bestätigen.',
  'help.start.4':
    'Auch das Öffnen eines Jellyfin-Links mit API-Schlüssel (etwa eines Download-Links) fügt diesen Server hinzu und meldet Sie an, sofern <strong>Über Jellyfin-Links anmelden</strong> nicht ausgeschaltet ist.',
  'help.browse.title': 'Durchsuchen und Abspielen',
  'help.browse.1':
    'Karten unter Weiterschauen und Als Nächstes spielen mit einem Klick. Ein Film, eine Serie oder ein Album öffnet zuerst seine Seite: Klicken Sie dort auf <strong>Abspielen</strong> oder auf eine Episode oder einen Titel. Suche, Weiterschauen, Ihre Mediatheken, Favoriten und Musikalben finden Sie im Browser; beim Abspielen eines Albums werden alle seine Titel eingereiht. <strong>Mediatheken</strong> zeigt alle Video- und Musikmediatheken des Servers, auch Heimvideos, und öffnet sie Ordner für Ordner.',
  'help.browse.2':
    'Standardmäßig öffnet sich jedes Video in einem neuen IINA-Fenster, damit Sie weiter stöbern können. Schalten Sie <strong>Medien in neuem IINA-Fenster öffnen</strong> aus, um im aktuellen Fenster abzuspielen.',
  'help.browse.3':
    'Sie können mehrere Server hinzufügen und im Browser zwischen ihnen wechseln. Beim Abmelden wird der Server entfernt; zum erneuten Hinzufügen benötigen Sie seine URL und Ihre Zugangsdaten.',
  'help.browse.userData':
    'Mit den Tasten ✓ und ♥ bei einem Film oder einer Episode markieren Sie ihn als gesehen oder ungesehen und fügen ihn zu den Favoriten hinzu oder entfernen ihn daraus. Serien, Alben, Interpreten und Titel haben nur ♥.',
  'help.playing.title': 'Während ein Jellyfin-Video läuft',
  'help.playing.1': 'Jede dieser Funktionen lässt sich in den Plugin-Einstellungen ausschalten:',
  'help.playing.2':
    '<strong>Titel</strong>: Das Fenster zeigt den Jellyfin-Titel statt des Dateinamens des Streams.',
  'help.playing.3':
    '<strong>Fortschritt</strong>: Die Wiedergabe wird dort fortgesetzt, wo Sie aufgehört haben, Ihre Position wird alle 10 Sekunden an Jellyfin gesendet, und der Eintrag wird bei 95 % als gesehen markiert.',
  'help.playing.4':
    '<strong>Nächste Episode</strong>: Die nächste Episode wird eingereiht und startet, wenn die aktuelle endet – auch über das Staffelende hinaus.',
  'help.playing.5':
    '<strong>Intro und Abspann überspringen</strong>: Während eines Intros, Rückblicks, Abspanns, einer Vorschau oder Werbung erscheint über dem Video eine Schaltfläche <strong>Überspringen</strong>. Darauf klicken oder <kbd>⌘⇧K</kbd> drücken. Läuft der Abspann bis zum Ende und ist eine weitere Episode eingereiht, lautet sie <strong>Nächste Episode</strong>, oder <strong>Nächstes abspielen</strong>, wenn in der Wiedergabeliste etwas anderes folgt. Jede Art kann auch automatisch übersprungen werden, nach einem 5-Sekunden-Countdown mit einer Schaltfläche <strong>Abbrechen</strong>, und als Kapitel markiert werden (auf der Zeitleiste sichtbar, wenn die IINA-Einstellung für Kapitelpositionen eingeschaltet ist). Erfordert Jellyfin 10.10 oder neuer mit einem Segment-Plugin wie Intro Skipper auf dem Server.',
  'help.playing.6':
    '<strong>Audio und Untertitel</strong>: Das Audio in Ihrer bevorzugten Sprache wird ausgewählt. Untertitel werden nur eingeschaltet, wenn Sie eine andere Sprache der des Audios vorziehen; mit <strong>Untertitel immer anzeigen</strong> auch in der Sprache des Audios.',
  'help.playing.7':
    '<strong>Untertiteldateien</strong>: Die externen Untertiteldateien des Eintrags in Ihren bevorzugten Sprachen werden heruntergeladen. Untertitel in der Videodatei stehen in IINA bereits zur Verfügung.',
  'help.menu.title': 'Menü „Erweiterung“',
  'help.menu.1': 'Unter <strong>Erweiterung</strong> in der Menüleiste, im Abschnitt Jellyfin:',
  'help.menu.2':
    '<strong>Jellyfin-Untertitel herunterladen</strong>: Die Untertiteldateien erneut herunterladen.',
  'help.menu.3': '<strong>Jellyfin-Titel festlegen</strong>: Den Titel erneut abrufen.',
  'help.menu.4': '<strong>Jellyfin-Browser anzeigen</strong> (<kbd>⌘⇧J</kbd>): Den Browser öffnen.',
  'help.menu.5':
    '<strong>Intro/Abspann überspringen</strong> (<kbd>⌘⇧K</kbd>): Das gerade laufende Intro, den Rückblick, Abspann, die Vorschau oder Werbung überspringen, auch während eines Countdowns zum automatischen Überspringen.',
  'help.menu.userData':
    '<strong>Gesehen</strong> und <strong>Favorit</strong>: abgehakt, wenn das wiedergegebene Objekt in Jellyfin gesehen oder ein Favorit ist. Ein Klick ändert es, im selben Konto, an das der Wiedergabefortschritt geht.',
  'help.menu.6':
    '<strong>Jellyfin-Version</strong>: Nur für Einträge mit mehreren Versionen in Jellyfin (zum Beispiel 4K und 1080p). Wechselt die Version und behält Ihre Position bei.',
  'help.links.title': 'Jellyfin-Links direkt öffnen',
  'help.links.1':
    'Links, die auf anderem Weg in IINA geöffnet werden (URL öffnen, eine Browsererweiterung, Syncplay), werden genauso behandelt, wenn sie auf einen Jellyfin-Eintrag verweisen und einen API-Schlüssel enthalten, zum Beispiel:',
  'help.links.2':
    'Server hinter einem Reverse-Proxy-Pfad, etwa <code>https://example.com/jellyfin</code>, funktionieren ebenfalls.',
  'help.links.3':
    'Auch Links auf Jellyfin-Webseiten funktionieren, etwa <code>https://server/web/#/details?id={ItemId}</code> aus der Adressleiste von Jellyfin, für einen Server, bei dem du im Jellyfin-Browser angemeldet bist. Ein Film, eine Episode oder ein Titel wird abgespielt; eine Playlist, ein Album oder eine Staffel spielt alle Einträge der Reihe nach; eine Serie spielt ihre nächste Episode.',
  'help.troubleshooting.title': 'Fehlerbehebung',
  'help.troubleshooting.1': 'Es wurden keine Untertitel heruntergeladen',
  'help.troubleshooting.2':
    'Heruntergeladen werden nur externe Untertiteldateien, und nur in Ihren bevorzugten Sprachen. Prüfen Sie die Sprachcodes in den Einstellungen oder schalten Sie <strong>Untertitel in allen Sprachen herunterladen</strong> ein. In die Datei eingebettete Untertitel finden Sie im IINA-Menü „Untertitel“.',
  'help.troubleshooting.3': 'Die falsche Audio- oder Untertitelspur ist ausgewählt',
  'help.troubleshooting.4':
    'Ordnen Sie Ihre Sprachen nach Präferenz, die bevorzugte zuerst. Eine in den Audio- oder Untertiteleinstellungen von IINA festgelegte bevorzugte Sprache hat Vorrang vor dem Plugin. Um die Standardspuren der Datei beizubehalten, schalten Sie <strong>Audio und Untertitel in meinen Sprachen wählen</strong> aus.',
  'help.troubleshooting.5': 'Untertitel sind aus, wenn das Audio in meiner Sprache ist',
  'help.troubleshooting.6':
    'Das ist der Standard: Untertitel in der Sprache, die Sie bereits hören, bleiben aus. Um sie trotzdem anzuzeigen, schalten Sie <strong>Untertitel immer anzeigen</strong> ein. Dafür ist <strong>Audio und Untertitel in meinen Sprachen wählen</strong> erforderlich, und eine in den IINA-Einstellungen festgelegte bevorzugte Untertitelsprache hat Vorrang.',
  'help.troubleshooting.7': 'Der Fortschritt erscheint nicht in Jellyfin',
  'help.troubleshooting.8':
    'Prüfen Sie, ob <strong>Wiedergabefortschritt mit Jellyfin synchronisieren</strong> eingeschaltet ist. Der Fortschritt geht an das Konto, dessen API-Schlüssel im Link steht, außer <strong>An mein angemeldetes Konto melden</strong> ist eingeschaltet.',
  'help.troubleshooting.9': 'Es erscheint keine Schaltfläche „Intro überspringen“',
  'help.troubleshooting.10':
    'Die Zeiten für Intro und Abspann stammen vom Jellyfin-Server, nicht von IINA. Der Server benötigt Jellyfin 10.10 oder neuer und ein Plugin, das sie erkennt, etwa Intro Skipper. Führen Sie nach der Installation des Plugins dessen Erkennungsaufgabe unter „Geplante Aufgaben“ in Jellyfin aus.',
  'help.troubleshooting.11': 'Ein Problem melden',
  'help.troubleshooting.12':
    'Schalten Sie <strong>Debug-Protokollierung</strong> in den Plugin-Einstellungen und die Protokollierung in den erweiterten Einstellungen von IINA ein, reproduzieren Sie das Problem und eröffnen Sie dann ein Issue unter <a href="https://github.com/mhajder/iina-jellyfin/issues">github.com/mhajder/iina-jellyfin</a> mit angehängtem Protokoll. API-Schlüssel und Tokens werden aus den Protokollen des Plugins entfernt.',
});
