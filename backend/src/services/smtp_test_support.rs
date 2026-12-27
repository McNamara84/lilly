//! A minimal local mail server that records mails and refuses chosen recipients.

use std::sync::{Arc, Mutex};

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use super::email::EmailService;

/// Answer to every recipient whose address contains the text.
#[derive(Debug, Clone)]
pub(crate) struct Refusal {
    pub(crate) address_part: String,
    pub(crate) reply: &'static str,
}

#[derive(Debug, Clone)]
pub(crate) struct ReceivedMail {
    pub(crate) recipients: Vec<String>,
    /// Headers and body as sent, still transfer-encoded.
    pub(crate) raw: String,
}

#[derive(Clone, Default)]
pub(crate) struct MailServer {
    mails: Arc<Mutex<Vec<ReceivedMail>>>,
    refusals: Arc<Mutex<Vec<Refusal>>>,
}

impl MailServer {
    pub(crate) async fn start() -> (Self, EmailService) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = Self::default();
        let connections = server.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let server = connections.clone();
                tokio::spawn(async move {
                    // A client that hangs up in the middle needs no answer.
                    let _ = server.serve(stream).await;
                });
            }
        });
        let transport =
            lettre::AsyncSmtpTransport::<lettre::Tokio1Executor>::builder_dangerous("127.0.0.1")
                .port(port)
                .build();
        let from = "LILLY <noreply@lilly.test>".to_string();
        (server, EmailService::Smtp { transport, from })
    }

    pub(crate) fn refuse(&self, address_part: &str, reply: &'static str) {
        self.refusals.lock().unwrap().push(Refusal {
            address_part: address_part.to_string(),
            reply,
        });
    }

    pub(crate) fn accept_everyone(&self) {
        self.refusals.lock().unwrap().clear();
    }

    pub(crate) fn mails_to(&self, address: &str) -> Vec<ReceivedMail> {
        let mails = self.mails.lock().unwrap();
        mails
            .iter()
            .filter(|mail| mail.recipients.iter().any(|recipient| recipient == address))
            .cloned()
            .collect()
    }

    fn reply_to_recipient(&self, address: &str) -> &'static str {
        let refusals = self.refusals.lock().unwrap();
        refusals
            .iter()
            .find(|refusal| address.contains(&refusal.address_part))
            .map_or("250 OK", |refusal| refusal.reply)
    }

    async fn serve(&self, stream: TcpStream) -> std::io::Result<()> {
        let (reader, mut writer) = stream.into_split();
        let mut lines = BufReader::new(reader).lines();
        writer.write_all(b"220 test ESMTP\r\n").await?;
        let mut recipients = Vec::new();
        while let Some(line) = lines.next_line().await? {
            let command = line.to_ascii_uppercase();
            let reply = if let Some(address) = command.strip_prefix("RCPT TO:<") {
                let address = address.split('>').next().unwrap_or_default().to_lowercase();
                let reply = self.reply_to_recipient(&address);
                if reply.starts_with("250") {
                    recipients.push(address);
                }
                reply
            } else if command == "DATA" {
                writer.write_all(b"354 Go ahead\r\n").await?;
                let mut raw = String::new();
                while let Some(line) = lines.next_line().await? {
                    if line == "." {
                        break;
                    }
                    raw.push_str(&line);
                    raw.push('\n');
                }
                self.mails.lock().unwrap().push(ReceivedMail {
                    recipients: std::mem::take(&mut recipients),
                    raw,
                });
                "250 OK"
            } else if command == "QUIT" {
                writer.write_all(b"221 Bye\r\n").await?;
                return Ok(());
            } else {
                if command == "RSET" {
                    recipients.clear();
                }
                "250 OK"
            };
            writer.write_all(format!("{reply}\r\n").as_bytes()).await?;
        }
        Ok(())
    }
}
