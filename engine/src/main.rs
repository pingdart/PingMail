use pingdart_mail_engine::internal_api;

use std::env;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

fn main() {
    let bind_addr = env::var("INTERNAL_API_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
    let hostname = env::var("MAIL_HOSTNAME").unwrap_or_else(|_| "mail.example.com".to_string());
    let running = Arc::new(AtomicBool::new(true));

    println!(
        "{{\"level\":\"info\",\"service\":\"pingdart-mail-engine\",\"msg\":\"starting internal API\",\"addr\":\"{}\",\"hostname\":\"{}\"}}",
        bind_addr, hostname
    );

    if let Err(err) = internal_api::serve(&bind_addr, running.clone()) {
        eprintln!(
            "{{\"level\":\"error\",\"service\":\"pingdart-mail-engine\",\"msg\":\"server exited with error\",\"error\":\"{}\"}}",
            err
        );
        running.store(false, Ordering::SeqCst);
        std::process::exit(1);
    }
}
