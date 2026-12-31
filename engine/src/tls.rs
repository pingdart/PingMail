use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use std::env;
use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::sync::Arc;

pub fn load_server_tls_config() -> Option<Arc<ServerConfig>> {
    let cert_path = env::var("TLS_CERT_PATH")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            let p = PathBuf::from("/data/certs/fullchain.pem");
            if p.exists() { Some(p) } else { None }
        })
        .or_else(|| {
            let p = PathBuf::from("../data/certs/fullchain.pem");
            if p.exists() { Some(p) } else { None }
        })?;

    let key_path = env::var("TLS_KEY_PATH")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            let p = PathBuf::from("/data/certs/privkey.pem");
            if p.exists() { Some(p) } else { None }
        })
        .or_else(|| {
            let p = PathBuf::from("../data/certs/privkey.pem");
            if p.exists() { Some(p) } else { None }
        })?;

    let cert_file = File::open(&cert_path).ok()?;
    let key_file = File::open(&key_path).ok()?;
    let certs: Vec<CertificateDer<'static>> =
        rustls_pemfile::certs(&mut BufReader::new(cert_file))
            .filter_map(|r| r.ok())
            .collect();
    let key: PrivateKeyDer<'static> =
        rustls_pemfile::private_key(&mut BufReader::new(key_file)).ok()??;
    if certs.is_empty() {
        return None;
    }

    #[allow(deprecated)]
    let cfg = ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .ok()?;
    Some(Arc::new(cfg))
}
