# Matching, Tausche und Nachrichten

Dieses Dokument beschreibt den mit Issues #18, #32, #33, #34 und #174 umgesetzten Tauschablauf – von der Match-Ermittlung nach Auflage und Roman bis zur atomaren Übertragung nach beidseitiger Bestätigung.

LILLY ist eine reine Tauschplattform. Angebote, Wünsche, Matches und Tausche enthalten keine Preise, Gebote oder Zahlungen. Wie die API mit solchen Angaben umgeht, steht unter [Nur Tausch, keine Preise](api.md#nur-tausch-keine-preise).

## Matching-Regel

Ein Match zwischen zwei Konten entsteht nur, wenn beide Richtungen gleichzeitig erfüllt sind:

- Konto A besitzt mindestens einen `duplicate`-Eintrag zu einem `wanted`-Eintrag von Konto B.
- Konto B besitzt mindestens einen `duplicate`-Eintrag zu einem `wanted`-Eintrag von Konto A.
- Das Angebot passt zur gesuchten Auflage:

| Wunsch | Passendes Angebot |
| --- | --- |
| Bestimmte Auflage | Genau dieses Heft mit bekannter Auflage |
| Jede Auflage | Jedes Heft, das alle Romane des gesuchten Hefts enthält, auch bei unbekannter Auflage |

- Selbst-Matches sowie Angebote aus inaktiven Serien oder Auflagen sind ausgeschlossen.

Die Zuteilung läuft je Tauschrichtung. Wünsche für eine bestimmte Auflage kommen vor Wünschen für jede Auflage; danach entscheidet die niedrigere Eintrags-ID. Ein später zugeteilter Wunsch kann einen früheren auf ein anderes passendes Angebot verschieben, nimmt ihm aber nie das letzte. Kein Angebot und kein Wunsch kommt in einem Match zweimal vor. Ein Doppelband erfüllt deshalb nur einen Wunsch, auch wenn er zu mehreren passt.

Pro ungeordnetem Kontopaar existiert genau ein persistentes Match. Seine Items werden aus den aktuellen Collection Entries projiziert. Ein SHA-256-Fingerprint erkennt Änderungen; `revision` steigt bei jeder fachlichen Änderung. Verliert das Paar eine Richtung, wird das Match `stale`. Wird es später wieder vollständig, wird derselbe Datensatz reaktiviert.

Beide Konten erhalten beim ersten Treffer eine `trade_match`-Benachrichtigung. `trade_match_updated` wird nur bei einer Erweiterung oder Reaktivierung erzeugt. Der eindeutige Schlüssel aus Match und Revision verhindert doppelte Benachrichtigungen bei wiederholter Reconciliation.

Relevante Collection- und Wunschlistenmutationen, Vorschlagsinvalidierung, Match-Neuberechnung und daraus entstehende Benachrichtigungen laufen in derselben Datenbanktransaktion. Zusätzlich wird beim Serverstart eine vollständige Reconciliation ausgeführt.

## Datenschutzprojektion

Eine Match- oder Tauschantwort enthält nur:

- ID und Anzeigename des konkreten Partners;
- Avatar und Standort, sofern dessen Profil öffentlich ist;
- die konkret passenden beziehungsweise ausgewählten Hefte;
- die Durchschnitte der erhaltenen Tauschbewertungen;
- Match-Score, Status und fachliche Zeitstempel.

E-Mail-Adresse, persönliche Notizen, persönliche Fotos und alle nicht beteiligten Sammlungseinträge werden nicht ausgegeben. Nachrichten sind ausschließlich für Initiator und Empfänger des zugehörigen Tauschs abrufbar. Es gibt keinen Admin-Endpunkt für Nachrichteninhalte.

## Tauschstatus

Aus einem aktiven Match kann ein Teilnehmer ausgewählte Items beider Richtungen vorschlagen. Pro Match ist höchstens ein offener Tausch erlaubt.

| Status      | Bedeutung                                                                             |
| ----------- | ------------------------------------------------------------------------------------- |
| `proposed`  | Der Initiator hat einen unveränderlichen Item-Snapshot vorgeschlagen.                 |
| `accepted`  | Der Empfänger hat angenommen; die referenzierten Einträge sind reserviert.            |
| `cancelled` | Ein Teilnehmer oder ein Admin hat abgebrochen, ein vorgeschlagenes Item wurde relevant geändert oder ein Konto wird gelöscht. |
| `completed` | Beide Teilnehmer haben den Erhalt bestätigt; die Sammlungen wurden atomar übertragen. |

Nur der Empfänger darf `proposed` annehmen. Annahmen sind idempotent. Beide Teilnehmer dürfen einen vorgeschlagenen oder angenommenen Tausch abbrechen, solange niemand den Erhalt bestätigt hat. Ein Eintrag darf nicht gleichzeitig durch zwei angenommene Tausche reserviert sein. Status-, Zustands-, Auflagen- oder Löschmutationen an reservierten Einträgen liefern `409 entry_reserved_by_trade`. Ein vorgeschlagener Tausch wird bei einer relevanten Mutation stattdessen mit `items_changed` abgebrochen; sein Thread bleibt bestehen.

## Abschluss und Sammlungsübertragung

Nach der Annahme bestätigt jeder Teilnehmer den Erhalt über `POST /api/v1/me/trades/{trade_id}/complete`. Die erste Bestätigung ist idempotent, hält den Tausch im Status `accepted` und verändert noch keine Sammlung. Erst die zweite Bestätigung führt die Übertragung in einer einzigen Datenbanktransaktion aus und setzt den Tausch auf `completed`.

Mit der ersten Bestätigung endet das Recht zum Abbruch für beide Seiten: `POST /api/v1/me/trades/{trade_id}/cancel` antwortet mit `409 trade_receipt_confirmed`. Sonst könnte jemand die Hefte erhalten und den Tausch danach abbrechen, während die andere Seite ihre Exemplare schon abgegeben hat. Die Oberfläche fragt vor jeder Bestätigung und jedem Abbruch nach und nennt die Folgen.

Vor der Übertragung werden Eigentümer, Status, Heft, Zustand und die Angabe zur Auflage aller reservierten Einträge, Angebote wie Wünsche, gegen den unveränderlichen Tausch-Snapshot geprüft. Bei einer Abweichung liefert die API `409 trade_items_changed`; auch die zweite Bestätigung wird dann zurückgerollt. Parallele Wiederholungen werden über die gesperrte Tauschzeile serialisiert und erzeugen keine doppelten Exemplare.

Abgegebene `duplicate`-Einträge werden entfernt. Der jeweilige Wunscheintrag des Empfängers wird zu `owned` und übernimmt Heft, Auflage und Zustand aus dem Snapshot. Weicht das erhaltene Heft vom gesuchten ab, erhält der Eintrag dort die kleinste freie `copy_number`. Weitere Wünsche, die ein Doppelband nebenbei erfüllt, bleiben bestehen. Eine eigene Notiz am Wunscheintrag bleibt bestehen. Persönliche Notizen und Fotos des Absenders werden nicht übertragen. Die Fotos werden über die persistente Medien-Löschwarteschlange entfernt.

## Wenn die zweite Bestätigung ausbleibt

Bestätigt eine Seite den Erhalt und die andere meldet sich nicht mehr, bleiben die Hefte beider Seiten reserviert. Mitglieder wenden sich dann über „Feedback“ an die Admins.

`/admin/trades` zeigt alle angenommenen Tausche mit nur einer Bestätigung, die ältesten zuerst und höchstens 100. Admins sehen die Namen beider Beteiligten, wer bestätigt hat, die Zahl der Hefte und die Zeitpunkte von Annahme und Bestätigung. Nachrichten und Hefttitel sehen sie nicht.

Admins können einen solchen Tausch abbrechen, aber nicht abschließen, weil sie den Erhalt nicht prüfen können. Danach steht als Grund `cancelled_by_admin`, beide Seiten erhalten eine Benachrichtigung, und ihre Hefte sind wieder frei. An den Sammlungen ändert sich nichts. Das gilt auch für eigene Tausche von Admins. Hat inzwischen die zweite Seite bestätigt oder ist der Tausch schon beendet, antwortet `POST /api/v1/admin/trades/{trade_id}/cancel` mit `409 trade_not_one_sided`.

Eine Kontolöschung bricht offene Tausche unabhängig davon ab, siehe [Nachrichten und Aufbewahrung](#nachrichten-und-aufbewahrung).

## Bewertung nach dem Abschluss

Ist ein Tausch `completed`, kann jede Seite die andere freiwillig nach Zuverlässigkeit und Zustandsangaben bewerten, die eigene Bewertung ändern und zurückziehen. Eine missbräuchliche erhaltene Bewertung lässt sich beim Tausch melden. Skala, Sichtbarkeit und Löschregeln stehen unter [Community](community.md#tauschbewertungen).

## Nachrichten und Aufbewahrung

Jeder Tausch erzeugt genau einen Thread. Nachrichten sind unveränderlicher Klartext mit höchstens 4.000 Unicode-Zeichen. HTML und Markdown werden nicht interpretiert. `client_message_id` ermöglicht idempotente Wiederholungen, ohne eine Nachricht doppelt anzulegen.

Die Inbox und Threads verwenden serverseitige Paginierung. Die Oberfläche aktualisiert Threads alle zehn Sekunden und den Benachrichtigungszähler alle 30 Sekunden sowie beim Fensterfokus. Der Read-Endpunkt markiert nur empfangene Nachrichten bis zur angegebenen Nachrichten-ID und synchronisiert die zugehörigen Benachrichtigungen.

Threads und Nachrichten bleiben nach Annahme, Abschluss oder Abbruch erhalten. Fordert ein Teilnehmer die Kontolöschung an, werden offene Tausche sofort mit dem neutralen Grund `account_deletion` abgebrochen. Terminale Tausche bleiben für den anderen Teilnehmer erhalten und zeigen bereits während der Karenzzeit „Gelöschtes Konto“. Bei der endgültigen Löschung werden sämtliche Teilnehmerreferenzen entfernt und alle vom gelöschten Konto gesendeten Texte durch `[Nachricht vom gelöschten Konto entfernt]` ersetzt; Nachrichten des verbleibenden Teilnehmers bleiben unverändert. Gibt es danach keinen Teilnehmer mehr, wird die verwaiste Historie vollständig gelöscht. In geschlossenen Threads können keine neuen Nachrichten gesendet werden.

## Oberflächen

- `/trades`: Vorschläge, aktive Tausche und abgeschlossene/abgebrochene Historie;
- `/trades/offers`: eigene tauschbare Exemplare und Freigabe der Tauschliste;
- `/trades/wanted`: eigene Wunschliste und ihre Freigabe;
- `/shared/[token]`: öffentliche Ansicht einer geteilten Liste ohne Anmeldung;
- `/trades/[id]`: Tausch-Snapshot, Aktionen mit Rückfrage, Bewertung nach dem Abschluss mit Meldung und Thread;
- `/admin/trades`: Tausche mit nur einer Bestätigung (nur Admins);
- `/messages`: zentrale Inbox;
- `/messages/[id]`: einzelner Thread;
- globale Benachrichtigungsglocke: Match-, Tausch- und Nachrichtenereignisse sowie Ergebnisse gemeldeter Bewertungen.
