<script lang="ts">
	import { resolve } from '$app/paths';
	import { fetchAuthOptions } from '#lib/api/auth.js';

	const sections = [
		'1. Verantwortlicher',
		'2. Erhobene Daten',
		'3. Zweck der Verarbeitung',
		'4. Anmeldung mit Passkey, Google oder GitHub',
		'5. Öffentliche Freigaben',
		'6. Rechtsgrundlage',
		'7. Speicherdauer',
		'8. Ihre Rechte',
		'9. Cookies und Speicher im Browser',
		'10. Empfänger und externe Dienste',
		'11. Kontakt'
	];
	let policyVersion = $state('');

	$effect(() => {
		void fetchAuthOptions()
			.then((options) => (policyVersion = options.privacy_policy.version))
			.catch(() => (policyVersion = ''));
	});
</script>

<svelte:head>
	<title>Datenschutzerklärung – LILLY</title>
</svelte:head>

<div class="public-article min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8 max-w-3xl mx-auto">
	<a class="guest-only public-link mb-4" href={resolve('/')}>
		<img class="ink-icon" src="/public/back.svg" alt="" />Zur Startseite
	</a>
	<h1 class="text-2xl sm:text-3xl font-bold mb-6" style="color: var(--text-primary);">
		Datenschutzerklärung
	</h1>

	<p class="mb-6 text-sm" data-testid="privacy-policy-version">
		Version {policyVersion || 'wird geladen'}
	</p>

	<nav id="inhalt" class="policy-index mb-8 rounded-xl p-5" aria-label="Inhalt">
		<h2>Inhalt</h2>
		{#each sections as title, i (title)}
			<a href={resolve(`privacy#abschnitt-${i + 1}`)} class="public-link">
				{title}<img class="ink-icon" src="/public/more.svg" alt="" />
			</a>
		{/each}
	</nav>
	<div class="space-y-6 text-sm" style="color: var(--text-secondary);">
		<section id="abschnitt-1">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[0]}
			</h2>
			<p>
				Verantwortlich für die Datenverarbeitung auf dieser Plattform ist der Betreiber von LILLY.
				Name, Anschrift und Kontaktdaten des Betreibers finden Sie im
				<a class="link" href={resolve('imprint')}>Impressum</a>
				.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-2">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[1]}
			</h2>
			<p>
				Bei der Registrierung und Nutzung von LILLY werden folgende personenbezogene Daten erhoben:
			</p>
			<ul class="list-disc list-inside mt-2 space-y-1">
				<li>Anzeigename</li>
				<li>E-Mail-Adresse</li>
				<li>Passwort-Hash (Argon2id; das Klartextpasswort wird nicht gespeichert)</li>
				<li>
					Bei Nutzung von Passkeys: öffentlicher Schlüssel, technische Kennungen, Signaturzähler,
					Name sowie Zeitpunkte von Erstellung und letzter Nutzung
				</li>
				<li>
					Bei Nutzung des zweiten Faktors: das verschlüsselte Geheimnis der Authenticator-App,
					Zeitpunkt der Aktivierung und nicht lesbare Prüfwerte der Wiederherstellungscodes
				</li>
				<li>
					Sicherheitsereignisse wie hinzugefügte Passkeys, Änderungen am zweiten Faktor oder falsche
					Codes mit Zeitpunkt und einem nicht lesbaren Fingerabdruck der IP-Adresse
				</li>
				<li>Version und Zeitpunkt der Datenschutz-Einwilligung sowie Registrierungsweg</li>
				<li>
					Sammlungsdaten (Serien, Hefte, Auflagen, Tauschangebote, persönliche Heftnotizen und
					hochgeladene Fotos)
				</li>
				<li>
					Tausch-Matches, Tauschvorschläge, Abschlussbestätigungen und zugehörige interne
					Nachrichten
				</li>
				<li>Abgegebene und erhaltene Bewertungen zu abgeschlossenen Tauschen</li>
				<li>Kommentare und Sterne-Bewertungen zu Heften</li>
				<li>
					Meldungen zu Kommentaren und Tauschbewertungen mit Grund, freiwilliger Erläuterung,
					Zeitpunkt und Ergebnis
				</li>
			</ul>
			<p class="mt-2">
				Den Feedback-Dialog können Sie auch ohne Konto nutzen. LILLY verarbeitet dabei Ihre
				Nachricht, die gewählte Kategorie, den Zeitpunkt, die Art der aufgerufenen Seite, die
				App-Version und die Angabe, ob Sie angemeldet waren. Eine E-Mail-Adresse wird nur verwendet,
				wenn Sie sie für eine Antwort angeben oder als angemeldetes Mitglied eine Rückfrage
				erlauben.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-3">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[2]}
			</h2>
			<p>Die erhobenen Daten werden ausschließlich für folgende Zwecke verwendet:</p>
			<ul class="list-disc list-inside mt-2 space-y-1">
				<li>Bereitstellung und Verwaltung des Benutzerkontos</li>
				<li>Verwaltung der persönlichen Heftroman-Sammlung</li>
				<li>Ermöglichung des Tauschs zwischen Nutzern</li>
				<li>Benachrichtigung und private Abstimmung zu konkreten Tauschvorgängen</li>
				<li>Einschätzung von Tauschpartnern anhand freiwilliger Bewertungen</li>
				<li>Austausch über Hefte durch freiwillige Kommentare und Bewertungen</li>
				<li>Prüfung gemeldeter Kommentare und Tauschbewertungen</li>
				<li>Zusammengefasste Statistik über Serien, gesuchte Hefte und Tausche</li>
				<li>Versand von E-Mail-Benachrichtigungen (z.B. E-Mail-Verifizierung)</li>
				<li>Schutz des Kontos vor unbefugtem Zugriff</li>
				<li>Bearbeitung von Feedback und Verbesserung der Plattform</li>
			</ul>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-4">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[3]}
			</h2>
			<p class="mb-2">
				Einen Passkey bestätigen Sie auf Ihrem Gerät, zum Beispiel mit Fingerabdruck, Gesicht, PIN
				oder Sicherheitsschlüssel. Biometrische Daten, PIN und der private Schlüssel verlassen Ihr
				Gerät beziehungsweise Ihren Passwortmanager nicht in Richtung LILLY. LILLY speichert nur die
				in Abschnitt 2 genannten Angaben, um die Anmeldung zu prüfen. Ob ein Passkey auf mehrere
				Geräte übertragen wird, entscheidet der von Ihnen gewählte Passwortmanager.
			</p>
			<p class="mb-2">
				Die Anmeldung mit Passwort können Sie freiwillig mit einem zweiten Faktor absichern. LILLY
				zeigt dafür ein Geheimnis an, das Ihre Authenticator-App speichert. Die App berechnet daraus
				Codes, ohne Daten an LILLY zu senden.
			</p>
			<p>
				Optional kann die Registrierung und Anmeldung über Google oder GitHub erfolgen. LILLY fragt
				bei Google ausschließlich die Berechtigungen <code>openid</code>, <code>email</code>
				und <code>profile</code> sowie bei GitHub ausschließlich <code>read:user</code> und
				<code>user:email</code> an. Verarbeitet werden die stabile Anbieter-ID, eine bestätigte primäre
				E-Mail-Adresse und ein Anzeigename. Zugriffstoken werden nur kurzzeitig für den Anmeldevorgang
				verwendet und nicht gespeichert. Eine neue Anbieter-Identität wird bei übereinstimmender E-Mail
				erst nach Anmeldung am bestehenden LILLY-Konto und ausdrücklicher Bestätigung verknüpft.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-5">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[4]}
			</h2>
			<p>
				Profil und Sammlung sind standardmäßig privat und können unabhängig voneinander öffentlich
				freigegeben werden. Bei einer öffentlichen Sammlung werden auch die darin gespeicherten
				persönlichen Heftnotizen öffentlich angezeigt. Die Freigabe kann jederzeit in den
				Profileinstellungen zurückgenommen werden.
			</p>
			<p class="mt-2">
				Sind Profil und Sammlung öffentlich, erscheinen Sie ohne Anmeldung auffindbar in der Liste
				öffentlicher Sammlungen. Ein öffentliches Profil zeigt außerdem Ihre durchschnittlichen
				Tauschbewertungen und nennt Sie gegebenenfalls in der Rangliste aktiver Tauschpartner. Bei
				privatem Profil erscheint ein solcher Eintrag ohne Namen. Die Durchschnittswerte sehen
				unabhängig davon Mitglieder, mit denen ein Tausch möglich ist oder besteht.
			</p>
			<p class="mt-2">
				Private Sammlungen und Wunschlisten fließen nur als Anzahl in die Statistik ein. Serien und
				Hefte erscheinen dort erst, wenn mindestens drei Mitglieder sie besitzen oder suchen.
			</p>
			<p class="mt-2">
				Kommentare zu Heften sind für alle lesbar, auch ohne Anmeldung. Ihr Anzeigename und Avatar
				stehen nur bei öffentlichem Profil dabei. Von Ihren Sterne-Bewertungen sind nur Anzahl und
				Durchschnitt aller Bewertungen sichtbar. Beides können Sie jederzeit ändern oder löschen.
				Administratoren können Kommentare entfernen.
			</p>
			<p class="mt-2">
				Mitglieder können fremde Kommentare und erhaltene Tauschbewertungen melden. Die Meldung
				lesen nur Administratoren. Bei einer Tauschbewertung sehen sie die Bewertung, die Namen
				beider Beteiligten, Status und Abschluss des Tauschs, aber keine Nachrichten. Wer einen
				Kommentar gemeldet hat, zeigt LILLY niemandem an. Eine Tauschbewertung kann nur das
				bewertete Mitglied melden; wird sie entfernt, ist dem anderen Mitglied daher klar, von wem
				die Meldung kam.
			</p>
			<p class="mt-2">
				Hat bei einem Tausch nur eine Seite den Erhalt bestätigt, sehen Administratoren die Namen
				beider Beteiligten, die Zahl der Hefte und die Zeitpunkte von Annahme und Bestätigung. Sie
				können den Tausch abbrechen. Nachrichten sehen sie nicht.
			</p>
			<p class="mt-2">
				Wunschliste und Tauschliste können einzeln über einen zufälligen Link geteilt werden. Wer
				den Link kennt, sieht ohne Anmeldung die Hefte der Liste sowie Auflage und Zustand, soweit
				Sie diese Angaben freigeben. Ihr Anzeigename erscheint nur bei öffentlichem Profil. Notizen,
				Fotos, E-Mail-Adresse und übrige Sammlung werden nicht angezeigt. Nach dem Abschalten ist
				der Link sofort nicht mehr erreichbar.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-6">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[5]}
			</h2>
			<p>
				Die Verarbeitung erfolgt auf Grundlage Ihrer Einwilligung (Art. 6 Abs. 1 lit. a DSGVO) sowie
				zur Erfüllung des Nutzungsvertrags (Art. 6 Abs. 1 lit. b DSGVO).
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-7">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[6]}
			</h2>
			<p>
				Ihre Daten werden so lange gespeichert, wie Ihr Benutzerkonto besteht. Nach Löschung des
				Kontos werden alle personenbezogenen Daten entfernt, sofern keine gesetzlichen
				Aufbewahrungspflichten bestehen. Beim Abschluss eines Tauschs werden persönliche Notizen und
				Fotos eines abgegebenen Exemplars nicht an den Empfänger übertragen; dessen Fotos werden
				gelöscht. Nachrichten bleiben unabhängig vom Tauschstatus erhalten. Bei endgültiger
				Kontolöschung werden die vom gelöschten Konto verfassten Texte entfernt und dessen
				Teilnehmerbezüge anonymisiert. Die berechtigte gemeinsame Historie bleibt für den anderen
				Teilnehmer erhalten. Erhaltene Tauschbewertungen werden mit dem Konto gelöscht. Abgegebene
				Bewertungen bleiben ohne Bezug zu Ihrem Konto im Durchschnitt des anderen Mitglieds. Ihre
				Kommentare und Sterne-Bewertungen zu Heften werden mit dem Konto gelöscht.
			</p>
			<p class="mt-2">
				Private Importdateien werden nach Verarbeitung, Abbruch oder Ablauf der 30-minütigen
				Vorschau zur Löschung vorgemerkt. Persönliche Exportarchive sind 24 Stunden ab
				Fertigstellung abrufbar und werden danach automatisch bereinigt. Operative Auftragsmetadaten
				werden nach sieben Tagen bereinigt. Fehlgeschlagene Dateilöschungen werden wiederholt; die
				Zugriffssperre gilt bereits ab Ablauf oder Kontolöschanforderung.
			</p>
			<p class="mt-2">
				Passkeys bleiben gespeichert, bis Sie sie entfernen oder das Konto löschen. Die Angaben
				eines begonnenen, nicht abgeschlossenen Passkey-Vorgangs verfallen nach zehn Minuten und
				werden dann automatisch bereinigt. Sicherheitsereignisse werden nach 180 Tagen gelöscht.
			</p>
			<p class="mt-2">
				Die Daten des zweiten Faktors werden gelöscht, sobald Sie ihn abschalten oder das Konto
				gelöscht wird. Text und Antwortadresse eines Feedbacks löscht LILLY nach der letzten
				Zustellung, spätestens nach 14 Tagen, die technischen Vermerke dazu nach 30 Tagen. In den
				Postfächern der Administratoren bleiben die E-Mails, bis Ihr Anliegen erledigt ist.
			</p>
			<p class="mt-2">
				Die Erläuterung einer Meldung wird mit der Entscheidung gelöscht, die übrigen Angaben 180
				Tage danach. Meldungen, die Sie gesendet haben, werden mit Ihrem Konto gelöscht, ebenso
				Meldungen zu Ihren Kommentaren. Dass Administratoren eine Tauschbewertung entfernt haben,
				bleibt vermerkt, solange der Tausch gespeichert ist, damit sie nicht erneut abgegeben wird.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-8">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">{sections[7]}</h2>
			<p>Sie haben das Recht auf:</p>
			<ul class="list-disc list-inside mt-2 space-y-1">
				<li>Auskunft über Ihre gespeicherten Daten</li>
				<li>Berichtigung unrichtiger Daten</li>
				<li>Löschung Ihrer Daten</li>
				<li>Einschränkung der Verarbeitung</li>
				<li>Datenübertragbarkeit</li>
				<li>Widerruf Ihrer Einwilligung</li>
			</ul>
			<p class="mt-2">
				Unter <a href={resolve('account/data-export')} class="link">
					Persönliche Daten exportieren
				</a>
				können Sie nach erneuter Anmeldebestätigung eine geschützte ZIP-Auskunft einschließlich Ihrer
				gespeicherten Dateien und sichtbaren Unterhaltungen anfordern. Empfangene Nachrichten sind enthalten;
				fremde private Stammdaten und Zugangsschlüssel werden ausgeschlossen.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-9">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[8]}
			</h2>
			<p>
				LILLY verwendet ausschließlich technisch notwendige Cookies zur Authentifizierung (HttpOnly,
				SameSite). Während eines Vorgangs mit einem Passkey oder zwischen Passwort und zweitem
				Faktor ordnet ein weiteres Cookie Ihren Browser für höchstens zehn Minuten diesem Vorgang
				zu. Es werden keine Tracking- oder Analyse-Cookies eingesetzt.
			</p>
			<p class="mt-2">
				Damit Sie Ihre Sammlung auch ohne Internetverbindung nutzen können, speichert LILLY nach der
				Anmeldung eine Kopie im Browser dieses Geräts: Kontodaten wie Anzeigename und
				E-Mail-Adresse, den Heftkatalog, Ihre Sammlung mit Notizen, Kennzahlen dazu und Änderungen,
				die noch nicht übertragen sind. Beim Abmelden wird diese Kopie gelöscht. Zurück bleiben
				Programmdateien, Cover und ein technischer Vermerk mit Ihrer internen Kontonummer. Er
				verhindert, dass gelöschte Daten wieder erscheinen.
			</p>
			<p class="mt-2">
				Wählen Sie ein helles oder dunkles Farbschema, merkt sich der Browser auch diese
				Einstellung. Sie wird nicht an LILLY übertragen und entfällt, sobald Sie wieder „System“
				wählen. Bei der Anmeldung über Google oder GitHub merkt sich der Browser-Tab bis zur
				Rückkehr, welche Seite Sie öffnen wollten.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-10">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				{sections[9]}
			</h2>
			<p>
				LILLY verkauft keine personenbezogenen Daten, gibt sie nicht an Werbenetzwerke weiter und
				bindet keine externen Analyse-, Werbe- oder Tracking-Dienste ein. Alle Seiten, Schriften und
				Cover werden vom LILLY-Server geladen. Beim Ansehen einer Seite erfährt daher kein Dritter
				Ihre IP-Adresse. Daten verlassen den Server nur in diesen Fällen:
			</p>
			<ul class="list-disc list-inside mt-2 space-y-1">
				<li>
					E-Mail-Versand: Der vom Betreiber gewählte Maildienst erhält E-Mail-Adresse, Anzeigename
					und Inhalt von Verifizierungs-, Passwort-, Wiederherstellungs- und Sicherheits-E-Mails.
				</li>
				<li>
					Feedback: Ihre Nachricht und eine freiwillige Antwortadresse gehen über denselben
					Maildienst an die Administratoren von LILLY.
				</li>
				<li>
					Anmeldung über Google oder GitHub: Erst wenn Sie den Anbieter auswählen, leitet LILLY Sie
					zu ihm weiter und ruft dort die in Abschnitt 4 genannten Angaben ab.
				</li>
				<li>
					Katalogimport: Der Server ruft Heftdaten und Cover bei den Quell-Wikis ab. Dabei werden
					keine Nutzerdaten übertragen.
				</li>
			</ul>
			<p class="mt-2">
				Links zu den Quell-Wikis öffnen deren Seiten erst, wenn Sie sie anklicken. Dann gelten die
				Datenschutzhinweise des jeweiligen Anbieters.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>

		<section id="abschnitt-11">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">{sections[10]}</h2>
			<p>
				Bei Fragen zum Datenschutz wenden Sie sich bitte an den Betreiber über die auf der Plattform
				bereitgestellten Kontaktmöglichkeiten.
			</p>
			<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
		</section>
	</div>

	<div class="mt-8">
		<a href={resolve('register')} class="link text-sm font-medium"> ← Zurück zur Registrierung </a>
	</div>
</div>

<style>
	.policy-index {
		background: var(--paper, var(--surface-overlay));
	}
	.policy-index a {
		display: flex;
		justify-content: space-between;
		padding-block: 0.625rem;
	}
	.policy-index h2 {
		font-weight: 700;
	}
</style>
