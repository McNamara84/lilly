use lettre::message::header::ContentType;
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

use crate::config::AppConfig;
use crate::config::SmtpTlsMode;
use crate::error::AppError;

pub(crate) fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#x27;")
}

/// Changes of sign-in methods that the account owner is always told about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecurityNotice {
    PasskeyAdded,
    PasskeyRemoved,
    AccountRecovered,
    TwoFactorEnabled,
    TwoFactorDisabled,
    /// By an administrator on the command line, after the member asked for it.
    TwoFactorReset,
    RecoveryCodeUsed,
    RecoveryCodesRenewed,
}

/// A complete mail in both formats. All header values except the address are fixed texts.
#[derive(Debug)]
pub struct PreparedMail {
    pub subject: String,
    pub text: String,
    pub html: String,
    pub message_id: String,
    pub reply_to: Option<String>,
}

/// Why a mail was not accepted, without any text of the mail server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MailFailure {
    NotConfigured,
    AddressInvalid,
    Rejected,
    Unreachable,
}

impl MailFailure {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NotConfigured => "not_configured",
            Self::AddressInvalid => "address_invalid",
            Self::Rejected => "rejected",
            Self::Unreachable => "unreachable",
        }
    }

    /// Whether the same mail may succeed later without any change.
    #[must_use]
    pub const fn is_temporary(self) -> bool {
        matches!(self, Self::NotConfigured | Self::Unreachable)
    }
}

#[derive(Clone)]
pub enum EmailService {
    Smtp {
        transport: AsyncSmtpTransport<Tokio1Executor>,
        from: String,
    },
    Log {
        from: String,
    },
}

impl EmailService {
    pub fn from_config(config: &AppConfig) -> Self {
        if let Some(host) = &config.smtp_host {
            let builder = match config.smtp_tls_mode {
                SmtpTlsMode::StartTls => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host),
                SmtpTlsMode::Tls => AsyncSmtpTransport::<Tokio1Executor>::relay(host),
                SmtpTlsMode::None => Ok(AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(
                    host,
                )),
            };

            match builder {
                Ok(builder) => {
                    let mut builder = builder.port(config.smtp_port);

                    if let (Some(user), Some(password)) = (&config.smtp_user, &config.smtp_password)
                    {
                        builder =
                            builder.credentials(Credentials::new(user.clone(), password.clone()));
                    }

                    let transport = builder.build();

                    tracing::info!(
                        "Email service configured with SMTP: {host}:{}",
                        config.smtp_port
                    );
                    Self::Smtp {
                        transport,
                        from: config.smtp_from.clone(),
                    }
                }
                Err(e) => {
                    tracing::warn!(
                        "Failed to create SMTP transport for host '{host}': {e} — falling back to log mode"
                    );
                    Self::Log {
                        from: config.smtp_from.clone(),
                    }
                }
            }
        } else {
            tracing::warn!("SMTP_HOST not set — emails will be logged to console (dev mode)");
            Self::Log {
                from: config.smtp_from.clone(),
            }
        }
    }

    pub async fn send_verification_email(
        &self,
        to_email: &str,
        display_name: &str,
        verification_token: &str,
        base_url: &str,
    ) -> Result<(), AppError> {
        let verify_url = format!("{base_url}/api/v1/auth/verify?token={verification_token}");

        let safe_name = html_escape(display_name);
        let subject = "Bestätige deine E-Mail-Adresse – LILLY";
        let body = format!(
            r#"<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"></head>
<body style="font-family: Inter, sans-serif; color: #1a1a1a;">
<h2>Hallo {safe_name},</h2>
<p>willkommen bei LILLY! Bitte bestätige deine E-Mail-Adresse, indem du auf den folgenden Link klickst:</p>
<p><a href="{verify_url}" style="display: inline-block; padding: 12px 24px; background-color: #06b6d4; color: white; text-decoration: none; border-radius: 8px;">E-Mail bestätigen</a></p>
<p>Oder kopiere diesen Link in deinen Browser:</p>
<p style="word-break: break-all;">{verify_url}</p>
<p>Dieser Link ist 24 Stunden gültig.</p>
<p>Falls du kein Konto bei LILLY erstellt hast, kannst du diese E-Mail ignorieren.</p>
<hr>
<p style="font-size: 12px; color: #888;">LILLY – Listing Inventory for Lovely Little Yellowbacks</p>
</body>
</html>"#
        );

        let sender = self.sender_address();

        let to_address: Address = to_email.parse().map_err(|e| {
            AppError::InternalError(anyhow::anyhow!("Invalid recipient email address: {e}"))
        })?;
        let recipient = Mailbox::new(Some(display_name.to_string()), to_address);

        match self {
            Self::Smtp { transport, .. } => {
                let email = Message::builder()
                    .from(sender.parse().map_err(|e| {
                        AppError::InternalError(anyhow::anyhow!("Invalid from address: {e}"))
                    })?)
                    .to(recipient)
                    .subject(subject)
                    .header(ContentType::TEXT_HTML)
                    .body(body)
                    .map_err(|e| {
                        AppError::InternalError(anyhow::anyhow!("Failed to build email: {e}"))
                    })?;

                transport.send(email).await.map_err(|e| {
                    tracing::error!("Failed to send verification email: {e}");
                    AppError::InternalError(anyhow::anyhow!("Failed to send email: {e}"))
                })?;

                tracing::info!("Verification email sent to {to_email}");
            }
            Self::Log { .. } => {
                tracing::info!(
                    "======== VERIFICATION EMAIL (dev mode) ========\n\
                     To: {to_email}\n\
                     Subject: {subject}\n\
                     Verify URL: {verify_url}\n\
                     ================================================"
                );
            }
        }

        Ok(())
    }

    pub async fn send_password_reset_email(
        &self,
        to_email: &str,
        display_name: &str,
        reset_token: &str,
        base_url: &str,
        ttl_seconds: u64,
    ) -> Result<(), AppError> {
        let reset_url = format!("{base_url}/reset-password?token={reset_token}");
        let safe_name = html_escape(display_name);
        let valid_minutes = ttl_seconds.div_ceil(60);
        let subject = "Setze dein LILLY-Passwort zurück";
        let body = format!(
            r#"<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"></head>
<body style="font-family: Inter, sans-serif; color: #1a1a1a;">
<h2>Hallo {safe_name},</h2>
<p>für dein LILLY-Konto wurde ein neues Passwort angefordert.</p>
<p><a href="{reset_url}" style="display: inline-block; padding: 12px 24px; background-color: #06b6d4; color: white; text-decoration: none; border-radius: 8px;">Passwort zurücksetzen</a></p>
<p>Oder kopiere diesen Link in deinen Browser:</p>
<p style="word-break: break-all;">{reset_url}</p>
<p>Dieser Link ist {valid_minutes} Minuten gültig und kann nur einmal verwendet werden.</p>
<p>Falls du kein neues Passwort angefordert hast, kannst du diese E-Mail ignorieren.</p>
<hr>
<p style="font-size: 12px; color: #888;">LILLY – Listing Inventory for Lovely Little Yellowbacks</p>
</body>
</html>"#
        );
        let sender = self.sender_address();
        let to_address: Address = to_email.parse().map_err(|error| {
            AppError::InternalError(anyhow::anyhow!(
                "Invalid password reset recipient address: {error}"
            ))
        })?;
        let recipient = Mailbox::new(Some(display_name.to_string()), to_address);

        match self {
            Self::Smtp { transport, .. } => {
                let email = Message::builder()
                    .from(sender.parse().map_err(|error| {
                        AppError::InternalError(anyhow::anyhow!(
                            "Invalid password reset sender address: {error}"
                        ))
                    })?)
                    .to(recipient)
                    .subject(subject)
                    .header(ContentType::TEXT_HTML)
                    .body(body)
                    .map_err(|error| {
                        AppError::InternalError(anyhow::anyhow!(
                            "Failed to build password reset email: {error}"
                        ))
                    })?;
                transport.send(email).await.map_err(|error| {
                    tracing::error!(error = %error, "Password reset email delivery failed");
                    AppError::InternalError(anyhow::anyhow!("Failed to send password reset email"))
                })?;
                tracing::info!("Password reset email sent");
            }
            Self::Log { .. } => {
                // Reset links contain credentials and must never be written to logs.
                tracing::info!(
                    "Password reset email suppressed in log-only mode; configure SMTP to deliver it"
                );
            }
        }
        Ok(())
    }

    /// Send the restricted recovery link of an account that has passkeys but no password.
    pub async fn send_passkey_recovery_email(
        &self,
        to_email: &str,
        display_name: &str,
        recovery_token: &str,
        base_url: &str,
        ttl_seconds: u64,
    ) -> Result<(), AppError> {
        let recovery_url = format!("{base_url}/recover-account?token={recovery_token}");
        let safe_name = html_escape(display_name);
        let valid_minutes = ttl_seconds.div_ceil(60);
        self.deliver(
            to_email,
            display_name,
            "Stelle den Zugang zu deinem LILLY-Konto wieder her",
            format!(
                r#"<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"></head>
<body style="font-family: Inter, sans-serif; color: #1a1a1a;">
<h2>Hallo {safe_name},</h2>
<p>für dein LILLY-Konto wurde eine Wiederherstellung angefordert. Du meldest dich dort mit einem Passkey an. Über den folgenden Link kannst du einen neuen Passkey einrichten oder ein Passwort festlegen:</p>
<p><a href="{recovery_url}" style="display: inline-block; padding: 12px 24px; background-color: #06b6d4; color: white; text-decoration: none; border-radius: 8px;">Zugang wiederherstellen</a></p>
<p>Oder kopiere diesen Link in deinen Browser:</p>
<p style="word-break: break-all;">{recovery_url}</p>
<p>Dieser Link ist {valid_minutes} Minuten gültig und kann nur einmal verwendet werden.</p>
<p>Falls du das nicht angefordert hast, kannst du diese E-Mail ignorieren. Deine Passkeys funktionieren weiter.</p>
<hr>
<p style="font-size: 12px; color: #888;">LILLY – Listing Inventory for Lovely Little Yellowbacks</p>
</body>
</html>"#
            ),
            "passkey recovery",
        )
        .await
    }

    /// Whether mails leave the server. Without SMTP they are only noted in the log.
    #[must_use]
    pub const fn delivers(&self) -> bool {
        matches!(self, Self::Smtp { .. })
    }

    /// Tell the account owner that a sign-in method changed.
    pub async fn send_security_notice(
        &self,
        to_email: &str,
        display_name: &str,
        notice: SecurityNotice,
        base_url: &str,
    ) -> Result<(), AppError> {
        let safe_name = html_escape(display_name);
        let (subject, change) = match notice {
            SecurityNotice::PasskeyAdded => (
                "Neuer Passkey für dein LILLY-Konto",
                "zu deinem LILLY-Konto wurde ein Passkey hinzugefügt.",
            ),
            SecurityNotice::PasskeyRemoved => (
                "Passkey aus deinem LILLY-Konto entfernt",
                "aus deinem LILLY-Konto wurde ein Passkey entfernt.",
            ),
            SecurityNotice::AccountRecovered => (
                "Zugang zu deinem LILLY-Konto wiederhergestellt",
                "der Zugang zu deinem LILLY-Konto wurde über einen Link per E-Mail wiederhergestellt. Alle bisherigen Sitzungen wurden beendet.",
            ),
            SecurityNotice::TwoFactorEnabled => (
                "Zwei-Faktor-Anmeldung für dein LILLY-Konto eingerichtet",
                "für dein LILLY-Konto wurde eine Authenticator-App eingerichtet. Bei der Anmeldung mit Passwort brauchst du ab jetzt zusätzlich einen Code.",
            ),
            SecurityNotice::TwoFactorDisabled => (
                "Zwei-Faktor-Anmeldung für dein LILLY-Konto ausgeschaltet",
                "für dein LILLY-Konto wurde die Zwei-Faktor-Anmeldung ausgeschaltet. Dein Passwort allein genügt wieder für die Anmeldung.",
            ),
            SecurityNotice::TwoFactorReset => (
                "Zwei-Faktor-Anmeldung für dein LILLY-Konto zurückgesetzt",
                "die Administration hat die Zwei-Faktor-Anmeldung deines LILLY-Kontos zurückgesetzt und alle Sitzungen beendet. Dein Passwort allein genügt wieder für die Anmeldung.",
            ),
            SecurityNotice::RecoveryCodeUsed => (
                "Wiederherstellungscode für dein LILLY-Konto verwendet",
                "bei deinem LILLY-Konto wurde ein Wiederherstellungscode statt eines Codes aus der Authenticator-App verwendet. Dieser Code ist jetzt ungültig.",
            ),
            SecurityNotice::RecoveryCodesRenewed => (
                "Neue Wiederherstellungscodes für dein LILLY-Konto",
                "für dein LILLY-Konto wurden neue Wiederherstellungscodes erstellt. Alle früheren Codes sind ungültig.",
            ),
        };
        let (expected, unexpected, page) = match notice {
            // The password is the only protection left, so it has to change first.
            SecurityNotice::TwoFactorReset => (
                "Hast du darum gebeten, melde dich an und richte die Zwei-Faktor-Anmeldung in den Sicherheitseinstellungen neu ein.",
                "Falls nicht, vergib sofort ein neues Passwort. Prüfe danach deine Anmeldemethoden und schreib der Administration über den Feedback-Dialog:",
                "forgot-password",
            ),
            _ => (
                "Warst du das selbst, musst du nichts weiter tun.",
                "Falls nicht, melde dich an, prüfe deine Anmeldemethoden und beende alle anderen Sitzungen:",
                "account/security",
            ),
        };
        self.deliver(
            to_email,
            display_name,
            subject,
            format!(
                r#"<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"></head>
<body style="font-family: Inter, sans-serif; color: #1a1a1a;">
<h2>Hallo {safe_name},</h2>
<p>{change}</p>
<p>{expected}</p>
<p>{unexpected}</p>
<p style="word-break: break-all;"><a href="{base_url}/{page}">{base_url}/{page}</a></p>
<hr>
<p style="font-size: 12px; color: #888;">LILLY – Listing Inventory for Lovely Little Yellowbacks</p>
</body>
</html>"#
            ),
            "security notice",
        )
        .await
    }

    /// Send one attempt of a queued mail. The queue decides about further attempts.
    pub async fn send_prepared(
        &self,
        to_email: &str,
        display_name: &str,
        mail: PreparedMail,
    ) -> Result<(), MailFailure> {
        // Parsed addresses are encoded by the library and cannot add further headers.
        let address = |value: &str| {
            value
                .parse::<Address>()
                .map_err(|_| MailFailure::AddressInvalid)
        };
        let recipient = Mailbox::new(Some(display_name.to_string()), address(to_email)?);
        let reply_to = mail.reply_to.as_deref().map(address).transpose()?;
        let Self::Smtp { transport, from } = self else {
            return Err(MailFailure::NotConfigured);
        };
        let sender: Mailbox = from.parse().map_err(|_| MailFailure::NotConfigured)?;
        let mut builder = Message::builder()
            .from(sender)
            .to(recipient)
            .subject(mail.subject)
            .message_id(Some(mail.message_id));
        if let Some(address) = reply_to {
            builder = builder.reply_to(Mailbox::new(None, address));
        }
        let email = builder
            .multipart(MultiPart::alternative_plain_html(mail.text, mail.html))
            .map_err(|_| MailFailure::Rejected)?;
        transport.send(email).await.map_err(|error| {
            if error.is_permanent() {
                MailFailure::Rejected
            } else {
                MailFailure::Unreachable
            }
        })?;
        Ok(())
    }

    /// Deliver an HTML mail. `kind` is the only part of it that is ever logged.
    async fn deliver(
        &self,
        to_email: &str,
        display_name: &str,
        subject: &str,
        body: String,
        kind: &'static str,
    ) -> Result<(), AppError> {
        let sender: Mailbox = self.sender_address().parse().map_err(|error| {
            AppError::InternalError(anyhow::anyhow!("Invalid {kind} sender address: {error}"))
        })?;
        let to_address: Address = to_email.parse().map_err(|error| {
            AppError::InternalError(anyhow::anyhow!("Invalid {kind} recipient address: {error}"))
        })?;
        let email = Message::builder()
            .from(sender)
            .to(Mailbox::new(Some(display_name.to_string()), to_address))
            .subject(subject)
            .header(ContentType::TEXT_HTML)
            .body(body)
            .map_err(|error| {
                AppError::InternalError(anyhow::anyhow!("Failed to build {kind} email: {error}"))
            })?;
        match self {
            Self::Smtp { transport, .. } => {
                transport.send(email).await.map_err(|error| {
                    AppError::InternalError(anyhow::anyhow!("Failed to send {kind} email: {error}"))
                })?;
                tracing::info!(kind, "Email sent");
            }
            Self::Log { .. } => {
                // The content may contain credentials and must never be written to logs.
                tracing::info!(
                    kind,
                    "Email suppressed in log-only mode; configure SMTP to deliver it"
                );
            }
        }
        Ok(())
    }

    fn sender_address(&self) -> &str {
        match self {
            Self::Smtp { from, .. } | Self::Log { from } => from,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_log_fallback_created_when_no_smtp_host() {
        let config = AppConfig {
            transfer: crate::services::data_transfer::TransferConfig::for_tests(),
            api_docs_enabled: false,
            database_url: String::new(),
            jwt_secret: String::new(),
            jwt_access_token_expiry: 900,
            jwt_refresh_token_expiry: 2_592_000,
            password_reset_ttl_seconds: 3_600,
            backend_port: 8080,
            smtp_host: None,
            smtp_port: 587,
            smtp_tls_mode: SmtpTlsMode::StartTls,
            smtp_user: None,
            smtp_password: None,
            smtp_from: "test@lilly.app".to_string(),
            app_base_url: "http://localhost".to_string(),
            cookie_secure: false,
            google_oauth: None,
            github_oauth: None,
            webauthn: None,
            privacy_policy_version: "test-v1".to_string(),
            admin_email: None,
            media_path: "/media".to_string(),
            media_url_prefix: "/media".to_string(),
            account_erasure_ledger_path: "/tmp/lilly-test-account-erasure.log".to_string(),
            photo_upload: crate::config::PhotoUploadConfig::default(),
            import_scheduler_enabled: false,
            import_schedule: "0 10 6 * * Sat *".to_string(),
            import_timezone: "Europe/Berlin".to_string(),
            import_scheduled_adapters: vec!["maddrax".to_string(), "john-sinclair".to_string()],
            trusted_proxy_cidrs: Vec::new(),
            rate_limits: crate::config::RateLimitConfig::default(),
            e2e: crate::config::E2eConfig {
                demo_seed_enabled: false,
                worker_count: 0,
                fixture_adapter_enabled: false,
            },
        };

        let service = EmailService::from_config(&config);
        assert!(matches!(service, EmailService::Log { .. }));
    }

    #[test]
    fn test_sender_address_returns_configured_from() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        assert_eq!(service.sender_address(), "noreply@lilly.app");
    }

    #[tokio::test]
    async fn test_log_fallback_does_not_error() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        let result = service
            .send_verification_email(
                "user@example.com",
                "Test User",
                "abc123token",
                "http://localhost",
            )
            .await;
        assert!(result.is_ok());
    }

    #[test]
    fn test_html_escape_special_characters() {
        assert_eq!(
            html_escape("<script>alert('xss')</script>"),
            "&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;"
        );
    }

    #[test]
    fn test_html_escape_ampersand_and_quotes() {
        assert_eq!(html_escape("A & B \"C\""), "A &amp; B &quot;C&quot;");
    }

    #[test]
    fn test_html_escape_plain_text_unchanged() {
        assert_eq!(html_escape("Max Mustermann"), "Max Mustermann");
    }

    #[tokio::test]
    async fn test_log_fallback_escapes_html_in_display_name() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        // Should not error even with HTML characters in display_name
        let result = service
            .send_verification_email(
                "user@example.com",
                "<b>Evil</b>",
                "abc123token",
                "http://localhost",
            )
            .await;
        assert!(result.is_ok());
    }

    #[tokio::test]
    async fn password_reset_log_mode_accepts_valid_input_without_exposing_a_result() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        let result = service
            .send_password_reset_email(
                "user@example.com",
                "<b>Collector</b>",
                "secret-reset-token",
                "https://lilly.test",
                3_600,
            )
            .await;
        assert!(result.is_ok());
    }

    #[tokio::test]
    async fn password_reset_rejects_an_invalid_recipient_in_every_mode() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        let result = service
            .send_password_reset_email(
                "not-an-email",
                "Collector",
                "secret-reset-token",
                "https://lilly.test",
                3_600,
            )
            .await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn passkey_mails_are_accepted_in_log_mode_and_reject_invalid_recipients() {
        let service = EmailService::Log {
            from: "noreply@lilly.app".to_string(),
        };
        for (recipient, accepted) in [("user@example.com", true), ("not-an-email", false)] {
            let recovery = service
                .send_passkey_recovery_email(
                    recipient,
                    "<b>Collector</b>",
                    "secret-recovery-token",
                    "https://lilly.test",
                    3_600,
                )
                .await;
            assert_eq!(recovery.is_ok(), accepted);
            for notice in [
                SecurityNotice::PasskeyAdded,
                SecurityNotice::PasskeyRemoved,
                SecurityNotice::AccountRecovered,
                SecurityNotice::TwoFactorEnabled,
                SecurityNotice::TwoFactorDisabled,
                SecurityNotice::TwoFactorReset,
                SecurityNotice::RecoveryCodeUsed,
                SecurityNotice::RecoveryCodesRenewed,
            ] {
                let result = service
                    .send_security_notice(recipient, "Collector", notice, "https://lilly.test")
                    .await;
                assert_eq!(result.is_ok(), accepted, "{notice:?}");
            }
        }
        let broken_sender = EmailService::Log {
            from: "no sender".to_string(),
        };
        let result = broken_sender
            .send_security_notice(
                "user@example.com",
                "Collector",
                SecurityNotice::PasskeyAdded,
                "https://lilly.test",
            )
            .await;
        assert!(result.is_err());
    }
}
