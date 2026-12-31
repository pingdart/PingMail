use pingdart_mail_engine::db::{EngineDb, EngineDbConfig};
use pingdart_mail_engine::imap_pop3_server::{spawn_imap_listener, spawn_pop3_listener};
use pingdart_mail_engine::internal_api;
use pingdart_mail_engine::outbound::spawn_outbound_worker;
use pingdart_mail_engine::smtp_server::{spawn_smtp_listener, SmtpMode};
use pingdart_mail_engine::tls::load_server_tls_config;
use std::env;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

fn main() {
    #[allow(deprecated)]
    rustls::crypto::ring::default_provider()
        .install_default()
        .expect("Failed to install Rustls crypto provider");

    let bind_addr = env::var("INTERNAL_API_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let hostname = env::var("MAIL_HOSTNAME").unwrap_or_else(|_| "mail.example.com".to_string());
    let running = Arc::new(AtomicBool::new(true));
    let failed_listeners: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));

    println!(
        "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"msg\":\"starting internal API & mail listeners\",\"addr\":\"{}\",\"hostname\":\"{}\"}}",
        bind_addr, hostname
    );

    let db_cfg = EngineDbConfig::load();
    match EngineDb::connect(&db_cfg) {
        Ok(db) => {
            let tls_cfg = load_server_tls_config();
            if tls_cfg.is_none() {
                println!(
                    "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"msg\":\"no TLS cert/key found; STARTTLS/implicit TLS ports (465/993/995) disabled until TLS_CERT_PATH & TLS_KEY_PATH are set\"}}"
                );
            }

            // Phase 2: Outbound SMTP queue worker
            spawn_outbound_worker(db.clone(), hostname.clone(), running.clone());

            // Phase 3 & 4: Mail protocol listeners (dev unprivileged defaults unless overridden via env)
            let enable_protocols = env::var("ENABLE_MAIL_LISTENERS").map(|v| v != "false").unwrap_or(true);
            if enable_protocols {
                let smtp_in = env::var("SMTP_INBOUND_ADDR").unwrap_or_else(|_| "127.0.0.1:2525".to_string());
                let smtp_sub = env::var("SMTP_SUBMISSION_ADDR").unwrap_or_else(|_| "127.0.0.1:2587".to_string());
                let smtps = env::var("SMTPS_ADDR").unwrap_or_else(|_| "127.0.0.1:2465".to_string());
                let imap = env::var("IMAP_ADDR").unwrap_or_else(|_| "127.0.0.1:2143".to_string());
                let imaps = env::var("IMAPS_ADDR").unwrap_or_else(|_| "127.0.0.1:2993".to_string());
                let pop3 = env::var("POP3_ADDR").unwrap_or_else(|_| "127.0.0.1:2110".to_string());
                let pop3s = env::var("POP3S_ADDR").unwrap_or_else(|_| "127.0.0.1:2995".to_string());

                for (idx, addr) in smtp_in
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .enumerate()
                {
                    let label: &'static str = match idx {
                        0 => "smtp-inbound",
                        1 => "smtp-inbound-v6",
                        _ => "smtp-inbound-extra",
                    };
                    spawn_smtp_listener(
                        label,
                        addr,
                        SmtpMode::Inbound,
                        hostname.clone(),
                        db.clone(),
                        tls_cfg.clone(),
                        running.clone(),
                        failed_listeners.clone(),
                    );
                }
                spawn_smtp_listener(
                    "smtp-submission",
                    smtp_sub,
                    SmtpMode::SubmissionStartTls,
                    hostname.clone(),
                    db.clone(),
                    tls_cfg.clone(),
                    running.clone(),
                    failed_listeners.clone(),
                );
                spawn_smtp_listener(
                    "smtps",
                    smtps,
                    SmtpMode::SubmissionImplicitTls,
                    hostname.clone(),
                    db.clone(),
                    tls_cfg.clone(),
                    running.clone(),
                    failed_listeners.clone(),
                );
                spawn_imap_listener(
                    "imap",
                    imap,
                    false,
                    db.clone(),
                    tls_cfg.clone(),
                    running.clone(),
                    failed_listeners.clone(),
                );
                spawn_imap_listener(
                    "imaps",
                    imaps,
                    true,
                    db.clone(),
                    tls_cfg.clone(),
                    running.clone(),
                    failed_listeners.clone(),
                );
                spawn_pop3_listener(
                    "pop3",
                    pop3,
                    false,
                    db.clone(),
                    tls_cfg.clone(),
                    running.clone(),
                    failed_listeners.clone(),
                );
                spawn_pop3_listener(
                    "pop3s",
                    pop3s,
                    true,
                    db,
                    tls_cfg,
                    running.clone(),
                    failed_listeners.clone(),
                );
            }
        }
        Err(err) => {
            eprintln!(
                "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"msg\":\"failed to initialize engine DB; running internal HTTP API only\",\"error\":\"{}\"}}",
                err.replace('"', "'")
            );
            if let Ok(mut g) = failed_listeners.lock() {
                g.push(format!("database: {err}"));
            }
        }
    }

    if let Err(err) = internal_api::serve_with_health(&bind_addr, running.clone(), failed_listeners) {
        eprintln!(
            "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"msg\":\"server exited with error\",\"error\":\"{}\"}}",
            err
        );
        running.store(false, Ordering::SeqCst);
        std::process::exit(1);
    }
}
