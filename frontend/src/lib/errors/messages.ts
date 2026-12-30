const OUTDATED_MATCH = 'Dieser Treffer ist nicht mehr aktuell. Bitte lade die Seite neu.';
const OAUTH_LINK_EXPIRED = 'Die Verknüpfung ist abgelaufen. Bitte starte sie erneut.';
const CHANGE_NOT_ACCEPTED =
	'Die Änderung konnte nicht übernommen werden. Bitte trage sie erneut ein.';
const REVIEW_MISSING =
	'Die Prüfdaten fehlen oder sind unvollständig. Bitte starte einen neuen Import.';
const LINK_USED =
	'Der Link ist ungültig, abgelaufen oder wurde bereits verwendet. Bitte fordere einen neuen an.';

/**
 * What the codes of the API mean for members. The API documents all of them in the schema
 * `ApiError`; a test compares both lists. Codes that only repeat the status, such as `not_found`,
 * are missing here, because the page knows better what did not work.
 */
export const messagesByCode: Readonly<Record<string, string>> = {
	// Sign-in and account
	SESSION_REQUIRED: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
	LOGIN_FAILED: 'E-Mail-Adresse oder Passwort stimmt nicht.',
	PASSWORD_INCORRECT: 'Das Passwort stimmt nicht.',
	EMAIL_NOT_VERIFIED: 'Deine E-Mail-Adresse wurde noch nicht bestätigt.',
	RECENT_AUTH_REQUIRED: 'Bitte bestätige zuerst deine Anmeldung.',
	REAUTH_METHOD_UNAVAILABLE:
		'Diese Anmeldeart gehört nicht zu deinem Konto. Bitte wähle eine andere.',
	PASSWORD_RESET_TOKEN_INVALID: LINK_USED,
	PRIVACY_POLICY_CHANGED:
		'Die Datenschutzerklärung wurde geändert. Bitte lies sie erneut und stimme der aktuellen Version zu.',
	OAUTH_PROVIDER_DISABLED: 'Diese Anmeldeart ist nicht eingerichtet. Bitte wähle eine andere.',
	OAUTH_LINK_REQUIRED: OAUTH_LINK_EXPIRED,
	OAUTH_LINK_CSRF_INVALID: OAUTH_LINK_EXPIRED,
	OAUTH_LINK_MISMATCH: 'Bitte melde dich mit dem Konto an, das zu dieser E-Mail-Adresse gehört.',
	OAUTH_LINK_CONFLICT: 'Dieser Anbieter ist bereits mit einem Konto verknüpft.',
	ACCOUNT_DELETION_PENDING:
		'Dein Konto ist zur Löschung vorgemerkt. Du kannst die Löschung noch widerrufen.',
	ACCOUNT_DELETION_RECOVERY_REQUIRED:
		'Hier läuft keine Kontolöschung, die du widerrufen kannst. Bitte melde dich an.',
	ACCOUNT_DELETION_CONFIRMATION_INVALID: 'Der Bestätigungstext stimmt nicht.',
	ACCOUNT_DELETION_STATE_INVALID:
		'Dein Konto lässt sich gerade nicht löschen. Bitte lade die Seite neu.',
	ACCOUNT_DELETION_WINDOW_EXPIRED: 'Die Frist für den Widerruf ist abgelaufen.',
	ADMIN_REQUIRED: 'Dieser Bereich ist nur für Admins.',
	CROSS_ORIGIN_REQUEST_REJECTED:
		'LILLY hat die Anfrage aus Sicherheitsgründen abgelehnt. Bitte öffne LILLY über die offizielle Adresse.',

	// Passkeys
	PASSKEYS_UNAVAILABLE: 'Passkeys sind auf diesem Server nicht eingerichtet.',
	PASSKEY_CEREMONY_INVALID:
		'Der Vorgang ist abgelaufen oder wurde schon verwendet. Bitte starte ihn erneut.',
	PASSKEY_REJECTED: 'Der Passkey konnte nicht geprüft werden. Bitte versuche es erneut.',
	PASSKEY_NOT_DISCOVERABLE:
		'Dieses Gerät kann keinen Passkey speichern, der ohne E-Mail-Adresse funktioniert. Bitte nutze ein anderes Gerät oder einen Passwortmanager.',
	PASSKEY_USER_NOT_VERIFIED:
		'Das Gerät hat dich nicht per PIN, Fingerabdruck oder Gesicht bestätigt. Bitte richte dort eine Bildschirmsperre oder PIN ein.',
	PASSKEY_ALREADY_REGISTERED: 'Dieser Passkey gehört bereits zu deinem Konto.',
	PASSKEY_LIMIT_REACHED:
		'Du hast die Höchstzahl an Passkeys erreicht. Entferne zuerst einen, den du nicht mehr brauchst.',
	PASSKEY_RECOVERY_INVALID: LINK_USED,
	LAST_SIGN_IN_METHOD:
		'Das ist deine einzige Anmeldemöglichkeit. Füge zuerst einen weiteren Passkey hinzu.',

	// Two-factor sign-in
	TWO_FACTOR_CODE_INVALID:
		'Dieser Code stimmt nicht oder wurde schon verwendet. Warte auf den nächsten Code in deiner App und prüfe, ob die Uhrzeit deines Geräts stimmt.',
	TWO_FACTOR_CODE_REQUIRED: 'Bitte gib zusätzlich einen Code aus deiner Authenticator-App ein.',
	TWO_FACTOR_CHALLENGE_INVALID:
		'Die Anmeldung ist abgelaufen oder es gab zu viele falsche Codes. Bitte gib dein Passwort erneut ein.',
	TWO_FACTOR_SETUP_INVALID: 'Die Einrichtung ist abgelaufen. Bitte starte sie erneut.',
	TWO_FACTOR_NOT_ENABLED:
		'Die Zwei-Faktor-Anmeldung ist inzwischen ausgeschaltet. Bitte lade die Seite neu.',
	TWO_FACTOR_PASSWORD_REQUIRED:
		'Dein Konto hat kein Passwort. Die Zwei-Faktor-Anmeldung ist deshalb nicht nötig.',

	// Collection and photos
	entry_reserved_by_trade:
		'Dieses Exemplar gehört zu einem angenommenen Tausch. Schließe den Tausch zuerst ab oder brich ihn ab.',
	collection_revision_conflict:
		'Dieses Exemplar wurde inzwischen an anderer Stelle geändert. Wähle unten rechts bei „Konflikt(e)“, welcher Stand gelten soll.',
	collection_capacity_exceeded: 'Von diesem Heft lassen sich keine weiteren Exemplare anlegen.',
	copy_already_exists:
		'Dieses Exemplar gibt es in deiner Sammlung schon. Bitte lade die Seite neu.',
	edition_without_common_novel:
		'Diese Auflage enthält keinen Roman dieses Heftes. Bitte wähle eine andere.',
	invalid_mutation_id: CHANGE_NOT_ACCEPTED,
	mutation_processing: CHANGE_NOT_ACCEPTED,
	mutation_id_reused: CHANGE_NOT_ACCEPTED,
	photo_unsupported:
		'Dieses Bild kann LILLY nicht lesen. Bitte wähle ein unbeschädigtes JPEG-, PNG- oder WebP-Bild.',
	photo_too_large: 'Dieses Foto ist zu groß. Bitte wähle ein kleineres.',
	photo_limit_reached: 'Dieses Exemplar hat schon vier Fotos. Lösche zuerst eines davon.',

	// Import and export of the collection
	invalid_document: 'Die Datei entspricht nicht dem LILLY-JSON-Format.',
	invalid_utf8: 'Die Datei muss als UTF-8 gespeichert sein.',
	invalid_csv_header: 'Die CSV-Spalten entsprechen nicht der LILLY-Vorlage.',
	invalid_csv_structure: 'Die CSV-Datei enthält fehlerhafte Anführungszeichen oder Datensätze.',
	unsupported_format: 'Bitte wähle eine CSV- oder JSON-Datei.',
	unsupported_format_version:
		'Diese Datei hat eine ältere oder unbekannte Formatversion. Bitte exportiere deine Sammlung neu oder nutze die aktuelle Vorlage.',
	unsupported_text_encoding: 'Die Textkodierung der CSV-Datei wird nicht unterstützt.',
	preview_expired: 'Die Vorschau ist abgelaufen. Bitte lade die Datei erneut hoch.',
	transfer_active: 'Ein Auftrag läuft bereits. Bitte warte auf dessen Ergebnis.',
	transfer_limit:
		'Das tägliche Limit für Datenübertragungen ist erreicht. Bitte versuche es in 24 Stunden erneut.',
	export_invalidated:
		'Kontodaten wurden inzwischen gelöscht oder geändert. Bitte fordere einen neuen Export an.',
	export_unavailable: 'Dieser Export ist nicht mehr verfügbar. Bitte fordere ihn erneut an.',

	// Trades and community
	match_stale: OUTDATED_MATCH,
	match_items_changed: OUTDATED_MATCH,
	open_trade_exists: 'Zu diesem Treffer läuft bereits ein Tausch.',
	trade_item_reserved: 'Mindestens ein Heft gehört schon zu einem anderen angenommenen Tausch.',
	trade_accept_forbidden: 'Nur wer den Vorschlag erhalten hat, kann ihn annehmen.',
	invalid_trade_transition: 'Der Tausch hat sich inzwischen geändert. Bitte lade die Seite neu.',
	trade_receipt_confirmed:
		'Der Erhalt wurde schon bestätigt. Der Tausch lässt sich nicht mehr abbrechen.',
	trade_items_changed:
		'Mindestens ein vereinbartes Exemplar hat sich geändert. Bitte sprecht euch ab und beginnt einen neuen Tausch.',
	trade_not_one_sided: 'Dieser Tausch wartet nicht mehr auf eine Bestätigung.',
	trade_closed: 'Dieser Tausch ist beendet. Nachrichten sind nicht mehr möglich.',
	trade_not_completed: 'Bewerten kannst du erst nach dem Abschluss des Tauschs.',
	trade_partner_deleted: 'Dieses Konto gibt es nicht mehr.',
	trade_rating_removed:
		'Diese Bewertung wurde von einem Admin entfernt und kann nicht erneut abgegeben werden.',
	comment_key_reused: 'Der Kommentar konnte nicht gespeichert werden. Bitte lade die Seite neu.',
	own_comment: 'Eigene Kommentare kannst du nicht melden.',
	already_reported: 'Du hast das schon gemeldet. Deine Meldung wird noch geprüft.',
	report_closed: 'Diese Meldung ist schon abgeschlossen.',
	reported_content_gone: 'Der gemeldete Inhalt wurde inzwischen gelöscht.',

	// Admins
	import_in_progress: 'Für diese Serie läuft bereits ein Import.',
	import_already_scheduled: 'Dieser Import ist bereits geplant.',
	import_finished: 'Dieser Import ist bereits beendet.',
	import_not_retryable: 'Dieser Import lässt sich nicht wiederholen. Bitte starte einen neuen.',
	import_source_conflict: 'Quelle und Serie passen nicht zusammen.',
	review_required: 'Bitte prüfe den neuesten Import und gib die Serie dort frei.',
	series_already_active: 'Die Serie ist bereits veröffentlicht.',
	series_not_active: 'Bitte veröffentliche zuerst die Serie und danach ihre weiteren Auflagen.',
	edition_already_active: 'Die Auflage ist bereits veröffentlicht.',
	main_edition: 'Die Hauptauflage wird zusammen mit ihrer Serie veröffentlicht und ausgeblendet.',
	job_not_completed: 'Der Import wurde nicht erfolgreich abgeschlossen.',
	newer_import_exists: 'Für diese Serie gibt es einen neueren Import.',
	review_data_unavailable: REVIEW_MISSING,
	review_incomplete: REVIEW_MISSING,
	reference_contract_unavailable: 'Für diese Quelle sind keine Referenzhefte hinterlegt.',
	reference_check_failed: 'Mindestens ein Referenzheft fehlt oder weicht ab.',
	blocking_findings: 'Der Import enthält Fehler, die eine Freigabe verhindern.',
	warning_acknowledgement_required: 'Bitte bestätige zuerst die Warnungen dieses Imports.',
	FEEDBACK_UNAVAILABLE:
		'Das Feedback kann gerade nicht zugestellt werden. Bitte versuche es später erneut.',
	FEEDBACK_NOT_RETRYABLE: 'Diese Mail kann nicht erneut gesendet werden.'
};

export function messageForCode(code: string | null | undefined): string | undefined {
	return code && Object.hasOwn(messagesByCode, code) ? messagesByCode[code] : undefined;
}
